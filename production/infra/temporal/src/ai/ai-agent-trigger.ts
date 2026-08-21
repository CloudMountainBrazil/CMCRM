import { randomUUID } from "node:crypto";
import {
  Connection,
  WorkflowClient,
  WorkflowExecutionAlreadyStartedError,
} from "@temporalio/client";
import { withTenant, type Database } from "db";
import type { Kysely } from "kysely";

/** Mesmo shape de `RunAiAgentActivityInput` (`activities.ts`) — duplicado aqui de propósito para não criar um import circular (`activities.ts` chama este módulo; este módulo só precisa do formato de input do workflow, nunca da Activity em si). */
interface AiAgentRunWorkflowInput {
  runId: string;
  organizationId: string;
  agentKey: string;
  targetType: string | null;
  targetId: string | null;
  mode: "real" | "dry_run";
  requestedByUserEmail: string;
  /** Fase 1 do doc 20, entregável 4 — a conversa real que disparou o agente `comunicacao`. */
  communicationId?: string | null;
}

/**
 * doc 12 §3 Fase 13 — disparo real do runtime de agente (`aiAgentRunWorkflow`) a partir de
 * DENTRO do próprio worker do Temporal (`syncCustomEmailConnection`/`ingestWhatsappMessage`,
 * `activities.ts`), não de `apps/api` (processo separado, sem acesso a este código). Padrão
 * novo nesta fase: os 3 clientes Temporal já existentes (`ai-agents-temporal-client.service.ts`/
 * `communications/whatsapp/temporal-client.service.ts`/`documents/documents-temporal-client.
 * service.ts`, todos em `apps/api`) só iniciam workflow a partir de uma rota HTTP real; aqui
 * o próprio worker precisa agir como cliente do Temporal para enfileirar UMA NOVA execução —
 * mesma instalação real (`TEMPORAL_ADDRESS`/`TEMPORAL_NAMESPACE`/`TEMPORAL_TASK_QUEUE`), nunca
 * um segundo cluster. Conexão cacheada a nível de módulo (reaproveitada entre chamadas do
 * mesmo processo worker) — nunca uma conexão nova por mensagem.
 *
 * `requestedByUserEmail` não tem um humano real por trás (disparo automático, sem sessão
 * autenticada) — usa um e-mail sintético não resolvível de propósito (`resolveActorId` em
 * `agent-runtime.ts` já trata "usuário não encontrado" como `actorId: null`, tratamento já
 * existente, não um caminho novo); nenhuma tool usada pelo agente `comunicacao` depende de
 * `actorId` (só as tools `list_my_*` de outros agentes usam).
 */
/** Remetente sintético das execuções disparadas pelo próprio sistema (sem pessoa por trás). Exportado desde a Fase 2 (doc 14 §2 item 5): `runAiAgentActivity` usa este valor para reconhecer gatilho AUTOMÁTICO e barrar agentes com autonomia 'sempre_humana'. */
export const SYSTEM_TRIGGER_EMAIL = "sistema-comunicacao@cmcrm.internal";
const TASK_QUEUE = process.env.TEMPORAL_TASK_QUEUE ?? "cmcrm-prod-crm";

let clientPromise: Promise<WorkflowClient> | undefined;

async function getClient(): Promise<WorkflowClient> {
  if (!clientPromise) {
    clientPromise = Connection.connect({
      address: process.env.TEMPORAL_ADDRESS ?? "127.0.0.1:7233",
    }).then(
      (connection) =>
        new WorkflowClient({ connection, namespace: process.env.TEMPORAL_NAMESPACE ?? "default" }),
    );
  }
  return clientPromise;
}

/**
 * Melhor esforço real (mesma disciplina de `CnpjEnrichmentService.tryEnrich`/
 * `AccountIntelligenceService.enrich` "automatico") — uma falha aqui (Temporal indisponível,
 * banco fora do ar) NUNCA pode abortar a ingestão da mensagem real que já foi persistida;
 * só fica registrada em log. Cria o `ai_runs` (INSERT direto, mesmo padrão de
 * `runAiAgentActivity`) ANTES de iniciar o workflow — sem a linha existir, `finishAiRun`
 * (activities.ts) faria um UPDATE que não bate em nenhuma linha (perda silenciosa do
 * resultado real da execução).
 */
export async function triggerCommunicationAgentRun(
  db: Kysely<Database>,
  organizationId: string,
  targetType: "company",
  targetId: string,
  communicationId: string | null = null,
): Promise<void> {
  const runId = randomUUID();
  try {
    await withTenant(db, { organizationId }, (trx) =>
      trx
        .insertInto("ai_runs")
        .values({
          id: runId,
          organization_id: organizationId,
          agent_key: "comunicacao",
          trigger_type: "mensagem-inbound",
          mode: "real",
          target_type: targetType,
          target_id: targetId,
          input_snapshot: JSON.stringify({ targetType, targetId, communicationId }),
          status: "em_execucao",
        })
        .execute(),
    );

    const input: AiAgentRunWorkflowInput = {
      runId,
      organizationId,
      agentKey: "comunicacao",
      targetType,
      targetId,
      mode: "real",
      requestedByUserEmail: SYSTEM_TRIGGER_EMAIL,
      // Fase 1 do doc 20, entregável 4 — sem isto, o agente lê e escreve em "a conversa mais
      // recente da empresa", que numa empresa com e-mail e WhatsApp ativos não é
      // necessariamente a que acabou de receber a mensagem.
      communicationId,
    };

    const client = await getClient();
    try {
      await client.start("aiAgentRunWorkflow", {
        taskQueue: TASK_QUEUE,
        workflowId: `ai-agent-run-${runId}`,
        args: [input],
      });
    } catch (err) {
      if (err instanceof WorkflowExecutionAlreadyStartedError) return;
      throw err;
    }
  } catch (err) {
    console.error(
      `[ai-agent-trigger] falha ao disparar agente 'comunicacao' para ${targetType}=${targetId} (melhor esforço, mensagem já foi ingerida normalmente):`,
      err instanceof Error ? err.message : err,
    );
  }
}

