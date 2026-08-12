import { Kysely, sql } from "kysely";

/**
 * Fase 3 do plano de produção (doc 14 §2, escopo 5 — A8 e A9): **taxonomias com CRUD** e
 * **templates de notificação**. Duas coisas que hoje só existem como literal no código-fonte.
 *
 * --- Taxonomias (A8) -----------------------------------------------------------------------
 * Cinco listas que um administrador deveria manter e que hoje são `as const` em DTOs:
 * `LEAD_ORIGINS` (9 valores), `COMPANY_TYPES` (9), `TASK_PRIORITIES` (3), `PROPOSAL_STATUSES`
 * (3) e — o pior caso — **motivos de perda**, que não são lista nenhuma: `outcome_reason` é
 * texto livre, e `analytics.service.ts:332-335` agrega por string crua com fallback "Não
 * informado". Duas pessoas escrevendo "preço" e "Preço alto" produzem duas linhas distintas no
 * relatório de perda, e não há como consertar o dado depois nem como ranquear motivo de perda
 * de forma confiável.
 *
 * Modelo: uma tabela, discriminada por `kind`. Um `kind` novo é uma constante no catálogo da
 * API, não uma migration — mesma disciplina do catálogo de integrações desta fase.
 *
 * **Semeada com exatamente os valores de hoje, por organização.** Nenhum valor existente em
 * `companies.type`, `leads.origin`, `tasks.priority` ou `proposals.status` deixa de ser válido
 * ao rodar isto — é a condição para a validação poder passar a consultar o banco sem invalidar
 * dado gravado. `is_system = true` marca os termos semeados: eles podem ser **renomeados**
 * (`label`) e **desativados**, mas o `slug` é imutável e não podem ser excluídos, porque o slug
 * é o valor persistido nas colunas de negócio. Mesma disciplina que a Fase 1 aplicou aos 4
 * perfis de permissão de sistema.
 *
 * Motivos de perda nascem com uma lista **vazia** e `is_system = false`: não há valor histórico
 * legítimo a preservar (é texto livre), e inventar uma taxonomia de motivos de perda que o dono
 * do produto não escolheu seria fabricar decisão de negócio. Enquanto a lista estiver vazia, o
 * campo continua aceitando texto livre — quando o admin cadastrar o primeiro motivo, passa a
 * exigir um da lista. Isso está registrado no §4.3 desta fase.
 *
 * --- Templates de notificação (A9) ---------------------------------------------------------
 * Os títulos e corpos das notificações são strings em português cravadas no worker
 * (`infra/temporal/src/activities.ts:315`, `324`, `378`, `393-394`, `402-403`, `1697`). Uma
 * organização não consegue mudar uma palavra, e a instalação não consegue ser traduzida — o que
 * fica pior agora que `organizations.locale` existe (migration 0041).
 *
 * Modelo: template por `(organization_id, key, channel)`, com `subject`/`body` e placeholders
 * `{{nome}}` resolvidos na hora do disparo. **Reusa deliberadamente a mesma convenção de
 * placeholder do `email_signature_template`** (migration 0034), que já é resolvida no frontend
 * com `{{nome}}`/`{{cargo}}`/… — inventar uma segunda sintaxe de template no mesmo produto
 * seria dívida gratuita.
 *
 * A ausência de linha significa "usa o texto padrão do código", que continua existindo como
 * fallback. Isso é deliberado: uma instalação nova não precisa de 6 INSERTs para funcionar, e
 * um template novo adicionado numa versão futura do worker não fica sem texto em nenhuma
 * organização já existente.
 */

/**
 * `kind` → valores semeados. Espelha os `as const` dos DTOs de hoje, na mesma ordem (a ordem
 * vira `sort_order`, então a tela do admin nasce com a ordem que o produto já usava).
 */
