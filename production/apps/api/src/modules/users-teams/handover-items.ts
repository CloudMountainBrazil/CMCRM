import { sql, type Transaction } from "kysely";
import type { Database } from "db";
import { empresaAcompanhaDono } from "../opportunities/company-follows-owner.js";

/**
 * Itens de repasse do desligamento por máquina (CMIaM `docs/03`, R06 e R09). UMA lista, lida por
 * R06 (mover), R09 (listar o que ficou) e R08 (`parked_item_count`): as três enxergam os mesmos
 * tipos porque nascem do mesmo registro.
 *
 * Cada tipo é uma coluna de RESPONSABILIDADE real (quem responde pelo item hoje). As demais chaves
 * para `users` são autoria ou histórico (`created_by_user_id`, ator de auditoria, agenda pessoal,
 * `presales_demands.sent_by_user_id`) e ficam fora, de propósito: reescrevê-las falsificaria o passado.
 *
 * Os oito primeiros são os de `UsersTeamsService.reassignPortfolio` (desligamento local, que NÃO
 * muda). Os cinco seguintes são os do desligamento por máquina:
 * - `crm_owner` é `presales_demand_project_state.owner_crm_user_id`, coluna `text` sem FK gravada
 *   com o `crm_user_id` que o CMPCP manda (`presales-inbound.service.ts`); compara-se como texto.
 * - `ai_schedule_owner` é `ai_analysis_schedules.created_by_user_id`: o agendamento passa a rodar em
 *   nome do destino. Sem destino, ou com destino sem `business.write` (a capacidade que o CMCRM
 *   exige para CRIAR agendamento), o item fica parado `target_invalid`, e o agendamento CONTINUA
 *   rodando em nome do desligado até o repasse (decisão do dono, 19/11/2026): o varredor de IA não
 *   olha `users.status` e não muda.
 */
export const HANDOVER_ITEM_TYPES = [
  "company_owner",
  "person_owner",
  "opportunity_owner",
  "opportunity_presales",
  "lead_owner",
  "task_assignee",
  "communication_assignee",
  "team_manager",
  "proposal_responsible",
  "economic_group_responsible",
  "presales_cancellation_approver",
  "crm_owner",
  "ai_schedule_owner",
] as const;
export type HandoverItemType = (typeof HANDOVER_ITEM_TYPES)[number];

export type ParkedReason =
  "no_target" | "target_invalid" | "item_not_transferable" | "transfer_error";

interface ItemDef {
  table: string;
  column: string;
  /** Predicado extra em SQL fixo (nunca de entrada externa). */
  extraWhere?: string;
  /** `updated_at` sem trigger de banco (só `teams`). */
  touchUpdatedAt?: boolean;
  /** O destino precisa de `business.write` para receber o item. */
  needsBusinessWrite?: boolean;
  /**
   * A coluna é `text` e guarda o `crm_user_id` que o CMPCP mandou: o `users.id` OU o id da conta no
   * CMIaM (`iam_account_link.external_id`). A conta é dona do item pelos DOIS (resolve na leitura, então
   * vale também para o que já estava gravado).
   */
  crmIdentity?: boolean;
}

const DEFS: Record<HandoverItemType, ItemDef> = {
  company_owner: { table: "companies", column: "owner_user_id" },
  person_owner: { table: "people", column: "owner_user_id" },
  opportunity_owner: { table: "opportunities", column: "owner_user_id" },
  opportunity_presales: { table: "opportunities", column: "presales_user_id" },
  lead_owner: { table: "leads", column: "owner_user_id" },
  task_assignee: { table: "tasks", column: "assignee_user_id" },
  communication_assignee: { table: "communications", column: "assignee_user_id" },
  team_manager: { table: "teams", column: "manager_user_id", touchUpdatedAt: true },
  proposal_responsible: { table: "proposals", column: "responsible_user_id" },
  economic_group_responsible: { table: "economic_groups", column: "responsible_user_id" },
  // Só o pedido que ainda aguarda decisão: o decidido é histórico e o aprovador fica registrado.
  presales_cancellation_approver: {
    table: "presales_demand_cancellations",
    column: "approver_user_id",
    extraWhere: "status = 'pendente'",
  },
  crm_owner: {
    table: "presales_demand_project_state",
    column: "owner_crm_user_id",
    crmIdentity: true,
  },
  ai_schedule_owner: {
    table: "ai_analysis_schedules",
    column: "created_by_user_id",
    needsBusinessWrite: true,
  },
};

