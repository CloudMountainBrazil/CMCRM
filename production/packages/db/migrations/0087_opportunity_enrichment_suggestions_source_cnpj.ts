import { sql, type Kysely } from "kysely";

/**
 * Ordem do dono, 23/09/2026: além do enriquecimento da empresa (mapeamento integral do CNPJ),
 * o enriquecimento da OPORTUNIDADE também. A migration 0086 já previu este dia — o comentário
 * da própria migration diz que a coluna `source` existe "porque `opportunity_value_trail.source`
 * já provou que uma trilha de proveniência precisa desse eixo no dia em que outra fonte
 * (importação, integração) também quiser propor um valor" — mas o `check` só aceitava `'ia'`.
 *
 * `'cnpj'` é essa outra fonte: `EnrichmentService.proposeIrregularRegistrationRisk` propõe
 * `risks` para oportunidades abertas quando a situação cadastral da Receita Federal (via
 * BrasilAPI) está irregular. Não é inferência de modelo — é fato público da Receita — por isso
 * um `source` próprio, nunca `'ia'` (que mentiria a origem: nenhum modelo rodou).
 */
export async function up(db: Kysely<unknown>): Promise<void> {
  await sql`alter table opportunity_enrichment_suggestions drop constraint opportunity_enrichment_suggestions_source_check`.execute(
    db,
  );
  await sql`alter table opportunity_enrichment_suggestions add constraint opportunity_enrichment_suggestions_source_check check (source in ('ia', 'cnpj'))`.execute(
    db,
  );
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await sql`alter table opportunity_enrichment_suggestions drop constraint opportunity_enrichment_suggestions_source_check`.execute(
    db,
  );
  await sql`alter table opportunity_enrichment_suggestions add constraint opportunity_enrichment_suggestions_source_check check (source in ('ia'))`.execute(
    db,
  );
}
