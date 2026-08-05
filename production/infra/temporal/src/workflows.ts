import { proxyActivities } from "@temporalio/workflow";
import type * as activities from "./activities.js";

const { runSlaSweep } = proxyActivities<typeof activities>({
  startToCloseTimeout: "2 minutes",
  retry: { initialInterval: "5 seconds", backoffCoefficient: 2, maximumAttempts: 3 },
});

const { ingestWhatsappMessage } = proxyActivities<typeof activities>({
  startToCloseTimeout: "30 seconds",
  retry: { initialInterval: "2 seconds", backoffCoefficient: 2, maximumAttempts: 5 },
});

/**
 * Alvo de um Temporal Schedule (`ensure-schedule.ts`), não um loop com `sleep()` — cada
 * disparo do Schedule é uma execução curta e completa deste workflow (mesmo padrão que
 * qualquer varredura periódica real usaria; `sleep()`/timer longo, provado no Spike 4, é
 * para espera de negócio DENTRO de uma execução, ex. follow-up de 7 dias, não para
 * "rodar de novo daqui a X minutos" — isso é o papel do Schedule). Retry via
 * `proxyActivities` (ADR 0003 padrão 2): se `runSlaSweep` falhar (ex. Postgres
 * momentaneamente indisponível), o Temporal tenta de novo sozinho, sem `try/catch` manual.
 */
export async function slaSweepWorkflow(): Promise<activities.SlaSweepResult> {
  return runSlaSweep();
}

/**
 * Fase 5 (doc 10 §3): alvo de execução ASSÍNCRONA disparada pelo webhook real do WhatsApp
 * (`CommunicationsWebhookController`, `client.start`, não `client.execute` — o controller
 * responde 200 ao Meta sem esperar o workflow terminar, doc 10 §3 "webhook deve responder
 * rápido"). Retry via `proxyActivities` cobre o caso real de o Postgres estar
 * momentaneamente indisponível quando uma mensagem chega — mesma garantia de durabilidade já
 * provada em `slaSweepWorkflow` (ADR 0003).
 */
export async function ingestWhatsappMessageWorkflow(
  input: activities.IngestWhatsappMessageInput,
): Promise<activities.IngestWhatsappMessageResult> {
  return ingestWhatsappMessage(input);
}

// =============================================================================================
// Fase 6 (doc 10 §3): pipelines reais de documento e reunião — critério backend-first (doc 09
// §1) validado explicitamente aqui, mesma exigência literal do ADR 0003 §3.3 já provada no
// ADR 0010 §4.10 para o scaffold do Spike 10, agora contra a instalação de produção: o cliente
// (`apps/api`, `client.start`) inicia e pode morrer/fechar a aba, o worker (processo separado,
// `pnpm --filter infra-temporal worker`) continua executando a pipeline até o fim.
// =============================================================================================

const {
  scanDocumentActivity,
  extractAndChunkDocumentActivity,
  embedDocumentChunksActivity,
  persistDocumentResultActivity,
} = proxyActivities<typeof activities>({
  startToCloseTimeout: "3 minutes",
  retry: { initialInterval: "5 seconds", backoffCoefficient: 2, maximumAttempts: 3 },
});

const {
  transcribeMeetingRecordingActivity,
  generateMeetingBriefingActivity,
  persistMeetingResultActivity,
} = proxyActivities<typeof activities>({
  startToCloseTimeout: "5 minutes",
  retry: { initialInterval: "5 seconds", backoffCoefficient: 2, maximumAttempts: 3 },
});

export interface DocumentProcessingWorkflowInput {
  organizationId: string;
  documentId: string;
  storageKey: string;
}

export interface DocumentProcessingWorkflowResult {
  status: "processado" | "infectado" | "falha";
  scanVerdict: string;
  numPages: number;
  numChunks: number;
  embeddedChunks: number;
  totalEmbeddingCostUsd: number;
}

/**
 * Pipeline real: scan ClamAV → (se limpo) extração PDF real + chunking → embeddings reais →
 * persistência real. Documento infectado nunca chega à extração/embeddings — marcado
 * `infectado` e a pipeline para ali, mesma disciplina de segurança de não processar conteúdo
 * malicioso além do necessário para detectá-lo.
 */
