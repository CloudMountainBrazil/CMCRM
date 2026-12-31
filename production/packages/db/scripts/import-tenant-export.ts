import "dotenv/config";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { Client } from "pg";
import { COLUNAS_CIFRADAS, cifrarTexto, fecharCampo } from "../src/message-crypto.js";

/**
 * Reimportação do arquivo gerado por `GET /privacy/export` (Fase 1 do doc 14 §2 item 5 — o
 * critério de aceite é "arquivo íntegro E REIMPORTÁVEL", e um export que ninguém consegue
 * carregar de volta não cumpre a segunda metade).
 *
 * É um script de OPERADOR, não uma rota da aplicação: restaurar um tenant inteiro exige
 * escrever em tabelas com RLS de outra organização e ligar as chaves estrangeiras na ordem
 * certa — poder que a role da aplicação não tem e não deve ter. Roda com
 * `MIGRATOR_DATABASE_URL` (dona dos objetos), igual às migrations.
 *
 * Uso:
 *   pnpm --filter db exec tsx scripts/import-tenant-export.ts <arquivo.json> [--database-url=…]
 *
 * O que ele garante, nesta ordem:
 *  1. O arquivo é do formato esperado e a versão é suportada.
 *  2. O checksum SHA-256 do bloco `data` bate com o do manifesto (arquivo íntegro).
 *  3. A organização ainda não existe no banco alvo (importar por cima seria fusão silenciosa).
 *  4. Tudo entra numa única transação — ou o tenant volta inteiro, ou não volta nada.
 */

const EXPORT_FORMAT = "cmcrm-tenant-export";
const SUPPORTED_VERSION = 1;

/**
 * Mesma ordem de `apps/api/src/modules/privacy/tenant-export.ts` — topológica por FK.
 *
 * ⚠ **Esta lista é uma cópia deliberada e tem de ficar em sincronia.** O checksum do arquivo é
 * calculado serializando o bloco `data` NA ORDEM desta lista; uma tabela nova só no lado do
 * exportador faz o importador serializar em ordem diferente e **recusar o arquivo por checksum**,
 * com a mensagem enganosa de "truncado ou corrompido em trânsito" — foi exatamente o que aconteceu
 * ao adicionar as tabelas da Fase 3 e o que o teste de roundtrip pegou. A duplicação existe porque
 * este script é um utilitário de operador em `packages/db`, que não importa de `apps/api`; o guarda
 * real é o teste `tenant-export-roundtrip.spec.ts`, que falha no instante em que as duas divergem.
 */
