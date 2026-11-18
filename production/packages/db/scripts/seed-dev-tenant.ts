import "dotenv/config";
import { createDb, createPool } from "../src/db.js";

/**
 * Cria (idempotente) o tenant real de desenvolvimento da Fase 0: uma linha em
 * `organizations` com id = DEV_ORG_ID e uma linha em `users` com DEV_USER_EMAIL. O mesmo
 * DEV_ORG_ID é usado por infra/keycloak/scripts/bootstrap-realm.ts como alias da Keycloak
 * Organization (ADR 0004 §3.1: alias == organizations.id, nunca gerado independentemente
 * nos dois lados). Roda com a role migrator (dona da tabela, ignora RLS) — a role de
 * aplicação nunca cria organização (doc 06 §7.6).
 *
 * Fase 10 do doc 14 (D35, §4.3 item 45) — este script também é, desde esta fase, o ponto
 * único que eleva `platform_settings.rate_limit_max_requests` para ambiente de
 * desenvolvimento/teste. É a MESMA sequência do README (`db:up` → `bootstrap:roles` →
 * `migrate:up` → `seed:dev-tenant`) que qualquer reconstrução do banco de dev do zero roda —
 * exatamente o passo que faltava desde a Fase 7, quando o achado real foi corrigido com um
 * UPDATE manual direto na linha viva do banco (nunca em migration/seed, então não sobrevivia
 * a uma reconstrução). A migration 0041 nasce a coluna em 600 (default de PRODUÇÃO real,
 * dimensionado para "uma sessão de UI real" — nunca deve mudar por instalação) e continua
 * assim; este seed é o que diverge, e só fora de produção.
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
          data_scope: "legacy",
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
          data_scope: "legacy",
        },
        {
          organization_id: orgId,
          slug: "pre-vendas",
          name: "Pré-vendas",
          job_role: "Pré-vendas",
          capabilities: JSON.stringify(["business.write", "reports.view"]),
          is_system: true,
          data_scope: "legacy",
        },
        {
          organization_id: orgId,
          slug: "visualizador",
          name: "Visualizador",
          job_role: null,
          capabilities: JSON.stringify(["reports.view"]),
          is_system: true,
          data_scope: "legacy",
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

    // Fase 10 (D35) -- rate limit global da instalação (`platform_settings`, migration 0041,
    // linha única). `NODE_ENV !== "production"` é o MESMO binário já usado em todo o repo
    // (apps/api/src/main.ts, infra/temporal/src/observability/*, apps/api/src/observability/
    // sentry.ts/tracing.ts) -- as imagens de deploy real definem `NODE_ENV=production`
    // explicitamente (infra/dedicated/Dockerfile.api/worker), então esta condição nunca é
    // verdadeira numa instalação real; localmente/em CI o `NODE_ENV` não é definido, cai no
    // ramo de dev/teste. 3000 é o valor já validado pela suíte e2e completa (67 specs
    // seriais, §4.3 item 45) -- 600 (default de produção) esgotava a cota já na primeira
    // leva de specs, em `POST /organizations/bootstrap`.
    if (process.env.NODE_ENV === "production") {
      console.log(
        "NODE_ENV=production -- rate limit da instalação mantido no default da migration (600).",
      );
    } else {
      await db
        .updateTable("platform_settings")
        .set({ rate_limit_max_requests: 3000 })
        .where("id", "=", true)
        .execute();
      console.log(
        "platform_settings.rate_limit_max_requests = 3000 (ambiente não-produção, dimensionado para a suíte e2e completa -- doc 14 §4.3 item 45)",
      );
    }
  } finally {
    await db.destroy();
  }
}

main().catch((error: unknown) => {
  console.error(error);
  process.exit(1);
});
