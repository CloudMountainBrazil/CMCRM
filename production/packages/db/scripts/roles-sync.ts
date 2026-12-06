import type { Client } from "pg";

// DDL de role não aceita bind parameter para a senha (limitação do protocolo do Postgres). A senha
// vem do .env do operador, nunca de entrada de usuário; aspas simples escapadas por disciplina.
export function escapeLiteral(value: string): string {
  return value.replace(/'/g, "''");
}

export type RoleOutcome = "created" | "password-initial" | "password-forced" | "kept" | "absent";

export interface RoleSpec {
  name: string;
  password: string;
  /** true: cria a role se ausente (cmcrm_app). false: a role nasce numa migration; ausente = ignora. */
  createIfMissing: boolean;
  grants?: string[];
}

/**
 * Regra (F3-1b4, 06/12/2026): o caminho de migração NUNCA troca a senha de role que já tem senha.
 *  - role ausente e createIfMissing  -> cria com a senha do .env;
 *  - role existente SEM senha (nasceu `password null` numa migration) -> define a senha inicial;
 *  - role existente COM senha -> mantém (só os GRANTs, idempotentes);
 *  - `force` (comando explícito `roles:set-passwords`) -> ALTER ROLE ... PASSWORD sempre.
 * Ler `rolpassword` exige `pg_authid` (superusuário), o que a role migrator é por desenho (ADR 0002).
 */
export async function syncRole(
  client: Client,
  spec: RoleSpec,
  force: boolean,
): Promise<RoleOutcome> {
  const { rows } = await client.query<{ has_password: boolean }>(
    "select (rolpassword is not null) as has_password from pg_authid where rolname = $1",
    [spec.name],
  );
  const pwd = escapeLiteral(spec.password);
  let outcome: RoleOutcome;
  if (rows.length === 0) {
    if (!spec.createIfMissing) return "absent";
    // NOSUPERUSER NOBYPASSRLS explícitos: owner/superuser ignoram RLS mesmo com FORCE (ADR 0002 §3.1).
    await client.query(
      `create role ${spec.name} login nosuperuser nocreatedb nocreaterole nobypassrls password '${pwd}'`,
    );
    outcome = "created";
  } else if (force) {
    await client.query(`alter role ${spec.name} with login password '${pwd}'`);
    outcome = "password-forced";
  } else if (!rows[0]!.has_password) {
    await client.query(`alter role ${spec.name} with login password '${pwd}'`);
    outcome = "password-initial";
  } else {
    outcome = "kept";
  }
  for (const grant of spec.grants ?? []) await client.query(grant);
  return outcome;
}