const TABLE_ORDER = [
  "organizations",
  "users",
  "teams",
  "permission_profiles",
  "companies",
  "people",
  "company_people",
  "pipelines",
  "stages",
  // 0174: cópia de `tenant-export.ts`; o catálogo entra antes de `opportunities`.
  "verticals",
  "subverticals",
  "opportunities",
  "opportunity_stage_history",
  "opportunity_win_dates",
  "leads",
  "sla_events",
  "activities",
  "tasks",
  "communications",
  "communication_messages",
  "communication_message_attachments",
  "documents",
  "document_chunks",
  "meetings",
  "products",
  "proposals",
  "proposal_items",
  "approvals",
  "approval_items",
  "ai_agent_settings",
  "ai_runs",
  "ai_knowledge_entries",
  "ai_memory_entries",
  "audit_log",
  "economic_groups",
  "economic_group_key_people",
  // 0218: foto de pessoa, empresa e grupo (todos acima).
  "record_photos",
  "calendar_events",
  "sales_targets",
  "report_definitions",
  "ai_saved_analyses",
  "copilot_conversations",
  "copilot_messages",
  "notifications",
  "data_retention_policies",
  "data_subject_requests",
  // Fase 3 do doc 14 — configuração de tenant (migrations 0041/0042/0043).
  "organization_holidays",
  "approval_tiers",
  "taxonomy_terms",
  "notification_templates",
  // Fase 4 do doc 14 — ver a nota acima: adicionar só no exportador quebra o checksum.
  // `enrichment_runs` antes de `company_enrichment_fields` (a segunda referencia a primeira).
  "enrichment_runs",
  "company_enrichment_fields",
  // Fase 5 do doc 14 — mesma nota: a série histórica de saúde do pipeline não é recalculável
  // depois do fato, então é exportada; adicionar só no exportador quebraria o checksum aqui.
  "pipeline_health_snapshots",
  // Fase 6 do doc 14 — cópia deliberada da lista de `tenant-export.ts`, na MESMA ordem: o
  // checksum é serializado por ela.
  "account_intelligence_snapshots",
  "account_health_snapshots",
  "account_visits",
  "user_ui_preferences",
  "daily_briefings",
  "today_digest_preferences",
  "ai_analysis_threads",
  "ai_analysis_turns",
  "ai_analysis_schedules",
  // Fase 7 do doc 14 (migration 0057) — cópia deliberada de `tenant-export.ts`, mesma ordem.
  // `ai_action_undo_log` fica de fora dos dois lados (trilha operacional, ver
  // `EXCLUDED_TABLES_REASON` em `tenant-export.ts`).
  "account_objections",
  // Doc 14 Fase 7 (migration 0058) — integração Read.ai, cópia deliberada de `tenant-export.ts`.
  "readai_meetings",
  // Doc 14 Fase 7 (migration 0061) — deduplicação assistida, cópia deliberada de
  // `tenant-export.ts`: `entity_merges.loser_snapshot` é a única cópia que sobra do registro
  // apagado pelo merge, por isso entra na exportação (ver rationale completo lá).
  "entity_merges",
  // Fase 0 do doc 20 (migration 0068) — trilha das decisões de promoção de autonomia, cópia
  // deliberada de `tenant-export.ts`, mesma ordem (o checksum é serializado por ela).
  "ai_autonomy_promotions",
  // F2 do doc 16 (migration 0074) — cópia deliberada da lista de `tenant-export.ts`; a ORDEM
  // entra no checksum, então estas duas entram no fim, na mesma ordem de lá.
  "presales_demands",
  "presales_demand_documents",
  // F3 do doc 16 (migration 0075) — cópia deliberada da lista de `tenant-export.ts`; a ordem
  // entra no checksum, então a ordem aqui é a de lá.
  "presales_demand_events",
  "presales_demand_project_state",
  // F4 do doc 16 (migration 0076) — cópia deliberada de `tenant-export.ts`, mesma ordem: a
  // proveniência da proposta e a trilha de valor. Acrescentá-las só no exportador faria o
  // importador serializar em outra ordem e RECUSAR o arquivo por checksum — foi exatamente o
  // que o teste de round-trip pegou nesta fase, que é o motivo de este aviso existir.
  "presales_proposal_provenance",
  "opportunity_value_trail",
  // F7 do doc 16 (migration 0078) — cópia deliberada da lista de `tenant-export.ts`, mesma
  // posição: o pedido de cancelamento com o líder direto que decidiu. Acrescentá-la só no
  // exportador faria o importador serializar em outra ordem e RECUSAR o arquivo por checksum.
  "presales_demand_cancellations",
  // F2 do programa CMCRM (migration 0079) — cópia deliberada de `tenant-export.ts`, mesma
  // posição final: o vínculo pessoa↔oportunidade da aba Stakeholders. Acrescentá-la só no
  // exportador faria o importador serializar em outra ordem e RECUSAR o arquivo por checksum.
  "opportunity_stakeholders",
  // F3 do programa CMCRM (migration 0080) — cópia deliberada de `tenant-export.ts`, mesma
  // posição final: os dois vínculos produto↔oportunidade/produto↔empresa da aba Produtos.
  // Acrescentá-las só no exportador faria o importador serializar em outra ordem e RECUSAR o
  // arquivo por checksum.
  "opportunity_products",
  "company_products",
  // F5 (migration 0081) — cópia deliberada de `tenant-export.ts`, mesma posição final e mesma
  // ordem (threads → messages → attachments). Acrescentá-las só no exportador faria o
  // importador serializar em outra ordem e RECUSAR o arquivo por checksum.
  "opportunity_message_threads",
  "opportunity_messages",
  "opportunity_message_attachments",
  // F3 do doc 17 (migration 0083) — cópia deliberada de `tenant-export.ts`, mesma posição final.
  // A política de senha é configuração da organização: restaurar um tenant sem ela o devolveria ao
  // padrão de fábrica, afrouxando em silêncio a regra que o cliente escolheu.
  "password_policies",
  // Ordem do dono, 23/09/2026 (migration 0086) — cópia deliberada de `tenant-export.ts`, mesma posição
  // final: a sugestão de enriquecimento de oportunidade por IA/BrasilAPI. Acrescentá-la só no
  // exportador faria o importador serializar em outra ordem e RECUSAR o arquivo por checksum.
  "opportunity_enrichment_suggestions",
  // U-CRMB-22 onda 1 (migrations 0110-0112) — cópia deliberada de `tenant-export.ts`, mesma
  // posição final e mesma ordem interna (definição → opção → valor).
  "custom_field_definitions",
  "custom_field_options",
  "custom_field_values",
  // D-AUTOMACOES (dono 09/11/2026, migrations 0113/0114) — cópia deliberada de
  // `tenant-export.ts`, mesma posição final e mesma ordem interna: `automation_runs.rule_id`
  // referencia `automation_rules`, que por isso entra primeiro. Faltavam as duas aqui
  // (achado da continuação da Fase 4, 10/11/2026, contrato f4-cmcrm-fix3) — qualquer export
  // com linha nelas era recusado na reimportação por "tabelas fora do contrato de exportação".
  "automation_rules",
  "automation_runs",
  // CRM-FINAL3 (migration 0153) — cópia deliberada de `tenant-export.ts`, mesma posição final:
  // o histórico do documento da proposta (metadados; depende de `presales_proposal_provenance`).
  "presales_proposal_document_history",
  // CMPEX F7 (migrations 0162/0163) — cópia deliberada de `tenant-export.ts`, mesma posição final:
  // vínculo com projetos do CMPEX e livro append-only de aditivos (dependem de `opportunities`).
  "opportunity_cmpex_projects",
  "opportunity_addendum_ledger",
  // Porte L1 (0188 a 0192), no fim e na mesma ordem do exportador: o certame antes de quem o usa.
  "bids",
  "bid_origins",
  "bid_lots",
  "bid_leads",
  "bid_doubts",
  "radar_profiles",
  "radar_tracks",
  "radar_pending",
  "radar_entries",
  "radar_versions",
  "radar_pdf_imports",
  "supplier_inbox",
  "supplier_events",
  "bid_merges",
  "bid_reminders",
  "bid_lot_values",
  "bid_forecasts",
  "supplier_isolated",
] as const;

