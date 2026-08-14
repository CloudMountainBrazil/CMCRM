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

    // Fase 1 do doc 14: perfis de acesso deixaram de ser catálogo global (migration 0036) e
    // passam a nascer com a organização. Sem isto, um banco recriado do zero deixaria o tenant
    // de desenvolvimento sem nenhum perfil — "Perfis de acesso" abriria vazia e nenhum convite
    // conseguiria atribuir perfil. Mesmo conteúdo de `PermissionProfilesService`.
    await db
      .insertInto("permission_profiles")
      .values([
        {
          organization_id: orgId,
          slug: "executivo-comercial",
          name: "Executivo Comercial",
          job_role: "Executivo",
          capabilities: JSON.stringify(["business.write", "reports.view", "sales_targets.write"]),
          is_system: true,
        },
        {
          organization_id: orgId,
          slug: "gestor-comercial",
          name: "Gestor Comercial",
          job_role: "Gestora",
          capabilities: JSON.stringify([
            "business.write",
            "reports.view",
            "ai.governance",
            "approvals.decide",
          ]),
          is_system: true,
        },
        {
          organization_id: orgId,
          slug: "pre-vendas",
          name: "Pré-vendas",
          job_role: "Pré-vendas",
          capabilities: JSON.stringify(["business.write", "reports.view"]),
          is_system: true,
        },
        {
          organization_id: orgId,
          slug: "visualizador",
          name: "Visualizador",
          job_role: null,
          capabilities: JSON.stringify(["reports.view"]),
          is_system: true,
        },
      ])
      .onConflict((oc) => oc.columns(["organization_id", "slug"]).doNothing())
      .execute();
    console.log(`perfis de acesso da organização ${orgSlug} ok`);

    await db
      .insertInto("users")
      .values({
        organization_id: orgId,
        email: userEmail,
        name: "Admin CMCRM Dev",
        role: "org_admin",
        // Fase 9 (D32): mesmo raciocinio do bootstrap real -- o admin criado aqui e o
        // e-mail mestre da organizacao seedada.
        is_master_email: true,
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
