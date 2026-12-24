import "dotenv/config";
import { Client } from "pg";
import { assertPasswordWorks, syncRole, type RoleOutcome } from "./roles-sync.js";

/**
 * Provisionamento de roles do CMCRM. Rodado na instalação (antes e depois do migrate) e em upgrades.
 *
 * SEGURANÇA DE SENHA (F3-1b4, 06/12/2026): por padrão este script NUNCA altera a senha de uma role
 * que já tem senha — só cria role ausente (cmcrm_app), define a senha inicial de role que a migration
 * criou sem senha (`password null`) e reaplica GRANTs idempotentes. Rodar com o .env errado (outra
 * senha) num ambiente em pé não derruba mais a API. Para TROCAR senha de propósito, comando explícito
 * e separado: `pnpm --filter db run roles:set-passwords` (flag `--set-passwords`).
 */
const MENSAGEM: Record<RoleOutcome, string> = {
  created: "criada",
  "password-initial": "já existia sem senha, senha inicial definida a partir do .env",
  "password-forced": "senha REDEFINIDA a partir do .env (--set-passwords)",
  kept: "já existe com senha, senha mantida (use --set-passwords para trocar)",
  absent: "ainda não existe (rode a migration que a cria e execute este script de novo)",
};

async function conectar(url: string): Promise<void> {
  const c = new Client({ connectionString: url });
  await c.connect();
  await c.end();
}

function senhaDe(variavel: string, url: string): string {
  const senha = decodeURIComponent(new URL(url).password);
  if (!senha) throw new Error(`${variavel} precisa ter senha`);
  return senha;
}

async function main() {
  const force = process.argv.includes("--set-passwords");
  const migratorUrl = process.env.MIGRATOR_DATABASE_URL;
  const appUrl = process.env.APP_DATABASE_URL;
  const bootstrapUrl = process.env.BOOTSTRAP_DATABASE_URL;
  const retentionUrl = process.env.RETENTION_DATABASE_URL;
  // Opcional: instalação sem integração com o CMIaM (`integration_mode='local'`) não precisa da
  // role do comando `cmiam-integration` (criada pela migration 0123 sem senha).
  const iamAdminUrl = process.env.IAM_ADMIN_DATABASE_URL;
  if (!migratorUrl || !appUrl || !bootstrapUrl || !retentionUrl) {
    throw new Error(
      "MIGRATOR_DATABASE_URL, APP_DATABASE_URL, BOOTSTRAP_DATABASE_URL e RETENTION_DATABASE_URL precisam estar no .env",
    );
  }

  const roles = [
    {
      name: "cmcrm_app",
      password: senhaDe("APP_DATABASE_URL", appUrl),
      createIfMissing: true,
      grants: ["grant usage on schema public to cmcrm_app"],
    },
    // Nascem nas migrations 0003 / 0038 / 0123 (sem senha); aqui só a senha inicial.
    {
      name: "cmcrm_bootstrap",
      password: senhaDe("BOOTSTRAP_DATABASE_URL", bootstrapUrl),
      createIfMissing: false,
    },
    {
      name: "cmcrm_retention",
      password: senhaDe("RETENTION_DATABASE_URL", retentionUrl),
      createIfMissing: false,
    },
    ...(iamAdminUrl
      ? [
          {
            name: "cmcrm_iam_admin",
            password: senhaDe("IAM_ADMIN_DATABASE_URL", iamAdminUrl),
            createIfMissing: false,
          },
        ]
      : []),
  ];

  const client = new Client({ connectionString: migratorUrl });
  await client.connect();
  try {
    for (const role of roles) {
      const outcome = await syncRole(client, role, force);
      console.log(`role ${role.name}: ${MENSAGEM[outcome]}`);
      if (outcome === "kept") await assertPasswordWorks(migratorUrl, role, conectar);
    }
  } finally {
    await client.end();
  }
}

main().catch((error: unknown) => {
  console.error(error);
  process.exit(1);
});
