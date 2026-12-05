import { Kysely, sql } from "kysely";

/**
 * IAcache (D17, obra CMSaaS Fase 2, contratos C2+C3) — aditiva; nada existente é alterado além de
 * uma coluna com padrão em `ai_runs`.
 *
 * ## Entrada → processo → saída
 * 1. `platform_iacache` (linha única, sem tenant e sem RLS — dado da INSTALAÇÃO, como
 *    `platform_cmsaas_credential`): o par X25519 (privada cifrada por `integrations-security`,
 *    NUNCA no `.env`), a última configuração offline aceita (também cifrada: carrega a chave do
 *    provedor), a versão monotônica, o maior `issued_at` visto (relógio protegido) e o acumulado
 *    de gasto offline contra o teto. Lida pela API e pelo worker.
 * 2. `ai_offline_outbox`: cada chamada feita direto ao provedor vira UMA linha (`item_id` =
 *    "off:"+uuid) até o CMSaaS aceitar/duplicar (apaga) ou recusar (fica `dead` com o motivo).
 *    `batch_id`/`batch_sequence` congelam o lote, para o reenvio sair com o MESMO batch_id e o
 *    MESMO conteúdo (o servidor compara `items_sha256`).
 * 3. `ai_runs.origin` ('proxy' | 'offline'): a origem da execução, para o painel e o teto.
 *
 * `actor_ref` é dado pessoal (nome legível, D12): vive no outbox só até o envio e segue a mesma
 * regra do ai-proxy (declarado no inventário de dados).
 *
 * ## Reversão
 * `down()` remove as tabelas e a coluna. Linhas de outbox ainda não enviadas SE PERDEM: o gasto
 * offline não declarado deixaria de existir para o CMSaaS — reverter só com o outbox vazio.
 */
export async function up(db: Kysely<unknown>): Promise<void> {
  await sql`
    create table platform_iacache (
      id text primary key default 'singleton' check (id = 'singleton'),
      public_key_spki text,
      private_key_encrypted text,
      key_created_at timestamptz,
      config_version integer not null default 0,
      max_issued_at timestamptz,
      config_status text not null default 'none' check (config_status in ('none', 'active', 'revoked')),
      config_kid text,
      config_issued_at timestamptz,
      config_expires_at timestamptz,
      config_encrypted text,
      offline_usage_usd numeric(16, 8) not null default 0,
      usage_batch_sequence bigint not null default 0,
      last_refusal text,
      last_refusal_at timestamptz,
      updated_at timestamptz not null default now()
    )
  `.execute(db);

  await sql`
    create table ai_offline_outbox (
      id uuid primary key default gen_random_uuid(),
      item_id text not null unique check (item_id like 'off:%'),
      occurred_at timestamptz not null,
      offline_config_version integer not null,
      task_type text not null,
      provider text not null,
      model text not null,
      input_tokens integer not null default 0,
      output_tokens integer not null default 0,
      cache_read_tokens integer not null default 0,
      cache_write_tokens integer not null default 0,
      duration_ms integer not null default 0,
      status text not null default 'ok',
      actor_ref text,
      agent_key text,
      trigger_type text,
      estimated_billed_usd numeric(16, 8) not null,
      state text not null default 'pending' check (state in ('pending', 'dead')),
      batch_id uuid,
      batch_sequence bigint,
      attempts integer not null default 0,
      last_attempt_at timestamptz,
      last_error text,
      dead_reason text,
      dead_at timestamptz,
      created_at timestamptz not null default now()
    )
  `.execute(db);
  await sql`create index ai_offline_outbox_pending_idx on ai_offline_outbox (state, occurred_at, item_id)`.execute(
    db,
  );
  await sql`create index ai_offline_outbox_batch_idx on ai_offline_outbox (batch_id) where batch_id is not null`.execute(
    db,
  );

  await sql`alter table ai_runs add column origin text not null default 'proxy' check (origin in ('proxy', 'offline'))`.execute(
    db,
  );

  await sql`grant select, insert, update on platform_iacache to cmcrm_app`.execute(db);
  await sql`grant select, insert, update, delete on ai_offline_outbox to cmcrm_app`.execute(db);
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await sql`alter table ai_runs drop column origin`.execute(db);
  await sql`drop table ai_offline_outbox`.execute(db);
  await sql`drop table platform_iacache`.execute(db);
}
