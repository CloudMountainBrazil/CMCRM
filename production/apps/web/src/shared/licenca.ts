import { useSyncExternalStore } from "react";

export type ModoDeBloqueio = "read_only" | "full_lockout";

/**
 * QA E2E 08/11/2026 (INT-022/INT-023) — a suspensão "Somente Leitura"/"Bloqueio Total" do
 * CMSaaS (`block_mode`) é aplicada no backend (`LicenseEnforcementGuard`); o front precisa
 * saber o modo para não oferecer o que o servidor vai recusar (QA F4 B-F4-003/B-F4-005).
 *
 * Mora em `shared/` (e não em `shell/`) porque `api/client.ts` a alimenta ao ver o 403 de
 * licença, e o cliente HTTP não pode depender da casca.
 *
 * ## Duas fontes, um estado
 *
 * 1. `ShellNotices` lê `GET /platform-operations/status` ao montar a casca e chama
 *    `definirModoDeBloqueio` — é o que faz a faixa, os botões e o Bloqueio Total valerem antes
 *    de qualquer recusa.
 * 2. `api/client.ts` chama `sinalizarBloqueioDeLicenca` em TODO 403 com `LICENSE_READ_ONLY`/
 *    `LICENSE_FULL_LOCKOUT` — cobre a suspensão que começou depois do carregamento da casca,
 *    sem que cada tela trate o código à mão.
 */
let modoAtual: ModoDeBloqueio | null = null;
const ouvintes = new Set<() => void>();

export function definirModoDeBloqueio(modo: ModoDeBloqueio | null): void {
  if (modo === modoAtual) return;
  modoAtual = modo;
  ouvintes.forEach((ouvinte) => ouvinte());
}

export function lerModoDeBloqueio(): ModoDeBloqueio | null {
  return modoAtual;
}

/** Corpo de erro do `LicenseEnforcementGuard`: 403 + `code`. */
export function sinalizarBloqueioDeLicenca(status: number, corpo: { code?: unknown }): void {
  if (status !== 403) return;
  if (corpo.code === "LICENSE_READ_ONLY") definirModoDeBloqueio("read_only");
  else if (corpo.code === "LICENSE_FULL_LOCKOUT") definirModoDeBloqueio("full_lockout");
}

/** `read_only`/`full_lockout` se o erro é a recusa de licença do servidor; senão `null`. */
export function bloqueioDeLicencaDoErro(erro: unknown): ModoDeBloqueio | null {
  const detalhes = (erro as { status?: unknown; details?: { code?: unknown } } | null) ?? null;
  if (detalhes?.status !== 403) return null;
  if (detalhes.details?.code === "LICENSE_READ_ONLY") return "read_only";
  if (detalhes.details?.code === "LICENSE_FULL_LOCKOUT") return "full_lockout";
  return null;
}

function assinar(ouvinte: () => void): () => void {
  ouvintes.add(ouvinte);
  return () => {
    ouvintes.delete(ouvinte);
  };
}

export function useModoDeBloqueio(): ModoDeBloqueio | null {
  return useSyncExternalStore(assinar, lerModoDeBloqueio, lerModoDeBloqueio);
}

export const DICA_SOMENTE_LEITURA = "Instalação em somente leitura";

/**
 * Para o botão de escrita: `desabilitado`/`dica` entram direto em `disabled`/`title`. Em
 * Bloqueio Total a casca já nem mostra a tela, mas o botão do ⌘K ou de um painel que sobreviva
 * ao bloqueio também fica desabilitado — a escrita é negada nos dois modos.
 */
export function useEscritaBloqueada(): { desabilitado: boolean; dica: string | undefined } {
  const modo = useModoDeBloqueio();
  return modo
    ? { desabilitado: true, dica: DICA_SOMENTE_LEITURA }
    : { desabilitado: false, dica: undefined };
}

/** Faixa permanente e tela de Bloqueio Total dizem a MESMA frase — uma só fonte. */
export const TEXTO_DO_BLOQUEIO: Record<ModoDeBloqueio, string> = {
  read_only:
    "Assinatura em Somente Leitura — o CMSaaS suspendeu a escrita desta instalação. Consulte a Subscrição para regularizar.",
  full_lockout:
    "Assinatura em Bloqueio Total — o CMSaaS suspendeu o acesso desta instalação. Consulte a Subscrição para regularizar.",
};

export const TITULO_ACESSO_SUSPENSO = "Acesso suspenso pelo administrador da plataforma";
