import { sql, type Kysely } from "kysely";

/**
 * F4 do programa "a autenticação volta para dentro de cada produto" (doc 17 do CMSaaS,
 * 01/09/2026) — o CMCRM passa a guardar a própria credencial.
 *
 * A F3 deixou a POLÍTICA pronta (`password_policies`, migration 0083) e deixou de fora, de
 * propósito, tudo que só teria valor quando existisse senha para guardar. É isso que entra aqui.
 *
 * ## O que esta migration cria, e por que cada peça é como é
 *
 * **`users.password_hash` / `password_changed_at` / `must_change_password`.** Três colunas
 * NULÁVEIS (a terceira com default `false`): a instalação já tem usuários, e nenhum deles tem
 * senha neste produto — nasceram no Keycloak. `password_hash` nulo é o estado real de "conta sem
 * credencial local", diferente de "senha em branco"; o login recusa os dois com a MESMA resposta,
 * de propósito, porque distinguir contaria a um estranho quais e-mails ainda não têm senha.
 * `password_changed_at` nulo conta como VENCIDA quando há validade configurada (`senhaExpirada`),
 * e não como recém-trocada — o contrário daria vida eterna justamente às contas mais antigas.
 *
 * **`password_history`.** Mesma forma dos outros dois produtos: uma linha por senha que já valeu,
 * podada a cada gravação para exatamente `historico_de_reuso` entradas. Duas regras que o schema
 * não impõe sozinho e o código impõe (`AuthService`): a tabela guarda a senha NOVA (as "últimas
 * 5" incluem a que acabou de valer), e NENHUMA rota devolve esta coluna. RLS forçada e as quatro
 * policies do padrão desta base (migration 0038): hash de senha de uma organização não é legível
 * de outra.
 *
 * **`user_sessions`.** O refresh token, guardado como HASH (nunca em claro — quem lesse a tabela
 * teria a sessão de todo mundo). Sem `deleteFrom` no logout: a linha fica com `revoked_at`, para
 * que "esta sessão foi encerrada" seja distinguível de "esta sessão nunca existiu".
 *
 * **`user_sessions` NÃO tem RLS, e isso é uma decisão, não um esquecimento.** RLS recorta por
 * `current_org_id()`, que é justamente o que ainda não se sabe no momento em que a sessão é
 * consultada: é a linha da sessão que ESTABELECE o tenant do refresh. Uma policy por tenant aqui
 * devolveria zero linhas em todo refresh, e a alternativa (o cliente informar a organização junto
 * do token) deixaria o chamador escolher o próprio recorte — exatamente o que a fronteira existe
 * para impedir. O que substitui a policy: toda consulta é por `id` da sessão (que só quem tem o
 * token possui), o segredo é comparado por hash, e `organization_id`/`user_id` da linha são a
 * FONTE do contexto daí em diante, nunca um parâmetro da requisição.
 *
 * **`platform_operators`.** O papel que atravessa organizações — o que era `realm_access.roles`
 * no token do Keycloak e continua sendo, no contrato, depois desta fase. Não é coluna de `users`
 * porque `users` é por organização (RLS), e um direito que vale para a instalação inteira morando
 * numa tabela recortada por tenant é uma mentira de escopo: haveria uma linha por organização
 * dizendo a mesma coisa, livres para divergir. Tabela global, sem RLS, chaveada por e-mail —
 * o mesmo identificador que já liga token e `users` em todo este sistema.
 *
 * **A policy `users_select_auth`.** O login recebe um e-mail e uma senha, e não sabe a
 * organização — descobri-la É o trabalho. `users` tem RLS forçada, então sem uma policy a
 * consulta devolve zero linhas e ninguém entra nunca. Em vez de um role Postgres com BYPASSRLS
 * (superfície de privilégio permanente), reusa o MESMO idioma já provado nesta base para o caso
 * "não há UM tenant ainda": GUC transaction-local (`app.is_authenticating`) mais uma policy
 * PERMISSIVA e SÓ DE SELECT — o mesmo desenho de `organizations_select_scheduler` (migration
 * 0005) e das outras quatro `*_select_scheduler`.
 *
 * O risco que ela abre é o mesmo daquelas, e vale registrar com o mesmo nome: dentro de um bloco
 * `withAuth()`, `cmcrm_app` pode ler QUALQUER coluna de QUALQUER organização em `users`. O
 * controle é o mesmo: um único call site real (`AuthService.candidatosPorEmail`), que seleciona
 * as colunas nominalmente, e um teste de allowlist (`apps/api/test/unit/with-auth-allowlist.spec.ts`)
 * que quebra a CI se outro arquivo passar a chamar `withAuth`.
 */
