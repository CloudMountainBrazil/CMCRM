import type { ShellUser } from "./useSession.js";

/**
 * Nome do perfil de acesso a partir do slug que a sessão já devolve (`profileSlug`). Conserta-se na
 * EXIBIÇÃO: o contrato da API e o valor gravado ficam como estão. Os cinco perfis de sistema têm
 * nome fixo; perfil criado pela organização cai na forma legível do próprio slug.
 */
const PERFIL_SISTEMA_LABEL: Record<string, string> = {
  "diretor-comercial": "Diretor Comercial",
  "executivo-comercial": "Executivo Comercial",
  "gestor-comercial": "Gestor Comercial",
  "pre-vendas": "Pré-vendas",
  visualizador: "Visualizador",
};

function humanizarSlug(slug: string): string {
  const texto = slug.replace(/[-_]+/g, " ").trim();
  return texto ? texto.charAt(0).toUpperCase() + texto.slice(1) : slug;
}

/** Rótulo do acesso do usuário logado: "Administrador", o nome do perfil ou "Sem perfil". */
export function perfilDoUsuarioLabel(user: Pick<ShellUser, "role" | "profileSlug">): string {
  if (user.role === "org_admin") return "Administrador";
  if (!user.profileSlug) return "Sem perfil";
  return PERFIL_SISTEMA_LABEL[user.profileSlug] ?? humanizarSlug(user.profileSlug);
}
