import {
  patched,
  proxyActivities,
  sleep,
  continueAsNew,
  startChild,
  executeChild,
  ParentClosePolicy,
  log,
  uuid4,
} from "@temporalio/workflow";
import type * as activities from "./activities.js";
import {
  DEFAULT_RENEWAL_BUFFER_MS,
  msUntilNextRenewal,
} from "./integrations/watch-renewal-timing.js";

const { runSlaSweep } = proxyActivities<typeof activities>({
  startToCloseTimeout: "2 minutes",
  retry: { initialInterval: "5 seconds", backoffCoefficient: 2, maximumAttempts: 3 },
});

/**
 * Fase 1 do doc 14 (LGPD): expurgo agendado. Janela maior que a da varredura de SLA — apagar
 * anos de comunicação/documento de várias organizações é I/O pesado, e um timeout curto faria
 * o Temporal reiniciar a activity no meio, refazendo trabalho já feito. `maximumAttempts: 2`
 * de propósito: expurgo é destrutivo e idempotente por natureza (o que já saiu não volta),
 * então retry agressivo não ajuda — se falhar duas vezes, o operador precisa olhar.
 */
const {
  runRetentionSweepActivity,
  capturePipelineHealthActivity,
  captureAccountHealthActivity,
  sweepAnalysisSchedulesActivity,
  sweepApprovalDeadlinesActivity,
  sweepDailyDigestActivity,
  expireStuckAiRunsActivity,
} = proxyActivities<typeof activities>({
  startToCloseTimeout: "30 minutes",
  retry: { initialInterval: "30 seconds", backoffCoefficient: 2, maximumAttempts: 2 },
});

/**
 * Fase 7 do doc 14 -- digest proativo. Timeout curto e poucas tentativas de proposito: e um
 * envio de e-mail por usuario, uma falha real (SMTP fora do ar, Graph API rejeitando)
 * nao deve travar o resto do sweep esperando -- o proximo ciclo (amanha) tenta de novo.
 */
const { finalizeDigestForUserActivity } = proxyActivities<typeof activities>({
  startToCloseTimeout: "2 minutes",
  retry: { initialInterval: "10 seconds", backoffCoefficient: 2, maximumAttempts: 2 },
});

const { recordErasureActivity, readErasureLedgerActivity } = proxyActivities<typeof activities>({
  startToCloseTimeout: "1 minute",
  retry: { initialInterval: "5 seconds", backoffCoefficient: 2, maximumAttempts: 3 },
});

