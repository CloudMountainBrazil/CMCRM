import { sql, type Kysely, type Transaction } from "kysely";
import { RETENTION_DATA_TYPES, withScheduler, withTenant, type Database } from "db";
import { deleteObject } from "../storage/filesystem-storage.js";

/**
 * Varredura de retenção (Fase 1 do doc 14, LGPD — item que o §4.1 registrou como "zero
 * linhas no repositório"). Roda por organização, apagando o que passou do prazo que AQUELA
 * organização configurou e ligou. Política desligada = tipo intocado; é assim que uma
 * varredura global não destrói dado de quem nunca pediu retenção.
 *
 * Três disciplinas que o resto do repo já usa e que valem em dobro aqui:
 * - `withScheduler()` só para enumerar organizações e políticas (nunca para apagar);
 *   todo DELETE acontece dentro de `withTenant()`, com a RLS da própria organização ativa.
 * - `audit_log` tem role própria (`cmcrm_retention`, migration 0038) porque o ledger é
 *   imutável para `cmcrm_app` — o pool privilegiado só é aberto se houver política de
 *   auditoria ligada, e só apaga `audit_log`.
 * - Arquivo em storage sai ANTES da linha do banco. Se a ordem fosse inversa e o processo
 *   morresse no meio, o arquivo viraria órfão sem nenhuma referência que permitisse achá-lo.
 */
export interface RetentionSweepResult {
  organizationsScanned: number;
  deletedByType: Record<string, number>;
  storageObjectsDeleted: number;
  errors: string[];
}

interface RetentionPolicyRow {
  organizationId: string;
  dataType: string;
  retentionDays: number;
}

function cutoff(retentionDays: number): string {
  return new Date(Date.now() - retentionDays * 86_400_000).toISOString();
}

export async function runRetentionSweep(params: {
  db: Kysely<Database>;
  /** Pool da role `cmcrm_retention` — só existe para `audit_log`. */
  retentionDb: Kysely<Database>;
  storageRoot: string;
  /** Limita a varredura a uma organização (execução manual pela Administração). */
  organizationId?: string;
  /**
   * Quem disparou, quando é execução manual. Sem isto, uma destruição irreversível de dados
   * ficava registrada no ledger como se fosse o agendador — inclusive o expurgo do próprio
   * `audit_log` (achado da revisão de segurança desta fase). Ausente = varredura agendada.
   */
  actorUserId?: string;
}): Promise<RetentionSweepResult> {
  const { db, retentionDb, storageRoot } = params;

  const policies = await withScheduler(db, async (trx) => {
    let query = trx
      .selectFrom("data_retention_policies")
      .select([
        "organization_id as organizationId",
        "data_type as dataType",
        "retention_days as retentionDays",
      ])
      .where("enabled", "=", true);
    if (params.organizationId) {
      query = query.where("organization_id", "=", params.organizationId);
    }
    return query.execute();
  });

  const byOrganization = new Map<string, RetentionPolicyRow[]>();
  for (const policy of policies) {
    const list = byOrganization.get(policy.organizationId) ?? [];
    list.push(policy);
    byOrganization.set(policy.organizationId, list);
  }

  const result: RetentionSweepResult = {
    organizationsScanned: byOrganization.size,
    deletedByType: {},
    storageObjectsDeleted: 0,
    errors: [],
  };

  for (const [organizationId, orgPolicies] of byOrganization) {
    for (const policy of orgPolicies) {
      const definition = RETENTION_DATA_TYPES.find((t) => t.key === policy.dataType);
      if (!definition) {
        // Política órfã (tipo removido do catálogo numa versão futura) — nunca adivinhar o
        // que apagar a partir de uma chave desconhecida.
        result.errors.push(`${organizationId}: tipo de dado desconhecido '${policy.dataType}'`);
        continue;
      }

      try {
        const deleted = definition.privileged
          ? await purgePrivileged(retentionDb, organizationId, policy)
          : await purgeTenantData(db, storageRoot, organizationId, policy, result);
        if (deleted > 0) {
          result.deletedByType[policy.dataType] =
            (result.deletedByType[policy.dataType] ?? 0) + deleted;
          await recordPurgeInAudit(db, organizationId, policy, deleted, params.actorUserId);
        }
      } catch (error) {
        result.errors.push(
          `${organizationId}/${policy.dataType}: ${error instanceof Error ? error.message : String(error)}`,
        );
      }
    }
  }

  return result;
}

