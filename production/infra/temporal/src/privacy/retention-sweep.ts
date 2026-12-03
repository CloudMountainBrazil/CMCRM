import { randomUUID } from "node:crypto";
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
  /**
   * F7 do doc 16 (D35) — os documentos que tinham viajado ao PreSales e acabam de sair daqui.
   *
   * A varredura só os COLETA: quem chama a porta do outro lado é o WORKFLOW, numa activity
   * própria e com retentativa própria. A razão é a única desta espécie na frente inteira: quando
   * a cascata falha, o dado continua vivo do outro lado depois de o CRM já o ter apagado daqui —
   * é a única superfície em que desistir cedo produz inconsistência de CONFORMIDADE, e não de
   * tela. Uma chamada solta dentro da varredura teria a retentativa da varredura, que não serve:
   * reexecutar a varredura não reencontra estes ids, porque as linhas já foram apagadas.
   */
  presalesPurgeTargets: string[];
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
    presalesPurgeTargets: [],
  };
  /** Ids de `documents` que tinham viajado ao PreSales e acabam de ser apagados daqui (D35). */
  const expurgosPendentes: string[] = result.presalesPurgeTargets;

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
          : await purgeTenantData(db, storageRoot, organizationId, policy, result, expurgosPendentes);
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

  /*
   * F7 (D35): a cascata NÃO sai daqui.
   *
   * `presalesPurgeTargets` volta com os ids, e é o `retentionSweepWorkflow` que chama a porta do
   * PreSales — numa activity própria, com dez tentativas e espera crescente. Ver o comentário do
   * campo, logo acima: uma chamada solta aqui herdaria a retentativa da VARREDURA, que não serve,
   * porque reexecutá-la não reencontra estes ids — as linhas já foram apagadas.
   */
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
  /** F7 (D35): acumula os `documents.id` que tinham viajado ao PreSales e acabam de sair daqui. */
  expurgosPendentes: string[],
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

        /*
         * F7 do doc 16 (D35) — o EXPURGO EM CASCATA nasce aqui.
         *
         * Este é o único caminho do produto que de fato APAGA documento (medido em 28/08/2026:
         * não há `DELETE /documents` em lugar nenhum da API), e é por isso que ele é o produtor
         * do expurgo em cascata. Quando um documento que VIAJOU ao PreSales é apagado por
         * retenção, a cópia do outro lado tem de ir junto — senão apagar aqui é conformidade de
         * mentira: o mesmo arquivo continua vivo lá.
         *
         * A leitura acontece ANTES do delete, e tem de acontecer: `presales_demand_documents.
         * document_id` é `ON DELETE SET NULL` (decisão da 0074, para que apagar o documento não
         * apague o registro de que ele foi enviado), então depois do delete não haveria mais como
         * saber quais deles tinham ido para o pré-vendas.
         */
        const enviados = rows.length
          ? await trx
              .selectFrom("presales_demand_documents")
              .select(["document_id as documentId"])
              .where(
                "document_id",
                "in",
                rows.map((r) => r.id),
              )
              .execute()
          : [];
        const alvosDoExpurgo = [...new Set(enviados.map((e) => e.documentId).filter((id): id is string => Boolean(id)))];

        for (const row of rows) {
          await deleteStoredFile(storageRoot, organizationId, row.storageKey, result);
        }
        // `document_chunks` cai por ON DELETE CASCADE (migration 0008).
        const deleted = await trx
          .deleteFrom("documents")
          .where("created_at", "<", limit)
          .executeTakeFirst();

        if (alvosDoExpurgo.length > 0) {
          // Depois do delete local, e nunca antes: mandar o outro lado apagar uma cópia de algo
          // que continua vivo aqui inverteria a cascata. E o resultado é REGISTRADO no ledger
          // desta varredura, porque um expurgo que não alcançou o outro lado precisa aparecer.
          expurgosPendentes.push(...alvosDoExpurgo);
        }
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
/**
 * AUD11: tabelas em que a linha de `audit_log` É dado do titular (a conexão, a preferência, a conversa
 * ou o vínculo dele). Aqui `user_id`/`person_id` do titular em `changes.old`/`changes.new` APAGA a
 * linha. Em QUALQUER outra tabela (oportunidades, tarefas, atividades, metas, automações...) a
 * linha é trilha de um registro de negócio da organização: ela fica, e o id do titular vira um
 * pseudônimo de eliminação (ver `purgeSubjectAuditTrail`).
 *
 * - integration_calendar_connections / integration_custom_email_connections: conexão de agenda e de
 *   e-mail do próprio usuário (o `user_id` é o dono da credencial).
 * - today_digest_preferences / copilot_conversations: preferência e conversa pessoais do usuário.
 * - company_people / economic_group_key_people / opportunity_stakeholders / communications: o
 *   `person_id` é a própria pessoa (vínculo, stakeholder, interlocutor), dado do titular.
 */
