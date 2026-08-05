import { createOAuth2Client, buildAuthUrl } from "../src/oauth/client.js";

// Lógica pura de construção de URL (doc 09 §3 "OAuth" — consentimento/escopos) — roda hoje, sem
// nenhum OAuth Client real configurado no Google Cloud. Usa um clientId/redirectUri sintéticos
// só para provar a forma da URL (state, scopes, access_type=offline, prompt=consent).
const client = createOAuth2Client({
  oauthClientId: "SYNTHETIC_CLIENT_ID.apps.googleusercontent.com",
  oauthClientSecret: "synthetic-secret",
  oauthRedirectUri: "http://localhost:8788/oauth/callback",
});

const url = buildAuthUrl(client, { state: "synthetic-state-token" });
const parsed = new URL(url);

console.log("[prove-oauth-url] URL gerada:", url);
console.log("[prove-oauth-url] access_type=offline presente:", parsed.searchParams.get("access_type") === "offline");
console.log("[prove-oauth-url] prompt=consent presente:", parsed.searchParams.get("prompt") === "consent");
console.log("[prove-oauth-url] escopos gmail.modify + gmail.send + calendar.events presentes:", (parsed.searchParams.get("scope") ?? "").split(" ").length === 3);
console.log("[prove-oauth-url] state preservado:", parsed.searchParams.get("state") === "synthetic-state-token");
