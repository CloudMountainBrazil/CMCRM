import { sql, type Kysely, type Transaction } from "kysely";
import { currentBudgetUsage } from "./ai-budget.js";
import { withTenant } from "./tenant-context.js";
import type { Database } from "./types.js";

/**
 * Reserva de saldo de IA (R2-13): nenhuma chamada tarifada sai sem antes separar, de forma
 * indivisível, o custo máximo dela. A conta é: gasto confirmado do ciclo + reservas abertas do
 * mesmo ciclo + esta reserva <= limite da organização. A trava é a linha da organização
 * (`for update`), que API e worker disputam no mesmo banco.
 *
 * O CMSaaS não informa o custo antes da chamada: os valores abaixo são o máximo DECLARADO por
 * tarefa, não um teto garantido pela plataforma. Se o cobrado passar do reservado, o cobrado é
 * o que se registra.
 */
export const CUSTO_MAXIMO_PADRAO_USD = 0.5;
export const CUSTO_MAXIMO_POR_TAREFA_USD: Record<string, number> = {
  "sistema:embeddings-documento": 0.1,
  "sistema:ocr-cnpj": 0.1,
  "sistema:explicacao-pontuacao-lead": 0.1,
  "sistema:ficha-presales": 0.5,
  "sistema:transcricao-reuniao": 1,
  "inteligencia-conta": 1,
  "analise-ia": 1,
};

export function custoMaximoDaTarefa(taskType: string): number {
  return CUSTO_MAXIMO_POR_TAREFA_USD[taskType] ?? CUSTO_MAXIMO_PADRAO_USD;
}

export type MotivoDaRecusa =
  "sem_organizacao" | "ia_desativada" | "orcamento_excedido" | "em_conciliacao" | "chave_repetida";

export interface SaldoReservado {
  liquidar(custoUsd: number): Promise<void>;
  cancelar(): Promise<void>;
  marcarIncerta(): Promise<void>;
}

export interface SaldoRecusado {
  recusa: MotivoDaRecusa;
  motivo: string;
}

export interface ContextoDaOperacao {
  /** Identidade durável da operação: enquanto houver uma sem resposta, ela não se repete. */
  operacao?: string;
  /** Repetição da Activity. Sem ela, qualquer reserva aberta da mesma operação barra. */
  tentativa?: number;
  /** Só para teste e conciliação: sobrepõe a tabela. */
  custoMaximoUsd?: number;
}

const MOTIVOS: Record<MotivoDaRecusa, string> = {
  sem_organizacao: "A IA não está disponível antes de a organização ser criada.",
  ia_desativada: "A IA está desativada nesta organização.",
  orcamento_excedido: "O saldo de IA do ciclo não cobre esta operação. Fale com o administrador.",
  em_conciliacao:
    "Há uma chamada de IA igual em andamento ou sem confirmação de cobrança. Ela não será repetida, para não cobrar duas vezes.",
  chave_repetida: "Esta chamada de IA já foi registrada e não será repetida.",
};

const recusa = (r: MotivoDaRecusa): SaldoRecusado => ({ recusa: r, motivo: MOTIVOS[r] });

