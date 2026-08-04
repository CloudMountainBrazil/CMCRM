import "dotenv/config";
import { writeFileSync } from "node:fs";
import { AdminClient, getAdminToken } from "../src/keycloak-admin.js";

/**
 * Exporta o realm real via Admin REST (`partial-export`) — não é um export de exemplo.
 * Achado real deste spike: `partial-export` NÃO inclui Organizations (confirmado
 * empiricamente — `organizations: []` no JSON exportado mesmo com duas Organizations reais
 * no realm). Isso significa que o export por si só não é o artefato de reprodutibilidade
 * completo — quem precisar recriar uma instância (dedicada ou não) precisa combinar este
 * export (realm/clients/roles) com `scripts/bootstrap-realm.ts` (Organizations, mapper de
 * claim, usuários) rodando por cima. Ver ADR §"dedicated vs SaaS" para a decisão completa.
 */
async function main() {
  const baseUrl = requireEnv("KEYCLOAK_BASE_URL");
  const realm = requireEnv("KEYCLOAK_REALM");
  const token = await getAdminToken({
    baseUrl,
    adminUsername: requireEnv("KEYCLOAK_ADMIN_USER"),
    adminPassword: requireEnv("KEYCLOAK_ADMIN_PASSWORD"),
  });
  const admin = new AdminClient(baseUrl, token);

  const { json } = await admin.request("POST", `/admin/realms/${realm}/partial-export?exportClients=true&exportGroupsAndRoles=true`, {});
  const outPath = "realm-export.json";
  writeFileSync(outPath, JSON.stringify(json, null, 2));
  const organizationsCount = Array.isArray((json as { organizations?: unknown[] })?.organizations)
    ? (json as { organizations: unknown[] }).organizations.length
    : 0;
  console.log(
    `realm exportado para ${outPath} (client secrets não incluídos; organizations no export: ${organizationsCount} — ` +
      `se 0 apesar de existirem no realm, é o achado documentado no ADR: partial-export não cobre Organizations, ` +
      `use bootstrap-realm.ts para essa parte)`,
  );
}

function requireEnv(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`variável de ambiente ${name} ausente`);
  return value;
}

main().catch((error: unknown) => {
  console.error(error);
  process.exit(1);
});
