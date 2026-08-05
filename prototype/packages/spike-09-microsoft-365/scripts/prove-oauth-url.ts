import { createConfidentialClient, buildAuthUrl } from "../src/oauth/client.js";

// Lógica pura de construção de URL (doc 06 §22 "OAuth" — Authorization Code flow) — roda hoje,
// sem nenhum App Registration real no Entra ID. Usa tenantId/clientId sintéticos só para provar
// a forma da URL (state, escopos, prompt=consent).
async function main() {
  const client = createConfidentialClient({
    tenantId: "00000000-synthetic-tenant-0000",
    oauthClientId: "00000000-synthetic-client-0000",
    oauthClientSecret: "synthetic-secret",
  });

  const url = await buildAuthUrl(client, {
    state: "synthetic-state-token",
    redirectUri: "http://localhost:8888/oauth/callback",
  });
  const parsed = new URL(url);

  console.log("[prove-oauth-url] URL gerada:", url);
  console.log("[prove-oauth-url] authority correto (login.microsoftonline.com/{tenant}):", url.startsWith("https://login.microsoftonline.com/00000000-synthetic-tenant-0000"));
  console.log("[prove-oauth-url] prompt=consent presente:", parsed.searchParams.get("prompt") === "consent");
  console.log(
    "[prove-oauth-url] escopos offline_access + Mail.ReadWrite + Mail.Send + Mail.ReadWrite.Shared + Calendars.ReadWrite presentes:",
    ["offline_access", "Mail.ReadWrite", "Mail.Send", "Mail.ReadWrite.Shared", "Calendars.ReadWrite"].every((scope) => (parsed.searchParams.get("scope") ?? "").includes(scope)),
  );
  console.log("[prove-oauth-url] state preservado:", parsed.searchParams.get("state") === "synthetic-state-token");
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
