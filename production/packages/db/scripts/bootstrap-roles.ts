import "dotenv/config";
import { Client } from "pg";

// DDL de role não aceita bind parameter para a senha — limitação do protocolo do Postgres.
// A senha vem de APP_DATABASE_URL/BOOTSTRAP_DATABASE_URL (variável de ambiente do
// operador, nunca de entrada de usuário/aplicação), então a regra "nenhuma string SQL
// montada com entrada" (doc 06 §7.2) não se aplica a este script de bootstrap de
// infraestrutura. Mesmo assim, escapamos aspas simples por disciplina (padrão copiado do
// Spike 2, ADR 0002).
function escapeLiteral(value: string): string {
  return value.replace(/'/g, "''");
}

async function ensureAppRole(
  client: Client,
  roleName: string,
  password: string,
  extraGrants: string[],
): Promise<void> {
  const { rows } = await client.query("select 1 from pg_roles where rolname = $1", [roleName]);
  if (rows.length === 0) {
    // NOSUPERUSER NOBYPASSRLS explícitos: owner/superuser sempre ignoram RLS no Postgres,
    // mesmo com FORCE ROW LEVEL SECURITY — se uma dessas roles fosse qualquer um dos dois,
    // a fronteira de tenant inteira seria inválida (ADR 0002 §3.1).
    await client.query(
      `create role ${roleName} login nosuperuser nocreatedb nocreaterole nobypassrls password '${escapeLiteral(password)}'`,
    );
    console.log(`role ${roleName} criada`);
  } else {
    await client.query(`alter role ${roleName} with password '${escapeLiteral(password)}'`);
    console.log(`role ${roleName} já existia, senha sincronizada com .env`);
  }
  for (const grant of extraGrants) {
    await client.query(grant);
  }
}

async function main() {
  const migratorUrl = process.env.MIGRATOR_DATABASE_URL;
  const appUrl = process.env.APP_DATABASE_URL;
  const bootstrapUrl = process.env.BOOTSTRAP_DATABASE_URL;
  const retentionUrl = process.env.RETENTION_DATABASE_URL;
  if (!migratorUrl || !appUrl || !bootstrapUrl || !retentionUrl) {
    throw new Error(
      "MIGRATOR_DATABASE_URL, APP_DATABASE_URL, BOOTSTRAP_DATABASE_URL e RETENTION_DATABASE_URL precisam estar no .env",
    );
  }

  const appPassword = new URL(appUrl).password;
  const bootstrapPassword = new URL(bootstrapUrl).password;
  const retentionPassword = new URL(retentionUrl).password;
  if (!appPassword) throw new Error("APP_DATABASE_URL precisa ter senha");
  if (!bootstrapPassword) throw new Error("BOOTSTRAP_DATABASE_URL precisa ter senha");
  if (!retentionPassword) throw new Error("RETENTION_DATABASE_URL precisa ter senha");

  const client = new Client({ connectionString: migratorUrl });
  await client.connect();
  try {
    await ensureAppRole(client, "cmcrm_app", appPassword, [
      "grant usage on schema public to cmcrm_app",
    ]);
    // cmcrm_bootstrap é criada de verdade (role + grants de INSERT em
    // organizations/users/teams + policy dedicada) pela migration 0003 — este script só
    // garante que ela já EXISTE (com `login` desabilitado por padrão, sem senha) antes de
    // qualquer migration rodar, e sincroniza a senha real depois. Se a migration 0003
    // ainda não rodou, a role não existe e este passo é ignorado (idempotente).
    const { rows } = await client.query("select 1 from pg_roles where rolname = 'cmcrm_bootstrap'");
    if (rows.length > 0) {
      // Ver justificativa no topo do arquivo: senha vem de env var do operador (não de
      // entrada de usuário), sem bind param possível nesta DDL; aspas simples escapadas.
      // eslint-disable-next-line sonarjs/sql-queries
      await client.query(
        `alter role cmcrm_bootstrap with login password '${escapeLiteral(bootstrapPassword)}'`,
      );
      console.log("role cmcrm_bootstrap: senha sincronizada com .env");
    } else {
      console.log(
        "role cmcrm_bootstrap ainda não existe (roda a migration 0003 e execute este script de novo)",
      );
    }

    // cmcrm_retention: mesma mecânica de cmcrm_bootstrap acima — a role e seus grants nascem
    // na migration 0038 (Fase 1 do doc 14, retenção de `audit_log`), aqui só se sincroniza a
    // senha real do .env. Idempotente enquanto a migration não rodou.
    const retention = await client.query(
      "select 1 from pg_roles where rolname = 'cmcrm_retention'",
    );
    if (retention.rows.length > 0) {
      // eslint-disable-next-line sonarjs/sql-queries
      await client.query(
        `alter role cmcrm_retention with login password '${escapeLiteral(retentionPassword)}'`,
      );
      console.log("role cmcrm_retention: senha sincronizada com .env");
    } else {
      console.log(
        "role cmcrm_retention ainda não existe (roda a migration 0038 e execute este script de novo)",
      );
    }
  } finally {
    await client.end();
  }
}

main().catch((error: unknown) => {
  console.error(error);
  process.exit(1);
});
