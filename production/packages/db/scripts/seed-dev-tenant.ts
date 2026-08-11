import "dotenv/config";
import { createDb, createPool } from "../src/db.js";

/**
 * Cria (idempotente) o tenant real de desenvolvimento da Fase 0: uma linha em
 * `organizations` com id = DEV_ORG_ID e uma linha em `users` com DEV_USER_EMAIL. O mesmo
 * DEV_ORG_ID é usado por infra/keycloak/scripts/bootstrap-realm.ts como alias da Keycloak
 * Organization (ADR 0004 §3.1: alias == organizations.id, nunca gerado independentemente
 * nos dois lados). Roda com a role migrator (dona da tabela, ignora RLS) — a role de
 * aplicação nunca cria organização (doc 06 §7.6).
 */
async function main() {
  const connectionString = process.env.MIGRATOR_DATABASE_URL;
  if (!connectionString)
    throw new Error("MIGRATOR_DATABASE_URL ausente (copiar .env.example para .env)");
  const orgId = process.env.DEV_ORG_ID;
  const orgSlug = process.env.DEV_ORG_SLUG;
  const userEmail = process.env.DEV_USER_EMAIL;
  if (!orgId || !orgSlug || !userEmail)
    throw new Error("DEV_ORG_ID/DEV_ORG_SLUG/DEV_USER_EMAIL ausentes no .env");

  const db = createDb(createPool(connectionString, 1));
  try {
    await db
      .insertInto("organizations")
      .values({ id: orgId, name: "CMCRM Dev", slug: orgSlug })
      .onConflict((oc) => oc.column("id").doNothing())
      .execute();
    console.log(`organization ${orgId} (${orgSlug}) ok`);

    await db
      .insertInto("users")
      .values({
        organization_id: orgId,
        email: userEmail,
        name: "Admin CMCRM Dev",
        role: "org_admin",
      })
      .onConflict((oc) => oc.columns(["organization_id", "email"]).doNothing())
      .execute();
    console.log(`user ${userEmail} ok`);
  } finally {
    await db.destroy();
  }
}

main().catch((error: unknown) => {
  console.error(error);
  process.exit(1);
});
