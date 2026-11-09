import { Kysely, sql } from "kysely";

/**
 * CMCRM-042 (QA E2E 08/11/2026): `createStage()`/`updateStage()` nunca checavam o NOME da
 * etapa contra as irmãs do mesmo pipeline — só a `key` derivada dele tem unicidade real
 * (`stages_pipeline_key_unique`, migration 0005), e `uniqueStageKey()` sempre acha uma `key`
 * livre anexando um sufixo numérico (`-2`, `-3`...) quando a base colide. Resultado: duas
 * etapas chamadas exatamente "Qualificação" no mesmo pipeline nascem com `key`s diferentes
 * (`qualificacao`/`qualificacao-2`) e o nome duplicado passa — o Kanban mostra duas colunas
 * com o mesmo título, achado real do QA.
 *
 * Consolida as duplicatas existentes ANTES do índice (mesmo molde da migration 0103): para
 * cada grupo de `(pipeline_id, lower(trim(name)))` com mais de uma linha, mantém a mais
 * antiga (`created_at`) com o nome original e acrescenta " (2)", " (3)"... as mais novas, na
 * ordem de criação — nunca reordena `stage_order` nem toca em `key` (ambos já são únicos e
 * nenhum consumidor lê o sufixo do nome para decidir rota).
 */
export async function up(db: Kysely<unknown>): Promise<void> {
  await sql`
    with duplicadas as (
      select
        id,
        row_number() over (
          partition by pipeline_id, lower(trim(name))
          order by created_at, id
        ) as posicao
      from stages
    )
    update stages
    set name = stages.name || ' (' || duplicadas.posicao || ')'
    from duplicadas
    where stages.id = duplicadas.id and duplicadas.posicao > 1
  `.execute(db);

  await sql`
    create unique index stages_pipeline_name_uidx on stages (pipeline_id, lower(trim(name)))
  `.execute(db);
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await sql`drop index if exists stages_pipeline_name_uidx`.execute(db);
}