/** Arquivo gerado antes do porte L1 não traz nenhuma destas: fica fora do checksum só nesse caso. */
const DESDE_O_CERTAME = TABLE_ORDER.indexOf("bids");

/**
 * Colunas que NÃO entram no `insert` da própria tabela e são religadas num segundo passo,
 * depois de todas as linhas de todas as tabelas existirem.
 *
 * `TABLE_ORDER` é topológica para a maioria das chaves estrangeiras, mas não pode ser para
 * todas — há ciclo real. Cada entrada abaixo é uma FK que aponta para uma tabela inserida
 * DEPOIS da dona da coluna, ou para a própria tabela. Todas são anuláveis, que é o que torna
 * o adiamento possível: a linha entra com o vínculo nulo e recebe o valor no fim.
 *
 * ⚠ Esta lista é derivável do banco — `select` nas FKs cruzado com as posições de
 * `TABLE_ORDER` — e é assim que ela deve ser conferida quando uma migration nova criar um
 * vínculo. Uma FK "para frente" que falte aqui não falha no teste de ida e volta a menos que o
 * tenant de teste tenha a coluna preenchida: as três últimas entradas só apareceram ao
 * restaurar um tenant REAL (grupo econômico ligado a empresa), com o importador já em produção.
 */
const DEFERRED_COLUMNS: Record<string, readonly string[]> = {
  /**
   * `users` é criada ANTES de `teams`/`permission_profiles` (migrations 0002/0003), mas aponta
   * para as duas — e para si mesma (`deactivated_by_user_id`, migration 0037).
   */
  users: ["team_id", "permission_profile_id", "deactivated_by_user_id", "removed_by_user_id"],
  /**
   * Ciclo genuíno, sem ordem topológica possível: `companies.economic_group_id` aponta para
   * `economic_groups` (posição 30 da ordem) e `economic_groups.controlling_company_id` aponta
   * de volta para `companies` (posição 4). Quebrar o ciclo aqui, no lado que vem primeiro, é o
   * que permite manter a ordem — e manter a ordem é obrigatório, porque é ela que serializa o
   * checksum.
   */
  companies: ["economic_group_id"],
  /** Hierarquia de contatos: uma pessoa pode reportar a outra da mesma exportação. */
  people: ["reports_to_person_id"],
  /** Meta desdobrada: `parent_target_id` aponta para outra linha da mesma tabela. */
  sales_targets: ["parent_target_id"],
  /** CMPEX F7 (0163): oportunidade de aditivo aponta para a venda de origem, da mesma tabela. */
  opportunities: ["origin_opportunity_id"],
  /** 0188: certame fundido em outro da mesma tabela. */
  bids: ["merged_into"],
  /** 0260: tarefa e arquivo apontam para a reunião, que vem depois deles na ordem. */
  documents: ["meeting_id"],
  tasks: ["meeting_id"],
};

