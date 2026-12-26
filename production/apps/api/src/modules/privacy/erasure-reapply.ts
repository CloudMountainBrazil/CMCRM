import type { Kysely } from "kysely";
import { withTenant, type Database } from "db";
import { eraseUserAccount } from "../users-teams/erase-user.js";
import type { PrivacyService } from "./privacy.service.js";

/** Portas para fora do banco: o livro-razão (via worker) e a purga da trilha. Trocáveis em teste/DR. */
type ErasureKindName = "pessoa" | "lead" | "usuario";

export interface ReapplyPorts {
  readLedger(
    since: Date,
  ): Promise<Array<{ org: string; tipo: ErasureKindName; id: string; pedido: string | null }>>;
  purgeAudit(
    org: string,
    entityIds: string[],
    extra: { localUserIds?: string[]; externalIds?: string[] },
  ): Promise<unknown>;
  record(input: {
    organizationId: string;
    kind: ErasureKindName;
    subjectId: string;
    requestId: string | null;
    origin: "reaplicacao";
  }): Promise<unknown>;
}

/** As portas de produção: tudo pelo worker (Temporal), o único com acesso ao livro e à role de retenção. */
export function temporalPorts(temporal: {
  readErasureLedger: ReapplyPorts["readLedger"];
  purgeSubjectAudit: ReapplyPorts["purgeAudit"];
  recordErasure: ReapplyPorts["record"];
}): ReapplyPorts {
  return {
    readLedger: (since) => temporal.readErasureLedger(since),
    purgeAudit: (o, ids, extra) => temporal.purgeSubjectAudit(o, ids, extra),
    record: (i) => temporal.recordErasure(i),
  };
}

/**
 * AUD12, item 2 — reaplica, depois de um restore de dump, as eliminações registradas no livro-razão
 * FORA do banco (`packages/db/src/erasure-ledger.ts`) com data POSTERIOR ao dump.
 *
 * Por que funciona sem guardar dado pessoal no livro: o restore devolve a linha do titular com os
 * identificadores; a reaplicação lê o id do livro e roda o MESMO caminho da eliminação original
 * (anonimização + varredura do texto livre + purga da trilha), que lê os identificadores da linha
 * restaurada.
 *
 * Idempotente: titular já eliminado (pessoa/lead com `anonymized_at`, usuário `removido`) ou ausente
 * do dump é pulado e NADA é gravado; só o que de fato foi reaplicado entra no livro (origem
 * `reaplicacao`) e no relatório.
 */
export type ReapplyOutcome = "reaplicada" | "ja-eliminado" | "ausente";

export interface ReapplyItem {
  org: string;
  tipo: ErasureKindName;
  id: string;
  desfecho: ReapplyOutcome;
}

export async function reapplyErasures(
  deps: {
    db: Kysely<Database>;
    privacy: PrivacyService;
    ports: ReapplyPorts;
  },
  since: Date,
  opts: { dryRun?: boolean } = {},
): Promise<{ since: string; items: ReapplyItem[]; reapplied: number }> {
  const { db, privacy, ports } = deps;
  const entries = await ports.readLedger(since);
  const seen = new Set<string>();
  const items: ReapplyItem[] = [];

  for (const e of entries) {
    const key = `${e.org}|${e.tipo}|${e.id}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const ctx = { organizationId: e.org };
    let desfecho: ReapplyOutcome;
    let auditEntityIds: string[] = [];
    let userScope: { externalIds?: string[]; localUserIds?: string[] } = {};

    if (e.tipo === "pessoa" || e.tipo === "lead") {
      const table = e.tipo === "pessoa" ? "people" : "leads";
      const out = await withTenant(db, ctx, async (trx) => {
        const row = await trx
          .selectFrom(table)
          .select(["id", "anonymized_at"])
          .where("id", "=", e.id)
          .executeTakeFirst();
        if (!row) return { desfecho: "ausente" as const };
        if (row.anonymized_at) return { desfecho: "ja-eliminado" as const };
        if (opts.dryRun) return { desfecho: "reaplicada" as const };
        const r =
          e.tipo === "pessoa"
            ? await privacy.anonymizePerson(trx, e.id, { textosNaHora: true })
            : await privacy.anonymizeLead(trx, e.id, { textosNaHora: true });
        return { desfecho: "reaplicada" as const, ids: r.auditEntityIds ?? [] };
      });
      desfecho = out.desfecho;
      auditEntityIds = "ids" in out ? (out.ids ?? []) : [];
    } else {
      const out = await withTenant(db, ctx, async (trx) => {
        const row = await trx
          .selectFrom("users")
          .select(["id", "status"])
          .where("id", "=", e.id)
          .executeTakeFirst();
        if (!row) return { desfecho: "ausente" as const };
        if (row.status === "removido") return { desfecho: "ja-eliminado" as const };
        if (opts.dryRun) return { desfecho: "reaplicada" as const };
        const done = await eraseUserAccount(trx, {
          organizationId: e.org,
          userId: e.id,
          actorUserId: null,
          replacementManagerId: null,
          textosNaHora: true,
        });
        // sessões do dump podem estar vivas: a conta eliminada não entra mais.
        await trx
          .updateTable("user_sessions")
          .set({ revoked_at: new Date().toISOString(), revoked_reason: "eliminacao reaplicada" })
          .where("user_id", "=", e.id)
          .where("revoked_at", "is", null)
          .execute();
        return { desfecho: "reaplicada" as const, done };
      });
      desfecho = out.desfecho;
      if ("done" in out && out.done) {
        auditEntityIds = out.done.accountLinkId ? [e.id, out.done.accountLinkId] : [e.id];
        userScope = {
          localUserIds: [e.id],
          ...(out.done.externalId ? { externalIds: [out.done.externalId] } : {}),
        };
      }
    }

    if (desfecho === "reaplicada" && !opts.dryRun) {
      await ports.purgeAudit(e.org, auditEntityIds.length ? auditEntityIds : [e.id], userScope);
      await ports.record({
        organizationId: e.org,
        kind: e.tipo,
        subjectId: e.id,
        requestId: e.pedido,
        origin: "reaplicacao",
      });
    }
    items.push({ org: e.org, tipo: e.tipo, id: e.id, desfecho });
  }
  return {
    since: since.toISOString(),
    items,
    reapplied: items.filter((i) => i.desfecho === "reaplicada").length,
  };
}
