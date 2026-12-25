/**
 * CRM-B (dono, 06/12/2026): Executivo comercial e Visualizador só enxergam o que é deles
 * (`apps/api/src/modules/permissions/row-scope.ts`). A lista vazia precisa dizer isso, senão
 * parece que a organização não tem dado.
 */
export function avisoDeEscopoProprio(
  usuario: { profileSlug?: string | null } | null,
  objeto: string,
): string | null {
  return usuario?.profileSlug === "executivo-comercial" || usuario?.profileSlug === "visualizador"
    ? `Seu perfil de acesso mostra só ${objeto} em que você é o responsável.`
    : null;
}