/**
 * Mesmo marcador e mesma chave de `redactAutomationRuleRow`/`AUTOMATION_RULE_PAYLOAD_SENSITIVE_KEYS`
 * em `tenant-export.ts` — cópia deliberada, pelo mesmo motivo de `TABLE_ORDER` (este script não
 * importa de `apps/api`). `DataExportService` já troca `action_payload.secretEncrypted` por este
 * texto antes do arquivo saltar o perímetro; reimportar o texto como se fosse o ciphertext
 * deixaria a regra "ativa" com um segredo que nunca vai decifrar — pior que sem segredo, porque
 * não avisa ninguém. Não há precedente de coluna redigida sendo RELIGADA pelo importador (o único
 * caso hoje, `users.password_hash`, é EXCLUÍDO na exportação, não redigido — a chave nem chega
 * aqui): a decisão, na falta de precedente, é importar a regra sem o segredo e DESATIVADA
 * (`enabled = false`), para o cliente reconfigurar o webhook.
 *
 * Ressalva da revisão de segurança (F4, achado da revisão, "APROVADO COM RESSALVAS"): o
 * checksum verificado em `importarTenant` protege contra corrupção EM TRÂNSITO (arquivo
 * truncado, bit invertido na cópia) — nunca contra adulteração de quem já tem a credencial
 * de operador (`MIGRATOR_DATABASE_URL`), porque essa mesma pessoa consegue recalcular o
 * SHA-256 depois de editar o arquivo. Esta função detecta SÓ o marcador exato
 * (`AUTOMATION_RULE_EXPORT_REDACTED_MARKER`); se um operador adulterar o arquivo trocando o
 * marcador por outra string antes de reimportar, nada aqui recusa — a regra entra como veio,
 * com o valor de `secretEncrypted` que estiver no arquivo. O checksum nunca foi a defesa
 * contra esse ator; é o perímetro de quem chega a ter `MIGRATOR_DATABASE_URL`.
 */
const AUTOMATION_RULE_EXPORT_REDACTED_MARKER = "[redigido na exportação]";
const AUTOMATION_RULE_PAYLOAD_SECRET_KEY = "secretEncrypted";