export const AUDIT_TABLES_SUBJECT_OWNED = [
  "integration_calendar_connections",
  "integration_custom_email_connections",
  "today_digest_preferences",
  "copilot_conversations",
  "company_people",
  "economic_group_key_people",
  "opportunity_stakeholders",
  "communications",
] as const;

export async function purgeSubjectAuditTrail(params: {
  retentionDb: Kysely<Database>;
  organizationId: string;
  entityIds: string[];
  /**
   * SEC-2, achado 5 (eliminação R19): auditorias que NÃO têm o titular como `entity_id` mas o
   * citam em `changes` — R02 a R07 gravam `entity_id = account_link_id` com `local_user_id` e
   * `external_id`. Casam por `changes->>'local_user_id'` e `changes->>'external_id'`.
   */
  localUserIds?: string[];
  externalIds?: string[];
  /** Ações que ficam mesmo casando (a auditoria do próprio R19 prova a eliminação e só leva ids). */
  keepActions?: string[];
}): Promise<{ auditEntriesDeleted: number; auditEntriesAnonymized: number }> {
  const { retentionDb, organizationId, entityIds } = params;
  const localUserIds = params.localUserIds ?? [];
  const externalIds = params.externalIds ?? [];
  const keepActions = params.keepActions ?? [];
  const subjectIds = [...new Set([...entityIds, ...localUserIds])];
  if (entityIds.length + localUserIds.length + externalIds.length === 0) {
    return { auditEntriesDeleted: 0, auditEntriesAnonymized: 0 };
  }

  return withTenant(retentionDb, { organizationId }, async (trx) => {
    const deleted = await trx
      .deleteFrom("audit_log")
      .where((eb) =>
        eb.or([
          ...(entityIds.length > 0 ? [eb("entity_id", "in", entityIds)] : []),
          ...(localUserIds.length > 0
            ? [eb(sql<string>`changes->>'local_user_id'`, "in", localUserIds)]
            : []),
          ...(externalIds.length > 0
            ? [eb(sql<string>`changes->>'external_id'`, "in", externalIds)]
            : []),
          // AUD9/AUD11: só nas tabelas em que a linha é dado do titular (lista explícita acima).
          ...(subjectIds.length > 0
            ? [
                eb.and([
                  eb("entity_table", "in", [...AUDIT_TABLES_SUBJECT_OWNED]),
                  eb.or([
                    eb(sql<string>`changes->'old'->>'person_id'`, "in", subjectIds),
                    eb(sql<string>`changes->'new'->>'person_id'`, "in", subjectIds),
                    eb(sql<string>`changes->'old'->>'user_id'`, "in", subjectIds),
                    eb(sql<string>`changes->'new'->>'user_id'`, "in", subjectIds),
                  ]),
                ]),
              ]
            : []),
        ]),
      )
      .$if(keepActions.length > 0, (q) => q.where("action", "not in", keepActions))
      .executeTakeFirst();

    // AUD11: o que sobrou e ainda cita o titular (dono, responsável, criador, vendedor...) é trilha de
    // registro de negócio: a linha fica, o id do titular vira um pseudônimo de eliminação. Vale
    // para qualquer chave de primeiro nível de `old`/`new` (owner_user_id, assignee_user_id,
    // created_by_user_id, user_id, person_id...). O pseudônimo é um uuid novo por purga, sem
    // tabela de correspondência: não há como voltar ao titular.
    let anonymized = 0;
    if (subjectIds.length > 0) {
      const pseudonym = randomUUID();
      const ids = sql.join(subjectIds);
      const lado = (nome: "old" | "new") => {
        const l = sql.lit(nome);
        return sql`
        case when jsonb_typeof(changes->${l}) = 'object' then (
          select jsonb_object_agg(e.key,
            case when jsonb_typeof(e.value) = 'string' and (e.value #>> '{}') in (${ids})
                 then to_jsonb(${pseudonym}::text) else e.value end)
          from jsonb_each(changes->${l}) e
        ) else changes->${l} end`;
      };
      const temTitular = (nome: "old" | "new") => {
        const l = sql.lit(nome);
        return sql`exists (
        select 1 from jsonb_each(case when jsonb_typeof(changes->${l}) = 'object' then changes->${l} else '{}'::jsonb end) e
        where jsonb_typeof(e.value) = 'string' and (e.value #>> '{}') in (${ids}))`;
      };
      const res = await sql`
        update audit_log
        set changes = changes || jsonb_build_object('old', ${lado("old")}, 'new', ${lado("new")})
        where (${temTitular("old")} or ${temTitular("new")})
          ${keepActions.length > 0 ? sql`and action not in (${sql.join(keepActions)})` : sql``}
      `.execute(trx);
      anonymized = Number(res.numAffectedRows ?? 0);
    }
    return {
      auditEntriesDeleted: Number(deleted.numDeletedRows),
      auditEntriesAnonymized: anonymized,
    };
  });
}