export async function up(db: Kysely<unknown>): Promise<void> {
  await db.schema
    .alterTable("users")
    .addColumn("password_hash", "text")
    .addColumn("password_changed_at", "timestamptz")
    .addColumn("must_change_password", "boolean", (c) => c.notNull().defaultTo(false))
    .execute();

  await db.schema
    .createTable("password_history")
    .addColumn("id", "uuid", (c) => c.primaryKey().defaultTo(sql`gen_random_uuid()`))
    .addColumn("organization_id", "uuid", (c) =>
      c.notNull().references("organizations.id").onDelete("cascade"),
    )
    .addColumn("user_id", "uuid", (c) => c.notNull().references("users.id").onDelete("cascade"))
    .addColumn("password_hash", "text", (c) => c.notNull())
    .addColumn("created_at", "timestamptz", (c) => c.notNull().defaultTo(sql`now()`))
    .execute();

  // A poda lê "as N mais recentes deste usuário" a cada troca — sem este índice ela é um
  // sequential scan numa tabela que só cresce.
  await sql`create index password_history_user_created_idx on password_history (user_id, created_at desc)`.execute(
    db,
  );
  await sql`create index password_history_organization_idx on password_history (organization_id)`.execute(
    db,
  );

  await sql`alter table password_history enable row level security`.execute(db);
  await sql`alter table password_history force row level security`.execute(db);
  await sql`create policy password_history_select on password_history for select using (organization_id = current_org_id())`.execute(
    db,
  );
  await sql`create policy password_history_insert on password_history for insert with check (organization_id = current_org_id())`.execute(
    db,
  );
  await sql`create policy password_history_update on password_history for update using (organization_id = current_org_id()) with check (organization_id = current_org_id())`.execute(
    db,
  );
  await sql`create policy password_history_delete on password_history for delete using (organization_id = current_org_id())`.execute(
    db,
  );
  await sql`grant select, insert, update, delete on password_history to cmcrm_app`.execute(db);

  await db.schema
    .createTable("user_sessions")
    .addColumn("id", "uuid", (c) => c.primaryKey().defaultTo(sql`gen_random_uuid()`))
    .addColumn("organization_id", "uuid", (c) =>
      c.notNull().references("organizations.id").onDelete("cascade"),
    )
    .addColumn("user_id", "uuid", (c) => c.notNull().references("users.id").onDelete("cascade"))
    /**
     * SHA-256 do segredo do refresh token, nunca o segredo. É hash simples e não scrypt de
     * propósito: o valor guardado é uma cadeia aleatória de 256 bits gerada pelo servidor, não
     * uma senha escolhida por gente — não há dicionário para atacar, e um scrypt por refresh
     * custaria ~100ms num caminho que roda a cada renovação de token.
     */
    .addColumn("refresh_token_hash", "text", (c) => c.notNull())
    .addColumn("created_at", "timestamptz", (c) => c.notNull().defaultTo(sql`now()`))
    .addColumn("expires_at", "timestamptz", (c) => c.notNull())
    .addColumn("last_used_at", "timestamptz")
    .addColumn("revoked_at", "timestamptz")
    /** Por que a sessão acabou: 'logout' | 'rotacao' | 'troca-de-senha' | 'desativacao' | 'reuso-detectado'. */
    .addColumn("revoked_reason", "text")
    .addColumn("user_agent", "text")
    .addColumn("ip", "text")
    .execute();

  await sql`create unique index user_sessions_refresh_hash_idx on user_sessions (refresh_token_hash)`.execute(
    db,
  );
  await sql`create index user_sessions_user_idx on user_sessions (user_id, created_at desc)`.execute(
    db,
  );
  await sql`grant select, insert, update, delete on user_sessions to cmcrm_app`.execute(db);

  await db.schema
    .createTable("platform_operators")
    .addColumn("email", "text", (c) => c.primaryKey())
    .addColumn("created_at", "timestamptz", (c) => c.notNull().defaultTo(sql`now()`))
    .addColumn("note", "text")
    .execute();
  await sql`grant select, insert, delete on platform_operators to cmcrm_app`.execute(db);

  await sql`create policy users_select_auth on users for select using (current_setting('app.is_authenticating', true) = 'true')`.execute(
    db,
  );
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await sql`drop policy if exists users_select_auth on users`.execute(db);
  await db.schema.dropTable("platform_operators").ifExists().execute();
  await db.schema.dropTable("user_sessions").ifExists().execute();
  await db.schema.dropTable("password_history").ifExists().execute();
  await db.schema
    .alterTable("users")
    .dropColumn("must_change_password")
    .dropColumn("password_changed_at")
    .dropColumn("password_hash")
    .execute();
}
