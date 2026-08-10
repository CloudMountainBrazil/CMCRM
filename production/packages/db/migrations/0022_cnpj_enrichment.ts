import { Kysely, sql } from "kysely";

/**
 * Fase 15 (doc 12 §3): enriquecimento real de CNPJ — mesmas colunas em `organizations` e
 * `companies` (achado que dimensiona esta fase: nenhuma das duas tinha CNAE/situação
 * cadastral/natureza jurídica/porte/endereço antes desta migration, só `tax_id` livre).
 * Fonte real escolhida (comparação feita ao iniciar a fase, chamada real contra as duas):
 * BrasilAPI (`GET /api/cnpj/v1/{cnpj}`) — gratuita, sem chave, sem CAPTCHA, schema completo
 * (CNAE principal+secundários, situação cadastral, natureza jurídica, porte, endereço),
 * agrega o mesmo dado público da Receita Federal. ReceitaWS (alternativa cotejada) também
 * respondeu real mas documenta rate limit de 3 req/min no plano gratuito — BrasilAPI não tem
 * essa limitação documentada, preferida por isso.
 *
 * `enrichment_source`/`enriched_at` registram a proveniência real (nunca dado inventado —
 * null até uma chamada real de enriquecimento popular a linha). `cnae_secondary` é jsonb
 * (array de `{code, description}`) — BrasilAPI devolve uma lista real, não um valor único.
 */
export async function up(db: Kysely<unknown>): Promise<void> {
  await db.schema
    .alterTable("organizations")
    .addColumn("cnae_code", "text")
    .addColumn("cnae_description", "text")
    .addColumn("cnae_secondary", "jsonb", (c) => c.notNull().defaultTo(sql`'[]'::jsonb`))
    .addColumn("registration_status", "text")
    .addColumn("legal_nature", "text")
    .addColumn("company_size", "text")
    .addColumn("address", "jsonb")
    .addColumn("enrichment_source", "text")
    .addColumn("enriched_at", "timestamptz")
    .execute();

  await db.schema
    .alterTable("companies")
    .addColumn("cnae_code", "text")
    .addColumn("cnae_description", "text")
    .addColumn("cnae_secondary", "jsonb", (c) => c.notNull().defaultTo(sql`'[]'::jsonb`))
    .addColumn("registration_status", "text")
    .addColumn("legal_nature", "text")
    .addColumn("company_size", "text")
    .addColumn("address", "jsonb")
    .addColumn("enrichment_source", "text")
    .addColumn("enriched_at", "timestamptz")
    .execute();
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await db.schema
    .alterTable("companies")
    .dropColumn("cnae_code")
    .dropColumn("cnae_description")
    .dropColumn("cnae_secondary")
    .dropColumn("registration_status")
    .dropColumn("legal_nature")
    .dropColumn("company_size")
    .dropColumn("address")
    .dropColumn("enrichment_source")
    .dropColumn("enriched_at")
    .execute();

  await db.schema
    .alterTable("organizations")
    .dropColumn("cnae_code")
    .dropColumn("cnae_description")
    .dropColumn("cnae_secondary")
    .dropColumn("registration_status")
    .dropColumn("legal_nature")
    .dropColumn("company_size")
    .dropColumn("address")
    .dropColumn("enrichment_source")
    .dropColumn("enriched_at")
    .execute();
}
