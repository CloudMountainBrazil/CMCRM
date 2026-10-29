import { sql, type Kysely } from "kysely";

/**
 * Fase 2 do roadmap, tarefa C2 — decisões do dono, 29/10/2026 (AskUserQuestion, recomendação do
 * mapa funcional da Fase 1 em `/tmp/obra-f2/C2-mapa.md`, medido em 2f3200e).
 *
 * ## As 5 colunas novas em `opportunities` (decisão C2-1)
 *
 * Nenhum dos 5 nomes de campo da sugestão (`vertical`, `description`, `deadline`,
 * `procurement_modality`, `procurement_subtype` — mesmos de `ProjectSheet`, ver o comentário da
 * migration 0086) tinha hoje "para onde ir" quando um humano aceita a sugestão: a tabela de
 * sugestões (0086) foi desenhada de propósito para NUNCA escrever direto em `opportunities`,
 * mas a Fase 2 é exatamente o dia em que um humano decide. `deadline` é o prazo de ENTREGA da
 * proposta do edital — NÃO é `expected_close_date` (quando o vendedor espera FECHAR a venda);
 * são semânticas diferentes e já houve bug de confundir as duas antes neste produto (ver
 * memória do projeto). Todas as 5 nascem `null` — não há valor de hoje para migrar, e a
 * reconstrução delas é cara: por isso a aprovação passa a gravar `previous_value` ANTES de
 * sobrescrever (ver abaixo).
 *
 * ## `ai_run_id` e `previous_value` em `opportunity_enrichment_suggestions` (decisões C2-5, C2-3)
 *
 * `ai_run_id` fecha a correlação entre a sugestão e o `ai_runs` que a gerou — hoje só existe
 * por aproximação (organization_id + target_id + janela de tempo). `on delete set null`: apagar
 * o `ai_run` (nunca acontece hoje, mas por disciplina) não deve apagar a decisão humana já
 * tomada sobre a sugestão. NULL é o valor correto para o caminho `source = 'cnpj'`
 * (`proposeIrregularRegistrationRisk`), que não chama IA nenhuma.
 *
 * `previous_value` grava o valor escalar da oportunidade imediatamente ANTES do UPDATE de
 * aprovação — mecanismo equivalente ao `previousValue`/`ai_action_undo_log` de
 * `update_lead_field` (decisão C2-3: nunca aplicar sem decisão explícita, sempre com
 * desfazer), mas sem acoplar ao `ai_action_undo_log`/fila `approvals`, que a decisão C2-2
 * (sem papel novo, decide quem já edita a oportunidade) deliberadamente não usa aqui. Fica NULL
 * para `field = 'risks'`: lá o "anterior" não é um escalar, é o array sem o item desta
 * sugestão — mesmo princípio de `addedRisk` em `executeMarkOpportunityAtRisk`.
 *
 * ## `status` ganha `'superada'` (decisão C2-4)
 *
 * Hoje, ao chegar edital novo para o mesmo campo, a sugestão antiga `sugerido` não revisada
 * fica para sempre ao lado da nova — a tabela acumula sem ordem de prioridade. `'superada'` é
 * status novo (não reaproveita `'rejeitado'`, que é decisão humana — superar é efeito de uma
 * nova sugestão chegar, não de alguém ter recusado a antiga). Ver `activities.ts` e
 * `enrichment.service.ts` para onde o supersede é aplicado nos dois caminhos de inserção.
 */
export async function up(db: Kysely<unknown>): Promise<void> {
  await db.schema
    .alterTable("opportunities")
    .addColumn("vertical", "text")
    .addColumn("description", "text")
    .addColumn("deadline", "date")
    .addColumn("procurement_modality", "text")
    .addColumn("procurement_subtype", "text")
    .execute();

  await db.schema
    .alterTable("opportunity_enrichment_suggestions")
    .addColumn("ai_run_id", "uuid", (c) => c.references("ai_runs.id").onDelete("set null"))
    .addColumn("previous_value", "text")
    .execute();

  await sql`alter table opportunity_enrichment_suggestions drop constraint opportunity_enrichment_suggestions_status_check`.execute(
    db,
  );
  await sql`alter table opportunity_enrichment_suggestions add constraint opportunity_enrichment_suggestions_status_check check (status in ('sugerido','aceito','rejeitado','superada'))`.execute(
    db,
  );
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await sql`alter table opportunity_enrichment_suggestions drop constraint opportunity_enrichment_suggestions_status_check`.execute(
    db,
  );
  await sql`alter table opportunity_enrichment_suggestions add constraint opportunity_enrichment_suggestions_status_check check (status in ('sugerido','aceito','rejeitado'))`.execute(
    db,
  );

  await db.schema
    .alterTable("opportunity_enrichment_suggestions")
    .dropColumn("previous_value")
    .dropColumn("ai_run_id")
    .execute();

  await db.schema
    .alterTable("opportunities")
    .dropColumn("procurement_subtype")
    .dropColumn("procurement_modality")
    .dropColumn("deadline")
    .dropColumn("description")
    .dropColumn("vertical")
    .execute();
}
