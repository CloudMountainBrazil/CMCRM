import { UserManager, WebStorageStateStore, type User } from "oidc-client-ts";

/**
 * Fluxo OIDC real (Authorization Code + PKCE) contra o Keycloak de produção — nunca um
 * mock de autenticação (doc 10 §3, critério de validação da Fase 0: "nenhum mock de
 * autenticação em lugar nenhum do código"). `client_id` é público (sem segredo no
 * navegador); PKCE é quem protege o código de autorização (infra/keycloak bootstrap-realm
 * já configura o client com `pkce.code.challenge.method=S256`).
 */
/**
 * Fase 13 — o endereço do Keycloak acompanha a rota por onde a pessoa chegou ao produto.
 *
 * O Keycloak passou a responder por três rotas (IP da rede, IP do Tailscale e nome do
 * Tailscale), com `hostname-strict=false`, a pedido do dono em 30/08/2026: "isso não pode ser um
 * limitador". Um `VITE_KEYCLOAK_URL` fixo desfaria isso do lado do navegador — quem abrisse o
 * CMCRM pelo Tailscale seria mandado ao Keycloak pelo IP da LAN, que dali não responde.
 *
 * A regra é trocar SÓ o hostname, preservando protocolo e porta do valor configurado: o
 * Keycloak escuta numa porta própria (8443), diferente da porta do front, e essa parte não muda
 * com a rota. Assim `https://100.106.236.106:5173` fala com `https://100.106.236.106:8443`, e a
 * LAN continua falando com a LAN.
 *
 * O `iss` do token emitido passa a ser o da rota usada — e é por isso que a API aceita uma
 * allowlist de emissores (`KEYCLOAK_ISSUER_URLS`), e não mais um valor único.
 *
 * Se `VITE_KEYCLOAK_URL` não for uma URL válida, o valor configurado é usado como está: uma
 * configuração errada deve falhar de forma visível na autenticação, não ser silenciosamente
 * remendada aqui.
 */
function autoridadeKeycloak(): string {
  const configurada = import.meta.env.VITE_KEYCLOAK_URL;
  const realm = import.meta.env.VITE_KEYCLOAK_REALM;
  try {
    const url = new URL(configurada);
    url.hostname = window.location.hostname;
    return `${url.origin}/realms/${realm}`;
  } catch {
    return `${configurada}/realms/${realm}`;
  }
}

export const userManager = new UserManager({
  authority: autoridadeKeycloak(),
  client_id: import.meta.env.VITE_KEYCLOAK_CLIENT_ID,
  redirect_uri: `${window.location.origin}/callback`,
  post_logout_redirect_uri: `${window.location.origin}/login`,
  response_type: "code",
  // "organization" precisa ser pedido explicitamente aqui — achado real da Fase 0:
  // marcar o client-scope "organization" como default via
  // `PUT .../default-client-scopes/{id}` (mesmo endpoint usado por bootstrap-realm.ts)
  // devolve 204 mas não persiste nesta versão do Keycloak (26.4) para este scope
  // específico; pedir como scope explícito na authorization request funciona de forma
  // confiável e é semanticamente mais correto (client pede o que precisa).
  scope: "openid profile email organization",
  userStore: new WebStorageStateStore({ store: window.sessionStorage }),
});

export async function getActiveUser(): Promise<User | null> {
  const user = await userManager.getUser();
  if (!user || user.expired) return null;
  return user;
}

export function signIn(): Promise<void> {
  return userManager.signinRedirect();
}

export function signOut(): Promise<void> {
  return userManager.signoutRedirect();
}
