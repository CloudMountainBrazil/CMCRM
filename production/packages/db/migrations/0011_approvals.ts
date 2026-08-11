import { sql, type Kysely } from "kysely";

/**
 * Fase 9 (doc 10 §3): módulo `approvals`, dono de `approvals`/`approval_items` (doc 10 §2
 * item 3). Escopo real desta fase (achado registrado, não fabricado): o protótipo desenhava
 * um conceito amplo de aprovação (diff de campo sugerido por agente, rascunho de e-mail,
 * merge de duplicatas — `ApprovalCategory` 'dados'/'comunicacao'/'ia`, todas dependentes do
 * `ai-agents` da Fase 10, que ainda não existe em produção); esta fase entrega só a categoria
 * 'comerciais' com dado real — desconto de item de proposta acima do limite da organização —
 * mesma disciplina de "não fabricar recorte sem caso de uso real" já usada nas Fases 1-8. A
 * coluna `category` já existe com o valor completo do enum do protótipo para as demais
 * categorias ligarem sem migration nova quando a Fase 10 existir.
 *
 * Nenhuma regra pronta de limite de desconto foi encontrada no Spike 5 (só
 * `leadReassignRule`/`evaluateSlaAlertRule`, ADR 0005 §7) nem um número específico no doc 07
 * §2.19 (só o princípio geral "regras determinísticas leves cobrem casos críticos... previsíveis
 * e auditáveis") — decisão desta fase, registrada no doc 10 §6: limite configurável por
 * organização (`organizations.discount_approval_threshold_percent`, default 10%, editável só
 * por `OrgAdminGuard` em `PATCH /organizations/me/approval-settings`), não um número fixo sem
 * lastro no código. `proposal_items.discount_approved` marca um item cujo desconto acima do
 * limite foi EXPLICITAMENTE aprovado (Fase 9) — permite `ProposalsService.submitForSending`
 * discernir "acima do limite mas já aprovado" de "acima do limite, nunca decidido", sem
 * `proposals` precisar conhecer o módulo `approvals` (nunca importa `ApprovalsModule` —
 * unidirecional, `approvals` depende de `proposals`, nunca o contrário, mesmo padrão de
 * `proposals` dependendo de `opportunities`/`products`).
 */
