import "dotenv/config";
import { AdminClient, getAdminToken } from "../src/keycloak-admin.js";

/**
 * Fase 5 do doc 14 (D6, ADR 0013 §2.8) — conceder, revogar e conferir o papel de realm
 * `cmcrm-platform-operator`, que é o que separa **ler** o Sistema de Atualização de **agir** nele.
 *
 * Por que um script separado do `bootstrap-realm.ts`: o bootstrap provisiona o que a instalação
 * precisa para existir, e é rodado por quem instala. Conceder a uma pessoa o direito de mandar a
 * instalação inteira trocar de versão é ato de operação, feito depois, sobre um usuário nomeado —
 * e precisa deixar rastro de quem tem o papel hoje, que é o que `--listar` responde.
 *
 * Uso:
 *   pnpm --filter infra-keycloak papel-de-operador -- --listar
 *   pnpm --filter infra-keycloak papel-de-operador -- --conceder usuario@dominio
 *   pnpm --filter infra-keycloak papel-de-operador -- --revogar  usuario@dominio
 *
 * O papel em si é criado pelo bootstrap (idempotente) — este script o exige existindo em vez de
 * criá-lo por conta própria: um papel nascido de um `--conceder` com o nome digitado errado seria
 * um papel novo, vazio, que nunca autoriza nada e ninguém percebe.
 */

export const PAPEL_OPERADOR_DE_PLATAFORMA = "cmcrm-platform-operator";

async function main() {
  const baseUrl = requireEnv("KEYCLOAK_BASE_URL");
  const realm = requireEnv("KEYCLOAK_REALM");
  const adminUsername = requireEnv("KEYCLOAK_ADMIN_USER");
  const adminPassword = requireEnv("KEYCLOAK_ADMIN_PASSWORD");

  const args = process.argv.slice(2);
  const acao = args.find((a) => a.startsWith("--"));
  const alvo = args.find((a) => !a.startsWith("--"));

  const token = await getAdminToken({ baseUrl, adminUsername, adminPassword });
  const admin = new AdminClient(baseUrl, token);

  const papel = await admin.getRealmRole(realm, PAPEL_OPERADOR_DE_PLATAFORMA);
  if (!papel) {
    throw new Error(
      `o papel de realm "${PAPEL_OPERADOR_DE_PLATAFORMA}" não existe no realm ${realm} — rode o bootstrap do realm antes (pnpm --filter infra-keycloak bootstrap)`,
    );
  }

  if (acao === "--listar" || !acao) {
    const { json } = await admin.request<Array<{ id: string; username: string; email?: string }>>(
      "GET",
      `/admin/realms/${realm}/roles/${encodeURIComponent(PAPEL_OPERADOR_DE_PLATAFORMA)}/users`,
    );
    const usuarios = json ?? [];
    console.log(`papel ${PAPEL_OPERADOR_DE_PLATAFORMA} (realm ${realm}) — ${usuarios.length} usuário(s):`);
    for (const u of usuarios) console.log(`  - ${u.username}${u.email && u.email !== u.username ? ` <${u.email}>` : ""}`);
    if (usuarios.length === 0) {
      console.log("  (nenhum: ninguém pode acionar uma atualização hoje, e ler continua sendo de org_admin)");
    }
    return;
  }

  if (!alvo) throw new Error("informe o username/e-mail do usuário: --conceder usuario@dominio");
  const userId = await admin.findUserId(realm, alvo);
  if (!userId) throw new Error(`usuário ${alvo} não existe no realm ${realm}`);

  if (acao === "--conceder") {
    await admin.grantRealmRole(realm, userId, papel);
    console.log(`concedido: ${alvo} agora pode acionar o Sistema de Atualização.`);
  } else if (acao === "--revogar") {
    await admin.revokeRealmRole(realm, userId, papel);
    console.log(`revogado: ${alvo} volta a apenas LER o Sistema de Atualização (se for org_admin).`);
  } else {
    throw new Error(`ação desconhecida: ${acao} (use --listar, --conceder ou --revogar)`);
  }

  const atuais = await admin.listUserRealmRoles(realm, userId);
  console.log(`papéis de realm de ${alvo}: ${atuais.map((r) => r.name).join(", ") || "(nenhum)"}`);
}

function requireEnv(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`variável de ambiente ${name} ausente — ver .env.example`);
  return value;
}

main().catch((error: unknown) => {
  console.error(error);
  process.exit(1);
});
