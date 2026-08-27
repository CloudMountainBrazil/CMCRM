import { Kysely, sql } from "kysely";

/**
 * F3 de `fleet-manager:docs/cdc/16-integracao-cmcrm-presales.md` (ADR 0014) — o RETORNO: o CMCRM
 * passa a RECEBER. A F2 abriu o caminho de ida (o CRM chamando o PreSales); esta migration cria o
 * que a porta de máquina deste lado escreve quando o PreSales chama de volta.
 *
 * ## Três tabelas, e por que nenhuma delas é uma coluna a mais em `presales_demands`
 *
 * `presales_demand_events` é a TIMELINE (D30). Ela é append-only por natureza: marcos e
 * atividades acontecem em sequência e o valor dela está justamente em guardar todos, com o
 * instante do FATO — não o da chegada. Espremê-la em colunas da demanda daria uma coluna por
 * tipo de evento e perderia a repetição (uma demanda pode ser reatribuída duas vezes) e a ordem.
 *
 * `presales_demand_project_state` é o RETRATO do projeto vinculado, e o `PUT` do contrato
 * "substitui o retrato anterior por completo". Uma linha por demanda, sobrescrita inteira: é o
 * que o verbo do contrato diz, e guardar histórico de retrato aqui seria inventar uma decisão que
 * ninguém tomou — a evolução ao longo do tempo é o que a timeline ao lado já registra.
 *
 * `presales_inbound_idempotency` é a memória das escritas. O contrato declara `Idempotency-Key`
 * OBRIGATÓRIA nos dois caminhos de escrita, e sem uma tabela a chave seria uma promessa: a
 * retentativa do PreSales (que tem fila e retentativa própria, como a nossa tem) duplicaria evento
 * na timeline do vendedor. Guardar a RESPOSTA, e não só a chave, é o que permite devolver o mesmo
 * corpo na repetição em vez de recalculá-lo — e é o que distingue "já fiz isso" de "estou fazendo".
 *
 * ## Por que a política de scheduler em `presales_demands`
 *
 * A porta é de máquina: quando o evento chega, não existe sessão nem tenant. Quem resolve a
 * organização é o `demand_ref` — exatamente o mesmo problema que os webhooks do Read.ai e do
 * WhatsApp já resolvem neste código, e pela mesma via (`withScheduler`, GUC transaction-local, em
 * vez de um role com BYPASSRLS). A resolução lê `organization_id` e mais nada; toda escrita
 * depois dela passa por `withTenant` com a organização já resolvida. `apps/api/test/unit/
 * with-scheduler-allowlist.spec.ts` é o que impede esse uso de se espalhar sem revisão.
 */
