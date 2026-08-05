import { buildAdminConsentUrl } from "../src/oauth/client.js";

// Lógica pura (doc 06 §22 "admin consent") — roda hoje, sem nenhum App Registration real.
// Critério que NÃO existe no Spike 8/Google: endpoint diferente (`/adminconsent`, não
// `/authorize`), sem escopos na URL (as permissões consentidas são as DECLARADAS no App
// Registration, não escolhidas na URL como no fluxo delegado).
const url = buildAdminConsentUrl(
  { tenantId: "00000000-synthetic-tenant-0000", oauthClientId: "00000000-synthetic-client-0000" },
  { state: "synthetic-admin-consent-state", redirectUri: "http://localhost:8888/oauth/admin-consent-callback" },
);
const parsed = new URL(url);

console.log("[prove-admin-consent-url] URL gerada:", url);
console.log("[prove-admin-consent-url] endpoint correto (/adminconsent, distinto de /authorize):", url.includes("/adminconsent?"));
console.log("[prove-admin-consent-url] client_id presente:", parsed.searchParams.get("client_id") === "00000000-synthetic-client-0000");
console.log("[prove-admin-consent-url] nenhum parâmetro `scope` na URL (permissões vêm do App Registration, não da URL):", parsed.searchParams.get("scope") === null);
console.log("[prove-admin-consent-url] state preservado:", parsed.searchParams.get("state") === "synthetic-admin-consent-state");