// A ocultação varre a trilha inteira da organização: medido 4 min com 148 mil linhas. Curto
// demais, o Temporal sobrepõe tentativas sobre a mesma trilha e o esquecimento termina em erro.
const { purgeSubjectAuditActivity } = proxyActivities<typeof activities>({
  startToCloseTimeout: "30 minutes",
  retry: { initialInterval: "5 seconds", backoffCoefficient: 2, maximumAttempts: 3 },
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

// F7 do doc 16 (D35) — o expurgo em cascata. Declarado aqui, e não junto dos outros dois do
// ciclo de vida, porque quem o dispara é o `retentionSweepWorkflow` logo abaixo. Ele tenta MAIS
// que qualquer outra chamada desta frente: é a única em que desistir deixa dado vivo do outro
// lado depois de o CRM já o ter apagado daqui.
const { expurgarPresalesActivity } = proxyActivities<typeof activities>({
  startToCloseTimeout: "5 minutes",
  retry: { initialInterval: "30 seconds", backoffCoefficient: 2, maximumAttempts: 10 },
});

/**
 * Alvo do Schedule diário `cmcrm-retention-sweep` (`ensure-retention-schedule.ts`) e também
 * do botão "Executar agora" da Administração, que passa `organizationId` para limitar a
 * varredura ao próprio tenant.
 */
export async function retentionSweepWorkflow(
  input: activities.RunRetentionSweepInput = {},
): Promise<
  activities.RetentionSweepResult & { presalesPurge: activities.ExpurgoResultado | null }
> {
  const resultado = await runRetentionSweepActivity(input);

  /*
   * F7 do doc 16 (D35) — o EXPURGO EM CASCATA, e é aqui que ele tem de estar.
   *
   * A varredura apagou o documento DAQUI; se ele tinha viajado ao PreSales, a cópia de lá vai
   * junto — senão apagar aqui é conformidade de mentira. Fica no WORKFLOW, e não dentro da
   * varredura, por uma razão só: esta é a única chamada da frente inteira em que desistir cedo
   * produz inconsistência de CONFORMIDADE. Ela ganha activity própria, com dez tentativas e
   * espera crescente, e a retentativa dela é independente da varredura — que, reexecutada, não
   * reencontraria estes ids, porque as linhas já não existem.
   *
   * Uma chamada só, com a lista inteira: o contrato aceita vários alvos exatamente para que uma
   * retenção de centenas de arquivos não abra centenas de conexões ao outro produto.
   */
  if (resultado.presalesPurgeTargets.length === 0) {
    return { ...resultado, presalesPurge: null };
  }
  let presalesPurge: activities.ExpurgoResultado;
  try {
    presalesPurge = await expurgarPresalesActivity({
      reason: "retention",
      targets: resultado.presalesPurgeTargets.map((crmId) => ({
        kind: "document" as const,
        crm_id: crmId,
      })),
    });
  } catch (err) {
    // Os alvos continuam marcados no banco e o heartbeat reenvia.
    presalesPurge = { ok: false, status: 0, purged: [], executedAt: null, detalhe: causaDaFalha(err) };
  }
  return { ...resultado, presalesPurge };
}

/**
 * Alvo do Schedule diário `cmcrm-pipeline-health` (`ensure-health-snapshot-schedule.ts`), doc
 * 14 Fase 5 escopo 5: grava a foto do dia de cada organização. É Schedule, e não `sleep()` em
 * laço, pela mesma razão registrada em `slaSweepWorkflow`.
 */
export async function pipelineHealthSnapshotWorkflow(
  input: activities.CapturePipelineHealthInput = {},
): Promise<activities.PipelineHealthSnapshotResult> {
  return capturePipelineHealthActivity(input);
}

/**
 * Fase 6 do doc 14: alvo do Schedule diário `cmcrm-account-health` — a foto do dia de cada
 * CONTA. É o que dá passado ao "contas cujo health score caiu" do Meu Dia.
 */
export async function accountHealthSnapshotWorkflow(
  input: activities.CaptureAccountHealthInput = {},
): Promise<activities.AccountHealthSnapshotResult> {
  return captureAccountHealthActivity(input);
}

/**
 * CMCRM-008 (QA E2E 08/11/2026) — alvo do Schedule `cmcrm-ai-run-expiration`
 * (`ensure-ai-run-expiration-schedule.ts`). A lógica mora inteira em
 * `expireStuckAiRunsActivity` (activities.ts) — este workflow é só a fronteira que o Schedule
 * precisa para disparar a varredura, mesmo molde de `pipelineHealthSnapshotWorkflow`.
 */
export async function expireStuckAiRunsWorkflow(): Promise<activities.ExpireStuckAiRunsResult> {
  return expireStuckAiRunsActivity();
}

/**
 * Fase 6 do doc 14: varredura das análises agendadas. A activity decide o que venceu e aplica
 * a guarda de orçamento; este workflow apenas dispara os agentes das execuções que ela criou —
 * cada um como child workflow, para uma análise que falha não derrubar as outras do ciclo.
 */
/** S-CRM-04: aprovações de desconto vencidas escalam ao administrador (sem expirar). */
export async function approvalDeadlineSweepWorkflow(): Promise<activities.ApprovalDeadlineSweepResult> {
  return sweepApprovalDeadlinesActivity();
}

export async function analysisScheduleSweepWorkflow(): Promise<{
  due: number;
  triggered: number;
  skippedBudget: number;
}> {
  const sweep = await sweepAnalysisSchedulesActivity();
  for (const item of sweep.triggered) {
    await startChild(aiAgentRunWorkflow, {
      workflowId: `ai-agent-run-${item.runId}`,
      args: [
        {
          runId: item.runId,
          organizationId: item.organizationId,
          agentKey: "analise-ia",
          targetType: null,
          targetId: null,
          mode: "real" as const,
          requestedByUserEmail: item.requestedByUserEmail,
          prompt: item.prompt,
        },
      ],
      parentClosePolicy: ParentClosePolicy.ABANDON,
    });
  }
  return { due: sweep.due, triggered: sweep.triggered.length, skippedBudget: sweep.skippedBudget };
}

/**
 * Fase 7 do doc 14 -- MESMO texto de `DAILY_BRIEFING_PROMPT` (`ai/daily-digest-sweep.ts`) e
 * de `TodayBriefingService.generate` (apps/api) -- inline aqui (nao importado) de proposito:
 * codigo de workflow roda sob sandbox deterministico do Temporal, que nao pode carregar
 * modulos com I/O real (`daily-digest-sweep.ts` importa `kysely`/`db`) -- mesmo raciocinio ja
 * documentado em `watch-renewal-timing.ts` ("logica pura determinística, segura sob o
 * sandbox"). Mudar o prompt exige atualizar as TRES copias (aqui, `daily-digest-sweep.ts`,
 * `today-briefing.service.ts`).
 */
const DIGEST_BRIEFING_PROMPT =
  "Gere o briefing do dia deste usuário em EXATAMENTE 3 linhas curtas, em português, cada uma começando com '- '. Use as ferramentas para ler as tarefas abertas, os leads e as oportunidades REAIS dele. Linha 1: a prioridade do dia e por quê. Linha 2: o maior risco aberto. Linha 3: uma ação concreta sugerida. Se não houver dado real, diga isso na linha correspondente em vez de inventar.";

/**
 * Fase 7 do doc 14 -- digest proativo do Meu Dia. `sweepDailyDigestActivity` (fase "preparar")
 * decide quem precisa de geracao nova vs. quem ja esta pronto para envio; este workflow e quem
 * PODE chamar child workflow (uma Activity nao pode) -- `executeChild` (nao `startChild`)
 * porque precisamos do RESULTADO da geracao antes de decidir o que enviar por e-mail,
 * diferente do sweep de Analise de IA (que so dispara e nao espera). Uma falha isolada de
 * geracao ou envio de UM usuario nunca derruba o resto do ciclo (catch por item).
 */
export async function dailyDigestSweepWorkflow(): Promise<{
  due: number;
  sent: number;
  failed: number;
  skipped: number;
}> {
  const sweep = await sweepDailyDigestActivity();
  let sent = 0;
  let failed = 0;

  for (const item of sweep.needsGeneration) {
    try {
      await executeChild(aiAgentRunWorkflow, {
        workflowId: `ai-agent-run-${item.runId}`,
        args: [
          {
            runId: item.runId,
            organizationId: item.organizationId,
            agentKey: "assistente-comercial",
            targetType: null,
            targetId: null,
            mode: "real" as const,
            requestedByUserEmail: item.requestedByUserEmail,
            prompt: DIGEST_BRIEFING_PROMPT,
          },
        ],
      });
    } catch {
      // aiAgentRunWorkflow ja grava o status real de falha em ai_runs -- finalizeDigestForUserActivity
      // le esse status e decide sozinho não enviar; nada a fazer aqui além de seguir o ciclo.
    }
    const result = await finalizeDigestForUserActivity({
      runId: item.runId,
      organizationId: item.organizationId,
      userId: item.userId,
    });
    if (result.sent) sent += 1;
    else failed += 1;
  }

  for (const item of sweep.readyToSend) {
    const result = await finalizeDigestForUserActivity({
      runId: null,
      organizationId: item.organizationId,
      userId: item.userId,
    });
    if (result.sent) sent += 1;
    else failed += 1;
  }

  return { due: sweep.due, sent, failed, skipped: sweep.skipped.length };
}

/** Fase 1 do doc 14 — redação da trilha de auditoria de um titular esquecido. */
export async function purgeSubjectAuditWorkflow(
  input: activities.PurgeSubjectAuditInput,
): Promise<{ auditEntriesDeleted: number }> {
  return purgeSubjectAuditActivity(input);
}

// Esquecimento com volume. O sinal de vida por lote faz o servidor passar o trabalho a outro
// worker quando este cai; o cursor no banco garante que ele continua, sem repetir.
const { limparTextoDoEsquecimentoActivity } = proxyActivities<typeof activities>({
  startToCloseTimeout: "2 hours",
  heartbeatTimeout: "1 minute",
  retry: {
    initialInterval: "5 seconds",
    maximumInterval: "1 minute",
    backoffCoefficient: 2,
    maximumAttempts: 30,
  },
});

/** Iniciado pela API (`erasure-texto-temporal.ts`), um por trabalho (`erasure-text-<id>`). */
export async function erasureTextWorkflow(input: {
  organizationId: string;
  jobId: string;
}): Promise<{ status: string | null }> {
  return limparTextoDoEsquecimentoActivity(input);
}

/** AUD12 — grava a eliminação no livro-razão fora do banco (só ids). */
export async function recordErasureLedgerWorkflow(
  input: activities.RecordErasureInput,
): Promise<{ seq: number; appended: boolean }> {
  return recordErasureActivity(input);
}

/** AUD12 — eliminações registradas depois de `since`, para o comando de reaplicação pós-restore. */
export async function readErasureLedgerWorkflow(input: {
  since: string;
}): Promise<Awaited<ReturnType<typeof activities.readErasureLedgerActivity>>> {
  return readErasureLedgerActivity(input);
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
  embedDocumentChunksActivity,
  persistDocumentResultActivity,
  persistMessageAttachmentScanResultActivity,
} = proxyActivities<typeof activities>({
  startToCloseTimeout: "3 minutes",
  retry: { initialInterval: "5 seconds", backoffCoefficient: 2, maximumAttempts: 3 },
});

// Leitura local (OCR incluso) é lenta. O pulso faz o Temporal notar em um minuto que o worker
// caiu e repetir a leitura em outro.
const { extractAndChunkDocumentActivity } = proxyActivities<typeof activities>({
  startToCloseTimeout: "12 minutes",
  heartbeatTimeout: "1 minute",
  retry: { initialInterval: "5 seconds", backoffCoefficient: 2, maximumAttempts: 5 },
});

const {
  transcribeMeetingRecordingActivity,
  generateMeetingBriefingActivity,
  persistMeetingResultActivity,
} = proxyActivities<typeof activities>({
  startToCloseTimeout: "5 minutes",
  retry: { initialInterval: "5 seconds", backoffCoefficient: 2, maximumAttempts: 3 },
});

// Ordem do dono, 23/09/2026 — enriquecimento da Oportunidade a partir do edital. Grupo próprio
// (mesmo timeout da chamada de IA de reunião acima) porque é uma chamada de raciocínio, mais
// lenta que scan/extração/embedding.
const { proposeOpportunityEnrichmentActivity, proposeOpportunityDraftActivity } = proxyActivities<typeof activities>({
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
function activityErrorType(err: unknown): string | undefined {
  const cause = (err as { cause?: { type?: unknown } } | null)?.cause;
  return typeof cause?.type === "string" ? cause.type : undefined;
}

export async function documentProcessingWorkflow(
  input: DocumentProcessingWorkflowInput,
): Promise<DocumentProcessingWorkflowResult> {
  // O veredito do antivírus sobrevive a uma leitura que falha: arquivo limpo e ilegível continua
  // podendo ser baixado, e não é apresentado como reprovado.
  let scanVerdict: "clean" | "infected" | "error" = "error";
  try {
    const scan = await scanDocumentActivity({
      organizationId: input.organizationId,
      storageKey: input.storageKey,
    });
    scanVerdict = scan.verdict;
    if (scan.verdict !== "clean") {
      await persistDocumentResultActivity({
        organizationId: input.organizationId,
        documentId: input.documentId,
        status: scan.verdict === "infected" ? "infectado" : "falha",
        scanVerdict: scan.verdict,
        errorMessage:
          scan.verdict === "infected"
            ? `arquivo infectado (${scan.signature ?? "assinatura desconhecida"})`
            : (scan.raw ?? "falha no scan"),
      });
      return {
        status: scan.verdict === "infected" ? "infectado" : "falha",
        scanVerdict: scan.verdict,
        numPages: 0,
        numChunks: 0,
        embeddedChunks: 0,
        totalEmbeddingCostUsd: 0,
      };
    }

    // O texto vai direto para o banco: nunca passa pelo histórico do Temporal.
    const read = await extractAndChunkDocumentActivity({
      organizationId: input.organizationId,
      storageKey: input.storageKey,
    });
    // `chunks` só existe em execução iniciada por uma versão anterior.
    const numChunks = read.numChunks ?? read.chunks?.length ?? 0;
    const numPages = read.numPages;
    let note = read.note ?? undefined;
    let embeddedChunks = 0;
    let totalCostUsd = 0;
    // IA desligada, sem saldo ou fora do ar não invalida um arquivo já lido.
    try {
      ({ embeddedChunks, totalCostUsd } = await embedDocumentChunksActivity({
        chunks: read.chunks,
        organizationId: input.organizationId,
        documentId: input.documentId,
        idempotencyKey: uuid4(),
      }));
    } catch (err) {
      note = [note, "Texto lido; a indexação pela IA não foi feita."].filter(Boolean).join(" ");
      log.warn("indexação não concluída", {
        documentId: input.documentId,
        error: realActivityErrorMessage(err),
      });
    }

    // F07: antes de marcar como processado, para a tela nunca ver o arquivo pronto sem o rascunho.
    if (patched("l7-rascunho-3012")) {
      const draft = await proposeOpportunityDraftActivity({
        organizationId: input.organizationId,
        documentId: input.documentId,
        idempotencyKey: uuid4(),
      });
      note = [note, draft.note].filter(Boolean).join(" ") || undefined;
    }

    await persistDocumentResultActivity({
      organizationId: input.organizationId,
      documentId: input.documentId,
      status: "processado",
      scanVerdict: scan.verdict,
      numPages,
      numChunks,
      embeddedChunks,
      totalEmbeddingCostUsd: totalCostUsd,
      errorMessage: note,
    });

    // Ordem do dono, 23/09/2026: a análise do edital enriquece a Oportunidade. Melhor esforço,
    // DEPOIS do documento já persistido como `processado` — IA desligada, orçamento excedido ou
    // o proxy fora do ar não pode fazer um documento válido voltar a aparecer como falha (o
    // texto já foi extraído e indexado, que é o resultado que este workflow promete). Sem
    // `opportunity_id` no documento (upload avulso), a própria Activity devolve `proposed:
    // false` sem gastar uma chamada de IA.
    try {
      await proposeOpportunityEnrichmentActivity({
        organizationId: input.organizationId,
        documentId: input.documentId,
        idempotencyKey: uuid4(),
      });
    } catch (err) {
      log.warn(
        "enriquecimento de oportunidade por edital falhou (documento já processado normalmente)",
        {
          documentId: input.documentId,
          error: err instanceof Error ? err.message : String(err),
        },
      );
    }

    return {
      status: "processado",
      scanVerdict: scan.verdict,
      numPages,
      numChunks,
      embeddedChunks,
      totalEmbeddingCostUsd: totalCostUsd,
    };
  } catch (err) {
    // CMCRM-031 (QA E2E 08/11/2026): `err` aqui e um `ActivityFailure` quando a falha vem de
    // scan/extracao/embeddings -- `.message` fixo em ingles ("Activity task failed") vazava
    // pra tela via `documents.error_message`. Mesmo unwrap de `.cause` ja usado em
    // `aiAgentRunWorkflow` acima.
    await persistDocumentResultActivity({
      organizationId: input.organizationId,
      documentId: input.documentId,
      status: "falha",
      scanVerdict,
      // Só a recusa do leitor vai para a tela; erro interno fica no registro do worker.
      errorMessage:
        activityErrorType(err) === "ArquivoRecusado"
          ? realActivityErrorMessage(err)
          : "Não foi possível preparar o arquivo.",
    });
    throw err;
  }
}

// =============================================================================================
// F5 (mensageria interna Comercial↔PreSales) — anexo de mensagem do chat, não documento.
// Deliberadamente leve: só scan ClamAV, nunca extração/chunking/embeddings — um anexo de chat
// não é conteúdo a indexar para busca semântica, é o mesmo scan de segurança que qualquer
// arquivo gravado em disco por upload de usuário precisa (mesmo raciocínio já usado para
// `meetingProcessingWorkflow` reaproveitar `scanDocumentActivity`, agnóstica a tipo de arquivo).
// =============================================================================================

export interface MessageAttachmentScanWorkflowInput {
  organizationId: string;
  opportunityId: string;
  attachmentId: string;
  storageKey: string;
}

/**
 * Pipeline mínima do anexo de mensagem: scan ClamAV real → persistência do veredito. Falha do
 * próprio scan (não "infectado", mas erro de execução) também grava `falha` em vez de deixar o
 * anexo preso para sempre em `processando` — mesma disciplina de `documentProcessingWorkflow`.
 */
export async function messageAttachmentScanWorkflow(
  input: MessageAttachmentScanWorkflowInput,
): Promise<void> {
  try {
    const scan = await scanDocumentActivity({
      organizationId: input.organizationId,
      storageKey: input.storageKey,
    });
    await persistMessageAttachmentScanResultActivity({
      organizationId: input.organizationId,
      opportunityId: input.opportunityId,
      attachmentId: input.attachmentId,
      status:
        scan.verdict === "clean" ? "limpo" : scan.verdict === "infected" ? "infectado" : "falha",
      scanVerdict: scan.verdict,
      errorMessage:
        scan.verdict === "infected"
          ? `arquivo infectado (${scan.signature ?? "assinatura desconhecida"})`
          : scan.verdict === "error"
            ? (scan.raw ?? "falha no scan")
            : undefined,
    });
  } catch (err) {
    await persistMessageAttachmentScanResultActivity({
      organizationId: input.organizationId,
      opportunityId: input.opportunityId,
      attachmentId: input.attachmentId,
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
export async function meetingProcessingWorkflow(
  input: MeetingProcessingWorkflowInput,
): Promise<MeetingProcessingWorkflowResult> {
  try {
    const scan = await scanDocumentActivity({
      organizationId: input.organizationId,
      storageKey: input.storageKey,
    });
    if (scan.verdict !== "clean") {
      await persistMeetingResultActivity({
        organizationId: input.organizationId,
        meetingId: input.meetingId,
        status: "falha",
        errorMessage:
          scan.verdict === "infected"
            ? `gravação infectada (${scan.signature ?? "assinatura desconhecida"})`
            : (scan.raw ?? "falha no scan"),
      });
      return { status: "falha" };
    }

    const transcription = await transcribeMeetingRecordingActivity({
      organizationId: input.organizationId,
      storageKey: input.storageKey,
      declaredMimeType: input.declaredMimeType,
      // Fase 2 (doc 14 §2 item 4) — alvo real do custo de transcrição em `ai_runs`.
      meetingId: input.meetingId,
      idempotencyKey: uuid4(),
    });
    const briefing = await generateMeetingBriefingActivity({
      title: input.title,
      attendeeNames: input.attendeeNames,
      transcript: transcription.text,
      // Fase 2 — sem estes dois o briefing não tinha como checar orçamento nem registrar custo.
      organizationId: input.organizationId,
      meetingId: input.meetingId,
      idempotencyKey: uuid4(),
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
    return {
      status: "processada",
      transcriptProvider: transcription.provider,
      briefingSummary: briefing.summary,
    };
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

// =============================================================================================
// Fase 7 (doc 10 §3): renovação real de watch (Google, ADR 0008 §7) e subscription (Microsoft,
// ADR 0009 §7) — workflows de longa duração que dormem (`sleep`, não polling) até o mais
// próximo dos prazos de renovação e usam `continueAsNew` a cada ciclo (mesmo desenho do
// `watchRenewalWorkflow`/`subscriptionRenewalWorkflow` dos Spikes 8/9 — prática recomendada do
// Temporal para workflows "para sempre", evita crescimento sem limite do histórico de eventos).
// Critério de validação da fase (doc 10 §3): "ver renovação sobreviver a um restart do
// worker" — mecânica pura do Temporal (o servidor persiste o timer do `sleep`; o worker só
// precisa estar de pé para EXECUTAR a Activity quando o timer disparar, mesmo raciocínio já
// provado para o `slaSweepWorkflow`, Fase 3), provável hoje SEM depender de nenhuma credencial
// real de Google/Microsoft.
// =============================================================================================

const { renewGmailWatchActivity, renewCalendarWatchActivity } = proxyActivities<typeof activities>({
  startToCloseTimeout: "1 minute",
  retry: { initialInterval: "10 seconds", backoffCoefficient: 2, maximumAttempts: 5 },
});

const { renewGraphSubscriptionActivity } = proxyActivities<typeof activities>({
  startToCloseTimeout: "1 minute",
  retry: { initialInterval: "10 seconds", backoffCoefficient: 2, maximumAttempts: 5 },
});

const { ingestGoogleNotificationActivity, ingestMicrosoftNotificationActivity } = proxyActivities<
  typeof activities
>({
  startToCloseTimeout: "2 minutes",
  retry: { initialInterval: "5 seconds", backoffCoefficient: 2, maximumAttempts: 3 },
});

/**
 * Nunca deixa um ciclo com erro (credencial ausente) travado sem nova tentativa — reagenda em
 * 1h em vez de repetir o buffer inteiro de 24h/6h.
 *
 * Achado real (bug de causa raiz da tempestade de retry que sobrecarregou `cmcrm-dev-01` em
 * 10/08/2026, doc 12 Fase 16 — confirmado ao vivo via `temporal workflow list`: dezenas de
 * `googleWatchRenewalWorkflow` em `ContinuedAsNew` a cada poucos segundos, load average de
 * pico 69): o valor abaixo é um DELTA (1h a partir de agora), mas era somado direto a
 * `Date.now()` e guardado como se fosse um `expiresAtMs` cru — `msUntilNextRenewal` sempre
 * SUBTRAI o buffer (24h para Google, 6h para Microsoft) desse valor antes de calcular o
 * delay. `Date.now() + 1h - 24h` cai ~23h no passado → delay vira 0 → o workflow disparava de
 * novo IMEDIATAMENTE, falhava noutra vez (sem credencial real), recalculava outro `+1h`
 * igualmente inválido — loop apertado para sempre, nunca um erro visível (o workflow nunca
 * lança, só gira). Cada chamador soma o MESMO buffer que `msUntilNextRenewal` vai subtrair
 * depois (`+ DEFAULT_RENEWAL_BUFFER_MS` no Google, `+ SUBSCRIPTION_RENEWAL_BUFFER_MS` no
 * Microsoft) — assim o delay real após uma falha volta a ser os 1h pretendidos, nunca 0.
 */
const RETRY_AFTER_ERROR_MS = 60 * 60 * 1000;

export interface GoogleWatchRenewalWorkflowInput {
  organizationId: string;
  connectionId: string;
  gmailExpiresAtMs: number;
  calendarExpiresAtMs: number;
}

export async function googleWatchRenewalWorkflow(
  input: GoogleWatchRenewalWorkflowInput,
): Promise<never> {
  const gmailDelay = msUntilNextRenewal(input.gmailExpiresAtMs);
  const calendarDelay = msUntilNextRenewal(input.calendarExpiresAtMs);
  await sleep(Math.min(gmailDelay, calendarDelay));

  const next: GoogleWatchRenewalWorkflowInput = { ...input };
  if (gmailDelay <= calendarDelay) {
    const result = await renewGmailWatchActivity({
      organizationId: input.organizationId,
      connectionId: input.connectionId,
    });
    next.gmailExpiresAtMs =
      result.expiresAtMs ?? Date.now() + RETRY_AFTER_ERROR_MS + DEFAULT_RENEWAL_BUFFER_MS;
  }
  if (calendarDelay <= gmailDelay) {
    const result = await renewCalendarWatchActivity({
      organizationId: input.organizationId,
      connectionId: input.connectionId,
    });
    next.calendarExpiresAtMs =
      result.expiresAtMs ?? Date.now() + RETRY_AFTER_ERROR_MS + DEFAULT_RENEWAL_BUFFER_MS;
  }
  return continueAsNew<typeof googleWatchRenewalWorkflow>(next);
}

/** Buffer recalculado (ADR 0009 §4.3) — não os 24h do Google, o ciclo de vida do Graph é bem mais curto (~2,94 dias). */
const SUBSCRIPTION_RENEWAL_BUFFER_MS = 6 * 60 * 60 * 1000;

export interface MicrosoftSubscriptionRenewalWorkflowInput {
  organizationId: string;
  connectionId: string;
  mailExpiresAtMs: number;
  calendarExpiresAtMs: number;
}

export async function microsoftSubscriptionRenewalWorkflow(
  input: MicrosoftSubscriptionRenewalWorkflowInput,
): Promise<never> {
  const mailDelay = msUntilNextRenewal(
    input.mailExpiresAtMs,
    new Date(),
    SUBSCRIPTION_RENEWAL_BUFFER_MS,
  );
  const calendarDelay = msUntilNextRenewal(
    input.calendarExpiresAtMs,
    new Date(),
    SUBSCRIPTION_RENEWAL_BUFFER_MS,
  );
  await sleep(Math.min(mailDelay, calendarDelay));

  const next: MicrosoftSubscriptionRenewalWorkflowInput = { ...input };
  if (mailDelay <= calendarDelay) {
    const result = await renewGraphSubscriptionActivity({
      organizationId: input.organizationId,
      connectionId: input.connectionId,
      resource: "graph_mail",
    });
    next.mailExpiresAtMs =
      result.expiresAtMs ?? Date.now() + RETRY_AFTER_ERROR_MS + SUBSCRIPTION_RENEWAL_BUFFER_MS;
  }
  if (calendarDelay <= mailDelay) {
    const result = await renewGraphSubscriptionActivity({
      organizationId: input.organizationId,
      connectionId: input.connectionId,
      resource: "graph_calendar",
    });
    next.calendarExpiresAtMs =
      result.expiresAtMs ?? Date.now() + RETRY_AFTER_ERROR_MS + SUBSCRIPTION_RENEWAL_BUFFER_MS;
  }
  return continueAsNew<typeof microsoftSubscriptionRenewalWorkflow>(next);
}

/** Disparado pelo webhook real do Pub/Sub (`client.start`, nunca `client.execute` — o webhook responde rápido). */
export async function ingestGoogleNotificationWorkflow(
  input: activities.IngestGoogleNotificationInput,
): Promise<activities.IngestNotificationResult> {
  return ingestGoogleNotificationActivity(input);
}

/** Disparado pela notificação real do Graph. */
export async function ingestMicrosoftNotificationWorkflow(
  input: activities.IngestMicrosoftNotificationInput,
): Promise<activities.IngestNotificationResult> {
  return ingestMicrosoftNotificationActivity(input);
}

// =============================================================================================
// Fase 10 (doc 10 §3): `ai-agents` — execução real de agente. Workflow fino (mesmo padrão dos
// demais workflows disparados por webhook, ex. `ingestMicrosoftNotificationWorkflow` acima) —
// toda a lógica real (controles de budget/provedor, loop de
// tool-calling, persistência de `ai_runs`/`approvals`) mora na Activity (`runAiAgentActivity`,
// `activities.ts`) porque a chamada ao provider de IA só pode acontecer numa Activity (ADR
// 0005 §4 item 6). O que este workflow garante de real (doc 10 §6, decisão registrada no
// relatório desta fase): a execução SOBREVIVE a um restart do worker/API — `client.start`
// (não `client.execute`) devolve o `runId` ao browser antes da Activity terminar; se o worker
// cair no meio de uma chamada de IA multi-passo, o Temporal reagenda a Activity (retry real,
// `proxyActivities` abaixo) quando o worker voltar, sem o usuário precisar disparar de novo.
// =============================================================================================

// Fase 2 (doc 14 §2 item 1) — o retry abaixo sempre existiu, mas NUNCA disparava: a Activity
// tratava qualquer falha de IA internamente, gravava `ai_runs.status = 'falha'` e retornava
// normalmente. Desde esta fase uma falha transitória (429/5xx que sobreviveu às 3 tentativas
// com backoff do próprio loop) SOBE como exceção, e este retry passa a ter efeito real.
// `maximumAttempts` sobe de 2 para 3 e o intervalo inicial de 5s para 15s: o caso típico é
// rate limit do provedor, que não passa em 5 segundos. `startToCloseTimeout` sobe para 5
// minutos porque o loop agora pode gastar até 8 passos de 30s mais os backoffs internos.
const { runAiAgentActivity, finishAiRunOnWorkflowFailureActivity } = proxyActivities<
  typeof activities
>({
  startToCloseTimeout: "5 minutes",
  retry: { initialInterval: "15 seconds", backoffCoefficient: 2, maximumAttempts: 3 },
});

// Achado real (13/10/2026): quando as 3 tentativas acima se esgotam depois de falha
// transitória em TODOS os provedores, a exceção sobe de `runAiAgentActivity` sem que nenhum
// `finishAiRun` interno tenha gravado um status terminal — o workflow virava Failed e a linha
// de `ai_runs` ficava em 'em_execucao' para sempre (rodando na tela, pra sempre). Mesmo molde
// de `cnpjOcrWorkflow` abaixo: try/catch real, não retry de Activity — o catch fecha a linha
// com 'falha' e a mensagem real do erro.
//
// O Temporal SEMPRE entrega a falha de Activity aqui como `ActivityFailure` (mensagem fixa
// "Activity task failed", @temporalio/common) — a mensagem real do erro original fica em
// `.cause`. Sem este unwrap, toda linha reconciliada mostraria o mesmo texto inútil em vez do
// motivo de verdade (rate limit, 5xx etc).
function realActivityErrorMessage(err: unknown): string {
  const cause = err instanceof Error ? (err as { cause?: unknown }).cause : undefined;
  if (cause instanceof Error) return cause.message;
  return err instanceof Error ? err.message : String(err);
}

export async function aiAgentRunWorkflow(
  input: activities.RunAiAgentActivityInput,
): Promise<activities.RunAiAgentActivityResult> {
  try {
    return await runAiAgentActivity({ ...input, idempotencyKey: input.idempotencyKey ?? uuid4() });
  } catch (err) {
    return await finishAiRunOnWorkflowFailureActivity({
      organizationId: input.organizationId,
      runId: input.runId,
      errorMessage: realActivityErrorMessage(err),
    });
  }
}

// =============================================================================================
// Fase 2 (doc 14 §2 item 13) — OCR de CNPJ. Saiu do request HTTP (onde bloqueava a conexão por
// até 30s, sem retry, sem orçamento e sem medir custo) para cá. O endpoint devolve o `runId`
// na hora e o navegador acompanha por `GET /cnpj-enrichment/extract/:runId`.
// =============================================================================================

const { extractCnpjFromImageActivity, finishCnpjOcrRunActivity } = proxyActivities<
  typeof activities
>({
  startToCloseTimeout: "2 minutes",
  // `AiNotAllowedError` (IA desligada / orçamento estourado) é erro de política: não adianta
  // retentar (revisão de segurança da fase, Médio #2).
  retry: {
    initialInterval: "5 seconds",
    backoffCoefficient: 2,
    maximumAttempts: 3,
    nonRetryableErrorTypes: ["AiNotAllowedError"],
  },
});

export interface CnpjOcrWorkflowInput {
  organizationId: string;
  runId: string;
  storageKey: string;
  mimeType: string;
}

export async function cnpjOcrWorkflow(input: CnpjOcrWorkflowInput): Promise<{ status: string }> {
  try {
    const { cnpj, ...extraction } = await extractCnpjFromImageActivity({
      ...input,
      idempotencyKey: uuid4(),
    });
    return await finishCnpjOcrRunActivity({
      organizationId: input.organizationId,
      runId: input.runId,
      storageKey: input.storageKey,
      cnpj,
      extraction,
    });
  } catch (err) {
    return await finishCnpjOcrRunActivity({
      organizationId: input.organizationId,
      runId: input.runId,
      storageKey: input.storageKey,
      cnpj: null,
      errorMessage: err instanceof Error ? err.message : String(err),
    });
  }
}

// =============================================================================================
// Fase 12 (doc 10 §3): heartbeat real do CMSaaS — mesmo desenho de `slaSweepWorkflow` (alvo de
// Schedule, não loop com `sleep()`; retry real de rede via `proxyActivities`, não `try/catch`
// manual).
// =============================================================================================

const { runCmsaasHeartbeat } = proxyActivities<typeof activities>({
  startToCloseTimeout: "1 minute",
  retry: { initialInterval: "10 seconds", backoffCoefficient: 2, maximumAttempts: 3 },
});

export async function cmsaasHeartbeatWorkflow(): Promise<activities.CmsaasHeartbeatResult> {
  return runCmsaasHeartbeat();
}

// IAcache (D17, C3): envio do outbox de uso offline ao lado do heartbeat. Mesmo desenho: alvo de
// Schedule (`ensure-usage-batch-schedule.ts`), retry real de rede via `proxyActivities`.
const { runIacacheUsageBatch } = proxyActivities<typeof activities>({
  startToCloseTimeout: "2 minutes",
  retry: { initialInterval: "10 seconds", backoffCoefficient: 2, maximumAttempts: 3 },
});

export async function iacacheUsageBatchWorkflow(): Promise<activities.IacacheUsageBatchResult> {
  return runIacacheUsageBatch();
}

// Reservas de IA sem desfecho (resposta perdida): alvo de Schedule (`ensure-ai-reconcile-schedule.ts`).
const { conciliarReservasDeIaActivity } = proxyActivities<typeof activities>({
  startToCloseTimeout: "5 minutes",
  retry: { initialInterval: "10 seconds", backoffCoefficient: 2, maximumAttempts: 3 },
});

export async function conciliarReservasDeIaWorkflow(): Promise<{ liquidadas: number; liberadas: number }> {
  return conciliarReservasDeIaActivity();
}

// =============================================================================================
// F11 (01/09/2026) - amostragem e rollup do historico de hardware/servicos. Mesmo desenho de
// `cmsaasHeartbeatWorkflow` acima: alvo de Schedule, nao loop com `sleep()`.
// =============================================================================================

const { runHardwareSample } = proxyActivities<typeof activities>({
  startToCloseTimeout: "30 seconds",
  retry: { initialInterval: "5 seconds", backoffCoefficient: 2, maximumAttempts: 2 },
});

export async function hardwareSampleWorkflow(): Promise<activities.HardwareSampleResult> {
  return runHardwareSample();
}

const { runHardwareRollup } = proxyActivities<typeof activities>({
  startToCloseTimeout: "5 minutes",
  retry: { initialInterval: "10 seconds", backoffCoefficient: 2, maximumAttempts: 2 },
});

export async function hardwareRollupWorkflow(): Promise<activities.HardwareRollupResult> {
  return runHardwareRollup();
}

/**
 * Fase 12 (doc 10 §3): chamada de IA governada pelo CMSaaS, disparada por `client.execute`
 * (ação administrativa síncrona sob demanda) a partir de `BillingTemporalClientService` —
 * mesmo raciocínio de `aiAgentRunWorkflow` (ADR 0005 §4 item 6: chamada a provider de IA só
 * dentro de Activity), workflow fino.
 */
const { callCmsaasAiProxyTest } = proxyActivities<typeof activities>({
  startToCloseTimeout: "30 seconds",
  retry: { initialInterval: "2 seconds", backoffCoefficient: 2, maximumAttempts: 2 },
});

export async function cmsaasAiProxyTestWorkflow(
  input: activities.CmsaasAiProxyTestInput,
): Promise<activities.CmsaasAiProxyTestResult> {
  return callCmsaasAiProxyTest(input);
}

/**
 * Fase 12 (doc 12): alvo de Schedule (`ensure-imap-poll-schedule.ts`), mesmo desenho de
 * `slaSweepWorkflow`/`cmsaasHeartbeatWorkflow` — não um loop com `sleep()`. IMAP não tem
 * push/webhook nativo como Gmail/Graph, por isso polling periódico é o mecanismo real (não
 * uma simplificação evitável).
 */
const { runImapPoll } = proxyActivities<typeof activities>({
  startToCloseTimeout: "3 minutes",
  retry: { initialInterval: "10 seconds", backoffCoefficient: 2, maximumAttempts: 3 },
});

export async function imapPollWorkflow(): Promise<activities.ImapPollResult> {
  return runImapPoll();
}

/**
 * Fase 11.1 (doc 12): alvo de Schedule (`ensure-calendar-poll-schedule.ts`), mesmo desenho de
 * `imapPollWorkflow` — decisão real desta fase (não simplificação evitável): o watch/webhook do
 * Google Calendar/Graph já existe (Fase 7) mas exige túnel HTTPS público inexistente neste
 * ambiente, então polling periódico é o caminho validável ponta a ponta hoje.
 */
const { runCalendarPoll } = proxyActivities<typeof activities>({
  startToCloseTimeout: "3 minutes",
  retry: { initialInterval: "10 seconds", backoffCoefficient: 2, maximumAttempts: 3 },
});

export async function calendarPollWorkflow(): Promise<activities.CalendarPollResult> {
  return runCalendarPoll();
}

/**
 * Fase 7 do doc 14 — alvo de execução ASSÍNCRONA disparada pelo webhook real do Read.ai
 * (`ReadAiWebhookController`, `apps/api`, `client.start` — não `client.execute`: o controller
 * responde 200 ao Read.ai sem esperar o matching/disparo do agente `reunioes` terminar, mesma
 * disciplina "webhook deve responder rápido" já aplicada aos demais workflows disparados por
 * webhook). Retry via `proxyActivities` cobre o caso real de o Postgres estar momentaneamente
 * indisponível quando o webhook chega — mesma garantia de durabilidade já provada em
 * `ingestMicrosoftNotificationWorkflow`.
 */
const { processReadAiMeetingActivity } = proxyActivities<typeof activities>({
  startToCloseTimeout: "30 seconds",
  retry: { initialInterval: "2 seconds", backoffCoefficient: 2, maximumAttempts: 5 },
});

export async function readAiMeetingIngestWorkflow(
  input: activities.ProcessReadAiMeetingInput,
): Promise<activities.ProcessReadAiMeetingResult> {
  return processReadAiMeetingActivity(input);
}

// =============================================================================================
// F2 de `fleet-manager:docs/cdc/16-integracao-cmcrm-presales.md` — a entrega da demanda ao
// PreSales, em segundo plano e com retentativa (D10).
//
// A divisão em duas configurações de retry não é cosmética. A CRIAÇÃO da demanda é o que decide
// se o pedido existe do outro lado, e vale insistir bastante: enquanto ela não passa, não há nada
// para o pré-vendas assumir. O UPLOAD de cada documento é acessório ao pedido — a demanda já está
// na fila com o texto extraído dentro (D36) —, então ele tenta menos e, sobretudo, falha SOZINHO:
// um edital que não subiu não pode derrubar o envio inteiro (§4 do escopo da fase).
// =============================================================================================

const { entregarDemandaPresalesActivity, reconciliarDemandaPresalesActivity } = proxyActivities<
  typeof activities
>({
  startToCloseTimeout: "2 minutes",
  retry: { initialInterval: "10 seconds", backoffCoefficient: 2, maximumAttempts: 6 },
});

const { subirDocumentoPresalesActivity } = proxyActivities<typeof activities>({
  startToCloseTimeout: "5 minutes",
  retry: { initialInterval: "15 seconds", backoffCoefficient: 2, maximumAttempts: 4 },
});

// Sem teto de tentativas: é a gravação que tira a demanda do "Entregando". Com o banco fora, espera.
const {
  marcarEntregaEsgotadaPresalesActivity,
  marcarUploadEsgotadoPresalesActivity,
  marcarAtualizacaoEsgotadaPresalesActivity,
  marcarCancelamentoEsgotadoPresalesActivity,
} = proxyActivities<typeof activities>({
  startToCloseTimeout: "1 minute",
  retry: { initialInterval: "10 seconds", backoffCoefficient: 2, maximumInterval: "5 minutes" },
});

/**
 * LOTE17 — o ponto ÚNICO que marca a falha de um envio: só depois que o Temporal esgotou as
 * tentativas. Todo envio com teto de tentativas passa por aqui.
 */
async function enviarOuMarcar<T>(
  enviar: () => Promise<T>,
  esgotou: (causa: string) => Promise<void>,
): Promise<{ ok: true; valor: T } | { ok: false; erro: unknown; causa: string }> {
  try {
    return { ok: true, valor: await enviar() };
  } catch (erro) {
    const causa = causaDaFalha(erro);
    await esgotou(causa);
    return { ok: false, erro, causa };
  }
}

/** A mensagem da última tentativa, que o Temporal embrulha em `ActivityFailure`. */
function causaDaFalha(err: unknown): string {
  const causa = (err as { cause?: unknown } | null)?.cause ?? err;
  return causa instanceof Error ? causa.message : String(causa);
}

const { verificarParPresalesActivity } = proxyActivities<typeof activities>({
  startToCloseTimeout: "1 minute",
  retry: { initialInterval: "5 seconds", backoffCoefficient: 2, maximumAttempts: 2 },
});

export interface PresalesDemandDeliveryInput {
  organizationId: string;
  demandId: string;
  /** Ids de `presales_demand_documents`, na ordem em que o vendedor os vê. */
  demandDocumentIds: string[];
}

export interface PresalesDemandDeliveryResult {
  entrega: activities.EntregaResultado;
  documentos: { demandDocumentId: string; ok: boolean; desfecho: string; detalhe: string | null }[];
  remoteStatus: string | null;
}

export async function presalesDemandDeliveryWorkflow(
  input: PresalesDemandDeliveryInput,
): Promise<PresalesDemandDeliveryResult> {
  const demanda = { organizationId: input.organizationId, demandId: input.demandId };
  const envio = await enviarOuMarcar(
    () => entregarDemandaPresalesActivity(demanda),
    (causa) => marcarEntregaEsgotadaPresalesActivity({ ...demanda, causa }),
  );
  const entrega: activities.EntregaResultado = envio.ok
    ? envio.valor
    : { ok: false, status: 0, desfecho: "recusada", demandRef: null, detalhe: envio.causa };

  // Sem demanda do outro lado não há para onde subir documento: o contrato recusa upload de
  // documento não declarado (404), e tentar produziria uma lista de falhas que esconde a causa
  // real, que é uma só.
  if (!entrega.ok) return { entrega, documentos: [], remoteStatus: null };

  const documentos: PresalesDemandDeliveryResult["documentos"] = [];
  for (const demandDocumentId of input.demandDocumentIds) {
    // Esgotadas as tentativas de UM documento, os outros continuam.
    const arquivo = { organizationId: input.organizationId, demandDocumentId };
    const r = await enviarOuMarcar(
      () => subirDocumentoPresalesActivity(arquivo),
      async (causa) => {
        // `patched`: execução que já passou daqui antes desta versão não ganha comando novo.
        if (patched("presales-upload-esgotado-2512")) {
          await marcarUploadEsgotadoPresalesActivity({ ...arquivo, causa });
        }
      },
    );
    documentos.push(
      r.ok
        ? { demandDocumentId, ok: r.valor.ok, desfecho: r.valor.desfecho, detalhe: r.valor.detalhe }
        : { demandDocumentId, ok: false, desfecho: "falhou", detalhe: r.causa },
    );
  }

  // Uma leitura final para a tela nascer com o estado real do outro lado, e não com o que este
  // workflow supõe. Falhar aqui não desfaz nada do que foi entregue.
  let remoteStatus: string | null;
  try {
    const r = await reconciliarDemandaPresalesActivity({
      organizationId: input.organizationId,
      demandId: input.demandId,
    });
    remoteStatus = r.remoteStatus;
  } catch {
    remoteStatus = null;
  }
  return { entrega, documentos, remoteStatus };
}

const { presalesVerticalCatalogSyncActivity } = proxyActivities<typeof activities>({
  startToCloseTimeout: "2 minutes",
  retry: { initialInterval: "10 seconds", backoffCoefficient: 2, maximumAttempts: 6 },
});

/** 0174 — a lista de verticais mudou: manda a lista inteira ao CMPCP. */
export async function presalesVerticalCatalogSyncWorkflow(input: {
  organizationId: string;
}): Promise<string> {
  return presalesVerticalCatalogSyncActivity(input);
}

const { entregarMensagemPresalesActivity } = proxyActivities<typeof activities>({
  startToCloseTimeout: "2 minutes",
  // Sem teto de tentativas: a mensagem fica `pendente` até o CMPCP responder ou o par acabar.
  retry: { initialInterval: "10 seconds", backoffCoefficient: 2, maximumInterval: "15 minutes" },
});

export interface PresalesMessageInput {
  organizationId: string;
  messageId: string;
}

/** R10: uma mensagem (ou o aviso de leitura dela) a caminho do CMPCP. */
export async function presalesMessageWorkflow(input: PresalesMessageInput): Promise<string> {
  return entregarMensagemPresalesActivity(input);
}

const { entregarAvisoDeEsquecimentoActivity } = proxyActivities<typeof activities>({
  startToCloseTimeout: "2 minutes",
  // Sem teto: o aviso nunca vira falha definitiva; a espera cresce até 15 minutos.
  retry: { initialInterval: "10 seconds", backoffCoefficient: 2, maximumInterval: "15 minutes" },
});

/** R10, seção 13: o aviso de uma eliminação a caminho do CMPCP. */
export async function pairErasureNoticeWorkflow(input: {
  organizationId: string;
  userId: string;
}): Promise<string> {
  return entregarAvisoDeEsquecimentoActivity(input);
}

/** Verificação sob demanda do par, disparada pela tela (o botão "verificar agora"). */
export async function presalesPairVerifyWorkflow(): Promise<{
  ok: boolean;
  status: number;
  queueEnabled: boolean | null;
  erro: string | null;
}> {
  return verificarParPresalesActivity();
}

// =============================================================================================
// F7 do doc 16 — o ciclo de vida: atualização pós-envio (D27/D29), cancelamento (D18) e expurgo
// em cascata (D35).
//
// Três workflows de UMA activity cada, e é de propósito: nenhuma das três tem passo composto
// como a entrega tem (criar, subir N documentos, reconciliar). O que elas ganham do Temporal é o
// que a API não tem — retentativa com espera crescente e estado durável entre reinicializações do
// worker —, e não orquestração.
//
// O expurgo tenta MAIS que os outros dois, e a razão é a única na frente inteira: quando ele
// falha, o dado continua vivo do outro lado depois de o CRM já o ter apagado daqui. É a única
// superfície em que desistir cedo produz uma inconsistência de CONFORMIDADE, e não de tela.
// =============================================================================================

const { atualizarDemandaPresalesActivity, cancelarDemandaPresalesActivity } = proxyActivities<
  typeof activities
>({
  startToCloseTimeout: "2 minutes",
  retry: { initialInterval: "10 seconds", backoffCoefficient: 2, maximumAttempts: 6 },
});

export interface PresalesDemandUpdateInput {
  organizationId: string;
  demandId: string;
  idempotencyKey: string;
  corpo: unknown;
}

/** O que mudou na oportunidade depois do envio (D27) — e a perda, que é um caso dela (D29). */
export async function presalesDemandUpdateWorkflow(
  input: PresalesDemandUpdateInput,
): Promise<activities.AtualizacaoResultado> {
  const r = await enviarOuMarcar(
    () => atualizarDemandaPresalesActivity(input),
    (causa) => marcarAtualizacaoEsgotadaPresalesActivity({ ...input, causa }),
  );
  if (!r.ok) throw r.erro;
  return r.valor;
}

export interface PresalesDemandCancelInput {
  organizationId: string;
  cancellationId: string;
}

/** O cancelamento aprovado pelo líder direto, a caminho do PreSales (D18). */
export async function presalesDemandCancelWorkflow(
  input: PresalesDemandCancelInput,
): Promise<activities.CancelamentoResultado> {
  const r = await enviarOuMarcar(
    () => cancelarDemandaPresalesActivity(input),
    (causa) => marcarCancelamentoEsgotadoPresalesActivity({ ...input, causa }),
  );
  if (!r.ok) throw r.erro;
  return r.valor;
}

/** Reconciliação sob demanda de uma demanda já entregue (a F3 troca isto por evento empurrado). */
export async function presalesDemandReconcileWorkflow(input: {
  organizationId: string;
  demandId: string;
}): Promise<{ ok: boolean; status: number; remoteStatus: string | null }> {
  return reconciliarDemandaPresalesActivity(input);
}

// =============================================================================================
// U-CRMB-22 onda 2 (CMCRM-050, D-AUTOMACOES, dono 09/11/2026) — motor de automação. Mesmo
// desenho de `slaSweepWorkflow`: alvo de um Temporal Schedule
// (`ensure-automation-sweep-schedule.ts`), execução curta e completa a cada disparo, retry
// via `proxyActivities` (sem try/catch manual aqui — falha de `runAutomationSweepActivity`
// inteira, ex. Postgres fora do ar, o Temporal tenta de novo sozinho).
// =============================================================================================
const { runAutomationSweepActivity, runAutomationDateSweepActivity } = proxyActivities<
  typeof activities
>({
  startToCloseTimeout: "5 minutes",
  retry: { initialInterval: "10 seconds", backoffCoefficient: 2, maximumAttempts: 3 },
});

export async function automationSweepWorkflow(): Promise<activities.AutomationSweepResult> {
  return runAutomationSweepActivity();
}

/** "Quando chegar a data": de hora em hora (`ensure-automation-date-sweep-schedule.ts`). */
export async function automationDateSweepWorkflow(): Promise<activities.AutomationDateSweepResult> {
  return runAutomationDateSweepActivity();
}

const { runTenantExportActivity } = proxyActivities<typeof activities>({
  startToCloseTimeout: "1 hour",
  heartbeatTimeout: "10 minutes",
  retry: { maximumAttempts: 1 },
});
const { falharExportacaoActivity, expirarExportacaoActivity } = proxyActivities<typeof activities>({
  startToCloseTimeout: "2 minutes",
  retry: { initialInterval: "10 seconds", backoffCoefficient: 2, maximumAttempts: 10 },
});

/** Exportação da organização: gera o arquivo, avisa e, vencido o prazo, apaga. */
export async function tenantExportWorkflow(
  input: Parameters<typeof activities.runTenantExportActivity>[0],
): Promise<void> {
  let desfecho: Awaited<ReturnType<typeof activities.runTenantExportActivity>>;
  try {
    desfecho = await runTenantExportActivity(input);
  } catch (erro) {
    await falharExportacaoActivity(input);
    throw erro;
  }
  if (desfecho !== "pronto") return;
  await sleep("24 hours");
  await expirarExportacaoActivity(input);
}
