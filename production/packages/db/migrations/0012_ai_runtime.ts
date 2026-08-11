import { sql, type Kysely } from "kysely";

/**
 * Fase 10 (doc 10 §3): módulos `ai-agents`/`ai-knowledge`/`ai-memory`/`ai-runs`, cada um dono
 * das próprias tabelas novas (doc 10 §2 item 3) + 3 alterações em tabelas de módulos mais
 * antigos, mesma disciplina já usada nas Fases 8/9 (`proposal_items.discount_approved`,
 * `organizations.discount_approval_threshold_percent`):
 *
 * 1. `organizations` ganha a configuração real de IA por organização (doc 01 §5.3/§11.3,
 *    "configurável por organização... restrições corporativas prevalecem"): liga/desliga IA
 *    (`ai_enabled`, produto funciona sem provedor — doc 00 §5 regra 9), orçamento mensal real
 *    (`ai_monthly_budget_usd`/`ai_current_month_usage_usd`/`ai_current_month_key`) e a
 *    credencial BYO (doc 01 §5.3, ADR 0005 §4 item 7 "BYO é a via primária") cifrada com a
 *    MESMA chave AES-256-GCM já usada por `integrations` (`INTEGRATIONS_TOKEN_ENCRYPTION_KEY`,
 *    nenhum env var novo). Nenhum número pronto em doc/ADR para o budget default — decisão
 *    desta fase (doc 10 §6): US$ 20,00/mês por organização, valor pequeno o suficiente para
 *    nunca ser confundido com uma trava de produção real, editável só pelo Administrador da
 *    Organização (mesmo padrão de `discount_approval_threshold_percent`).
 * 2. `leads` ganha `ai_suggestion_pending` (flag neutra, doc 10 prompt desta fase: "módulo
 *    antigo ganha só uma coluna/flag neutra própria... não importa nada de `ai-agents`") —
 *    permite ao lead mostrar um badge real "sugestão de IA pendente" sem `leads` importar
 *    `ai-agents` (nunca o contrário, mesma disciplina de dependência unidirecional).
 * 3. `approvals`/`approval_items` (Fase 9) ganham o suporte real à categoria 'ia', já prevista
 *    no enum de `category` desde a migration 0011 mas sem produtor real até agora:
 *    `approvals.related_lead_id` (novo alvo possível, além de proposta/oportunidade) e
 *    `approval_items.payload` (jsonb — a ação concreta proposta pelo agente, ex.
 *    `{"actionType":"create_task", ...}`), que o listener de `ai-agents` executa de verdade
 *    quando o item é decidido (decisão de arquitetura registrada no relatório desta fase:
 *    a execução do efeito NÃO fica dentro de `ApprovalsService` para a categoria 'ia' — via
 *    evento, para preservar a dependência unidirecional `ai-agents -> approvals`).
 *
 * Tabelas novas, cada uma dona de um módulo (doc 10 §3 Fase 10):
 * - `ai_agent_settings` (`ai-agents`): override real por organização do catálogo estático dos
 *   7 agentes (doc 01 §10.2) — habilitado/desabilitado e nível de autonomia (doc 01 §11.1),
 *   só quando a organização MUDA o baseline; ausência de linha = baseline do doc 01 §11.2.
 * - `ai_runs` (`ai-runs`): trace real de cada execução de agente (doc 01 §10.6 "run trace"),
 *   dono do dado consumido pela tela `/app/admin/ai/runs` — inclui uso de token/custo reais
 *   (nunca aceito do cliente, sempre calculado a partir da resposta real do provider).
 * - `ai_knowledge_entries` (`ai-knowledge`): base de conhecimento corporativo curado (doc 01
 *   §10.4 "bases de conhecimento", entrada real para grounding de agente).
 * - `ai_memory_entries` (`ai-memory`): memória versionada com fonte/evidência/validade (doc
 *   01 §8.7) — `scope_type` estende os 4 exemplos do doc ("corporativa"/"da empresa"/"da
 *   oportunidade"/"pessoal") com um 5º valor pragmático, `'lead'`, para o caso de uso real
 *   desta fase (agente que aprende sobre um LEAD, antes da conversão em oportunidade) — mesmo
 *   tipo de objeto que `'oportunidade'` já cobre depois da conversão, só mais cedo no ciclo
 *   (doc 01 §9), não um recorte fabricado sem necessidade real.
 *
 * RLS/GRANT: todas as 4 tabelas novas seguem o mesmo esqueleto (RLS FORCE + 4 policies +
 * GRANT completo) de toda tabela de negócio desde a migration 0002 (doc 10 §2 item 4) — são
 * tabelas NOVAS ganhando o primeiro INSERT/UPDATE real, então o GRANT nasce completo desde a
 * criação (sem o gap "GRANT copiado de tabela só-leitura" já visto/corrigido nas Fases 1/5).
 */