type Trx = Transaction<Database>;

function whereOf(def: ItemDef, userId: string) {
  const base = def.crmIdentity
    ? sql`(${sql.ref(def.column)} = ${userId} or ${sql.ref(def.column)} in (
        select external_id::text from iam_account_link where local_user_id = ${userId}))`
    : sql`${sql.ref(def.column)} = ${userId}`;
  return def.extraWhere ? sql`${base} and ${sql.raw(def.extraWhere)}` : base;
}

/** Quantos itens de cada tipo continuam com a conta (só os tipos com pelo menos um). */
export async function countHandoverItems(
  trx: Trx,
  userId: string,
): Promise<Map<HandoverItemType, number>> {
  const out = new Map<HandoverItemType, number>();
  for (const type of HANDOVER_ITEM_TYPES) {
    const def = DEFS[type];
    const { rows } = await sql<{ n: string }>`
      select count(*)::text as n from ${sql.table(def.table)} where ${whereOf(def, userId)}`.execute(
      trx,
    );
    const n = Number(rows[0]?.n ?? 0);
    if (n > 0) out.set(type, n);
  }
  return out;
}

/**
 * Itens por tipo de cada conta de uma página (R20). Só contagem, com o MESMO critério de R06/R09 (`DEFS`).
 * Contas sem item não aparecem; dentro de cada conta, só os tipos com pelo menos um.
 */
export async function countHandoverItemsByTypeForUsers(
  trx: Trx,
  userIds: readonly string[],
): Promise<Map<string, Map<HandoverItemType, number>>> {
  const out = new Map<string, Map<HandoverItemType, number>>();
  if (userIds.length === 0) return out;
  // Sem `::text` na coluna: o cast impede o índice (organization_id, responsável) da 0137. Literal sem tipo
  // assume o tipo da coluna (uuid; `text` em `crm_owner`); os ids vêm de `users.id`.
  const ids = sql.join(userIds.map((id) => sql.lit(id)));
  for (const type of HANDOVER_ITEM_TYPES) {
    const def = DEFS[type];
    const extra = def.extraWhere ? sql` and ${sql.raw(def.extraWhere)}` : sql``;
    // Coluna de identidade do CMPCP: o texto pode ser o `users.id` ou o `external_id` da conta; a
    // contagem sai sempre no `users.id` (o que `userIds` traz).
    const { rows } = def.crmIdentity
      ? await sql<{ uid: string; n: string }>`
          select k.uid::text as uid, count(*)::text as n
          from ${sql.table(def.table)} t
          join (
            select id::text as chave, id as uid from users where id in (${ids})
            union
            select external_id::text, local_user_id from iam_account_link where local_user_id in (${ids})
          ) k on k.chave = t.${sql.ref(def.column)}
          where true${extra}
          group by 1`.execute(trx)
      : await sql<{ uid: string; n: string }>`
          select ${sql.ref(def.column)}::text as uid, count(*)::text as n
          from ${sql.table(def.table)}
          where ${sql.ref(def.column)} in (${ids})${extra}
          group by 1`.execute(trx);
    for (const r of rows) {
      const perType = out.get(r.uid) ?? new Map<HandoverItemType, number>();
      perType.set(type, Number(r.n));
      out.set(r.uid, perType);
    }
  }
  return out;
}

/** Total de itens parados por conta, para uma página de contas (R08). Contas sem item não aparecem. */
export async function countHandoverItemsForUsers(
  trx: Trx,
  userIds: readonly string[],
): Promise<Map<string, number>> {
  const totals = new Map<string, number>();
  for (const [uid, perType] of await countHandoverItemsByTypeForUsers(trx, userIds)) {
    totals.set(
      uid,
      [...perType.values()].reduce((sum, n) => sum + n, 0),
    );
  }
  return totals;
}

