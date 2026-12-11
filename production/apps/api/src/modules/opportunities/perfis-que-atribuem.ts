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

/**
 * CRM-VIDEO5b (gerente, 09/12/2026): quem pode ser DONO de oportunidade no seletor
 * (`GET /users?eligibleOwner=true`). Executivo e Gestor comercial entram como antes; o
 * Administrador da organização só entra se TAMBÉM tiver perfil comercial (aqui, Diretor comercial
 * além dos dois). Administrador técnico sem perfil comercial e Diretor sem Administrador ficam fora.
 * Só filtra a lista: `assertOwnerAssignable` e `perfilComercialPodeAtribuir` não mudam.
 */
export const PERFIS_COMERCIAIS_DONOS_DE_ADMIN = [
  ...PERFIS_COMERCIAIS_QUE_ATRIBUEM,
  "diretor-comercial",
] as const;

export function perfilComercialPodeSerDono(role: string, profileSlug: string | null | undefined) {
  const slug = profileSlug ?? "";
  return role === "org_admin"
    ? (PERFIS_COMERCIAIS_DONOS_DE_ADMIN as readonly string[]).includes(slug)
    : (PERFIS_COMERCIAIS_QUE_ATRIBUEM as readonly string[]).includes(slug);
}

/**
 * CRM-L13 (dono, 10/12/2026): quem TROCA o dono de uma oportunidade que já tem dono (inclusive dono
 * inativo): Administrador da organização, Gestor e Diretor Comercial. O Executivo só adota da fila
 * (dono nulo) e só mexe na própria; o recorte da equipe do Gestor é aplicado pelo serviço.
 */
export const PERFIS_COMERCIAIS_QUE_TROCAM_DONO = ["gestor-comercial", "diretor-comercial"] as const;

export function perfilComercialPodeTrocarDono(
  role: string,
  profileSlug: string | null | undefined,
) {
  return (
    role === "org_admin" ||
    (PERFIS_COMERCIAIS_QUE_TROCAM_DONO as readonly string[]).includes(profileSlug ?? "")
  );
}

/**
 * Quem usa a fila "Sem dono" e a ação "Atribuir responsável": quem atribui (`perfilComercialPodeAtribuir`)
 * mais o Diretor Comercial, que passa a trocar dono (CRM-L13). NÃO muda `perfilComercialPodeAtribuir`,
 * que decide a visibilidade de empresa sem dono (CRM-L12b).
 */
export function perfilComercialUsaFilaDeDono(role: string, profileSlug: string | null | undefined) {
  return (
    perfilComercialPodeAtribuir(role, profileSlug) ||
    perfilComercialPodeTrocarDono(role, profileSlug)
  );
}