function sanitizeAutomationRulePayload(payload: Record<string, unknown>): void {
  const actionPayload = payload.action_payload as Record<string, unknown> | null | undefined;
  if (!actionPayload) return;
  if (
    actionPayload[AUTOMATION_RULE_PAYLOAD_SECRET_KEY] !== AUTOMATION_RULE_EXPORT_REDACTED_MARKER
  ) {
    return;
  }
  const sanitized = { ...actionPayload };
  delete sanitized[AUTOMATION_RULE_PAYLOAD_SECRET_KEY];
  payload.action_payload = sanitized;
  payload.enabled = false;
}

function canonicalize(data: Record<string, Record<string, unknown>[]>): string {
  const ordered: Record<string, unknown[]> = {};
  const antigo = TABLE_ORDER.slice(DESDE_O_CERTAME).every((t) => !Object.hasOwn(data, t));
  for (const table of antigo ? TABLE_ORDER.slice(0, DESDE_O_CERTAME) : TABLE_ORDER) {
    // Arquivo gerado antes de o texto lido entrar na exportação (L6) não traz esta tabela.
    if (table === "document_chunks" && !Object.hasOwn(data, table)) continue;
    const rows = data[table] ?? [];
    ordered[table] = rows.map((row) => {
      const sorted: Record<string, unknown> = {};
      for (const key of Object.keys(row).sort()) sorted[key] = row[key];
      return sorted;
    });
  }
  return JSON.stringify(ordered);
}

/**
 * `pg` serializa `Date` e primitivos sozinho, mas objeto/array precisa de tratamento — e o
 * VALOR sozinho não diz qual: `["business.write"]` pode ser uma coluna `jsonb`
 * (`permission_profiles.capabilities`) ou `text[]` (`people.emails`), e cada uma exige uma
 * serialização diferente. Adivinhar por "é array de string?" produz `{"business.write"}` numa
 * coluna jsonb, que o Postgres recusa como JSON inválido (bug real, pego pelo teste de ida e
 * volta antes desta correção). A resposta certa vem do schema do banco DESTINO, lido uma vez
 * no começo.
 */
type ColumnTypes = Map<string, Map<string, string>>;

async function loadColumnTypes(client: Client): Promise<ColumnTypes> {
  const { rows } = await client.query<{
    table_name: string;
    column_name: string;
    data_type: string;
  }>(
    "select table_name, column_name, data_type from information_schema.columns where table_schema = 'public'",
  );
  const types: ColumnTypes = new Map();
  for (const row of rows) {
    const table = types.get(row.table_name) ?? new Map<string, string>();
    table.set(row.column_name, row.data_type);
    types.set(row.table_name, table);
  }
  return types;
}

function toParameter(value: unknown, dataType: string | undefined): unknown {
  if (value === null || value === undefined) return null;
  const isJson = dataType === "jsonb" || dataType === "json";
  if (isJson) return JSON.stringify(value);
  // `data_type = 'ARRAY'` é como o information_schema descreve `text[]` e afins — aí o driver
  // do `pg` sabe mapear o array nativo sozinho.
  if (dataType === "ARRAY") return value;
  if (Array.isArray(value)) return JSON.stringify(value);
  if (typeof value === "object" && !(value instanceof Date)) return JSON.stringify(value);
  return value;
}

