import { sql, type Kysely, type Transaction } from "kysely";
import { currentBudgetUsage } from "./ai-budget.js";
import { withTenant } from "./tenant-context.js";
import type { Database } from "./types.js";

/**
 * Reserva de saldo de IA (R2-13): nenhuma chamada tarifada sai sem antes separar, de forma
 * indivisível, o teto que o CMSaaS garante para ela. A conta é: gasto confirmado do ciclo +
 * reservas abertas e incertas do mesmo ciclo + este teto <= limite da organização. A trava é a
 * linha da organização (`for update`), que API e worker disputam no mesmo banco.
 */

/**
 * O teto garantido é em dólar; o real sai da PTAX do fechamento, que ainda não existe. Quando a
 * organização tem limite em reais, a conta usa a última PTAX com 10% a mais. A margem é escolha
 * nossa, não garantia do CMSaaS.
 */
export const FOLGA_DO_CAMBIO = 0.1;

export type MotivoDaRecusa =
  | "sem_organizacao"
  | "ia_desativada"
  | "orcamento_excedido"
  | "limite_em_reais"
  | "sem_cambio"
  | "em_conciliacao"
  | "resposta_perdida"
  | "chave_repetida";

export interface Desfecho {
  outcome: "not_received" | "in_progress" | "charged" | "not_charged" | "uncertain";
  chargedUsd: number;
}

export type ConsultaPorChave = (chave: string) => Promise<Desfecho | null>;

export interface PedidoDeReserva {
  taskType: string;
  chave: string;
  tetoUsd: number;
  quoteId: string;
  ptax: number | null;
  consultar?: ConsultaPorChave;
}

export interface SaldoReservado {
  /** Presente quando a reserva retoma a chamada que o CMSaaS mandou reenviar. */
  chave?: string;
  /** A chamada anterior com esta chave ficou sem desfecho: uma recusa agora não a apaga. */
  reenvio?: boolean;
  /** `perdida`: cobrada, mas a resposta não chegou. */
  liquidar(custoUsd: number, perdida?: boolean): Promise<void>;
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
}

const MOTIVOS: Record<MotivoDaRecusa, string> = {
  sem_organizacao: "A IA não está disponível antes de a organização ser criada.",
  ia_desativada: "A IA está desativada nesta organização.",
  orcamento_excedido:
    "O saldo de IA do ciclo não cobre o custo máximo desta operação. Fale com o administrador.",
  limite_em_reais:
    "O limite de IA em reais do ciclo não cobre o custo máximo desta operação, já com a margem de câmbio. Fale com o administrador.",
  sem_cambio:
    "Há limite de IA em reais e o CMSaaS ainda não informou o câmbio. Nada é gasto até ele informar.",
  em_conciliacao:
    "Há uma chamada de IA igual em andamento ou sem confirmação de cobrança. Ela não será repetida, para não cobrar duas vezes.",
  resposta_perdida:
    "A chamada anterior foi cobrada e a resposta se perdeu. Ela não é repetida sozinha, para não cobrar duas vezes; peça a ação de novo se quiser.",
  chave_repetida: "Esta chamada de IA já foi registrada e não será repetida.",
};

const recusa = (r: MotivoDaRecusa): SaldoRecusado => ({ recusa: r, motivo: MOTIVOS[r] });

