/**
 * Fase 2 do plano de produção (doc 14 §2, "Escopo — adapters não provados").
 *
 * O plano é explícito: os adaptadores Anthropic e Gemini **nunca foram executados de verdade**
 * — foram escritos contra o contrato documentado das respectivas APIs, sem nenhuma credencial
 * real. A instrução é "provar com credencial real ou marcar explicitamente como não suportado
 * na UI". Nesta fase não havia credencial Anthropic nem Google disponível no ambiente, então
 * vale a segunda opção: a tela de Credenciais de IA passa a dizer isso ao administrador, em
 * vez de oferecer os três provedores como se fossem equivalentes.
 *
 * ⚠ **Duplicado deliberadamente** de `infra/temporal/src/ai/model-catalog.ts`
 * (`PROVIDER_VERIFICATION`): o worker do Temporal é um processo separado e não compartilha
 * módulos com a API — mesma disciplina já usada pelos dois catálogos de agentes. A paridade
 * entre as duas cópias é verificada por `infra/temporal/test/agent-catalog-parity.spec.ts`.
 *
 * Ao provar um adaptador com credencial real: mude `verified` para `true`, registre a data em
 * `verifiedAt` e diga na `note` COMO foi provado (que execução, contra que organização).
 */
export type AiProviderKey = "openai" | "anthropic" | "gemini";

export interface ProviderVerification {
  verified: boolean;
  verifiedAt: string | null;
  note: string;
}

export const PROVIDER_VERIFICATION: Record<AiProviderKey, ProviderVerification> = {
  openai: {
    verified: true,
    verifiedAt: "2026-08-12",
    note: "Provado ponta a ponta com credencial real (chave de plataforma OPENAI_API_KEY) — agentes, briefing, transcrição, embeddings e OCR.",
  },
  anthropic: {
    verified: false,
    verifiedAt: null,
    note: "Adaptador implementado contra o contrato documentado da Messages API, mas NUNCA executado com credencial Anthropic real. Não use em produção sem antes rodar a verificação de conexão.",
  },
  gemini: {
    verified: false,
    verifiedAt: null,
    note: "Adaptador implementado contra o contrato documentado de generateContent, mas NUNCA executado com credencial Google real. Não use em produção sem antes rodar a verificação de conexão.",
  },
};
