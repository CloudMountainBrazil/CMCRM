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

/**
 * CRM-F (acréscimo de 07/12, efeito do CRM-C): quando o servidor NÃO consegue verificar a licença
 * (CMSaaS e cache indisponíveis) ele recusa tudo com 503 `LICENSE_CHECK_UNAVAILABLE` — fail-closed.
 * Não é suspensão (403, `ModoDeBloqueio`) e passa sozinho: por isso é um estado à parte, que a
 * primeira resposta boa limpa — sem ele, a faixa "não foi possível verificar" ficaria na tela
 * depois de a verificação ter voltado.
 */
let verificacaoIndisponivel = false;

function definirVerificacaoIndisponivel(valor: boolean): void {
  if (valor === verificacaoIndisponivel) return;
  verificacaoIndisponivel = valor;
  ouvintes.forEach((ouvinte) => ouvinte());
}

export function lerVerificacaoIndisponivel(): boolean {
  return verificacaoIndisponivel;
}

/** Uma resposta que NÃO é a recusa de verificação: a licença voltou a ser verificável. */
export function sinalizarLicencaVerificada(): void {
  definirVerificacaoIndisponivel(false);
}

/** O erro é o 503 de verificação de licença indisponível (fail-closed)? */
export function verificacaoDeLicencaIndisponivelDoErro(erro: unknown): boolean {
  const detalhes = (erro as { status?: unknown; details?: { code?: unknown } } | null) ?? null;
  return detalhes?.status === 503 && detalhes.details?.code === "LICENSE_CHECK_UNAVAILABLE";
}

/** Corpo de erro do `LicenseEnforcementGuard`: 403 + `code`; 503 + `LICENSE_CHECK_UNAVAILABLE`. */
export function sinalizarBloqueioDeLicenca(status: number, corpo: { code?: unknown }): void {
  if (status === 503 && corpo.code === "LICENSE_CHECK_UNAVAILABLE") {
    definirVerificacaoIndisponivel(true);
    return;
  }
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

export function useVerificacaoDeLicencaIndisponivel(): boolean {
  return useSyncExternalStore(assinar, lerVerificacaoIndisponivel, lerVerificacaoIndisponivel);
}

/** Faixa do 503: o que aconteceu e o que fazer (a verificação volta sozinha, nada se perdeu). */
export const TEXTO_VERIFICACAO_INDISPONIVEL =
  "Não foi possível verificar a licença desta instalação agora. Por segurança, o sistema recusa as operações até a verificação voltar — tente de novo em instantes. Nada foi perdido; se persistir, avise o administrador.";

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
    "Assinatura em Bloqueio Total — o CMSaaS suspendeu o acesso desta instalação. Só o administrador desta instalação pode regularizar.",
};

export const TEXTO_DA_CHAVE_NO_BLOQUEIO =
  "Com o bloqueio em vigor, gravar a chave do CMSaaS é a única alteração liberada. Gravar não libera o sistema: o bloqueio só cai quando chegar uma licença assinada, mais nova, que o libere. Uma chave errada não libera nada.";

export const TITULO_ACESSO_SUSPENSO = "Acesso suspenso pelo administrador da plataforma";
