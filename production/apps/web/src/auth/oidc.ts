import { UserManager, WebStorageStateStore, type User } from "oidc-client-ts";

/**
 * Fluxo OIDC real (Authorization Code + PKCE) contra o Keycloak de produção — nunca um
 * mock de autenticação (doc 10 §3, critério de validação da Fase 0: "nenhum mock de
 * autenticação em lugar nenhum do código"). `client_id` é público (sem segredo no
 * navegador); PKCE é quem protege o código de autorização (infra/keycloak bootstrap-realm
 * já configura o client com `pkce.code.challenge.method=S256`).
 */
export const userManager = new UserManager({
  authority: `${import.meta.env.VITE_KEYCLOAK_URL}/realms/${import.meta.env.VITE_KEYCLOAK_REALM}`,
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