/** `audit_log` — única tabela que exige a role dedicada (ver migration 0038). */
async function purgePrivileged(
  retentionDb: Kysely<Database>,
  organizationId: string,
  policy: RetentionPolicyRow,
): Promise<number> {
  return withTenant(retentionDb, { organizationId }, async (trx) => {
    const deleted = await trx
      .deleteFrom("audit_log")
      .where("created_at", "<", sql<Date>`${cutoff(policy.retentionDays)}::timestamptz`)
      .executeTakeFirst();
    return Number(deleted.numDeletedRows);
  });
}

async function purgeTenantData(
  db: Kysely<Database>,
  storageRoot: string,
  organizationId: string,
  policy: RetentionPolicyRow,
  result: RetentionSweepResult,
): Promise<number> {
  const limit = sql<Date>`${cutoff(policy.retentionDays)}::timestamptz`;

  return withTenant(db, { organizationId }, async (trx) => {
    switch (policy.dataType) {
      case "communications": {
        // `communication_messages` e os anexos caem por ON DELETE CASCADE (migrations
        // 0007/0018) — nada a apagar à mão aqui.
        const deleted = await trx
          .deleteFrom("communications")
          .where("created_at", "<", limit)
          .executeTakeFirst();
        return Number(deleted.numDeletedRows);
      }
      case "meetings": {
        const rows = await trx
          .selectFrom("meetings")
          .select(["id", "recording_storage_key as recordingStorageKey"])
          .where("created_at", "<", limit)
          .execute();
        for (const row of rows) {
          if (row.recordingStorageKey) {
            await deleteStoredFile(storageRoot, organizationId, row.recordingStorageKey, result);
          }
        }
        const deleted = await trx
          .deleteFrom("meetings")
          .where("created_at", "<", limit)
          .executeTakeFirst();
        return Number(deleted.numDeletedRows);
      }
      case "documents": {
        const rows = await trx
          .selectFrom("documents")
          .select(["id", "storage_key as storageKey"])
          .where("created_at", "<", limit)
          .execute();
        for (const row of rows) {
          await deleteStoredFile(storageRoot, organizationId, row.storageKey, result);
        }
        // `document_chunks` cai por ON DELETE CASCADE (migration 0008).
        const deleted = await trx
          .deleteFrom("documents")
          .where("created_at", "<", limit)
          .executeTakeFirst();
        return Number(deleted.numDeletedRows);
      }
      case "calendar_events": {
        const deleted = await trx
          .deleteFrom("calendar_events")
          .where("created_at", "<", limit)
          .executeTakeFirst();
        return Number(deleted.numDeletedRows);
      }
      case "ai_runs": {
        const deleted = await trx
          .deleteFrom("ai_runs")
          .where("created_at", "<", limit)
          .executeTakeFirst();
        return Number(deleted.numDeletedRows);
      }
      case "copilot_conversations": {
        // `copilot_messages` cai por ON DELETE CASCADE (migration 0028).
        const deleted = await trx
          .deleteFrom("copilot_conversations")
          .where("created_at", "<", limit)
          .executeTakeFirst();
        return Number(deleted.numDeletedRows);
      }
      case "notifications": {
        const deleted = await trx
          .deleteFrom("notifications")
          .where("created_at", "<", limit)
          .executeTakeFirst();
        return Number(deleted.numDeletedRows);
      }
      // Fase 7 do doc 14 (migration 0057) — as duas tabelas novas seguem a mesma regra escrita
      // no topo do arquivo: sem case aqui, `findRetentionDataType` aceitaria a política mas a
      // varredura nunca apagaria nada de verdade.
      case "account_objections": {
        const deleted = await trx
          .deleteFrom("account_objections")
          .where("created_at", "<", limit)
          .executeTakeFirst();
        return Number(deleted.numDeletedRows);
      }
      case "ai_action_undo_log": {
        const deleted = await trx
          .deleteFrom("ai_action_undo_log")
          .where("created_at", "<", limit)
          .executeTakeFirst();
        return Number(deleted.numDeletedRows);
      }
      // Doc 14 Fase 7 (migration 0058) — integração Read.ai. Sem arquivo em storage (só
      // texto/jsonb), diferente de `meetings`: nenhum `deleteStoredFile` necessário aqui.
      case "readai_meetings": {
        const deleted = await trx
          .deleteFrom("readai_meetings")
          .where("created_at", "<", limit)
          .executeTakeFirst();
        return Number(deleted.numDeletedRows);
      }
      default:
        throw new Error(`tipo de dado sem implementação de expurgo: ${policy.dataType}`);
    }
  });
}