const SEEDED_TAXONOMIES: Record<string, readonly string[]> = {
  lead_origin: [
    "whatsapp",
    "formulario",
    "email",
    "evento",
    "indicacao",
    "importacao",
    "api",
    "integracao",
    "manual",
  ],
  company_type: [
    "prospect",
    "cliente",
    "parceiro",
    "distribuidor",
    "integrador",
    "fornecedor",
    "concorrente",
    "orgao-publico",
    "inativa",
  ],
  task_priority: ["alta", "media", "baixa"],
  proposal_status: ["rascunho", "aceita", "recusada"],
};

/** Rótulo legível a partir do slug — o admin renomeia depois, isto é só o ponto de partida. */
const LABEL_OVERRIDES: Record<string, string> = {
  whatsapp: "WhatsApp",
  formulario: "Formulário",
  email: "E-mail",
  evento: "Evento",
  indicacao: "Indicação",
  importacao: "Importação",
  api: "API",
  integracao: "Integração",
  manual: "Manual",
  prospect: "Prospect",
  cliente: "Cliente",
  parceiro: "Parceiro",
  distribuidor: "Distribuidor",
  integrador: "Integrador",
  fornecedor: "Fornecedor",
  concorrente: "Concorrente",
  "orgao-publico": "Órgão público",
  inativa: "Inativa",
  alta: "Alta",
  media: "Média",
  baixa: "Baixa",
  rascunho: "Rascunho",
  aceita: "Aceita",
  recusada: "Recusada",
};

