const AUTH_KEY = "cmcrm.auth";

/**
 * Guard simples de rota (critério da Fase 4, doc 08). O protótipo não tem
 * backend de autenticação real — `/login` grava esta flag e `/app/*` exige
 * que ela exista, redirecionando de volta para `/login` quando ausente.
 */
export function isAuthenticated(): boolean {
  return localStorage.getItem(AUTH_KEY) === "true";
}

export function signIn(): void {
  localStorage.setItem(AUTH_KEY, "true");
}

export function signOut(): void {
  localStorage.removeItem(AUTH_KEY);
}
