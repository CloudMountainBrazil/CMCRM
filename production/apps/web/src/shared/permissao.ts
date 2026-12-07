import { useSyncExternalStore } from "react";

/**
 * CRM-AUD2 — a permissão da sessão como estado compartilhado, para toda tela decidir "ofereço
 * esta ação de escrita?" sem buscar a sessão de novo (`useUsuarioDaSessao` faz um GET por uso).
 *
 * A casca (`AppShellLayout`) busca a sessão UMA vez e chama `definirUsuarioDaSessao`. Mora em
 * `shared/` pelo mesmo motivo de `licenca.ts`: não depender da casca.
 *
 * Sem sessão carregada, ou com sessão sem a capacidade, `usePodeEscrever()` é `false`
 * (fail-closed): a tela não oferece o que o servidor vai recusar. A regra é a do servidor —
 * `BusinessWriteGuard` (`business.write`), com `org_admin` sempre passando (`capability.ts`).
 */
export interface UsuarioComCapacidades {
  role: "org_admin" | "member";
  capabilities: string[];
}

let usuarioAtual: UsuarioComCapacidades | null = null;
const ouvintes = new Set<() => void>();

export function definirUsuarioDaSessao(usuario: UsuarioComCapacidades | null): void {
  if (usuario === usuarioAtual) return;
  usuarioAtual = usuario;
  ouvintes.forEach((ouvinte) => ouvinte());
}

function assinar(ouvinte: () => void): () => void {
  ouvintes.add(ouvinte);
  return () => {
    ouvintes.delete(ouvinte);
  };
}

function lerUsuario(): UsuarioComCapacidades | null {
  return usuarioAtual;
}

/** Mesma regra de `temCapacidade` (`shell/useSession.ts`): `org_admin` passa sempre. */
export function usuarioTemCapacidade(
  usuario: UsuarioComCapacidades | null,
  capacidade: string,
): boolean {
  if (!usuario) return false;
  if (usuario.role === "org_admin") return true;
  return usuario.capabilities.includes(capacidade);
}

/** A sessão tem a capacidade? Reage à troca de sessão. */
export function useTemCapacidade(capacidade: string): boolean {
  const usuario = useSyncExternalStore(assinar, lerUsuario, lerUsuario);
  return usuarioTemCapacidade(usuario, capacidade);
}

/** `business.write`: o corte de "usuário que opera o CRM" — o `BusinessWriteGuard` do servidor. */
export function usePodeEscrever(): boolean {
  return useTemCapacidade("business.write");
}

/**
 * Leitura que exige uma capacidade (ex.: `reports.view` nos GET de `/analytics`): `null` enquanto
 * a casca ainda não trouxe a sessão (a tela espera em vez de piscar "sem acesso"), `true`/`false`
 * depois. Quem recebe `false` não faz a chamada que o servidor vai recusar com 403.
 */
export function useCapacidadeDaSessao(capacidade: string): boolean | null {
  const usuario = useSyncExternalStore(assinar, lerUsuario, lerUsuario);
  if (usuario === null) return null;
  return usuarioTemCapacidade(usuario, capacidade);
}