async function reservar(
  trx: Transaction<Database>,
  organizationId: string,
  pedido: PedidoDeReserva,
  contexto: ContextoDaOperacao,
): Promise<{ id: string; chave: string; reenvio: boolean } | MotivoDaRecusa> {
  const org = await trx
    .selectFrom("organizations")
    .select([
      "ai_enabled as ligada",
      "ai_monthly_budget_usd as limite",
      "ai_monthly_budget_brl as limiteBrl",
    ])
    .where("id", "=", organizationId)
    .forUpdate()
    .executeTakeFirst();
  if (!org) return "sem_organizacao";
  if (!org.ligada) return "ia_desativada";

  const { usageUsd, period } = await currentBudgetUsage(trx, organizationId);

  let chave = pedido.chave;
  if (contexto.operacao && contexto.tentativa !== undefined) {
    // Repetição automática não paga de novo o que já foi cobrado sem entregar.
    const perdida = await trx
      .selectFrom("ai_budget_reservations")
      .select("id")
      .where("operation_ref", "=", contexto.operacao)
      .where("lost", "=", true)
      .where("attempt", "<", contexto.tentativa)
      .executeTakeFirst();
    if (perdida) return "resposta_perdida";
  }
  if (contexto.operacao) {
    const pendentes = await trx
      .selectFrom("ai_budget_reservations")
      .select(["status", "attempt", "resend", "operation_key"])
      .where("operation_ref", "=", contexto.operacao)
      .where("status", "in", ["aberta", "incerta"])
      .execute();
    // A MESMA chave nunca cobra duas vezes no CMSaaS: a repetição com ela não é barrada aqui.
    const barram = pendentes.filter(
      (p) =>
        !(p.status === "incerta" && p.operation_key === pedido.chave) &&
        (p.status === "incerta" ||
          contexto.tentativa === undefined ||
          p.attempt < contexto.tentativa),
    );
    if (barram.length > 0) {
      // Só o reenvio autorizado pelo CMSaaS passa, e com a MESMA chave: cobra no máximo uma vez.
      const [primeira] = barram;
      if (barram.length > 1 || !primeira!.resend || primeira!.status !== "incerta")
        return "em_conciliacao";
      chave = primeira!.operation_key;
    }
  }

  const anterior = await trx
    .selectFrom("ai_budget_reservations")
    .select(["id", "status", "resend"])
    .where("operation_key", "=", chave)
    .executeTakeFirst();
  const reenvio = anterior?.status === "incerta" && (chave === pedido.chave || anterior.resend);
  // Fora o reenvio, só uma reserva cancelada (nada cobrado) é retomada com a mesma chave.
  if (anterior && anterior.status !== "cancelada" && !reenvio) return "chave_repetida";

  let consulta = trx
    .selectFrom("ai_budget_reservations")
    .select(sql<number>`coalesce(sum(reserved_usd), 0)::float8`.as("total"))
    .where("period_key", "=", period.key)
    .where("status", "in", ["aberta", "incerta"]);
  if (anterior) consulta = consulta.where("id", "!=", anterior.id);
  const abertas = await consulta.executeTakeFirstOrThrow();
  const valor = pedido.tetoUsd;
  // Comparação em milionésimos: o banco guarda 6 casas e a soma em ponto flutuante não.
  const micro = (n: number) => Math.round(n * 1_000_000);
  const total = micro(usageUsd) + micro(Number(abertas.total)) + micro(valor);
  if (total > micro(Number(org.limite))) return "orcamento_excedido";
  if (org.limiteBrl !== null) {
    if (pedido.ptax === null) return "sem_cambio";
    if (total * pedido.ptax * (1 + FOLGA_DO_CAMBIO) > micro(Number(org.limiteBrl)))
      return "limite_em_reais";
  }

  const linha = {
    organization_id: organizationId,
    operation_key: chave,
    operation_ref: contexto.operacao ?? null,
    attempt: contexto.tentativa ?? 0,
    task_type: pedido.taskType,
    period_key: period.key,
    reserved_usd: valor.toFixed(6),
    charged_usd: null,
    status: "aberta",
    quote_id: pedido.quoteId,
    resend: false,
    lost: false,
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
  return { id: gravada.id, chave, reenvio };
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
  perdida = false,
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
      .set({
        status: "liquidada",
        charged_usd: custoUsd.toFixed(6),
        lost: perdida,
        updated_at: sql<Date>`now()`,
      })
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
      .where("status", "in", status === "cancelada" ? ["aberta", "incerta"] : ["aberta"])
      .execute(),
  );
}

/** Reserva aberta há mais que isto não tem mais quem a espere (o CMSaaS corta em 8 minutos). */
export const ABERTA_ABANDONADA_MS = 15 * 60_000;
/** Numa queda de rede, a chamada ainda pode estar a caminho: `not_received` só libera depois. */
export const ESPERA_POR_CHEGADA_MS = 2 * 60_000;

export interface Conciliacao {
  consultadas: number;
  liquidadas: number;
  liberadas: number;
}

