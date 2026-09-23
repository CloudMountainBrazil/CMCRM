import { sql, type Kysely } from "kysely";

/**
 * Ordem do dono, 23/09/2026: "com a analise do edital ele deve enriquecer a oportunidade com
 * as informacoes, incluindo as que vao ser enviadas ao pre-sales". Até esta migration,
 * `documentProcessingWorkflow` terminava em `persistDocumentResultActivity`, que só escreve em
 * `documents`/`document_chunks` — nenhuma activity devolvia nada para `opportunities`, e a
 * única leitura de edital por IA que existia (`PresalesService.rascunharFicha`, D09) era
 * sob demanda, síncrona, e nunca persistia o resultado fora da tela.
 *
 * ## Por que uma tabela de SUGESTÕES, e não colunas novas em `opportunities`
 *
 * `opportunities` já tem dado digitado por vendedor em produção. Uma activity de IA que
 * escrevesse direto nessas colunas colidiria em silêncio com esse dado (qual vence? quando?) e
 * apagaria a proveniência: depois de escrito, ninguém saberia se `next_action` veio do vendedor
 * ou de uma inferência sobre um PDF. O produto já resolve esse problema em outro lugar do jeito
 * CERTO — `opportunity_value_trail.source in ('vendedor','ia','pricing','proposal')`
 * (migration 0076) é um trilha de eventos, não uma coluna sobrescrita. Esta tabela segue a
 * MESMA forma: uma linha por campo sugerido, nunca um UPDATE em `opportunities`, e uma tela de
 * revisão (fora do escopo desta fase — ver ADR 0015 §6) decide o que vira campo real.
 *
 * ## Por que os nomes de campo são os de `ProjectSheet`
 *
 * `apps/api/src/modules/presales/presales-sheet.ts` já define o recorte que o PreSales exige
 * (`vertical`, `description`, `deadline`, `procurement_modality`, `procurement_subtype` —
 * subconjunto de `ProjectSheet` que descreve a OPORTUNIDADE, não a ficha inteira: `title` já
 * existe como `opportunities.name`, e `proposal_validity_date`/`ai_orientation_mode` são
 * preferência do vendedor, não dado extraído do edital). Reusar o mesmo nome de campo aqui é o
 * que permite `rascunharFicha` ler uma sugestão já paga em vez de rodar a IA de novo quando o
 * vendedor abre a tela de envio — mesma disciplina de "nenhuma lista nova, nenhuma terceira
 * cópia" já aplicada em `catalogo-de-tarefas.ts`. O acoplamento é deliberado e documentado, não
 * um `import` cruzado entre `infra/temporal` e `apps/api` (que são processos/pacotes
 * separados) — igual à decisão já tomada em `presales-sheet.ts` para o contrato YAML do
 * PreSales.
 */
export async function up(db: Kysely<unknown>): Promise<void> {
  await db.schema
    .createTable("opportunity_enrichment_suggestions")
    .addColumn("id", "uuid", (c) => c.primaryKey().defaultTo(sql`gen_random_uuid()`))
    .addColumn("organization_id", "uuid", (c) =>
      c.notNull().references("organizations.id").onDelete("cascade"),
    )
    .addColumn("opportunity_id", "uuid", (c) =>
      c.notNull().references("opportunities.id").onDelete("cascade"),
    )
    // `set null`, não `cascade`: apagar o documento (LGPD, expurgo) não deve apagar a sugestão
    // já revisada/aceita — só a rastreabilidade até o arquivo de origem.
    .addColumn("document_id", "uuid", (c) => c.references("documents.id").onDelete("set null"))
    // 'vertical' | 'description' | 'deadline' | 'procurement_modality' | 'procurement_subtype'
    // — ver `ProjectSheet` em `apps/api/src/modules/presales/presales-sheet.ts`.
    .addColumn("field", "text", (c) => c.notNull())
    .addColumn("value", "text", (c) => c.notNull())
    // Sempre 'ia' hoje — coluna existe (em vez de constante implícita) porque
    // `opportunity_value_trail.source` já provou que uma trilha de proveniência precisa desse
    // eixo no dia em que outra fonte (importação, integração) também quiser propor um valor.
    .addColumn("source", "text", (c) => c.notNull().defaultTo("ia"))
    .addColumn("model", "text")
    .addColumn("confidence", sql`numeric(3,2)`)
    .addColumn("status", "text", (c) => c.notNull().defaultTo("sugerido"))
    .addColumn("reviewed_by_user_id", "uuid", (c) => c.references("users.id").onDelete("set null"))
    .addColumn("reviewed_at", "timestamptz")
    .addColumn("created_at", "timestamptz", (c) => c.notNull().defaultTo(sql`now()`))
    .execute();

  await sql`alter table opportunity_enrichment_suggestions add constraint opportunity_enrichment_suggestions_source_check check (source in ('ia'))`.execute(
    db,
  );
  await sql`alter table opportunity_enrichment_suggestions add constraint opportunity_enrichment_suggestions_status_check check (status in ('sugerido','aceito','rejeitado'))`.execute(
    db,
  );

  await db.schema
    .createIndex("opportunity_enrichment_suggestions_org_opportunity_idx")
    .on("opportunity_enrichment_suggestions")
    .columns(["organization_id", "opportunity_id"])
    .execute();
  await db.schema
    .createIndex("opportunity_enrichment_suggestions_org_status_idx")
    .on("opportunity_enrichment_suggestions")
    .columns(["organization_id", "status"])
    .execute();

  await sql`alter table opportunity_enrichment_suggestions enable row level security`.execute(db);
  await sql`alter table opportunity_enrichment_suggestions force row level security`.execute(db);
  await sql`create policy opportunity_enrichment_suggestions_select on opportunity_enrichment_suggestions for select using (organization_id = current_org_id())`.execute(
    db,
  );
  await sql`create policy opportunity_enrichment_suggestions_insert on opportunity_enrichment_suggestions for insert with check (organization_id = current_org_id())`.execute(
    db,
  );
  await sql`create policy opportunity_enrichment_suggestions_update on opportunity_enrichment_suggestions for update using (organization_id = current_org_id()) with check (organization_id = current_org_id())`.execute(
    db,
  );
  await sql`create policy opportunity_enrichment_suggestions_delete on opportunity_enrichment_suggestions for delete using (organization_id = current_org_id())`.execute(
    db,
  );
  await sql`grant select, insert, update, delete on opportunity_enrichment_suggestions to cmcrm_app`.execute(
    db,
  );
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await db.schema.dropTable("opportunity_enrichment_suggestions").execute();
}
