import { sql, type Kysely } from "kysely";

/**
 * Fase 2 de `fleet-manager:docs/cdc/14-integracao-cmcrm.md` (ADR 0013 §2.2 e §2.4): o CMCRM passa
 * a **ouvir** o CMSaaS — mensagens e comandos — e a chave da API que fala com ele sai do
 * `process.env` e passa a viver aqui, cifrada.
 *
 * As três tabelas seguem o precedente da migration 0014 (`platform_installation_status`): **sem
 * `organization_id` e sem RLS**. O dado não é de um tenant, é da INSTALAÇÃO inteira — existe uma
 * API key por deploy (ADR 0011 §5/§6), uma mensagem do CMSaaS é endereçada à instalação, e um
 * comando manda a instalação fazer algo. Repetir o raciocínio aqui em vez de só apontar para lá:
 * quem ler esta migration primeiro precisa entender por que estas tabelas são exceção.
 *
 * ## Por que `platform_messages` precisa existir, e não é escolha de desenho
 *
 * O CMSaaS busca as mensagens a entregar com `deliveries: { none: { installationId } }` e grava a
 * entrega no MESMO instante em que coloca a mensagem no corpo da resposta
 * (`fleet_message_deliveries`, `server/routes/heartbeat.ts`). Ou seja: **a entrega é única**. O
 * heartbeat seguinte não traz de volta o que já foi entregue. O que o CMCRM não gravar na recepção
 * some para sempre, sem erro nenhum em lugar nenhum — que é exatamente o que vinha acontecendo,
 * porque `HeartbeatResponse` nem conhecia o campo `messages`.
 *
 * `cmsaas_message_id` é único: se uma mensagem for reentregue (o CMSaaS já controla isso, mas o
 * seguro é barato), o insert não duplica o aviso na tela.
 *
 * `signature_ok` guarda se a mensagem chegou dentro de um envelope Ed25519 válido (campo
 * `messages_signature`, criado nesta mesma fase do lado CMSaaS). A mensagem é persistida
 * **mesmo quando a assinatura não confere** — a entrega é única, e descartar seria destruir dado
 * de forma irreversível por causa de uma falha que pode ser transitória. Quem decide o que fazer
 * com ela é a camada de exibição: só mensagem verificada vira aviso para o usuário final; as
 * outras ficam visíveis apenas ao administrador, marcadas, no histórico da Subscrição.
 *
 * ## Por que `platform_commands` guarda o que foi feito, e não só o que chegou
 *
 * `apply_update` faz checkout, build e restart. Nesta fase o CMCRM **não executa** nenhum comando:
 * o Sistema de Atualização é a Fase 5, e o modo de produção do CMCRM está declaradamente fora da
 * frente (D5). Registrar `outcome` explicitamente é o que impede que "confirmado" seja lido como
 * "aplicado" daqui a três meses — o `ack` que o CMSaaS recebe significa *recebi e resolvi o que
 * fazer com isto*, e a linha aqui diz o que foi resolvido.
 *
 * ## Por que a credencial tem tabela própria, e não uma coluna em `platform_installation_status`
 *
 * Aquela tabela é **cache**: cada heartbeat a reescreve inteira a partir do que o CMSaaS respondeu.
 * Uma credencial no meio de um cache é uma credencial que um caminho de escrita descuidado apaga.
 * Singleton pelo mesmo `check` da 0014, cifrada com `integrations-security` (AES-256-GCM, o mesmo
 * `INTEGRATIONS_TOKEN_ENCRYPTION_KEY` que `ai_credentials` já usa), e write-only na API: o
 * ciphertext nunca sai do backend, só os últimos 4 caracteres.
 *
 * Sem trigger de auditoria genérico (migration 0013) em `platform_messages`/`platform_commands`
 * pelo mesmo motivo da 0014: quem escreve é o scheduler, não uma pessoa. `platform_cmsaas_credential`
 * é o oposto — é uma pessoa trocando uma credencial — e por isso guarda `updated_by_user_id` e
 * `updated_at` na própria linha, além do `audit_log` que o serviço grava explicitamente.
 */
export async function up(db: Kysely<unknown>): Promise<void> {
  await db.schema
    .createTable("platform_messages")
    .addColumn("id", "text", (c) => c.primaryKey())
    .addColumn("cmsaas_message_id", "text", (c) => c.notNull().unique())
    .addColumn("audience", "text", (c) => c.notNull())
    .addColumn("body", "text", (c) => c.notNull())
    .addColumn("remote_created_at", "timestamptz")
    .addColumn("expires_at", "timestamptz")
    .addColumn("signature_ok", "boolean", (c) => c.notNull().defaultTo(false))
    .addColumn("received_at", "timestamptz", (c) => c.notNull().defaultTo(sql`now()`))
    .execute();

  await sql`create index platform_messages_received_at_idx on platform_messages(received_at desc)`.execute(
    db,
  );

  await db.schema
    .createTable("platform_commands")
    .addColumn("id", "text", (c) => c.primaryKey())
    .addColumn("cmsaas_command_id", "text", (c) => c.notNull().unique())
    .addColumn("type", "text", (c) => c.notNull())
    .addColumn("payload", "jsonb")
    .addColumn("received_at", "timestamptz", (c) => c.notNull().defaultTo(sql`now()`))
    // O que o CMCRM decidiu fazer com o comando. Nesta fase nenhum comando é EXECUTADO (o Sistema
    // de Atualização é a Fase 5, D5): `registrado_sem_executor` é o desfecho honesto de um
    // `apply_update` que chegou, foi confirmado e não aplicou atualização nenhuma.
    .addColumn("outcome", "text", (c) => c.notNull())
    .addColumn("outcome_detail", "text")
    .addColumn("acked_at", "timestamptz")
    .addColumn("ack_ok", "boolean")
    .addColumn("ack_error", "text")
    .execute();

  await sql`create index platform_commands_received_at_idx on platform_commands(received_at desc)`.execute(
    db,
  );

  await db.schema
    .createTable("platform_cmsaas_credential")
    .addColumn("id", "text", (c) => c.primaryKey().defaultTo("singleton"))
    .addColumn("api_key_encrypted", "text", (c) => c.notNull())
    .addColumn("masked_hint", "text")
    .addColumn("updated_at", "timestamptz", (c) => c.notNull().defaultTo(sql`now()`))
    .addColumn("updated_by_user_id", "uuid")
    .execute();

  await sql`alter table platform_cmsaas_credential add constraint platform_cmsaas_credential_singleton check (id = 'singleton')`.execute(
    db,
  );

  await sql`grant select, insert, update on platform_messages to cmcrm_app`.execute(db);
  await sql`grant select, insert, update on platform_commands to cmcrm_app`.execute(db);
  await sql`grant select, insert, update on platform_cmsaas_credential to cmcrm_app`.execute(db);
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await db.schema.dropTable("platform_cmsaas_credential").execute();
  await db.schema.dropTable("platform_commands").execute();
  await db.schema.dropTable("platform_messages").execute();
}