async function reservar(
  trx: Transaction<Database>,
  organizationId: string,
  taskType: string,
  chave: string,
  contexto: ContextoDaOperacao,
): Promise<string | MotivoDaRecusa> {
  const org = await trx
    .selectFrom("organizations")
    .select(["ai_enabled as ligada", "ai_monthly_budget_usd as limite"])
    .where("id", "=", organizationId)
    .forUpdate()
    .executeTakeFirst();
  if (!org) return "sem_organizacao";
  if (!org.ligada) return "ia_desativada";

  const { usageUsd, period } = await currentBudgetUsage(trx, organizationId);

  if (contexto.operacao) {
    const pendentes = await trx
      .selectFrom("ai_budget_reservations")
      .select(["status", "attempt"])
      .where("operation_ref", "=", contexto.operacao)
      .where("status", "in", ["aberta", "incerta"])
      .execute();
    const barra = pendentes.some(
      (p) =>
        p.status === "incerta" ||
        contexto.tentativa === undefined ||
        p.attempt < contexto.tentativa,
    );
    if (barra) return "em_conciliacao";
  }

  const anterior = await trx
    .selectFrom("ai_budget_reservations")
    .select(["id", "status"])
    .where("operation_key", "=", chave)
    .executeTakeFirst();
  // Só uma reserva cancelada (a plataforma não cobrou) pode ser retomada com a mesma chave.
  if (anterior && anterior.status !== "cancelada") return "chave_repetida";

  const abertas = await trx
    .selectFrom("ai_budget_reservations")
    .select(sql<number>`coalesce(sum(reserved_usd), 0)::float8`.as("total"))
    .where("period_key", "=", period.key)
    .where("status", "in", ["aberta", "incerta"])
    .executeTakeFirstOrThrow();
  const valor = contexto.custoMaximoUsd ?? custoMaximoDaTarefa(taskType);
  // Comparação em milionésimos: o banco guarda 6 casas e a soma em ponto flutuante não.
  const micro = (n: number) => Math.round(n * 1_000_000);
  if (micro(usageUsd) + micro(Number(abertas.total)) + micro(valor) > micro(Number(org.limite)))
    return "orcamento_excedido";

  const linha = {
    organization_id: organizationId,
    operation_key: chave,
    operation_ref: contexto.operacao ?? null,
    attempt: contexto.tentativa ?? 0,
    task_type: taskType,
    period_key: period.key,
    reserved_usd: valor.toFixed(6),
    charged_usd: null,
    status: "aberta",
  };
  const gravada = anterior
    ? await trx
        .updateTable("ai_budget_reservations")
        .set({ ...linha, updated_at: sql<Date>`now()` })
        .where("id", "=", anterior.id)
        .returning("id")
        .executeTakeFirstOrThrow()
    : await trx
        .insertInto("ai_budget_reservations")
        .values(linha)
        .returning("id")
        .executeTakeFirstOrThrow();
  return gravada.id;
}

/**
 * Liquida UMA vez: a confirmação repetida não soma de novo. O gasto entra no acumulador na mesma
 * transação em que a reserva sai, para o saldo nunca parecer livre no intervalo. Ciclo virado: o
 * custo fica na reserva, no ciclo de origem, e não pesa no novo.
 */
export async function liquidarReservaDeIa(
  db: Kysely<Database>,
  organizationId: string,
  reservaId: string,
  custoUsd: number,
): Promise<boolean> {
  return withTenant(db, { organizationId }, async (trx) => {
    await trx
      .selectFrom("organizations")
      .select("id")
      .where("id", "=", organizationId)
      .forUpdate()
      .executeTakeFirst();
    const { period } = await currentBudgetUsage(trx, organizationId);
    const linha = await trx
      .updateTable("ai_budget_reservations")
      .set({ status: "liquidada", charged_usd: custoUsd.toFixed(6), updated_at: sql<Date>`now()` })
      .where("id", "=", reservaId)
      .where("status", "in", ["aberta", "incerta"])
      .returning("period_key")
      .executeTakeFirst();
    if (!linha) return false;
    if (linha.period_key === period.key && custoUsd > 0) {
      await trx
        .updateTable("organizations")
        .set({ ai_current_month_usage_usd: sql`ai_current_month_usage_usd + ${custoUsd}` })
        .where("id", "=", organizationId)
        .execute();
    }
    return true;
  });
}

async function mudarStatus(
  db: Kysely<Database>,
  organizationId: string,
  reservaId: string,
  status: "cancelada" | "incerta",
): Promise<void> {
  await withTenant(db, { organizationId }, (trx) =>
    trx
      .updateTable("ai_budget_reservations")
      .set({ status, updated_at: sql<Date>`now()` })
      .where("id", "=", reservaId)
      .where("status", "=", "aberta")
      .execute(),
  );
}

/** O que o gateway chama antes de cada ida ao CMSaaS. Sem organização, nada sai. */
export function reservadorDeSaldoDeIa(
  db: Kysely<Database>,
  organizationId: string | null | undefined,
  contexto: ContextoDaOperacao = {},
): (taskType: string, chave: string) => Promise<SaldoReservado | SaldoRecusado> {
  return async (taskType, chave) => {
    if (!organizationId) return recusa("sem_organizacao");
    const r = await withTenant(db, { organizationId }, (trx) =>
      reservar(trx, organizationId, taskType, chave, contexto),
    );
    if (r in MOTIVOS) return recusa(r as MotivoDaRecusa);
    return {
      liquidar: async (custoUsd) => {
        await liquidarReservaDeIa(db, organizationId, r, custoUsd);
      },
      cancelar: () => mudarStatus(db, organizationId, r, "cancelada"),
      marcarIncerta: () => mudarStatus(db, organizationId, r, "incerta"),
    };
  };
}
