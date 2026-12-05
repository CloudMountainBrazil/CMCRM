import { Kysely, sql } from "kysely";

/**
 * D18 (obra CMSaaS Fase 2, contrato C1) — keyset da chave de licença, persistido na instalação.
 *
 * ## Entrada → processo → saída
 * 1. O heartbeat traz `license_keyset` + `license_keyset_signature`. O worker só aplica o que a RAIZ
 *    (ou a reserva) literal do build assinou, sem downgrade (ver `cmsaas-client.ts`).
 * 2. O aplicado fica nestas colunas de `platform_installation_status` (linha única, sem tenant e
 *    sem RLS — dado da INSTALAÇÃO, como o resto da tabela): o keyset inteiro (jsonb), a assinatura
 *    da raiz, a versão e quando foi aplicado. A versão vai de volta no próximo heartbeat
 *    (`applied_keyset_version`). A assinatura é guardada para o worker REVERIFICAR ao subir.
 * 3. Nada aqui é segredo: o keyset só contém chaves PÚBLICAS.
 *
 * `license_keyset_version` tem padrão 0 ("nenhum aplicado"): instalação existente continua
 * verificando pela chave legada até o 1º keyset.
 *
 * ## Reversão
 * `down()` remove as colunas. A instalação volta a depender só da chave legada do build.
 */
export async function up(db: Kysely<unknown>): Promise<void> {
  await sql`
    alter table platform_installation_status
      add column license_keyset jsonb,
      add column license_keyset_signature text,
      add column license_keyset_version integer not null default 0 check (license_keyset_version >= 0),
      add column license_keyset_applied_at timestamptz
  `.execute(db);
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await sql`
    alter table platform_installation_status
      drop column license_keyset_applied_at,
      drop column license_keyset_version,
      drop column license_keyset_signature,
      drop column license_keyset
  `.execute(db);
}
