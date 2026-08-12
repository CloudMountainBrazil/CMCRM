import { Kysely, sql } from "kysely";

/**
 * Fase 3 do plano de produção (doc 14 §2, escopo 1 / decisão D01) — **uma credencial de IA por
 * provedor**, em vez da chave única de hoje.
 *
 * O que existe antes desta migration: `organizations.ai_byo_provider` +
 * `ai_byo_api_key_ciphertext` + `ai_byo_configured_at`, ou seja **uma** chave BYO por
 * organização, com o provedor dela como atributo. Cadastrar a chave da Anthropic apagava a da
 * OpenAI. Isso conflita com duas coisas já entregues:
 *
 * 1. **D01** ("uma por provider, até 3, lista sempre mostrando os 3").
 * 2. O **fallback entre provedores** que a Fase 2 entregou em `runAiAgentActivity`: ele monta
 *    uma lista ordenada de credenciais e cai para a próxima quando o provedor recusa de forma
 *    definitiva (401/403/404). Com uma chave única a lista nunca passava de duas entradas
 *    (a BYO + a chave de plataforma da OpenAI) — o mecanismo estava pronto e sem matéria-prima.
 *
 * Modelo: tabela própria com `unique (organization_id, provider)`. Não é jsonb numa coluna da
 * organização porque cada credencial tem estado de verificação próprio (quando foi testada,
 * se passou, com que modelo, qual erro) e porque a trilha de auditoria por linha é o que o
 * D03 exige — um jsonb daria um único registro "ai_credentials mudou" sem dizer qual.
 *
 * **Write-only (D03)**: o ciphertext nunca volta ao front. A API devolve
 * `configured`/`maskedHint`/estado do teste; o `masked_hint` é gravado NO MOMENTO do cadastro
 * (últimos 4 caracteres) justamente para a tela poder mostrar algo sem decifrar nada. Decifrar
 * só acontece dentro do worker (chamada real ao provedor) e no "testar conexão".
 *
 * **Estado do teste de conexão** (`last_test_*`) mora aqui, na credencial, e é o que fecha a
 * pendência §4.3 item 15 (adapters Anthropic/Gemini marcados como NÃO VERIFICADOS pela Fase 2):
 * `PROVIDER_VERIFICATION` continua sendo a verdade sobre o *adaptador* (afirmação do
 * fornecedor do código, igual para toda instalação), e estas colunas são a verdade sobre *esta
 * credencial nesta organização*. São dois fatos diferentes e a tela mostra os dois — não se
 * cria um segundo estado paralelo para a mesma coisa, como o §2 da fase pede explicitamente.
 *
 * Migração de dado REAL: a chave BYO existente de cada organização é copiada para cá antes de
 * as colunas antigas serem removidas. Nenhuma organização perde a credencial que já usava.
 * Como o ciphertext é AES-256-GCM com a mesma chave (`INTEGRATIONS_TOKEN_ENCRYPTION_KEY`), o
 * blob é transportado como está — não é preciso decifrar para migrar.
 *
 * ⚠ `masked_hint` das linhas migradas fica nulo: o hint só é derivável da chave em claro, e
 * esta migration não decifra nada. A tela trata nulo como "cadastrada" sem mostrar hint, e o
 * hint aparece no próximo salvamento da chave.
 */