export async function up(db: Kysely<unknown>): Promise<void> {
  await db.schema
    .createTable("taxonomy_terms")
    .addColumn("id", "uuid", (c) => c.primaryKey().defaultTo(sql`gen_random_uuid()`))
    .addColumn("organization_id", "uuid", (c) =>
      c.notNull().references("organizations.id").onDelete("cascade"),
    )
    // 'lead_origin' | 'company_type' | 'task_priority' | 'proposal_status' | 'loss_reason'
    .addColumn("kind", "text", (c) => c.notNull())
    // Valor persistido nas colunas de negócio. Imutável para termos de sistema.
    .addColumn("slug", "text", (c) => c.notNull())
    .addColumn("label", "text", (c) => c.notNull())
    .addColumn("sort_order", "integer", (c) => c.notNull().defaultTo(0))
    // Desativar preserva o histórico (o dado antigo continua legível) e tira o termo das
    // listas de escolha. É o que substitui "excluir" para termo já usado.
    .addColumn("is_active", "boolean", (c) => c.notNull().defaultTo(true))
    // Semeado a partir do enum antigo: slug imutável, não excluível.
    .addColumn("is_system", "boolean", (c) => c.notNull().defaultTo(false))
    .addColumn("created_at", "timestamptz", (c) => c.notNull().defaultTo(sql`now()`))
    .addColumn("updated_at", "timestamptz", (c) => c.notNull().defaultTo(sql`now()`))
    .addUniqueConstraint("taxonomy_terms_org_kind_slug_key", ["organization_id", "kind", "slug"])
    .execute();

  await db.schema
    .createIndex("taxonomy_terms_org_kind_idx")
    .on("taxonomy_terms")
    .columns(["organization_id", "kind", "sort_order"])
    .execute();

  await sql`
    create trigger taxonomy_terms_set_updated_at
      before update on taxonomy_terms
      for each row execute function set_updated_at()
  `.execute(db);

  await sql`alter table taxonomy_terms enable row level security`.execute(db);
  await sql`alter table taxonomy_terms force row level security`.execute(db);
  await sql`create policy taxonomy_terms_select on taxonomy_terms for select using (organization_id = current_org_id())`.execute(
    db,
  );
  await sql`create policy taxonomy_terms_insert on taxonomy_terms for insert with check (organization_id = current_org_id())`.execute(
    db,
  );
  await sql`create policy taxonomy_terms_update on taxonomy_terms for update using (organization_id = current_org_id()) with check (organization_id = current_org_id())`.execute(
    db,
  );
  await sql`create policy taxonomy_terms_delete on taxonomy_terms for delete using (organization_id = current_org_id())`.execute(
    db,
  );
  await sql`grant select, insert, update, delete on taxonomy_terms to cmcrm_app`.execute(db);
  await sql`
    create trigger taxonomy_terms_audit
      after insert or update or delete on taxonomy_terms
      for each row execute function audit_log_capture()
  `.execute(db);

  for (const [kind, slugs] of Object.entries(SEEDED_TAXONOMIES)) {
    for (const [index, slug] of slugs.entries()) {
      await sql`
        insert into taxonomy_terms (organization_id, kind, slug, label, sort_order, is_system)
        select o.id, ${kind}, ${slug}, ${LABEL_OVERRIDES[slug] ?? slug}, ${index}, true
          from organizations o
      `.execute(db);
    }
  }

  // --- templates de notificação (A9) -------------------------------------------------------
  await db.schema
    .createTable("notification_templates")
    .addColumn("id", "uuid", (c) => c.primaryKey().defaultTo(sql`gen_random_uuid()`))
    .addColumn("organization_id", "uuid", (c) =>
      c.notNull().references("organizations.id").onDelete("cascade"),
    )
    // Chave estável do evento — o catálogo vive na API/worker, não aqui.
    // 'sla_alerta' | 'sla_reatribuicao' | 'fechamento_atrasado' | 'aprovacao_pendente' |
    // 'comunicacao_inbound' | 'integracao_sync'
    .addColumn("template_key", "text", (c) => c.notNull())
    // 'in_app' hoje (a tabela `notifications`). 'email' fica pronto para quando o disparo por
    // e-mail existir — a coluna evita ter que migrar a chave única depois.
    .addColumn("channel", "text", (c) => c.notNull().defaultTo("in_app"))
    .addColumn("subject", "text", (c) => c.notNull())
    .addColumn("body", "text")
    // Desligar o template volta ao texto padrão do código, sem apagar o texto customizado.
    .addColumn("is_active", "boolean", (c) => c.notNull().defaultTo(true))
    .addColumn("created_at", "timestamptz", (c) => c.notNull().defaultTo(sql`now()`))
    .addColumn("updated_at", "timestamptz", (c) => c.notNull().defaultTo(sql`now()`))
    .addUniqueConstraint("notification_templates_org_key_channel_key", [
      "organization_id",
      "template_key",
      "channel",
    ])
    .execute();

  await db.schema
    .createIndex("notification_templates_org_key_idx")
    .on("notification_templates")
    .columns(["organization_id", "template_key", "channel"])
    .execute();

  await sql`
    create trigger notification_templates_set_updated_at
      before update on notification_templates
      for each row execute function set_updated_at()
  `.execute(db);

  await sql`alter table notification_templates enable row level security`.execute(db);
  await sql`alter table notification_templates force row level security`.execute(db);
  await sql`create policy notification_templates_select on notification_templates for select using (organization_id = current_org_id())`.execute(
    db,
  );
  await sql`create policy notification_templates_insert on notification_templates for insert with check (organization_id = current_org_id())`.execute(
    db,
  );
  await sql`create policy notification_templates_update on notification_templates for update using (organization_id = current_org_id()) with check (organization_id = current_org_id())`.execute(
    db,
  );
  await sql`create policy notification_templates_delete on notification_templates for delete using (organization_id = current_org_id())`.execute(
    db,
  );
  await sql`grant select, insert, update, delete on notification_templates to cmcrm_app`.execute(
    db,
  );
  await sql`
    create trigger notification_templates_audit
      after insert or update or delete on notification_templates
      for each row execute function audit_log_capture()
  `.execute(db);

  // Nenhum template é semeado: ausência de linha = texto padrão do código (ver cabeçalho).
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await sql`drop trigger if exists notification_templates_audit on notification_templates`.execute(
    db,
  );
  await db.schema.dropTable("notification_templates").execute();
  await sql`drop trigger if exists taxonomy_terms_audit on taxonomy_terms`.execute(db);
  await db.schema.dropTable("taxonomy_terms").execute();
}