export interface HandoverItemRef {
  itemType: HandoverItemType;
  itemId: string;
}

/**
 * Uma página de itens da conta, em ordem fixa (tipo na ordem de `HANDOVER_ITEM_TYPES`, depois `id`).
 * `after` é o último item entregue; devolve até `limit` itens e `hasMore`. Só identificadores.
 */
export async function listHandoverItems(
  trx: Trx,
  userId: string,
  limit: number,
  after: HandoverItemRef | null,
): Promise<{ items: HandoverItemRef[]; hasMore: boolean }> {
  const items: HandoverItemRef[] = [];
  const startAt = after ? HANDOVER_ITEM_TYPES.indexOf(after.itemType) : 0;
  for (let i = Math.max(startAt, 0); i < HANDOVER_ITEM_TYPES.length; i++) {
    const type = HANDOVER_ITEM_TYPES[i]!;
    const def = DEFS[type];
    const afterId = after && after.itemType === type ? sql` and id::text > ${after.itemId}` : sql``;
    const { rows } = await sql<{ id: string }>`
      select id::text as id from ${sql.table(def.table)}
      where ${whereOf(def, userId)}${afterId}
      order by id::text limit ${limit + 1 - items.length}`.execute(trx);
    for (const r of rows) items.push({ itemType: type, itemId: r.id });
    if (items.length > limit) return { items: items.slice(0, limit), hasMore: true };
  }
  return { items, hasMore: false };
}

export type DestinationCheck = { ok: true } | { ok: false };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/**
 * Destino válido (doc 03, R06): conta ATIVA, do mesmo tenant (a leitura roda com RLS: usuário de
 * outra organização nem aparece), não terminal e diferente da conta desligada. Qualquer outra
 * condição é destino inválido, e o desligamento PROSSEGUE (nunca recusa por causa do destino).
 */
export async function checkHandoverDestination(
  trx: Trx,
  organizationId: string,
  fromUserId: string,
  toUserId: string,
): Promise<DestinationCheck> {
  if (!UUID.test(toUserId) || toUserId === fromUserId) return { ok: false };
  const dest = await trx
    .selectFrom("users")
    .select(["id", "status"])
    .where("id", "=", toUserId)
    .where("organization_id", "=", organizationId)
    .executeTakeFirst();
  return dest && dest.status === "ativo" ? { ok: true } : { ok: false };
}

async function destinationCanCreate(trx: Trx, toUserId: string): Promise<boolean> {
  const row = await trx
    .selectFrom("users")
    .leftJoin("permission_profiles", "permission_profiles.id", "users.permission_profile_id")
    .select(["users.role", "permission_profiles.capabilities as capabilities"])
    .where("users.id", "=", toUserId)
    .executeTakeFirst();
  if (!row) return false;
  if (row.role === "org_admin") return true;
  return Array.isArray(row.capabilities) && row.capabilities.includes("business.write");
}

export interface HandoverItemResult {
  itemType: HandoverItemType;
  outcome: "moved" | "parked";
  movedCount: number;
  parkedCount: number;
  parkedReason?: ParkedReason;
}

/**
 * Repassa cada tipo, com UM savepoint por tipo: um tipo que falha volta sozinho e fica
 * `transfer_error`, sem desfazer os demais nem o desligamento (o contrato quer `moved` e `parked`
 * por tipo; `reassignPortfolio` do desligamento local é tudo ou nada e continua assim).
 *
 * `toUserId` nulo = sem destino: nada se move e os tipos com item voltam `no_target`. Destino
 * inválido (`destinationValid=false`): idem, com `target_invalid`. Tipo cujo destino não tem a
 * capacidade de receber o item: `target_invalid` só nesse tipo. O motivo fica em
 * `iam_handover_parked` (uma linha por conta e tipo) e a linha some quando o tipo zera.
 */
