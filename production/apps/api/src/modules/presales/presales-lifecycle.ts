import { randomUUID } from "node:crypto";
import type { Kysely, Transaction } from "kysely";
import type { Database, TenantContext } from "db";
import { withTenant } from "db";

/**
 * F7 de `fleet-manager:docs/cdc/16-integracao-cmcrm-presales.md` (ADR 0014 §2.9) — o ciclo de
 * vida do lado do CRM: quem pode cancelar, quem aprova, e o que viaja quando a oportunidade muda.
 *
 * Arquivo próprio, e não mais um método em `presales.service.ts`: a regra de ALÇADA da D18 é a
 * única coisa nesta frente que decide se uma pessoa pode desfazer o trabalho de outra, e uma
 * regra dessas perdida no meio de 700 linhas de montagem de envelope não é revisável.
 */

/** Quem, nesta organização, aprova o cancelamento pedido por `solicitanteId` (D18). */
export interface LiderDireto {
  userId: string | null;
  /** De que régua ele saiu — e a tela diz isso em voz alta. */
  kind: "team_manager" | "org_admin";
  name: string | null;
}

/**
 * O líder direto: o gerente da equipe e, não havendo equipe, o administrador da organização.
 *
 * Os casos (só conta quem está ativo):
 *
 * 1. a pessoa está numa equipe com gerente → o gerente;
 * 2. a pessoa não está em equipe nenhuma (ou a equipe não tem gerente) → o administrador, que é o
 *    que a D18 diz com todas as letras;
 * 3. **a pessoa É a gerente da própria equipe** → o administrador, e não ela mesma. Ninguém
 *    aprova o próprio pedido; devolver o solicitante como aprovador transformaria a "aprovação do
 *    líder direto" num clique a mais para quem já podia tudo. É a mesma decisão que o PreSales
 *    tomou na devolução — "o gerente que devolve uma demanda não pede aprovação a si mesmo";
 * 4. **não há mais ninguém habilitado** e quem pede é administrador → ele mesmo decide, e o
 *    registro mostra que quem pediu e quem decidiu são a mesma pessoa (regra da casa, LOTE12).
 *
 * Havendo mais de um administrador, o do `is_master_email` vence (a coluna existe desde a 0064
 * exatamente para nomear quem responde pela instalação); sem ele, o mais antigo — determinístico,
 * para que duas chamadas seguidas não resolvam aprovadores diferentes.
 */
export async function resolverLiderDireto(
  trx: Transaction<Database>,
  solicitanteId: string,
): Promise<LiderDireto> {
  const solicitante = await trx
    .selectFrom("users")
    .select(["id", "team_id as teamId"])
    .where("id", "=", solicitanteId)
    .executeTakeFirst();

  if (solicitante?.teamId) {
    const equipe = await trx
      .selectFrom("teams")
      .leftJoin("users", "users.id", "teams.manager_user_id")
      .select([
        "teams.manager_user_id as managerId",
        "users.name as managerName",
        "users.status as managerStatus",
      ])
      .where("teams.id", "=", solicitante.teamId)
      .executeTakeFirst();
    if (
      equipe?.managerId &&
      equipe.managerId !== solicitanteId &&
      equipe.managerStatus === "ativo"
    ) {
      return { userId: equipe.managerId, kind: "team_manager", name: equipe.managerName ?? null };
    }
  }

  const admin = await trx
    .selectFrom("users")
    .select(["id", "name", "is_master_email as isMaster"])
    .where("role", "=", "org_admin")
    .where("status", "=", "ativo")
    .where("id", "!=", solicitanteId)
    .orderBy("is_master_email", "desc")
    .orderBy("created_at", "asc")
    .executeTakeFirst();

  if (admin) return { userId: admin.id, kind: "org_admin", name: admin.name ?? null };

  const proprio = await trx
    .selectFrom("users")
    .select(["id", "name"])
    .where("id", "=", solicitanteId)
    .where("role", "=", "org_admin")
    .where("status", "=", "ativo")
    .executeTakeFirst();
  return { userId: proprio?.id ?? null, kind: "org_admin", name: proprio?.name ?? null };
}

/**
 * O retrato da oportunidade, nos nomes do contrato, para o `PATCH` pós-envio (D27).
 *
 * É o MESMO shape que o envelope da criação leva em `opportunity`, e de propósito: o outro lado
 * calcula o antes e o depois campo a campo, e um retrato com forma diferente produziria
 * "diferença" em campos que ninguém mexeu.
 *
 * `margin_percent` não sai daqui: o CRM não guarda margem na oportunidade. Ela vem do envelope de
 * cada demanda, por `comMargemDoEnvio`.
 */