/**
 * Consulta pela chave tudo o que ficou sem desfecho e aplica a tabela do contrato: cobrada
 * liquida pelo cobrado, não cobrada libera, em andamento espera, incerta fica e pode ser
 * reenviada com a mesma chave. Sem resposta legível, nada muda.
 */
export async function conciliarReservasDeIa(
  db: Kysely<Database>,
  organizationId: string,
  consultar: ConsultaPorChave,
  agora: Date = new Date(),
): Promise<Conciliacao> {
  const pendentes = await withTenant(db, { organizationId }, (trx) =>
    trx
      .selectFrom("ai_budget_reservations")
      .select(["id", "operation_key", "status", "updated_at"])
      .where("status", "in", ["aberta", "incerta"])
      .where("quote_id", "is not", null)
      .orderBy("updated_at")
      .limit(200)
      .execute(),
  );
  const resultado: Conciliacao = { consultadas: 0, liquidadas: 0, liberadas: 0 };
  for (const p of pendentes) {
    const idade = agora.getTime() - new Date(p.updated_at).getTime();
    if (p.status === "aberta" && idade < ABERTA_ABANDONADA_MS) continue;
    const d = await consultar(p.operation_key);
    resultado.consultadas += 1;
    if (!d) continue;
    if (d.outcome === "charged") {
      if (await liquidarReservaDeIa(db, organizationId, p.id, d.chargedUsd, true))
        resultado.liquidadas += 1;
    } else if (
      d.outcome === "not_charged" ||
      (d.outcome === "not_received" && idade >= ESPERA_POR_CHEGADA_MS)
    ) {
      await mudarStatus(db, organizationId, p.id, "cancelada");
      resultado.liberadas += 1;
    } else if (d.outcome === "uncertain") {
      await withTenant(db, { organizationId }, (trx) =>
        trx
          .updateTable("ai_budget_reservations")
          .set({ status: "incerta", resend: true })
          .where("id", "=", p.id)
          .where("status", "in", ["aberta", "incerta"])
          .execute(),
      );
    }
  }
  return resultado;
}

/** O que o gateway chama antes de cada ida ao CMSaaS. Sem organização, nada sai. */
export function reservadorDeSaldoDeIa(
  db: Kysely<Database>,
  organizationId: string | null | undefined,
  contexto: ContextoDaOperacao = {},
) {
  const reservador = async (pedido: PedidoDeReserva): Promise<SaldoReservado | SaldoRecusado> => {
    if (!organizationId) return recusa("sem_organizacao");
    const tentar = () =>
      withTenant(db, { organizationId }, (trx) => reservar(trx, organizationId, pedido, contexto));
    let r = await tentar();
    // Antes de recusar por pendência ou saldo preso, concilia o que ficou sem desfecho.
    // A recusa por resposta perdida pode só aparecer depois dessa conciliação.
    if (
      pedido.consultar &&
      (r === "em_conciliacao" || r === "orcamento_excedido" || r === "limite_em_reais")
    ) {
      await conciliarReservasDeIa(db, organizationId, pedido.consultar);
      r = await tentar();
    }
    if (typeof r === "string") return recusa(r);
    const { id, chave, reenvio } = r;
    return {
      ...(reenvio ? { reenvio } : {}),
      ...(chave !== pedido.chave ? { chave } : {}),
      liquidar: async (custoUsd, perdida) => {
        await liquidarReservaDeIa(db, organizationId, id, custoUsd, perdida);
      },
      cancelar: () => mudarStatus(db, organizationId, id, "cancelada"),
      marcarIncerta: () => mudarStatus(db, organizationId, id, "incerta"),
    };
  };
  /** Recusas que não precisam de teto: nada é perguntado ao CMSaaS. */
  const conferir = async (): Promise<SaldoRecusado | null> => {
    if (!organizationId) return recusa("sem_organizacao");
    const org = await withTenant(db, { organizationId }, (trx) =>
      trx
        .selectFrom("organizations")
        .select("ai_enabled")
        .where("id", "=", organizationId)
        .executeTakeFirst(),
    );
    if (!org) return recusa("sem_organizacao");
    return org.ai_enabled ? null : recusa("ia_desativada");
  };
  return Object.assign(reservador, { conferir });
}
