import { Kysely, sql } from "kysely";

/**
 * F7 de `fleet-manager:docs/cdc/16-integracao-cmcrm-presales.md` (ADR 0014 §2.9) — o CICLO DE VIDA:
 * cancelamento pelo vendedor com aprovação do LÍDER DIRETO (D18), oportunidade perdida que AVISA
 * e não decide (D29), atualização pós-envio (D27) e expurgo em cascata (D35).
 *
 * ## O que esta migration cria, e o que ela deliberadamente NÃO cria
 *
 * `presales_demand_cancellations` é a única tabela nova. As outras três decisões desta fase não
 * precisaram de tabela: a oportunidade perdida e a atualização pós-envio SAEM daqui pelo `PATCH`
 * do contrato e não deixam estado próprio além de duas colunas de retrato; e o expurgo é
 * disparado pela varredura de retenção, que já existe desde a 0038 — o registro da execução vive
 * do outro lado, que é onde a cópia foi apagada.
 *
 * ## Por que o cancelamento é uma TABELA, e não colunas em `presales_demands`
 *
 * Porque ele tem duas pessoas e um veredito: quem pede (o vendedor) e quem aprova (o líder
 * direto). A D18 diz "sempre com justificativa e aprovação do líder direto", e um pedido recusado
 * é um fato que precisa sobreviver — colunas na demanda seriam sobrescritas pelo pedido seguinte,
 * e a pergunta "quantas vezes tentaram cancelar esta demanda, e quem barrou" deixaria de ter
 * resposta. Uma oportunidade pode gerar várias demandas (D26) e uma demanda pode ser pedida em
 * cancelamento mais de uma vez.
 *
 * O índice único PARCIAL sobre `demand_id where status = 'pendente'` é o que impede dois pedidos
 * abertos ao mesmo tempo — e é parcial, e não total, exatamente para permitir o segundo pedido
 * depois de o primeiro ter sido recusado. A leitura-antes-de-escrever da rota não segura duas
 * requisições simultâneas; o índice segura. É a lição do upsert concorrente da frente 14, e a
 * mesma forma que a 0077 usou para a fila de oportunidades sem dono.
 *
 * ## `approver_user_id` é resolvido NO MOMENTO DO PEDIDO, e guardado
 *
 * O líder direto de alguém muda: a pessoa troca de equipe, a equipe troca de gerente. Resolver o
 * aprovador na hora de EXIBIR faria um pedido antigo aparecer para quem não era o líder na época,
 * e — pior — sumiria da caixa de quem de fato precisava decidir. É a mesma decisão que a F5 tomou
 * em `demand_sla_breaches` ao guardar quem foi avisado: "a resposta certa é a de QUANDO o alerta
 * saiu; um gerente nomeado depois não muda quem recebeu".
 *
 * `approver_kind` diz de que régua aquele nome saiu — `team_manager` quando veio de
 * `teams.manager_user_id`, `org_admin` quando o vendedor não está em equipe nenhuma e a D18 manda
 * cair no administrador da organização. Sem essa coluna, um pedido aprovado por um administrador
 * pareceria, meses depois, ter pulado a alçada.
 *
 * ## As duas colunas em `presales_demands`
 *
 * `remote_pending_updates` é o retrato do que o PreSales respondeu ao `PATCH` — "quantas
 * atualizações aguardam decisão de quem assumiu", que é o campo que o contrato devolve. Guardá-lo
 * é o que permite ao painel do vendedor dizer que a mudança chegou e ainda não foi incorporada,
 * sem perguntar ao outro lado a cada abertura de tela. `last_patch_at` é quando a última
 * atualização saiu daqui — e a diferença entre os dois é o que separa "eu mandei" de "eles ainda
 * não decidiram".
 */
