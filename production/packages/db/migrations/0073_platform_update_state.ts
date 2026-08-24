import { Kysely, sql } from "kysely";

/**
 * Fase 5 de `fleet-manager:docs/cdc/14-integracao-cmcrm.md`, item 3 (ADR 0013 §2.8, decisão D6) —
 * o Sistema de Atualização de Produção do lado da instalação.
 *
 * ## Por que duas tabelas, e por que nenhuma delas tem `organization_id`
 *
 * Segue o precedente da migration 0014 (`platform_installation_status`), e **não** o
 * `SystemUpdateState`-por-tenant do PreSales: atualizar a instalação não é ato de tenant, é ato da
 * instalação inteira. Um `organization_id` aqui afirmaria que duas organizações podem estar em
 * versões diferentes do mesmo processo, o que é falso por construção — há um `git checkout` só.
 * Sem RLS pela mesma razão: não existe recorte de tenant que faça sentido aplicar.
 *
 * `platform_update_state` é o **presente** (linha única, `id = 'singleton'`, CHECK real como na
 * 0014): qual release o CMSaaS oferece hoje, o que está agendado, o que está em curso.
 * `platform_update_history` é o **passado** (append-only): toda solicitação de atualização, venha
 * ela do CMSaaS (comando `apply_update`), da tela da própria instalação, ou do disparo de um
 * agendamento — com o desfecho REAL de cada uma, incluindo "não aplicada, e por quê".
 *
 * Separar as duas não é preferência de modelagem: um estado que é sobrescrito a cada heartbeat não
 * pode ser a mesma linha que precisa sobreviver para sempre. Foi exatamente esse o defeito que a
 * Fase 3 encontrou do outro lado (`VulnerabilityFinding`, "o último a escrever ganha").
 *
 * ## `cmcrm_app` escreve, e não apaga
 *
 * Mesma disciplina da 0070: sem `delete` para o papel de aplicação. O histórico de atualização é
 * prova de o que rodou nesta instalação e quando — se ele puder ser apagado pelo mesmo papel que o
 * escreve, ele não prova nada. Cancelar um agendamento é `update` sobre o estado, não `delete` da
 * linha que registra que houve um.
 *
 * ## O que esta migration NÃO tenta modelar
 *
 * Não há coluna para "backup tomado antes de aplicar" nem para "artefato baixado": D4 decidiu que
 * release é tag git + notas, sem upload, e D5 mantém o modo de produção fora desta frente — não
 * existe servidor de produção do CMCRM para aplicar nada. Colunas para um processo que ninguém
 * executou seriam schema inventado; o que existe aqui é o que o código desta fase de fato escreve.
 */
export async function up(db: Kysely<unknown>): Promise<void> {
  await db.schema
    .createTable("platform_update_state")
    .addColumn("id", "text", (c) => c.primaryKey().defaultTo("singleton"))
    // --- O que esta instalação está rodando, do jeito que foi REPORTADO ao CMSaaS ---------------
    // Gravado pelo worker, que é quem já calcula (`getAppVersion`, `git describe`). A API não
    // recalcula: um segundo caminho para o mesmo campo é como `app_version` passou um ano
    // afirmando `gate-f-fase12` (Fase 1). O que a tela mostra é o que o CMSaaS recebeu — que é o
    // valor contra o qual ele decide se a instalação está atualizada.
    .addColumn("current_version", "text")
    .addColumn("current_git_sha", "text")
    .addColumn("current_version_at", "timestamptz")
    // --- O que o CMSaaS oferece, copiado da resposta do heartbeat (envelope assinado v2) --------
    .addColumn("latest_release_id", "text")
    .addColumn("latest_release_version", "text")
    .addColumn("latest_release_channel", "text")
    .addColumn("latest_release_code_ref", "text")
    .addColumn("latest_release_published_at", "timestamptz")
    // Quando esta cópia foi feita. É o que permite a tela dizer "esta informação tem 12 minutos"
    // em vez de apresentar um dado de até 30 minutos atrás como se fosse de agora (item 5, S4c).
    .addColumn("latest_release_seen_at", "timestamptz")
    // Notas da release, buscadas sob demanda (não vêm no heartbeat, que é deliberadamente leve).
    .addColumn("latest_release_notes_md", "text")
    // --- Agendamento ("Planejar atualização") ---------------------------------------------------
    .addColumn("scheduled_release_id", "text")
    .addColumn("scheduled_release_version", "text")
    .addColumn("scheduled_code_ref", "text")
    .addColumn("scheduled_for", "timestamptz")
    .addColumn("scheduled_by_user_id", "uuid")
    .addColumn("scheduled_by_name", "text")
    .addColumn("scheduled_at", "timestamptz")
    .addColumn("updated_at", "timestamptz", (c) => c.notNull().defaultTo(sql`now()`))
    .execute();

  await sql`alter table platform_update_state add constraint platform_update_state_singleton check (id = 'singleton')`.execute(
    db,
  );

  await db.schema
    .createTable("platform_update_history")
    .addColumn("id", "text", (c) => c.primaryKey())
    // De onde partiu: `cmsaas_command` (comando `apply_update` recebido pelo heartbeat),
    // `tela_local` (o administrador clicou aqui), `agendamento` (o horário chegou).
    .addColumn("origin", "text", (c) => c.notNull())
    .addColumn("release_id", "text")
    .addColumn("release_version", "text")
    .addColumn("code_ref", "text")
    /** A versão que a instalação rodava quando isto foi solicitado — o "de onde" do rollback. */
    .addColumn("version_before", "text")
    .addColumn("requested_by_user_id", "uuid")
    .addColumn("requested_by_name", "text")
    .addColumn("requested_at", "timestamptz", (c) => c.notNull().defaultTo(sql`now()`))
    .addColumn("finished_at", "timestamptz")
    // `nao_aplicado` é um desfecho de primeira classe, não um erro: enquanto D5 valer, é o
    // desfecho CORRETO e o mais frequente. Chamá-lo de `falhou` faria a tela mentir na direção
    // oposta — nada falhou, é que não há onde aplicar.
    .addColumn("outcome", "text", (c) => c.notNull())
    .addColumn("outcome_detail", "text")
    /** O plano por peça (D7) que valia no momento da solicitação, derivado do diff git real. */
    .addColumn("plan_json", "jsonb")
    .execute();

  await sql`create index platform_update_history_requested_at_idx on platform_update_history(requested_at desc)`.execute(
    db,
  );

  await sql`grant select, insert, update on platform_update_state to cmcrm_app`.execute(db);
  await sql`grant select, insert on platform_update_history to cmcrm_app`.execute(db);
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await db.schema.dropTable("platform_update_history").execute();
  await db.schema.dropTable("platform_update_state").execute();
}
