import { sql, type Kysely, type Transaction } from "kysely";
import {
  oportunidadesDiretas,
  RETENTION_DATA_TYPES,
  withScheduler,
  withTenant,
  type Database,
} from "db";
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
 * - `audit_log` NÃO entra em retenção: a trilha não se apaga (decisão do dono, 14/12/2026).
 * - Arquivo em storage sai DEPOIS do commit que apaga a linha. A chave fica em
 *   `retention_file_queue` na mesma transação: se o processo morrer no meio, a próxima varredura
 *   apaga o que sobrou.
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
  storageRoot: string;
  /** Limita a varredura a uma organização (execução manual pela Administração). */
  organizationId?: string;
  /**
   * Quem disparou, quando é execução manual. Sem isto, uma destruição irreversível de dados
   * ficava registrada no ledger como se fosse o agendador (achado da revisão de segurança desta fase). Ausente = varredura agendada.
   */
  actorUserId?: string;
}): Promise<RetentionSweepResult> {
  const { db, storageRoot } = params;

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
  // O que uma execução anterior deixou para trás, inclusive de política já desligada.
  const pendentes = await withScheduler(db, async (trx) => {
    let query = trx.selectFrom("retention_file_queue").select("organization_id").distinct();
    if (params.organizationId) query = query.where("organization_id", "=", params.organizationId);
    return query.execute();
  });
  // A falha numa organização não pode parar a fila nem a varredura das outras.
  for (const p of pendentes) {
    try {
      await apagarDaFila(db, storageRoot, p.organization_id, result);
    } catch (error) {
      result.errors.push(
        `${p.organization_id}/fila de arquivos: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
  }

  /** Ids de `documents` que tinham viajado ao PreSales e acabam de ser apagados daqui (D35). */
  const expurgosPendentes: string[] = result.presalesPurgeTargets;

  for (const [organizationId, orgPolicies] of byOrganization) {
    for (const policy of orgPolicies) {
      // Instalação existente (ou importação de tenant) pode trazer política salva para a trilha:
      // é ignorada, sem erro, para o resto da varredura seguir concluída.
      if (policy.dataType === "audit_log") continue;

      const definition = RETENTION_DATA_TYPES.find((t) => t.key === policy.dataType);
      if (!definition) {
        // Política órfã (tipo removido do catálogo numa versão futura) — nunca adivinhar o
        // que apagar a partir de uma chave desconhecida.
        result.errors.push(`${organizationId}: tipo de dado desconhecido '${policy.dataType}'`);
        continue;
      }

      try {
        const deleted = await purgeTenantData(db, organizationId, policy, expurgosPendentes);
        await apagarDaFila(db, storageRoot, organizationId, result);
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

async function purgeTenantData(
  db: Kysely<Database>,
  organizationId: string,
  policy: RetentionPolicyRow,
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
      case "opportunity_messages": {
        // A linha do anexo cai por cascata; o arquivo vai para a fila.
        const anexos = await trx
          .selectFrom("opportunity_message_attachments as a")
          .innerJoin("opportunity_messages as m", "m.id", "a.message_id")
          .select("a.storage_key as key")
          .where("m.created_at", "<", limit)
          .execute();
        await enfileirar(
          trx,
          organizationId,
          anexos.map((a) => a.key),
        );
        const deleted = await trx
          .deleteFrom("opportunity_messages")
          .where("created_at", "<", limit)
          .executeTakeFirst();
        // A prévia é da última mensagem: só fica velha quando a conversa esvazia.
        await sql`update opportunity_message_threads t
          set last_message_preview = null, cifra_chave = null, last_message_at = null,
              awaiting_comercial_response = false
          where not exists (select 1 from opportunity_messages m where m.thread_id = t.id)`.execute(
          trx,
        );
        return Number(deleted.numDeletedRows);
      }
      case "team_letters": {
        // O RLS só deixa apagar a conversa privada com a operação declarada (0240).
        await sql`select set_config('app.privacy_operation', 'on', true)`.execute(trx);
        const deleted = await trx
          .deleteFrom("team_letters")
          .where("sent_at", "<", limit)
          .executeTakeFirst();
        return Number(deleted.numDeletedRows);
      }
      case "meetings": {
        const rows = await trx
          .selectFrom("meetings")
          .select(["id", "recording_storage_key as recordingStorageKey"])
          .where("created_at", "<", limit)
          .execute();
        await enfileirar(
          trx,
          organizationId,
          rows.map((r) => r.recordingStorageKey).filter((k): k is string => Boolean(k)),
        );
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
        const alvosDoExpurgo = [
          ...new Set(enviados.map((e) => e.documentId).filter((id): id is string => Boolean(id))),
        ];

        // A fila do expurgo nasce na mesma transação que apaga: parar no meio não perde o alvo.
        if (alvosDoExpurgo.length > 0) {
          await trx
            .updateTable("presales_demand_documents")
            .set((eb) => ({ purge_pending_id: eb.ref("document_id") }))
            .where("document_id", "in", alvosDoExpurgo)
            .execute();
        }

        await enfileirar(
          trx,
          organizationId,
          rows.map((r) => r.storageKey),
        );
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
      case "radar_entries": {
        // Edital que virou lead é histórico comercial e fica. Versões e PDFs caem por cascata.
        const doEdital = sql`e.bid_id`;
        const editais = await sql`delete from radar_entries e where e.checked_at < ${limit}
            and not exists (select 1 from bid_leads l where l.bid_id = e.bid_id)
            and not exists (${oportunidadesDiretas(doEdital)})`.execute(trx);
        const fila = await sql`delete from radar_pending where created_at < ${limit}`.execute(trx);
        return Number(editais.numAffectedRows ?? 0) + Number(fila.numAffectedRows ?? 0);
      }
      case "supplier_events": {
        // Só o evento aprovado de situação ou prazo sustenta o estado do certame (lembretes.ts),
        // com ou sem lead. Os demais decididos saem, inclusive os rejeitados e os substituídos.
        // Fica também o registro mais novo que liga a licitação a uma oportunidade sem lead: sem ele,
        // o próximo convite abriria um lead ao lado dela.
        const eventos = await sql`delete from supplier_events e
            where e.state <> 'pending' and coalesce(e.decided_at, e.created_at) < ${limit}
              and not (e.state = 'approved'
                and e.proposal->>'kind' in ('suspensao', 'cancelamento', 'prazo', 'convite'))
              and e.id not in (
                select k.event_id from supplier_events b
                  cross join lateral (select z.event_id from
                    (${oportunidadesDiretas(sql`b.bid_id`, sql`b.proposal->>'lot'`)}) z limit 1) k
                 where b.id = e.id)`.execute(trx);
        // Do que fica, o texto da mensagem sai no mesmo prazo; o resto sustenta o certame.
        const semCorpo = await sql`update supplier_events
            set proposal = proposal - 'body' - 'bodyKey'
            where state <> 'pending' and coalesce(decided_at, created_at) < ${limit}
              and proposal->>'body' is not null`.execute(trx);
        const isoladas =
          await sql`delete from supplier_isolated where created_at < ${limit}`.execute(trx);
        return (
          Number(eventos.numAffectedRows ?? 0) +
          Number(semCorpo.numAffectedRows ?? 0) +
          Number(isoladas.numAffectedRows ?? 0)
        );
      }
      case "document_reviews": {
        // A revisão é privada do autor: o RLS só deixa apagar com a operação declarada (0294).
        await sql`select set_config('app.privacy_operation', 'on', true)`.execute(trx);
        const apagadas = await sql`delete from document_reviews where saved_at < ${limit}`.execute(
          trx,
        );
        return Number(apagadas.numAffectedRows ?? 0);
      }
      default:
        throw new Error(`tipo de dado sem implementação de expurgo: ${policy.dataType}`);
    }
  });
}

async function enfileirar(
  trx: Transaction<Database>,
  organizationId: string,
  chaves: string[],
): Promise<void> {
  for (const storage_key of chaves) {
    await trx
      .insertInto("retention_file_queue")
      .values({ organization_id: organizationId, storage_key })
      .onConflict((oc) => oc.doNothing())
      .execute();
  }
}

/** Apaga o que está na fila; só sai da fila o que saiu do armazenamento. */
async function apagarDaFila(
  db: Kysely<Database>,
  storageRoot: string,
  organizationId: string,
  result: RetentionSweepResult,
): Promise<void> {
  const fila = await withTenant(db, { organizationId }, (trx) =>
    trx.selectFrom("retention_file_queue").select("storage_key").execute(),
  );
  for (const { storage_key } of fila) {
    try {
      await deleteObject(storageRoot, organizationId, storage_key);
    } catch (error) {
      result.errors.push(
        `${organizationId}: falha ao apagar objeto ${storage_key}: ${error instanceof Error ? error.message : String(error)}`,
      );
      continue;
    }
    result.storageObjectsDeleted += 1;
    await withTenant(db, { organizationId }, (trx) =>
      trx.deleteFrom("retention_file_queue").where("storage_key", "=", storage_key).execute(),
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
 * Direito ao esquecimento sobre a trilha (achado ALTO da revisão da Fase 1 do doc 14): o gatilho
 * grava a linha INTEIRA, então nome, e-mail e telefone originais ficam em `audit_log`. A trilha
 * não se apaga (decisões do dono de 29/09 e 14/12/2026): `audit_log_subject_mask` (migration 0165)
 * OCULTA o dado pessoal e mantém quem, quando, qual ação e qual objeto.
 */
/**
 * AUD11: tabelas em que a linha de `audit_log` É dado do titular (a conexão, a preferência, a conversa
 * ou o vínculo dele). Aqui `user_id`/`person_id` do titular em `changes.old`/`changes.new` oculta o
 * conteúdo inteiro da linha. Em QUALQUER outra tabela (oportunidades, tarefas, atividades, metas, automações...) a
 * linha é trilha de um registro de negócio da organização: só saem o id do titular (vira
 * pseudônimo) e o valor que o cite.
 *
 * - integration_calendar_connections / integration_custom_email_connections: conexão de agenda e de
 *   e-mail do próprio usuário (o `user_id` é o dono da credencial).
 * - today_digest_preferences / copilot_conversations: preferência e conversa pessoais do usuário.
 * - company_people / economic_group_key_people / opportunity_stakeholders / communications: o
 *   `person_id` é a própria pessoa (vínculo, stakeholder, interlocutor), dado do titular.
 * - CRM-AUDIT48b (migration 0154): account_visits / daily_briefings / notifications / password_history /
 *   user_sessions / user_ui_preferences guardam o `user_id` do titular e só existem por causa dele
 *   (visita a conta, resumo, aviso, histórico de senha, sessão, preferência de tela).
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
  "account_visits",
  "daily_briefings",
  "notifications",
  "password_history",
  "user_sessions",
  "user_ui_preferences",
] as const;

/** Resultado da ocultação, com as contagens por tabela (sem o id do titular). */
export interface SubjectPurgeResult {
  /** Sempre 0: a trilha não se apaga. Fica no contrato do workflow e do pedido do titular. */
  auditEntriesDeleted: number;
  auditEntriesAnonymized: number;
  anonymizedByTable: Record<string, number>;
}

export const SUBJECT_PURGE_ACTION = "privacy.subject_purge";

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
  /** Ações que ficam intactas (a auditoria do próprio R19 prova a eliminação e só leva ids). */
  keepActions?: string[];
}): Promise<SubjectPurgeResult> {
  const { retentionDb, organizationId, entityIds } = params;
  const localUserIds = params.localUserIds ?? [];
  const externalIds = params.externalIds ?? [];
  const keepActions = [...(params.keepActions ?? []), SUBJECT_PURGE_ACTION];
  const subjectIds = [...new Set([...entityIds, ...localUserIds])];
  if (entityIds.length + localUserIds.length + externalIds.length === 0) {
    return { auditEntriesDeleted: 0, auditEntriesAnonymized: 0, anonymizedByTable: {} };
  }

  return withTenant(retentionDb, { organizationId }, async (trx) => {
    // A role de retenção não altera o ledger direto: só a função SECURITY DEFINER, presa ao tenant.
    // Ela mesma grava a linha `privacy.subject_purge` quando algo mudou (mesma transação).
    const res = await sql<{ entity_table: string }>`
      select audit_log_subject_mask(
        ${entityIds}::uuid[], ${localUserIds}::text[], ${externalIds}::text[],
        ${subjectIds}::text[], ${[...AUDIT_TABLES_SUBJECT_OWNED]}::text[], ${keepActions}::text[]
      ) as entity_table
    `.execute(trx);
    const anonymizedByTable: Record<string, number> = {};
    for (const r of res.rows) {
      anonymizedByTable[r.entity_table] = (anonymizedByTable[r.entity_table] ?? 0) + 1;
    }
    return { auditEntriesDeleted: 0, auditEntriesAnonymized: res.rows.length, anonymizedByTable };
  });
}
