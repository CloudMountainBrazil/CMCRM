import "dotenv/config";
import { Client } from "pg";

// DDL de role não aceita bind parameter para a senha — limitação do protocolo do Postgres.
// A senha vem de APP_DATABASE_URL (variável de ambiente do operador, nunca de entrada de
// usuário/aplicação), então a regra "nenhuma string SQL montada com entrada" (doc 06 §7.2)
// não se aplica a este script de bootstrap de infraestrutura. Mesmo assim, escapamos aspas
// simples por disciplina (padrão copiado do Spike 2, ADR 0002).
function escapeLiteral(value: string): string {
  return value.replace(/'/g, "''");
}

async function main() {
  const migratorUrl = process.env.MIGRATOR_DATABASE_URL;
  const appUrl = process.env.APP_DATABASE_URL;
  if (!migratorUrl || !appUrl) throw new Error("MIGRATOR_DATABASE_URL e APP_DATABASE_URL precisam estar no .env");

  const appPassword = new URL(appUrl).password;
  if (!appPassword) throw new Error("APP_DATABASE_URL precisa ter senha");

  const client = new Client({ connectionString: migratorUrl });
  await client.connect();
  try {
    const { rows } = await client.query("select 1 from pg_roles where rolname = 'cmcrm_app'");
    if (rows.length === 0) {
      // NOSUPERUSER NOBYPASSRLS explícitos: owner/superuser sempre ignoram RLS no Postgres,
      // mesmo com FORCE ROW LEVEL SECURITY — se cmcrm_app fosse qualquer um dos dois, a
      // fronteira de tenant inteira seria inválida (ADR 0002 §3.1).
      await client.query(
        `create role cmcrm_app login nosuperuser nocreatedb nocreaterole nobypassrls password '${escapeLiteral(appPassword)}'`,
      );
      console.log("role cmcrm_app criada");
    } else {
      await client.query(`alter role cmcrm_app with password '${escapeLiteral(appPassword)}'`);
      console.log("role cmcrm_app já existia, senha sincronizada com .env");
    }
    await client.query("grant usage on schema public to cmcrm_app");
  } finally {
    await client.end();
  }
}

main().catch((error: unknown) => {
  console.error(error);
  process.exit(1);
});