/**
 * Fase 2 do doc 20 — o gatilho da triagem de lead inbound, e o segundo "gatilho que faltava" do
 * programa. Medido: uma mensagem de WhatsApp vinda de um número DESCONHECIDO criava uma
 * `communications` órfã — sem empresa (não há heurística de domínio para telefone), sem lead, e
 * sem disparar agente nenhum, porque `triggerCommunicationAgentRun` só roda quando a thread
 * resolve uma empresa. A mensagem não virava nada.
 *
 * Agora ela vira um lead real (ingestão, não decisão de IA: uma mensagem de um número
 * desconhecido É um lead novo, não há julgamento a fazer) e o agente de triagem é chamado sobre
 * ele para qualificar, rotear e deixar a resposta pronta.
 */
export async function triggerInboundTriageAgentRun(
  db: Kysely<Database>,
  organizationId: string,
  leadId: string,
  communicationId: string,
): Promise<void> {
  const runId = randomUUID();
  try {
    await withTenant(db, { organizationId }, (trx) =>
      trx
        .insertInto("ai_runs")
        .values({
          id: runId,
          organization_id: organizationId,
          agent_key: "atendimento-inicial-whatsapp",
          trigger_type: "mensagem-inbound",
          mode: "real",
          target_type: "lead",
          target_id: leadId,
          input_snapshot: JSON.stringify({ targetType: "lead", targetId: leadId, communicationId }),
          status: "em_execucao",
        })
        .execute(),
    );

    const input: AiAgentRunWorkflowInput = {
      runId,
      organizationId,
      agentKey: "atendimento-inicial-whatsapp",
      targetType: "lead",
      targetId: leadId,
      mode: "real",
      requestedByUserEmail: SYSTEM_TRIGGER_EMAIL,
      // A conversa que originou o lead — é nela que o rascunho vira nota interna.
      communicationId,
    };

    const client = await getClient();
    try {
      await client.start("aiAgentRunWorkflow", {
        taskQueue: TASK_QUEUE,
        workflowId: `ai-agent-run-${runId}`,
        args: [input],
      });
    } catch (err) {
      if (err instanceof WorkflowExecutionAlreadyStartedError) return;
      throw err;
    }
  } catch (err) {
    console.error(
      `[ai-agent-trigger] falha ao disparar triagem inbound para lead=${leadId} (melhor esforço, a mensagem e o lead já foram persistidos):`,
      err instanceof Error ? err.message : err,
    );
  }
}

/**
 * Fase 7 do doc 14 — o gatilho que faltava: até esta fase, NADA disparava o agente `reunioes`
 * automaticamente (só chamada manual/de teste), então uma reunião real processada nunca virava
 * uma proposta real de sincronização com o CRM sozinha. Mesmo padrão de
 * `triggerCommunicationAgentRun` acima (melhor esforço, `ai_runs` INSERT direto antes de
 * iniciar o workflow, nunca aborta o processamento real da reunião que já terminou).
 *
 * `trigger_type` próprio (`'reuniao-processada'`, análogo a `'mensagem-inbound'` do e-mail) —
 * chamada por `persistMeetingResultActivity` (`activities.ts`), NUNCA a partir de
 * `workflows.ts` diretamente: código de workflow roda no sandbox determinístico do Temporal e
 * não pode fazer I/O de banco/cliente Temporal por conta própria — só dentro de uma Activity já
 * em execução, mesmo motivo pelo qual `triggerCommunicationAgentRun` é chamado de dentro de
 * `ingestWhatsappMessage` (uma Activity), não do workflow que a invoca.
 */
export async function triggerMeetingAgentRun(
  db: Kysely<Database>,
  organizationId: string,
  opportunityId: string,
): Promise<void> {
  const runId = randomUUID();
  try {
    await withTenant(db, { organizationId }, (trx) =>
      trx
        .insertInto("ai_runs")
        .values({
          id: runId,
          organization_id: organizationId,
          agent_key: "reunioes",
          trigger_type: "reuniao-processada",
          mode: "real",
          target_type: "opportunity",
          target_id: opportunityId,
          input_snapshot: JSON.stringify({ targetType: "opportunity", targetId: opportunityId }),
          status: "em_execucao",
        })
        .execute(),
    );

    const input: AiAgentRunWorkflowInput = {
      runId,
      organizationId,
      agentKey: "reunioes",
      targetType: "opportunity",
      targetId: opportunityId,
      mode: "real",
      requestedByUserEmail: SYSTEM_TRIGGER_EMAIL,
    };

    const client = await getClient();
    try {
      await client.start("aiAgentRunWorkflow", {
        taskQueue: TASK_QUEUE,
        workflowId: `ai-agent-run-${runId}`,
        args: [input],
      });
    } catch (err) {
      if (err instanceof WorkflowExecutionAlreadyStartedError) return;
      throw err;
    }
  } catch (err) {
    console.error(
      `[ai-agent-trigger] falha ao disparar agente 'reunioes' para opportunity=${opportunityId} (melhor esforço, reunião já foi processada normalmente):`,
      err instanceof Error ? err.message : err,
    );
  }
}