export async function up(db: Kysely<unknown>): Promise<void> {
  // --- organizations: configuração real de IA ------------------------------------------
  await db.schema
    .alterTable("organizations")
    .addColumn("ai_enabled", "boolean", (c) => c.notNull().defaultTo(true))
    .addColumn("ai_monthly_budget_usd", sql`numeric(10,2)`, (c) => c.notNull().defaultTo(20))
    .addColumn("ai_current_month_usage_usd", sql`numeric(10,2)`, (c) => c.notNull().defaultTo(0))
    .addColumn("ai_current_month_key", "text", (c) =>
      c.notNull().defaultTo(sql`to_char(now(), 'YYYY-MM')`),
    )
    .addColumn("ai_byo_provider", "text")
    .addColumn("ai_byo_api_key_ciphertext", "text")
    .addColumn("ai_byo_configured_at", "timestamptz")
    .execute();

  // --- leads: flag neutra ------------------------------------------------------------------
  await db.schema
    .alterTable("leads")
    .addColumn("ai_suggestion_pending", "boolean", (c) => c.notNull().defaultTo(false))
    .execute();

  // --- approvals/approval_items: suporte real à categoria 'ia' -----------------------------
  await db.schema
    .alterTable("approvals")
    .addColumn("related_lead_id", "uuid", (c) => c.references("leads.id").onDelete("cascade"))
    .execute();
  await db.schema
    .createIndex("approvals_org_lead_idx")
    .on("approvals")
    .columns(["organization_id", "related_lead_id"])
    .execute();
  // Achado da autorrevisão de segurança desta fase: sem este índice, cliques concorrentes em
  // "Analisar com IA" no mesmo lead criariam N aprovações 'ia' pendentes duplicadas (nenhuma
  // trava de aplicação — mesma disciplina real de `approvals_org_proposal_pending_unique_idx`,
  // Fase 9). Capturado no `runAiAgentActivity` como `23505` real, nunca 500 genérico.
  await db.schema
    .createIndex("approvals_org_lead_pending_ia_unique_idx")
    .on("approvals")
    .columns(["organization_id", "related_lead_id"])
    .unique()
    .where(sql.ref("status"), "=", "pendente")
    .where(sql.ref("category"), "=", "ia")
    .execute();

  await db.schema.alterTable("approval_items").addColumn("payload", "jsonb").execute();

  // --- ai_agent_settings ---------------------------------------------------------------------
  await db.schema
    .createTable("ai_agent_settings")
    .addColumn("id", "uuid", (c) => c.primaryKey().defaultTo(sql`gen_random_uuid()`))
    .addColumn("organization_id", "uuid", (c) =>
      c.notNull().references("organizations.id").onDelete("cascade"),
    )
    // catálogo estático (doc 01 §10.2): 'assistente-comercial' | 'comunicacao' | 'reunioes' |
    // 'inteligencia-oportunidade' | 'atendimento-inicial-whatsapp' | 'qualidade-crm' | 'gestor-comercial'.
    .addColumn("agent_key", "text", (c) => c.notNull())
    .addColumn("enabled", "boolean", (c) => c.notNull().defaultTo(true))
    // null = usa o baseline do doc 01 §11.2 mapeado no catálogo estático do backend.
    .addColumn("autonomy_level", "text")
    .addColumn("updated_by_user_id", "uuid", (c) => c.references("users.id").onDelete("set null"))
    .addColumn("created_at", "timestamptz", (c) => c.notNull().defaultTo(sql`now()`))
    .addColumn("updated_at", "timestamptz", (c) => c.notNull().defaultTo(sql`now()`))
    .addUniqueConstraint("ai_agent_settings_org_agent_unique", ["organization_id", "agent_key"])
    .execute();
  await sql`
    create trigger ai_agent_settings_set_updated_at
    before update on ai_agent_settings
    for each row execute function set_updated_at()
  `.execute(db);
  await sql`alter table ai_agent_settings enable row level security`.execute(db);
  await sql`alter table ai_agent_settings force row level security`.execute(db);
  await sql`create policy ai_agent_settings_select on ai_agent_settings for select using (organization_id = current_org_id())`.execute(
    db,
  );
  await sql`create policy ai_agent_settings_insert on ai_agent_settings for insert with check (organization_id = current_org_id())`.execute(
    db,
  );
  await sql`create policy ai_agent_settings_update on ai_agent_settings for update using (organization_id = current_org_id()) with check (organization_id = current_org_id())`.execute(
    db,
  );
  await sql`create policy ai_agent_settings_delete on ai_agent_settings for delete using (organization_id = current_org_id())`.execute(
    db,
  );
  await sql`grant select, insert, update, delete on ai_agent_settings to cmcrm_app`.execute(db);

  // --- ai_runs -------------------------------------------------------------------------------
  await db.schema
    .createTable("ai_runs")
    .addColumn("id", "uuid", (c) => c.primaryKey().defaultTo(sql`gen_random_uuid()`))
    .addColumn("organization_id", "uuid", (c) =>
      c.notNull().references("organizations.id").onDelete("cascade"),
    )
    .addColumn("agent_key", "text", (c) => c.notNull())
    // 'manual' | 'teste-admin' (disparo real pela tela de administração, dry-run)
    .addColumn("trigger_type", "text", (c) => c.notNull().defaultTo("manual"))
    .addColumn("mode", "text", (c) => c.notNull().defaultTo("real")) // 'real' | 'dry_run'
    .addColumn("target_type", "text") // 'lead' | 'opportunity' | 'company' | null
    .addColumn("target_id", "uuid")
    // 'em_execucao' | 'concluido' | 'aguardando_aprovacao' | 'aprovado' | 'rejeitado' | 'executado' | 'falha_execucao' | 'falha' | 'sem_provedor' | 'orcamento_excedido'
    .addColumn("status", "text", (c) => c.notNull().defaultTo("em_execucao"))
    .addColumn("input_snapshot", "jsonb")
    .addColumn("output", "jsonb")
    .addColumn("evidence", "text")
    .addColumn("confidence", sql`numeric(4,3)`)
    .addColumn("tokens_input", "integer")
    .addColumn("tokens_output", "integer")
    .addColumn("cost_usd", sql`numeric(10,6)`)
    .addColumn("related_approval_id", "uuid", (c) =>
      c.references("approvals.id").onDelete("set null"),
    )
    .addColumn("error_message", "text")
    .addColumn("created_by_user_id", "uuid", (c) => c.references("users.id").onDelete("set null"))
    .addColumn("started_at", "timestamptz", (c) => c.notNull().defaultTo(sql`now()`))
    .addColumn("finished_at", "timestamptz")
    .addColumn("created_at", "timestamptz", (c) => c.notNull().defaultTo(sql`now()`))
    .execute();
  await db.schema
    .createIndex("ai_runs_org_created_idx")
    .on("ai_runs")
    .columns(["organization_id", "created_at"])
    .execute();
  await db.schema
    .createIndex("ai_runs_org_agent_idx")
    .on("ai_runs")
    .columns(["organization_id", "agent_key"])
    .execute();
  await db.schema
    .createIndex("ai_runs_org_target_idx")
    .on("ai_runs")
    .columns(["organization_id", "target_type", "target_id"])
    .execute();
  await sql`alter table ai_runs enable row level security`.execute(db);
  await sql`alter table ai_runs force row level security`.execute(db);
  await sql`create policy ai_runs_select on ai_runs for select using (organization_id = current_org_id())`.execute(
    db,
  );
  await sql`create policy ai_runs_insert on ai_runs for insert with check (organization_id = current_org_id())`.execute(
    db,
  );
  await sql`create policy ai_runs_update on ai_runs for update using (organization_id = current_org_id()) with check (organization_id = current_org_id())`.execute(
    db,
  );
  await sql`create policy ai_runs_delete on ai_runs for delete using (organization_id = current_org_id())`.execute(
    db,
  );
  await sql`grant select, insert, update, delete on ai_runs to cmcrm_app`.execute(db);

  // --- ai_knowledge_entries -------------------------------------------------------------------
  await db.schema
    .createTable("ai_knowledge_entries")
    .addColumn("id", "uuid", (c) => c.primaryKey().defaultTo(sql`gen_random_uuid()`))
    .addColumn("organization_id", "uuid", (c) =>
      c.notNull().references("organizations.id").onDelete("cascade"),
    )
    .addColumn("title", "text", (c) => c.notNull())
    .addColumn("content", "text", (c) => c.notNull())
    .addColumn("tags", sql`text[]`, (c) => c.notNull().defaultTo(sql`'{}'::text[]`))
    .addColumn("source", "text")
    .addColumn("created_by_user_id", "uuid", (c) => c.references("users.id").onDelete("set null"))
    .addColumn("archived_at", "timestamptz")
    .addColumn("created_at", "timestamptz", (c) => c.notNull().defaultTo(sql`now()`))
    .addColumn("updated_at", "timestamptz", (c) => c.notNull().defaultTo(sql`now()`))
    .execute();
  await db.schema
    .createIndex("ai_knowledge_entries_org_idx")
    .on("ai_knowledge_entries")
    .columns(["organization_id", "created_at"])
    .execute();
  await sql`create index ai_knowledge_entries_title_trgm_idx on ai_knowledge_entries using gin (f_unaccent(title) gin_trgm_ops)`.execute(
    db,
  );
  await sql`
    create trigger ai_knowledge_entries_set_updated_at
    before update on ai_knowledge_entries
    for each row execute function set_updated_at()
  `.execute(db);
  await sql`alter table ai_knowledge_entries enable row level security`.execute(db);
  await sql`alter table ai_knowledge_entries force row level security`.execute(db);
  await sql`create policy ai_knowledge_entries_select on ai_knowledge_entries for select using (organization_id = current_org_id())`.execute(
    db,
  );
  await sql`create policy ai_knowledge_entries_insert on ai_knowledge_entries for insert with check (organization_id = current_org_id())`.execute(
    db,
  );
  await sql`create policy ai_knowledge_entries_update on ai_knowledge_entries for update using (organization_id = current_org_id()) with check (organization_id = current_org_id())`.execute(
    db,
  );
  await sql`create policy ai_knowledge_entries_delete on ai_knowledge_entries for delete using (organization_id = current_org_id())`.execute(
    db,
  );
  await sql`grant select, insert, update, delete on ai_knowledge_entries to cmcrm_app`.execute(db);

  // --- ai_memory_entries ------------------------------------------------------------------------
  await db.schema
    .createTable("ai_memory_entries")
    .addColumn("id", "uuid", (c) => c.primaryKey().defaultTo(sql`gen_random_uuid()`))
    .addColumn("organization_id", "uuid", (c) =>
      c.notNull().references("organizations.id").onDelete("cascade"),
    )
    // 'corporativa' | 'empresa' | 'oportunidade' | 'lead' | 'pessoal' (doc 01 §8.7 + extensão desta fase, ver nota acima).
    .addColumn("scope_type", "text", (c) => c.notNull())
    .addColumn("scope_id", "uuid") // null só para 'corporativa'
    .addColumn("content", "text", (c) => c.notNull())
    .addColumn("source", "text", (c) => c.notNull())
    .addColumn("evidence", "text")
    .addColumn("confidence", sql`numeric(4,3)`)
    .addColumn("valid_until", "timestamptz")
    .addColumn("version", "integer", (c) => c.notNull().defaultTo(1))
    .addColumn("superseded_by", "uuid")
    .addColumn("archived_at", "timestamptz")
    .addColumn("created_by_user_id", "uuid", (c) => c.references("users.id").onDelete("set null"))
    .addColumn("created_at", "timestamptz", (c) => c.notNull().defaultTo(sql`now()`))
    .execute();
  await db.schema
    .createIndex("ai_memory_entries_org_scope_idx")
    .on("ai_memory_entries")
    .columns(["organization_id", "scope_type", "scope_id"])
    .execute();
  await sql`alter table ai_memory_entries enable row level security`.execute(db);
  await sql`alter table ai_memory_entries force row level security`.execute(db);
  await sql`create policy ai_memory_entries_select on ai_memory_entries for select using (organization_id = current_org_id())`.execute(
    db,
  );
  await sql`create policy ai_memory_entries_insert on ai_memory_entries for insert with check (organization_id = current_org_id())`.execute(
    db,
  );
  await sql`create policy ai_memory_entries_update on ai_memory_entries for update using (organization_id = current_org_id()) with check (organization_id = current_org_id())`.execute(
    db,
  );
  await sql`create policy ai_memory_entries_delete on ai_memory_entries for delete using (organization_id = current_org_id())`.execute(
    db,
  );
  await sql`grant select, insert, update, delete on ai_memory_entries to cmcrm_app`.execute(db);
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await db.schema.dropTable("ai_memory_entries").execute();
  await db.schema.dropTable("ai_knowledge_entries").execute();
  await db.schema.dropTable("ai_runs").execute();
  await db.schema.dropTable("ai_agent_settings").execute();
  await db.schema.alterTable("approval_items").dropColumn("payload").execute();
  await db.schema.alterTable("approvals").dropColumn("related_lead_id").execute();
  await db.schema.alterTable("leads").dropColumn("ai_suggestion_pending").execute();
  await db.schema
    .alterTable("organizations")
    .dropColumn("ai_byo_configured_at")
    .dropColumn("ai_byo_api_key_ciphertext")
    .dropColumn("ai_byo_provider")
    .dropColumn("ai_current_month_key")
    .dropColumn("ai_current_month_usage_usd")
    .dropColumn("ai_monthly_budget_usd")
    .dropColumn("ai_enabled")
    .execute();
}
