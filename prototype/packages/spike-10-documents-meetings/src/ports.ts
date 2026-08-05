/**
 * Doc 06 §11.2 já define `EmbeddingProvider`/`TranscriptionProvider` como interfaces do domínio,
 * ao lado de `ModelProvider` — ambas já existem em spike-05-ai-runtime/src/ports.ts. Este arquivo
 * é um re-export literal (mesmo padrão do Spike 9 para o motor de retenção do Spike 8,
 * spike-09-microsoft-365/src/privacy/retentionPolicy.ts): não redefine a forma, só reaproveita a
 * mesma interface já fechada no Spike 5 por dependência de workspace
 * ("spike-05-ai-runtime": "workspace:*", package.json).
 */
export type {
  EmbeddingProvider,
  TranscriptionProvider,
  ModelCallUsage,
} from "spike-05-ai-runtime/src/ports.js";