export async function up(db: Kysely<unknown>): Promise<void> {
  await db.schema
    .createTable("presales_demand_cancellations")
    .addColumn("id", "uuid", (c) => c.primaryKey().defaultTo(sql`gen_random_uuid()`))
    .addColumn("organization_id", "uuid", (c) =>
      c.notNull().references("organizations.id").onDelete("cascade"),
    )
    .addColumn("demand_id", "uuid", (c) =>
      c.notNull().references("presales_demands.id").onDelete("cascade"),
    )
    // Redundante com a demanda de propósito: a tela do vendedor lista pedidos por oportunidade, e
    // um join a mais numa consulta que roda a cada abertura da aba não paga a normalização.
    .addColumn("opportunity_id", "uuid", (c) =>
      c.notNull().references("opportunities.id").onDelete("cascade"),
    )
    .addColumn("requested_by_user_id", "uuid", (c) => c.references("users.id").onDelete("set null"))
    .addColumn("justification", "text", (c) => c.notNull())
    .addColumn("status", "text", (c) => c.notNull().defaultTo("pendente"))
    .addColumn("approver_user_id", "uuid", (c) => c.references("users.id").onDelete("set null"))
    .addColumn("approver_kind", "text", (c) => c.notNull())
    .addColumn("decided_by_user_id", "uuid", (c) => c.references("users.id").onDelete("set null"))
    .addColumn("decided_at", "timestamptz")
    .addColumn("decision_note", "text")
    // O que o PreSales respondeu ao `POST /demands/{ref}/cancel`: `cancelled` quando a demanda
    // estava na fila e foi cancelada na hora, `cancellation_requested` quando alguém já a tinha
    // assumido e o encerramento ficou com quem trabalha nela.
    .addColumn("outcome", "text")
    .addColumn("sent_at", "timestamptz")
    .addColumn("send_error", "text")
    // Quando o `cancellation_ack` chegou de volta. Distinto de `sent_at`: entre os dois pode haver
    // dias, se quem assumiu decidiu terminar o que estava fazendo antes de encerrar.
    .addColumn("acknowledged_at", "timestamptz")
    .addColumn("created_at", "timestamptz", (c) => c.notNull().defaultTo(sql`now()`))
    .addColumn("updated_at", "timestamptz", (c) => c.notNull().defaultTo(sql`now()`))
    .execute();

  await sql`alter table presales_demand_cancellations add constraint presales_demand_cancellations_status_check check (status in ('pendente','aprovado','recusado'))`.execute(
    db,
  );
  await sql`alter table presales_demand_cancellations add constraint presales_demand_cancellations_approver_kind_check check (approver_kind in ('team_manager','org_admin'))`.execute(
    db,
  );
  await sql`alter table presales_demand_cancellations add constraint presales_demand_cancellations_outcome_check check (outcome is null or outcome in ('cancelled','cancellation_requested'))`.execute(
    db,
  );

  await sql`create unique index presales_demand_cancellations_um_pendente on presales_demand_cancellations (demand_id) where status = 'pendente'`.execute(
    db,
  );
  await db.schema
    .createIndex("presales_demand_cancellations_org_opp_idx")
    .on("presales_demand_cancellations")
    .columns(["organization_id", "opportunity_id"])
    .execute();
  // A caixa do aprovador: "o que está esperando POR MIM". Sem este índice ela varre a tabela.
  await sql`create index presales_demand_cancellations_aprovador_idx on presales_demand_cancellations (organization_id, approver_user_id) where status = 'pendente'`.execute(
    db,
  );

  await sql`alter table presales_demand_cancellations enable row level security`.execute(db);
  await sql`alter table presales_demand_cancellations force row level security`.execute(db);
  await sql`create policy presales_demand_cancellations_select on presales_demand_cancellations for select using (organization_id = current_org_id())`.execute(
    db,
  );
  await sql`create policy presales_demand_cancellations_insert on presales_demand_cancellations for insert with check (organization_id = current_org_id())`.execute(
    db,
  );
  await sql`create policy presales_demand_cancellations_update on presales_demand_cancellations for update using (organization_id = current_org_id()) with check (organization_id = current_org_id())`.execute(
    db,
  );
  await sql`create policy presales_demand_cancellations_delete on presales_demand_cancellations for delete using (organization_id = current_org_id())`.execute(
    db,
  );
  await sql`grant select, insert, update, delete on presales_demand_cancellations to cmcrm_app`.execute(
    db,
  );

  await sql`create trigger presales_demand_cancellations_set_updated_at before update on presales_demand_cancellations for each row execute function set_updated_at()`.execute(
    db,
  );

  await sql`alter table presales_demands add column remote_pending_updates integer not null default 0`.execute(
    db,
  );
  await sql`alter table presales_demands add column last_patch_at timestamptz`.execute(db);
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await sql`alter table presales_demands drop column if exists last_patch_at`.execute(db);
  await sql`alter table presales_demands drop column if exists remote_pending_updates`.execute(db);
  await db.schema.dropTable("presales_demand_cancellations").ifExists().execute();
}