export async function up(db: Kysely<unknown>): Promise<void> {
  // --- a timeline -------------------------------------------------------------------------------
  await db.schema
    .createTable("presales_demand_events")
    .addColumn("id", "uuid", (c) => c.primaryKey().defaultTo(sql`gen_random_uuid()`))
    .addColumn("organization_id", "uuid", (c) =>
      c.notNull().references("organizations.id").onDelete("cascade"),
    )
    .addColumn("demand_id", "uuid", (c) =>
      c.notNull().references("presales_demands.id").onDelete("cascade"),
    )
    .addColumn("event", "text", (c) => c.notNull())
    // O instante do FATO, como o PreSales o carimbou. É esta coluna que ordena a timeline, e é
    // ela que mantém a medição de tempo honesta quando a entrega atrasa (regra 3 do §4 do plano).
    .addColumn("occurred_at", "timestamptz", (c) => c.notNull())
    // O instante da CHEGADA. Guardado ao lado, e não no lugar: a diferença entre os dois é a
    // única evidência de que a entrega atrasou, e sem ela um atraso vira um fato reescrito.
    .addColumn("received_at", "timestamptz", (c) => c.notNull().defaultTo(sql`now()`))
    // Marco dispara aviso ao vendedor; atividade só entra na timeline (D30).
    .addColumn("is_milestone", "boolean", (c) => c.notNull().defaultTo(false))
    // Quem agiu, do lado do PreSales. Nome e referência externa: quem assume NÃO precisa de conta
    // no CRM (D34), então nada aqui é FK para `users`.
    .addColumn("actor_name", "text")
    .addColumn("actor_presales_user_id", "text")
    .addColumn("actor_crm_user_id", "text")
    .addColumn("note", "text")
    .addColumn("reason", "text")
    // A medição que o CRM exibe na oportunidade (D20), como o outro lado a calculou.
    .addColumn("elapsed_since_sent_seconds", "integer")
    .addColumn("elapsed_since_assigned_seconds", "integer")
    // A chave da mensagem que trouxe este evento. Guardada aqui, e não só na tabela de
    // idempotência, porque é o que liga uma linha da timeline à requisição que a criou quando
    // alguém for investigar uma duplicata.
    .addColumn("idempotency_key", "text", (c) => c.notNull())
    .addColumn("created_at", "timestamptz", (c) => c.notNull().defaultTo(sql`now()`))
    .execute();
  await sql`create index presales_demand_events_org_demand_idx on presales_demand_events (organization_id, demand_id, occurred_at desc)`.execute(
    db,
  );
  await sql`alter table presales_demand_events enable row level security`.execute(db);
  await sql`alter table presales_demand_events force row level security`.execute(db);
  await sql`create policy presales_demand_events_select on presales_demand_events for select using (organization_id = current_org_id())`.execute(
    db,
  );
  await sql`create policy presales_demand_events_insert on presales_demand_events for insert with check (organization_id = current_org_id())`.execute(
    db,
  );
  await sql`create policy presales_demand_events_update on presales_demand_events for update using (organization_id = current_org_id()) with check (organization_id = current_org_id())`.execute(
    db,
  );
  await sql`create policy presales_demand_events_delete on presales_demand_events for delete using (organization_id = current_org_id())`.execute(
    db,
  );
  await sql`grant select, insert, update, delete on presales_demand_events to cmcrm_app`.execute(
    db,
  );

  // --- o retrato do projeto vinculado -----------------------------------------------------------
  await db.schema
    .createTable("presales_demand_project_state")
    .addColumn("id", "uuid", (c) => c.primaryKey().defaultTo(sql`gen_random_uuid()`))
    .addColumn("organization_id", "uuid", (c) =>
      c.notNull().references("organizations.id").onDelete("cascade"),
    )
    .addColumn("demand_id", "uuid", (c) =>
      c.notNull().references("presales_demands.id").onDelete("cascade"),
    )
    .addColumn("presales_project_id", "text", (c) => c.notNull())
    .addColumn("status", "text", (c) => c.notNull())
    .addColumn("owner_name", "text")
    .addColumn("owner_presales_user_id", "text")
    .addColumn("owner_crm_user_id", "text")
    .addColumn("scope_summary", "text")
    // Lista, e não tabela filha: os riscos chegam e vão embora INTEIROS a cada `PUT` (o retrato é
    // substituído por completo), e nada no CRM consulta um risco isolado. Uma tabela filha aqui só
    // criaria o trabalho de apagar e reinserir tudo a cada retrato, com o mesmo resultado.
    .addColumn("technical_risks", "jsonb", (c) => c.notNull().defaultTo(sql`'[]'::jsonb`))
    .addColumn("poc", "jsonb")
    // O valor de precificação, anterior à proposta. Guardado, e deliberadamente NÃO aplicado à
    // oportunidade nesta fase: sobrescrever valor é a trilha de valor, que é F4, e um valor
    // escrito sem trilha é exatamente o que D21 existe para impedir.
    .addColumn("working_value", "jsonb")
    // Endereço do projeto no PreSales, para o botão abrir no produto de origem.
    .addColumn("link", "text")
    .addColumn("applied_at", "timestamptz", (c) => c.notNull().defaultTo(sql`now()`))
    .addColumn("created_at", "timestamptz", (c) => c.notNull().defaultTo(sql`now()`))
    .addColumn("updated_at", "timestamptz", (c) => c.notNull().defaultTo(sql`now()`))
    .execute();
  // Uma demanda, um retrato. É o `PUT` do contrato dito pelo banco.
  await sql`create unique index presales_demand_project_state_demand_key on presales_demand_project_state (demand_id)`.execute(
    db,
  );
  await sql`create index presales_demand_project_state_org_idx on presales_demand_project_state (organization_id)`.execute(
    db,
  );
  await sql`alter table presales_demand_project_state enable row level security`.execute(db);
  await sql`alter table presales_demand_project_state force row level security`.execute(db);
  await sql`create policy presales_demand_project_state_select on presales_demand_project_state for select using (organization_id = current_org_id())`.execute(
    db,
  );
  await sql`create policy presales_demand_project_state_insert on presales_demand_project_state for insert with check (organization_id = current_org_id())`.execute(
    db,
  );
  await sql`create policy presales_demand_project_state_update on presales_demand_project_state for update using (organization_id = current_org_id()) with check (organization_id = current_org_id())`.execute(
    db,
  );
  await sql`create policy presales_demand_project_state_delete on presales_demand_project_state for delete using (organization_id = current_org_id())`.execute(
    db,
  );
  await sql`grant select, insert, update, delete on presales_demand_project_state to cmcrm_app`.execute(
    db,
  );
  await sql`create trigger presales_demand_project_state_set_updated_at before update on presales_demand_project_state for each row execute function set_updated_at()`.execute(
    db,
  );

  // --- a memória das escritas -------------------------------------------------------------------
  await db.schema
    .createTable("presales_inbound_idempotency")
    .addColumn("id", "uuid", (c) => c.primaryKey().defaultTo(sql`gen_random_uuid()`))
    .addColumn("organization_id", "uuid", (c) =>
      c.notNull().references("organizations.id").onDelete("cascade"),
    )
    .addColumn("idempotency_key", "text", (c) => c.notNull())
    // Qual caminho usou a chave. Duas rotas diferentes com a mesma chave são duas mensagens
    // diferentes, e tratá-las como a mesma devolveria a resposta errada para uma delas.
    .addColumn("scope", "text", (c) => c.notNull())
    // sha256 do corpo. É o que distingue a RETENTATIVA (mesma chave, mesmo corpo → devolve a
    // resposta guardada) do ERRO DE INTEGRAÇÃO (mesma chave, corpo diferente → 409). Sem ele, a
    // chave repetida com corpo novo passaria como se nada tivesse mudado.
    .addColumn("request_hash", "text", (c) => c.notNull())
    // `em_execucao` enquanto a primeira requisição trabalha; `concluida` quando ela respondeu.
    .addColumn("state", "text", (c) => c.notNull().defaultTo("em_execucao"))
    .addColumn("status_code", "integer")
    .addColumn("response", "jsonb")
    .addColumn("created_at", "timestamptz", (c) => c.notNull().defaultTo(sql`now()`))
    .addColumn("completed_at", "timestamptz")
    .execute();
  // Único por organização e por caminho — não global: a chave é um endereço dentro do tenant, e um
  // índice global deixaria uma organização descobrir a existência da outra por colisão de chave.
  // Mesmo raciocínio que a 0074 já aplicou a `demand_ref`.
  await sql`create unique index presales_inbound_idempotency_org_scope_key on presales_inbound_idempotency (organization_id, scope, idempotency_key)`.execute(
    db,
  );
  await sql`alter table presales_inbound_idempotency add constraint presales_inbound_idempotency_state_check check (state in ('em_execucao','concluida'))`.execute(
    db,
  );
  await sql`alter table presales_inbound_idempotency enable row level security`.execute(db);
  await sql`alter table presales_inbound_idempotency force row level security`.execute(db);
  await sql`create policy presales_inbound_idempotency_select on presales_inbound_idempotency for select using (organization_id = current_org_id())`.execute(
    db,
  );
  await sql`create policy presales_inbound_idempotency_insert on presales_inbound_idempotency for insert with check (organization_id = current_org_id())`.execute(
    db,
  );
  await sql`create policy presales_inbound_idempotency_update on presales_inbound_idempotency for update using (organization_id = current_org_id()) with check (organization_id = current_org_id())`.execute(
    db,
  );
  await sql`create policy presales_inbound_idempotency_delete on presales_inbound_idempotency for delete using (organization_id = current_org_id())`.execute(
    db,
  );
  await sql`grant select, insert, update, delete on presales_inbound_idempotency to cmcrm_app`.execute(
    db,
  );

  // --- resolver a organização antes de existir tenant --------------------------------------------
  // Só SELECT, e é o bastante: o handler lê `id`/`organization_id` por `demand_ref` e a partir daí
  // toda escrita acontece dentro de `withTenant`. Mesmo idioma das cinco `*_select_scheduler` que
  // já existem (migrations 0005, 0009, 0017, 0020, 0038).
  await sql`create policy presales_demands_select_scheduler on presales_demands for select using (current_setting('app.is_scheduler', true) = 'true')`.execute(
    db,
  );
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await sql`drop policy if exists presales_demands_select_scheduler on presales_demands`.execute(
    db,
  );
  await db.schema.dropTable("presales_inbound_idempotency").ifExists().execute();
  await db.schema.dropTable("presales_demand_project_state").ifExists().execute();
  await db.schema.dropTable("presales_demand_events").ifExists().execute();
}