async function main() {
  const filePath = process.argv[2];
  if (!filePath) {
    throw new Error(
      "uso: tsx scripts/import-tenant-export.ts <arquivo.json> [--database-url=postgres://…]",
    );
  }
  const urlArgument = process.argv.find((arg) => arg.startsWith("--database-url="));
  const connectionString = urlArgument
    ? urlArgument.slice("--database-url=".length)
    : process.env.MIGRATOR_DATABASE_URL;
  if (!connectionString)
    throw new Error("MIGRATOR_DATABASE_URL ausente (ou passe --database-url=)");

  const file = JSON.parse(readFileSync(filePath, "utf-8")) as {
    manifest: {
      format: string;
      version: number;
      organizationId: string;
      organizationName: string;
      totalRows: number;
      checksumSha256: string;
    };
    data: Record<string, Record<string, unknown>[]>;
  };

  if (file.manifest?.format !== EXPORT_FORMAT) {
    throw new Error(`formato inesperado: ${file.manifest?.format}`);
  }
  if (file.manifest.version !== SUPPORTED_VERSION) {
    throw new Error(
      `versão ${file.manifest.version} não suportada por este importador (suporta ${SUPPORTED_VERSION})`,
    );
  }

  const checksum = createHash("sha256").update(canonicalize(file.data)).digest("hex");
  if (checksum !== file.manifest.checksumSha256) {
    throw new Error(
      `checksum não confere — o arquivo foi truncado ou corrompido em trânsito (esperado ${file.manifest.checksumSha256}, calculado ${checksum})`,
    );
  }
  // O checksum é de INTEGRIDADE, não de autenticidade: é um SHA-256 simples, sem assinatura,
  // então quem edita o arquivo consegue recalculá-lo. Tratar o conteúdo como confiável seria
  // um erro — por isso o schema e o escopo do tenant são revalidados linha a linha abaixo,
  // e o arquivo de origem continua sendo responsabilidade do operador.
  console.log(
    `[import] arquivo íntegro (checksum confere): ${file.manifest.organizationName}, ${file.manifest.totalRows} linhas`,
  );

  const conhecidas = new Set<string>(TABLE_ORDER);
  const desconhecidas = Object.keys(file.data).filter((table) => !conhecidas.has(table));
  if (desconhecidas.length > 0) {
    throw new Error(
      `arquivo inválido: tabelas fora do contrato de exportação (${desconhecidas.join(", ")})`,
    );
  }

  const client = new Client({ connectionString });
  await client.connect();
  try {
    const existing = await client.query("select 1 from organizations where id = $1", [
      file.manifest.organizationId,
    ]);
    if (existing.rowCount && existing.rowCount > 0) {
      throw new Error(
        `organização ${file.manifest.organizationId} já existe no banco alvo — importe num banco onde ela não exista (este script nunca sobrescreve dado existente)`,
      );
    }

    const columnTypes = await loadColumnTypes(client);

    // Achado ALTO da revisão de segurança desta fase: os nomes de coluna vinham das CHAVES DO
    // JSON, não do schema — uma chave como `id") select …` reescrevia o INSERT, executando
    // como dono dos objetos (RLS irrelevante). Agora toda coluna precisa existir de verdade na
    // tabela de destino, e o identificador é escapado pelo driver.
    const assertKnownColumn = (table: string, column: string): string => {
      const known = columnTypes.get(table);
      if (!known?.has(column)) {
        throw new Error(
          `arquivo inválido: coluna '${column}' não existe em '${table}' no banco de destino`,
        );
      }
      return client.escapeIdentifier(column);
    };

    await client.query("begin");
    // As dúvidas de certame vêm prontas no arquivo: o gatilho da 0188 não as refaz na importação.
    await client.query("select set_config('app.certame_import', 'on', true)");
    let inserted = 0;
    for (const table of TABLE_ORDER) {
      const rows = file.data[table] ?? [];
      if (rows.length === 0) continue;

      for (const row of rows) {
        const payload = { ...row };
        // Importar não liga recebimento nem coleta na instalação de destino.
        if (table === "supplier_inbox" || table === "radar_profiles") payload.enabled = false;
        for (const column of DEFERRED_COLUMNS[table] ?? []) delete payload[column];
        if (table === "automation_rules") sanitizeAutomationRulePayload(payload);
        // CRM-Q3 (a): `pair_id` identifica o par DA INSTALAÇÃO de origem. Num banco de destino ele
        // não casaria com par nenhum e a demanda ficaria invisível; sem ele vira demanda legada.
        if (table === "presales_demands") delete payload.pair_id;
        // R11-03: o arquivo traz a conversa legível; com a chave desta instalação ela entra cifrada.
        const cifrada = COLUNAS_CIFRADAS.find((c) => c.table === table);
        const texto = cifrada ? payload[cifrada.column] : null;
        // Linha que já veio cifrada (não abria na origem) entra como está.
        if (
          cifrada &&
          typeof texto === "string" &&
          typeof payload.cifra_chave !== "string" &&
          process.env.MESSAGE_ENCRYPTION_KEYS
        ) {
          const { valor, chave } = cifrarTexto(
            String(payload.organization_id),
            cifrada.coluna,
            String(payload.id),
            texto,
          );
          payload[cifrada.column] = valor;
          payload.cifra_chave = chave;
        }
        if (
          table === "supplier_events" &&
          payload.proposal &&
          typeof payload.proposal === "object" &&
          process.env.MESSAGE_ENCRYPTION_KEYS
        ) {
          payload.proposal = fecharCampo(
            String(payload.organization_id),
            table,
            String(payload.id),
            payload.proposal as Record<string, unknown>,
          );
        }
        // Export anterior à migration 0122 não tem `data_scope`: sem a chave o default do banco
        // (`own`) restringiria todos os perfis, inclusive os 5 de sistema. Perfil antigo é legacy.
        if (table === "permission_profiles" && payload.data_scope === undefined) {
          payload.data_scope = "legacy";
        }
        // Segundo vetor do mesmo achado: a barreira "organização ainda não existe" só olhava o
        // MANIFESTO. As linhas carregam o próprio `organization_id`, e um arquivo adulterado
        // podia enxertar, por exemplo, um `users` com `role='org_admin'` dentro de uma
        // organização JÁ EXISTENTE no banco alvo. Toda linha agora precisa pertencer ao tenant
        // declarado no manifesto.
        const rowOrganizationId = payload.organization_id ?? payload.id;
        if (table !== "organizations" && payload.organization_id !== undefined) {
          if (payload.organization_id !== file.manifest.organizationId) {
            throw new Error(
              `arquivo inválido: linha de '${table}' pertence à organização ${String(payload.organization_id)}, diferente do manifesto (${file.manifest.organizationId})`,
            );
          }
        } else if (
          table === "organizations" &&
          rowOrganizationId !== file.manifest.organizationId
        ) {
          throw new Error(
            `arquivo inválido: a organização do arquivo (${String(rowOrganizationId)}) não é a do manifesto`,
          );
        }

        const columns = Object.keys(payload);
        const placeholders = columns.map((_, index) => `$${index + 1}`);
        const quotedColumns = columns.map((column) => assertKnownColumn(table, column)).join(", ");
        // Identificadores vêm do próprio schema exportado, e as tabelas de `TABLE_ORDER` são
        // uma constante do módulo; valores vão sempre como bind parameter.
        // eslint-disable-next-line sonarjs/sql-queries
        await client.query(
          `insert into ${table} (${quotedColumns}) values (${placeholders.join(", ")})`,
          columns.map((column) =>
            toParameter(payload[column], columnTypes.get(table)?.get(column)),
          ),
        );
        inserted += 1;
      }
      console.log(`[import] ${table}: ${rows.length} linha(s)`);
    }

    // Segundo passo: religa os vínculos adiados, agora que todas as linhas existem.
    for (const [table, deferred] of Object.entries(DEFERRED_COLUMNS)) {
      for (const row of file.data[table] ?? []) {
        const updates = deferred.filter((column) => row[column] != null);
        if (updates.length === 0) continue;
        const assignments = updates
          .map((column, index) => `${assertKnownColumn(table, column)} = $${index + 1}`)
          .join(", ");
        const idPlaceholder = `$${updates.length + 1}`;
        // Identificadores vêm de `assertKnownColumn` (schema do destino) e de `TABLE_ORDER`;
        // valores vão como bind parameter.
        // eslint-disable-next-line sonarjs/sql-queries
        await client.query(`update ${table} set ${assignments} where id = ${idPlaceholder}`, [
          ...updates.map((column) => toParameter(row[column], columnTypes.get(table)?.get(column))),
          row.id,
        ]);
      }
    }

    await client.query("commit");
    console.log(
      `[import] concluído: ${inserted} linha(s) restauradas em ${TABLE_ORDER.length} tabelas`,
    );
  } catch (error) {
    await client.query("rollback").catch(() => undefined);
    throw error;
  } finally {
    await client.end();
  }
}

main().catch((error: unknown) => {
  console.error(error);
  process.exit(1);
});