export function retratoDaOportunidade(o: {
  id: string;
  name: string;
  dealType: string | null;
  stageName: string | null;
  value: unknown;
  currency: string | null;
  probability: number | null;
  expectedCloseDate: unknown;
  risks: unknown;
  origin: string | null;
}): Record<string, unknown> {
  return {
    crm_opportunity_id: o.id,
    name: o.name,
    ...(o.dealType ? { deal_type: o.dealType } : {}),
    ...(o.stageName ? { stage: o.stageName } : {}),
    ...(o.value == null ? {} : { value: Number(o.value) }),
    currency: o.currency ?? "BRL",
    ...(o.probability == null ? {} : { probability: o.probability }),
    ...(o.expectedCloseDate
      ? { expected_close_date: new Date(o.expectedCloseDate as string).toISOString().slice(0, 10) }
      : {}),
    ...(Array.isArray(o.risks) ? { risks: o.risks as string[] } : {}),
    ...(o.origin ? { origin: o.origin } : {}),
  };
}

/**
 * As demandas desta oportunidade que ainda podem receber uma atualização.
 *
 * `entregue` porque não se atualiza o que nunca chegou; `remote_status` não terminal porque o
 * outro lado responde 409 `demand_closed` a uma demanda encerrada — e mandar para receber 409 é
 * gastar uma chamada de rede para descobrir o que já se sabia.
 *
 * A demanda ESPELHO (F6) fica de fora pelo primeiro filtro: `delivery_status = 'espelho'`, porque
 * nada foi entregue daqui.
 */
export async function demandasAtualizaveis(
  db: Kysely<Database>,
  tenantContext: TenantContext,
  opportunityId: string,
): Promise<
  Array<{
    id: string;
    demandRef: string;
    margemDoEnvio: number | null;
    envelope: unknown;
    sentAt: Date;
  }>
> {
  const linhas = await withTenant(db, tenantContext, async (trx) =>
    trx
      .selectFrom("presales_demands")
      .select(["id", "demand_ref as demandRef", "envelope", "sent_at as sentAt"])
      .where("opportunity_id", "=", opportunityId)
      .where("delivery_status", "=", "entregue")
      .where((eb) =>
        eb.or([
          eb("remote_status", "is", null),
          eb("remote_status", "not in", ["returned", "cancelled", "completed"]),
        ]),
      )
      .execute(),
  );
  return linhas.map((demanda) => ({
    ...demanda,
    sentAt: demanda.sentAt as unknown as Date,
    margemDoEnvio: margemDoEnvelope(demanda.envelope),
  }));
}

function oportunidadeDoEnvelope(envelope: unknown): Record<string, unknown> {
  const corpo = (typeof envelope === "string" ? JSON.parse(envelope) : envelope) as {
    opportunity?: Record<string, unknown>;
  } | null;
  return corpo?.opportunity ?? {};
}

function margemDoEnvelope(envelope: unknown): number | null {
  const margem = oportunidadeDoEnvelope(envelope).margin_percent;
  return typeof margem === "number" ? margem : null;
}

/** Os campos que o contrato R2-03 deixa limpar e que o CRM tem. Margem não é coluna do CRM. */
const LIMPAVEIS = ["value", "probability", "expected_close_date", "risks", "origin"] as const;

/**
 * R2-03: limpeza é o campo hoje vazio que já teve valor nesta demanda — no envio, ou depois dele
 * segundo a trilha. Campo nunca preenchido não vira limpeza.
 */
export async function camposLimpos(
  trx: Transaction<Database>,
  opportunityId: string,
  atual: Record<string, unknown>,
  envio: { envelope: unknown; sentAt: Date },
): Promise<string[]> {
  const vazios = LIMPAVEIS.filter((campo) => atual[campo] === undefined);
  if (vazios.length === 0) return [];
  const trilha = await trx
    .selectFrom("audit_log")
    .select("changes")
    .where("entity_table", "=", "opportunities")
    .where("entity_id", "=", opportunityId)
    .where("action", "=", "update")
    .where("created_at", ">", envio.sentAt)
    .execute();
  const anteriores = [
    oportunidadeDoEnvelope(envio.envelope),
    ...trilha.map((t) => (t.changes as { old?: Record<string, unknown> } | null)?.old ?? {}),
  ];
  return vazios.filter((campo) => anteriores.some((a) => a[campo] != null && a[campo] !== ""));
}

/**
 * R2-03: o CMPCP em uso grava nulo no que não vem no retrato. A margem informada no envio daquela
 * demanda volta em toda atualização; sem margem informada, segue ausente (nunca zero).
 */
export function comMargemDoEnvio<T extends { opportunity: Record<string, unknown> }>(
  corpo: T,
  margem: number | null,
): T {
  if (margem === null) return corpo;
  return { ...corpo, opportunity: { ...corpo.opportunity, margin_percent: margem } };
}

/** Chave de idempotência de uma atualização: estável por (demanda, instante do fato). */
export function chaveDaAtualizacao(demandId: string, quando: Date): string {
  return `upd-${demandId}-${quando.getTime()}`;
}

export function novoIdDePedido(): string {
  return randomUUID();
}
