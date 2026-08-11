import { Kysely } from "kysely";

/**
 * Fase 22 (doc 12 §3/§6): `is_active` real em `stages` — CRUD de pipeline/etapas ganha
 * "ativar/desativar etapa". Desativar não apaga nem esconde histórico: só impede que a
 * etapa vire destino de uma NOVA oportunidade (`resolveDefaultPipelineAndStage`) ou de um
 * `moveStage()` manual (`OpportunitiesService`) — oportunidades já paradas nela continuam
 * visíveis e podem ser movidas PARA FORA normalmente. Sem coluna nova em `pipelines`: o
 * proprietário do produto decidiu suportar múltiplos pipelines por organização nesta fase,
 * e o schema (`opportunities.pipeline_id`, RLS, grants) já suportava isso desde a migration
 * 0005 — só faltavam os métodos de escrita, não uma coluna de "pipeline ativo".
 */
export async function up(db: Kysely<unknown>): Promise<void> {
  await db.schema
    .alterTable("stages")
    .addColumn("is_active", "boolean", (c) => c.notNull().defaultTo(true))
    .execute();
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await db.schema.alterTable("stages").dropColumn("is_active").execute();
}