export async function moveHandoverItems(
  trx: Trx,
  params: {
    organizationId: string;
    fromUserId: string;
    toUserId: string | null;
    destinationValid: boolean;
  },
): Promise<HandoverItemResult[]> {
  const { organizationId, fromUserId, toUserId, destinationValid } = params;
  const counts = await countHandoverItems(trx, fromUserId);
  const results: HandoverItemResult[] = [];
  const canCreate =
    toUserId && destinationValid ? await destinationCanCreate(trx, toUserId) : false;

  for (const type of HANDOVER_ITEM_TYPES) {
    const total = counts.get(type);
    if (!total) {
      await clearParked(trx, organizationId, fromUserId, type);
      continue;
    }
    const def = DEFS[type];
    let reason: ParkedReason | null = null;
    if (toUserId === null) reason = "no_target";
    else if (!destinationValid || (def.needsBusinessWrite && !canCreate)) reason = "target_invalid";

    if (reason === null && toUserId !== null) {
      const savepoint = sql.id(`sp_handover_${type}`);
      await sql`savepoint ${savepoint}`.execute(trx);
      try {
        const sets = def.touchUpdatedAt
          ? sql`${sql.ref(def.column)} = ${toUserId}, updated_at = now()`
          : sql`${sql.ref(def.column)} = ${toUserId}`;
        // CRM-VIDEO3: empresa sem responsável acompanha a oportunidade que muda de mãos.
        const empresas =
          type === "opportunity_owner"
            ? (
                await trx
                  .selectFrom("opportunities")
                  .select("company_id")
                  .distinct()
                  .where("owner_user_id", "=", fromUserId)
                  .execute()
              ).map((r) => r.company_id)
            : [];
        const moved = await sql`
          update ${sql.table(def.table)} set ${sets} where ${whereOf(def, fromUserId)}`.execute(
          trx,
        );
        await empresaAcompanhaDono(trx, empresas, toUserId);
        await sql`release savepoint ${savepoint}`.execute(trx);
        const movedCount = Number(moved.numAffectedRows ?? 0);
        results.push({ itemType: type, outcome: "moved", movedCount, parkedCount: 0 });
        await clearParked(trx, organizationId, fromUserId, type);
        continue;
      } catch {
        // Nunca a mensagem: erro de banco pode citar valores.
        await sql`rollback to savepoint ${savepoint}`.execute(trx);
        reason = "transfer_error";
      }
    }
    results.push({
      itemType: type,
      outcome: "parked",
      movedCount: 0,
      parkedCount: total,
      parkedReason: reason ?? "transfer_error",
    });
    await setParked(trx, organizationId, fromUserId, type, reason ?? "transfer_error");
  }
  return results;
}

async function setParked(
  trx: Trx,
  organizationId: string,
  userId: string,
  type: HandoverItemType,
  reason: ParkedReason,
): Promise<void> {
  await trx
    .insertInto("iam_handover_parked")
    .values({
      organization_id: organizationId,
      local_user_id: userId,
      item_type: type,
      parked_reason: reason,
    })
    .onConflict((oc) =>
      oc
        .columns(["organization_id", "local_user_id", "item_type"])
        .doUpdateSet({ parked_reason: reason, updated_at: new Date().toISOString() }),
    )
    .execute();
}

async function clearParked(
  trx: Trx,
  organizationId: string,
  userId: string,
  type: HandoverItemType,
): Promise<void> {
  await trx
    .deleteFrom("iam_handover_parked")
    .where("organization_id", "=", organizationId)
    .where("local_user_id", "=", userId)
    .where("item_type", "=", type)
    .execute();
}

/** Motivo gravado por tipo para a conta (R09). Tipo sem linha vale `no_target`. */
export async function parkedReasons(
  trx: Trx,
  organizationId: string,
  userId: string,
): Promise<Map<string, ParkedReason>> {
  const rows = await trx
    .selectFrom("iam_handover_parked")
    .select(["item_type", "parked_reason"])
    .where("organization_id", "=", organizationId)
    .where("local_user_id", "=", userId)
    .execute();
  return new Map(rows.map((r) => [r.item_type, r.parked_reason as ParkedReason]));
}