export async function up(db: Kysely<unknown>): Promise<void> {
  await db.schema
    .alterTable("organizations")
    .addColumn("discount_approval_threshold_percent", sql`numeric(5,2)`, (c) =>
      c.notNull().defaultTo(10),
    )
    .execute();

  await db.schema
    .alterTable("proposal_items")
    .addColumn("discount_approved", "boolean", (c) => c.notNull().defaultTo(false))
    .execute();

  // --- approvals ---------------------------------------------------------------------------
  await db.schema
    .createTable("approvals")
    .addColumn("id", "uuid", (c) => c.primaryKey().defaultTo(sql`gen_random_uuid()`))
    .addColumn("organization_id", "uuid", (c) =>
      c.notNull().references("organizations.id").onDelete("cascade"),
    )
    // 'comerciais' | 'dados' | 'comunicacao' | 'ia' — só 'comerciais' populada de verdade nesta fase.
    .addColumn("category", "text", (c) => c.notNull().defaultTo("comerciais"))
    .addColumn("subject", "text", (c) => c.notNull())
    .addColumn("requested_by_user_id", "uuid", (c) => c.references("users.id").onDelete("set null"))
    .addColumn("related_opportunity_id", "uuid", (c) =>
      c.references("opportunities.id").onDelete("cascade"),
    )
    .addColumn("related_proposal_id", "uuid", (c) =>
      c.references("proposals.id").onDelete("cascade"),
    )
    .addColumn("evidence", "text")
    // 'pendente' | 'aprovada' | 'rejeitada' | 'parcial'
    .addColumn("status", "text", (c) => c.notNull().defaultTo("pendente"))
    .addColumn("created_at", "timestamptz", (c) => c.notNull().defaultTo(sql`now()`))
    .addColumn("updated_at", "timestamptz", (c) => c.notNull().defaultTo(sql`now()`))
    .execute();
  await db.schema
    .createIndex("approvals_org_status_idx")
    .on("approvals")
    .columns(["organization_id", "status"])
    .execute();
  // No máximo 1 aprovação PENDENTE por proposta — segunda tentativa de submissão vira 400 real (23505), não um segundo card duplicado na fila.
  await db.schema
    .createIndex("approvals_org_proposal_pending_unique_idx")
    .on("approvals")
    .columns(["organization_id", "related_proposal_id"])
    .unique()
    .where(sql.ref("status"), "=", "pendente")
    .execute();
  await sql`
    create trigger approvals_set_updated_at
    before update on approvals
    for each row execute function set_updated_at()
  `.execute(db);
  await sql`alter table approvals enable row level security`.execute(db);
  await sql`alter table approvals force row level security`.execute(db);
  await sql`create policy approvals_select on approvals for select using (organization_id = current_org_id())`.execute(
    db,
  );
  await sql`create policy approvals_insert on approvals for insert with check (organization_id = current_org_id())`.execute(
    db,
  );
  await sql`create policy approvals_update on approvals for update using (organization_id = current_org_id()) with check (organization_id = current_org_id())`.execute(
    db,
  );
  await sql`create policy approvals_delete on approvals for delete using (organization_id = current_org_id())`.execute(
    db,
  );
  await sql`grant select, insert, update, delete on approvals to cmcrm_app`.execute(db);

  // --- approval_items ------------------------------------------------------------------------
  await db.schema
    .createTable("approval_items")
    .addColumn("id", "uuid", (c) => c.primaryKey().defaultTo(sql`gen_random_uuid()`))
    .addColumn("organization_id", "uuid", (c) =>
      c.notNull().references("organizations.id").onDelete("cascade"),
    )
    .addColumn("approval_id", "uuid", (c) =>
      c.notNull().references("approvals.id").onDelete("cascade"),
    )
    .addColumn("proposal_item_id", "uuid", (c) =>
      c.references("proposal_items.id").onDelete("cascade"),
    )
    .addColumn("label", "text", (c) => c.notNull())
    // 'pendente' | 'aprovado' | 'rejeitado'
    .addColumn("status", "text", (c) => c.notNull().defaultTo("pendente"))
    .addColumn("decided_by_user_id", "uuid", (c) => c.references("users.id").onDelete("set null"))
    .addColumn("decided_at", "timestamptz")
    .addColumn("created_at", "timestamptz", (c) => c.notNull().defaultTo(sql`now()`))
    .execute();
  await db.schema
    .createIndex("approval_items_org_approval_idx")
    .on("approval_items")
    .columns(["organization_id", "approval_id"])
    .execute();
  await sql`alter table approval_items enable row level security`.execute(db);
  await sql`alter table approval_items force row level security`.execute(db);
  await sql`create policy approval_items_select on approval_items for select using (organization_id = current_org_id())`.execute(
    db,
  );
  await sql`create policy approval_items_insert on approval_items for insert with check (organization_id = current_org_id())`.execute(
    db,
  );
  await sql`create policy approval_items_update on approval_items for update using (organization_id = current_org_id()) with check (organization_id = current_org_id())`.execute(
    db,
  );
  await sql`create policy approval_items_delete on approval_items for delete using (organization_id = current_org_id())`.execute(
    db,
  );
  await sql`grant select, insert, update, delete on approval_items to cmcrm_app`.execute(db);
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await db.schema.dropTable("approval_items").execute();
  await db.schema.dropTable("approvals").execute();
  await db.schema.alterTable("proposal_items").dropColumn("discount_approved").execute();
  await db.schema
    .alterTable("organizations")
    .dropColumn("discount_approval_threshold_percent")
    .execute();
}