export async function up(db: Kysely<unknown>): Promise<void> {
  await db.schema
    .createTable("ai_credentials")
    .addColumn("id", "uuid", (c) => c.primaryKey().defaultTo(sql`gen_random_uuid()`))
    .addColumn("organization_id", "uuid", (c) =>
      c.notNull().references("organizations.id").onDelete("cascade"),
    )
    // 'openai' | 'anthropic' | 'gemini' — os 3 de D01. Texto, não enum: um provedor novo é
    // uma entrada no catálogo de modelos, não uma migration (mesma disciplina de `ai_runs`).
    .addColumn("provider", "text", (c) => c.notNull())
    .addColumn("api_key_ciphertext", "text", (c) => c.notNull())
    // Últimos 4 caracteres da chave, gravados no cadastro. É o único resquício da chave que
    // pode voltar ao front (D03: write-only) — nunca o suficiente para reconstruir a chave.
    .addColumn("masked_hint", "text")
    .addColumn("configured_at", "timestamptz", (c) => c.notNull().defaultTo(sql`now()`))
    // Quem cadastrou. `set null` porque a Fase 1 tornou a remoção de usuário possível e a
    // credencial não deve morrer com quem a cadastrou.
    .addColumn("configured_by_user_id", "uuid", (c) =>
      c.references("users.id").onDelete("set null"),
    )
    // Resultado do último "testar conexão" REAL contra o provedor (D03). Nulo = nunca testada.
    .addColumn("last_test_at", "timestamptz")
    .addColumn("last_test_ok", "boolean")
    // Modelo realmente usado no teste — o teste faz a chamada mais barata possível do
    // provedor, e saber com que modelo ela passou importa quando há override por tarefa.
    .addColumn("last_test_model", "text")
    // Mensagem de erro JÁ SANITIZADA (a Fase 2 corrigiu como Médio de segurança justamente o
    // corpo bruto de erro do provedor chegando ao usuário — ver §5 da Fase 2). Nunca o body cru.
    .addColumn("last_test_error", "text")
    .addColumn("updated_at", "timestamptz", (c) => c.notNull().defaultTo(sql`now()`))
    .addUniqueConstraint("ai_credentials_org_provider_key", ["organization_id", "provider"])
    .execute();

  await db.schema
    .createIndex("ai_credentials_org_idx")
    .on("ai_credentials")
    .columns(["organization_id"])
    .execute();

  await sql`
    create trigger ai_credentials_set_updated_at
      before update on ai_credentials
      for each row execute function set_updated_at()
  `.execute(db);

  await sql`alter table ai_credentials enable row level security`.execute(db);
  await sql`alter table ai_credentials force row level security`.execute(db);
  await sql`create policy ai_credentials_select on ai_credentials for select using (organization_id = current_org_id())`.execute(
    db,
  );
  await sql`create policy ai_credentials_insert on ai_credentials for insert with check (organization_id = current_org_id())`.execute(
    db,
  );
  await sql`create policy ai_credentials_update on ai_credentials for update using (organization_id = current_org_id()) with check (organization_id = current_org_id())`.execute(
    db,
  );
  await sql`create policy ai_credentials_delete on ai_credentials for delete using (organization_id = current_org_id())`.execute(
    db,
  );
  await sql`grant select, insert, update, delete on ai_credentials to cmcrm_app`.execute(db);

  /**
   * D03 exige "toda operação em audit_log". O trigger genérico de 0013/0035 grava
   * `to_jsonb(old)`/`to_jsonb(new)` da linha inteira — o que nesta tabela significaria
   * **escrever o ciphertext da chave no ledger**. §4.3 item 9 já registra a concentração de
   * dado pessoal em `audit_log` como problema estrutural; material criptográfico ali seria
   * pior, e o ledger é imutável para `cmcrm_app` (não daria para limpar depois).
   *
   * Por isso esta tabela tem função de captura PRÓPRIA. Ela mantém o mesmo formato
   * `{old, new}` que a trilha de auditoria da Administração já sabe renderizar, mas cada
   * lado é uma projeção **sem** `api_key_ciphertext` e **sem** `masked_hint` — registra o
   * fato (provedor, quem, quando, resultado do teste), nunca o segredo.
   *
   * `to_jsonb(x) - 'coluna'` remove a chave do objeto; é o mesmo mecanismo usado para não
   * precisar listar à mão toda coluna nova que a tabela venha a ganhar (uma coluna nova
   * aparece na trilha por padrão; um segredo novo precisa ser adicionado a esta subtração).
   */
  await sql`
    create or replace function audit_log_capture_ai_credentials() returns trigger as $$
    declare
      v_org_id uuid;
      v_actor uuid;
      v_request_id text;
      v_trace_id text;
    begin
      v_org_id := coalesce(new.organization_id, old.organization_id);
      begin
        v_actor := nullif(current_setting('app.current_actor_user_id', true), '')::uuid;
      exception when others then
        v_actor := null;
      end;
      v_request_id := nullif(current_setting('app.current_request_id', true), '');
      v_trace_id := nullif(current_setting('app.current_trace_id', true), '');
      insert into audit_log (organization_id, actor_user_id, action, entity_table, entity_id, changes, request_id, trace_id)
      values (
        v_org_id,
        v_actor,
        lower(tg_op),
        tg_table_name,
        coalesce(new.id, old.id),
        jsonb_build_object(
          'old', case when tg_op = 'INSERT' then null
                      else (to_jsonb(old) - 'api_key_ciphertext' - 'masked_hint') end,
          'new', case when tg_op = 'DELETE' then null
                      else (to_jsonb(new) - 'api_key_ciphertext' - 'masked_hint') end),
        v_request_id,
        v_trace_id
      );
      return coalesce(new, old);
    end;
    $$ language plpgsql
  `.execute(db);

  await sql`
    create trigger ai_credentials_audit
      after insert or update or delete on ai_credentials
      for each row execute function audit_log_capture_ai_credentials()
  `.execute(db);

  // Migração real do dado existente: uma linha por organização que tinha chave BYO.
  await sql`
    insert into ai_credentials (organization_id, provider, api_key_ciphertext, configured_at)
    select id, ai_byo_provider, ai_byo_api_key_ciphertext, coalesce(ai_byo_configured_at, now())
      from organizations
     where ai_byo_api_key_ciphertext is not null
       and ai_byo_provider is not null
  `.execute(db);

  await db.schema
    .alterTable("organizations")
    .dropColumn("ai_byo_provider")
    .dropColumn("ai_byo_api_key_ciphertext")
    .dropColumn("ai_byo_configured_at")
    .execute();
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await db.schema
    .alterTable("organizations")
    .addColumn("ai_byo_provider", "text")
    .addColumn("ai_byo_api_key_ciphertext", "text")
    .addColumn("ai_byo_configured_at", "timestamptz")
    .execute();

  // Volta apenas UMA credencial por organização (a mais recentemente configurada) — o
  // esquema antigo não sabe representar mais de uma. Perda de dado inerente ao rollback.
  await sql`
    update organizations o
       set ai_byo_provider = c.provider,
           ai_byo_api_key_ciphertext = c.api_key_ciphertext,
           ai_byo_configured_at = c.configured_at
      from (
        select distinct on (organization_id) organization_id, provider, api_key_ciphertext, configured_at
          from ai_credentials
         order by organization_id, configured_at desc
      ) c
     where c.organization_id = o.id
  `.execute(db);

  await sql`drop trigger if exists ai_credentials_audit on ai_credentials`.execute(db);
  await sql`drop function if exists audit_log_capture_ai_credentials()`.execute(db);
  await db.schema.dropTable("ai_credentials").execute();
}