async function deleteStoredFile(
  storageRoot: string,
  organizationId: string,
  key: string,
  result: RetentionSweepResult,
): Promise<void> {
  try {
    await deleteObject(storageRoot, organizationId, key);
    result.storageObjectsDeleted += 1;
  } catch (error) {
    // Arquivo já ausente não impede apagar a linha — o objetivo (dado não existe mais) foi
    // atingido de qualquer forma. Fica registrado para o operador saber.
    result.errors.push(
      `${organizationId}: falha ao apagar objeto ${key}: ${error instanceof Error ? error.message : String(error)}`,
    );
  }
}

/**
 * O expurgo em si precisa aparecer na trilha — é o que prova, numa auditoria, que a política
 * foi executada (e o que o critério de aceite da fase exige explicitamente). Uma linha por
 * tipo e organização, com a contagem; o DELETE de cada tabela auditada também gera as linhas
 * do trigger, mas essas somem no ruído.
 */
async function recordPurgeInAudit(
  db: Kysely<Database>,
  organizationId: string,
  policy: RetentionPolicyRow,
  deletedCount: number,
  actorUserId?: string,
): Promise<void> {
  await withTenant(db, { organizationId, actorUserId }, async (trx: Transaction<Database>) => {
    await trx
      .insertInto("audit_log")
      .values({
        organization_id: organizationId,
        actor_user_id: actorUserId ?? null,
        action: "retention_purge",
        entity_table: policy.dataType,
        entity_id: organizationId,
        changes: JSON.stringify({
          old: null,
          new: {
            trigger: actorUserId ? "manual" : "agendado",
            dataType: policy.dataType,
            retentionDays: policy.retentionDays,
            deletedCount,
            cutoff: cutoff(policy.retentionDays),
          },
        }),
      })
      .execute();
  });
}

/**
 * Redação da trilha de auditoria de um titular atendido pelo direito ao esquecimento (achado
 * ALTO da revisão de segurança da Fase 1 do doc 14).
 *
 * O problema: `audit_log_capture()` (migration 0013) grava `to_jsonb(old)` — a linha INTEIRA.
 * Anonimizar uma pessoa dispara o trigger de `people` e escreve nome, e-mails e telefones
 * originais no ledger; apagar as comunicações dela escreve `contact_email`, `contact_phone` e
 * o preview da última mensagem. Como `audit_log` é imutável para `cmcrm_app` e sua retenção
 * nasce desligada, o dado "esquecido" sobrevivia indefinidamente — e ainda saía no arquivo de
 * exportação do tenant. O pedido era marcado como concluído sem que a remoção tivesse
 * acontecido de fato.
 *
 * A solução usa a mesma role dedicada da retenção (única com DELETE em `audit_log`) para
 * apagar as entradas daquelas entidades. Não é "editar o ledger": as entradas somem, e o que
 * prova a operação passa a ser `data_subject_requests` — que registra quem pediu, quem
 * executou, quando e o que foi afetado, sem guardar o dado pessoal em si.
 */
export async function purgeSubjectAuditTrail(params: {
  retentionDb: Kysely<Database>;
  organizationId: string;
  entityIds: string[];
}): Promise<{ auditEntriesDeleted: number }> {
  const { retentionDb, organizationId, entityIds } = params;
  if (entityIds.length === 0) return { auditEntriesDeleted: 0 };

  return withTenant(retentionDb, { organizationId }, async (trx) => {
    const deleted = await trx
      .deleteFrom("audit_log")
      .where("entity_id", "in", entityIds)
      .executeTakeFirst();
    return { auditEntriesDeleted: Number(deleted.numDeletedRows) };
  });
}
