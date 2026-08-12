import { randomUUID } from "node:crypto";
import { Connection, WorkflowClient, WorkflowExecutionAlreadyStartedError } from "@temporalio/client";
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
    clientPromise = Connection.connect({ address: process.env.TEMPORAL_ADDRESS ?? "127.0.0.1:7233" }).then(
      (connection) => new WorkflowClient({ connection, namespace: process.env.TEMPORAL_NAMESPACE ?? "default" }),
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
export async function triggerCommunicationAgentRun(db: Kysely<Database>, organizationId: string, targetType: "company", targetId: string): Promise<void> {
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
          input_snapshot: JSON.stringify({ targetType, targetId }),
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
    };

    const client = await getClient();
    try {
      await client.start("aiAgentRunWorkflow", { taskQueue: TASK_QUEUE, workflowId: `ai-agent-run-${runId}`, args: [input] });
    } catch (err) {
      if (err instanceof WorkflowExecutionAlreadyStartedError) return;
      throw err;
    }
  } catch (err) {
    console.error(`[ai-agent-trigger] falha ao disparar agente 'comunicacao' para ${targetType}=${targetId} (melhor esforço, mensagem já foi ingerida normalmente):`, err instanceof Error ? err.message : err);
  }
}
