/**
 * A regra única de "perfil comercial" da atribuição de oportunidade (CRM-VIDEO5, D9).
 *
 * Existia só dentro de `OpportunitiesService.perfilPodeAtribuir` (quem pode usar a fila "Sem dono").
 * O seletor "Atribuir a" listava todo usuário ativo, inclusive conta técnica sem perfil comercial;
 * agora a lista e a fila usam ESTA função, e a regra não pode divergir entre as duas.
 *
 * Administrador da organização, executivo comercial e gestor comercial. A API de atribuição
 * (`assertOwnerAssignable`) continua exigindo só "usuário ativo da organização": não foi mexida.
 */
export const PERFIS_COMERCIAIS_QUE_ATRIBUEM = ["executivo-comercial", "gestor-comercial"] as const;

export function perfilComercialPodeAtribuir(role: string, profileSlug: string | null | undefined) {
  return (
    role === "org_admin" ||
    (PERFIS_COMERCIAIS_QUE_ATRIBUEM as readonly string[]).includes(profileSlug ?? "")
  );
}
