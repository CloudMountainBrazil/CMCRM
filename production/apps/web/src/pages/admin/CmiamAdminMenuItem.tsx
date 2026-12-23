import { paginaDoCmiam } from "./AbrirCmiam.js";
import type { ShellUser } from "../../shell/useSession.js";

export interface CmiamAdminMenuItemProps {
  role: ShellUser["role"] | null;
  /** `cmiamAdminUrl` de `GET /session`: não nulo só com a integração CMIaM em `managed`. */
  url: string | null;
  /** Versão em pílula, para a faixa de navegação das telas estreitas. */
  compact?: boolean;
}

/**
 * F5 do CMIaM — "Usuários e Acessos (CMIaM)" em modo gerido: a gestão local de usuário e papel está
 * bloqueada (F4, `ManagedModeBlockGuard`), então o administrador precisa de um caminho até a
 * administração do CMIaM. O servidor só entrega `url` em `managed`; aqui se confere também o
 * papel, para o item não depender de uma única camada. Abre em nova aba, com `noopener`.
 */
export function CmiamAdminMenuItem({ role, url, compact }: CmiamAdminMenuItemProps) {
  if (role !== "org_admin" || !url) return null;
  const destino = paginaDoCmiam(url, "pessoas");
  const rel = "noopener noreferrer";
  if (compact) {
    return (
      <a
        href={destino}
        target="_blank"
        rel={rel}
        className="flex h-8 flex-shrink-0 items-center whitespace-nowrap rounded-full border border-border px-3 font-sans text-xs text-text-soft transition-colors hover:bg-neutral-100 hover:text-text"
      >
        Usuários e Acessos (CMIaM)
      </a>
    );
  }
  return (
    <a
      href={destino}
      target="_blank"
      rel={rel}
      className="block w-full rounded-lg border border-transparent px-3 py-2 text-left text-nav-text-muted transition-colors hover:bg-nav-hover-bg hover:text-nav-text"
    >
      <span className="block text-xs font-bold">Usuários e Acessos (CMIaM)</span>
      <span className="mt-0.5 block type-caption">Administração no CMIaM, em nova aba</span>
    </a>
  );
}
