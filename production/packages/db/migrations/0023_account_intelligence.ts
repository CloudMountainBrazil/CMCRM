import { Kysely } from "kysely";

/**
 * Fase 16 (doc 12 §3): inteligência de contas e contatos — achado que dimensiona esta fase:
 * nenhum campo de "conta estratégica"/"key account" existia em `companies` antes desta
 * migration (migrations 0004/0005/0006/0007/0008/0013 revisadas). `is_strategic` é o
 * gatilho real do enriquecimento automático (`CompaniesService`, doc 12 §3 Fase 16): só
 * dispara quando a empresa TRANSICIONA de não-estratégica para estratégica, nunca em toda
 * edição. Boolean (não nível) — decisão tomada ao iniciar a fase, único formato que o
 * critério de validação exige ("conta real marcada como estratégica dispara...").
 *
 * `people.enrichment_source`/`enriched_at` espelham as colunas já criadas em `companies`/
 * `organizations` pela Fase 15 (migration 0022) — mesmo padrão de proveniência real (null
 * até uma chamada real de enriquecimento de contatos popular a linha, nunca dado inventado),
 * agora aplicado a contatos trazidos por um serviço externo de enriquecimento (Econodata,
 * decisão do proprietário do produto registrada no relatório desta fase).
 */
export async function up(db: Kysely<unknown>): Promise<void> {
  await db.schema
    .alterTable("companies")
    .addColumn("is_strategic", "boolean", (c) => c.notNull().defaultTo(false))
    .execute();

  await db.schema
    .alterTable("people")
    .addColumn("enrichment_source", "text")
    .addColumn("enriched_at", "timestamptz")
    .execute();
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await db.schema
    .alterTable("people")
    .dropColumn("enrichment_source")
    .dropColumn("enriched_at")
    .execute();
  await db.schema.alterTable("companies").dropColumn("is_strategic").execute();
}