export async function documentProcessingWorkflow(input: DocumentProcessingWorkflowInput): Promise<DocumentProcessingWorkflowResult> {
  try {
    const scan = await scanDocumentActivity({ organizationId: input.organizationId, storageKey: input.storageKey });
    if (scan.verdict !== "clean") {
      await persistDocumentResultActivity({
        organizationId: input.organizationId,
        documentId: input.documentId,
        status: scan.verdict === "infected" ? "infectado" : "falha",
        scanVerdict: scan.verdict,
        errorMessage: scan.verdict === "infected" ? `arquivo infectado (${scan.signature ?? "assinatura desconhecida"})` : (scan.raw ?? "falha no scan"),
      });
      return { status: scan.verdict === "infected" ? "infectado" : "falha", scanVerdict: scan.verdict, numPages: 0, numChunks: 0, embeddedChunks: 0, totalEmbeddingCostUsd: 0 };
    }

    const { numPages, chunks } = await extractAndChunkDocumentActivity({ organizationId: input.organizationId, storageKey: input.storageKey });
    const { vectors, totalCostUsd } = await embedDocumentChunksActivity({ texts: chunks.map((c) => c.text) });

    await persistDocumentResultActivity({
      organizationId: input.organizationId,
      documentId: input.documentId,
      status: "processado",
      scanVerdict: scan.verdict,
      numPages,
      embeddedChunks: vectors.length,
      totalEmbeddingCostUsd: totalCostUsd,
      chunks,
      vectors,
    });

    return { status: "processado", scanVerdict: scan.verdict, numPages, numChunks: chunks.length, embeddedChunks: vectors.length, totalEmbeddingCostUsd: totalCostUsd };
  } catch (err) {
    await persistDocumentResultActivity({
      organizationId: input.organizationId,
      documentId: input.documentId,
      status: "falha",
      scanVerdict: "error",
      errorMessage: err instanceof Error ? err.message : String(err),
    });
    throw err;
  }
}

export interface MeetingProcessingWorkflowInput {
  organizationId: string;
  meetingId: string;
  storageKey: string;
  declaredMimeType: string;
  title: string;
  attendeeNames: string[];
}

export interface MeetingProcessingWorkflowResult {
  status: "processada" | "falha";
  transcriptProvider?: string;
  briefingSummary?: string;
}

/**
 * Pipeline real: scan ClamAV real (achado de segurança da autorrevisão desta fase — doc 10
 * §3 só exigia scan explicitamente para `documents`, mas qualquer arquivo enviado por usuário
 * e gravado em disco sem antivírus é uma superfície real de risco; reaproveita a MESMA
 * activity `scanDocumentActivity`, agnóstica a tipo de arquivo) → transcrição (OpenAI
 * whisper-1, ADR 0010 §5) → briefing real (LLM) → persistência real.
 */
export async function meetingProcessingWorkflow(input: MeetingProcessingWorkflowInput): Promise<MeetingProcessingWorkflowResult> {
  try {
    const scan = await scanDocumentActivity({ organizationId: input.organizationId, storageKey: input.storageKey });
    if (scan.verdict !== "clean") {
      await persistMeetingResultActivity({
        organizationId: input.organizationId,
        meetingId: input.meetingId,
        status: "falha",
        errorMessage: scan.verdict === "infected" ? `gravação infectada (${scan.signature ?? "assinatura desconhecida"})` : (scan.raw ?? "falha no scan"),
      });
      return { status: "falha" };
    }

    const transcription = await transcribeMeetingRecordingActivity({
      organizationId: input.organizationId,
      storageKey: input.storageKey,
      declaredMimeType: input.declaredMimeType,
    });
    const briefing = await generateMeetingBriefingActivity({
      title: input.title,
      attendeeNames: input.attendeeNames,
      transcript: transcription.text,
    });
    await persistMeetingResultActivity({
      organizationId: input.organizationId,
      meetingId: input.meetingId,
      status: "processada",
      transcriptText: transcription.text,
      transcriptProvider: transcription.provider,
      briefingSummary: briefing.summary,
      briefingActionItems: briefing.actionItems,
    });
    return { status: "processada", transcriptProvider: transcription.provider, briefingSummary: briefing.summary };
  } catch (err) {
    await persistMeetingResultActivity({
      organizationId: input.organizationId,
      meetingId: input.meetingId,
      status: "falha",
      errorMessage: err instanceof Error ? err.message : String(err),
    });
    throw err;
  }
}
