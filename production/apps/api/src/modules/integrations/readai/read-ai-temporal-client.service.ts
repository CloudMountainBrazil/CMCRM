import { Injectable, Logger, OnModuleDestroy } from "@nestjs/common";
import {
  Connection,
  WorkflowClient,
  WorkflowExecutionAlreadyStartedError,
} from "@temporalio/client";

/**
 * `infra-temporal` não é consumido como dependência de workspace (mesmo achado já registrado em
 * `communications/whatsapp/temporal-client.service.ts`/`meetings/meetings-temporal-client.
 * service.ts`) — shape do input duplicado deliberadamente, mantenha em sincronia com
 * `ReadaiMeetingIngestWorkflowInput` de `infra/temporal/src/workflows.ts` se um campo mudar.
 */
export interface ReadaiMeetingIngestWorkflowInput {
  organizationId: string;
  readaiMeetingId: string;
}

/**
 * Mesmo shape de `AiAgentRunWorkflowInput` (`ai-agents-temporal-client.service.ts`/`infra/
 * temporal/src/workflows.ts`) — duplicado aqui pelo mesmo motivo de sempre (2 processos
 * independentemente deployáveis). Usado só pelo match MANUAL (`ReadAiService.match`): o match
 * automático (webhook) passa pelo caminho já existente `triggerMeetingAgentRun`
 * (`infra/temporal/src/ai/ai-agent-trigger.ts`), que roda DENTRO do worker — `apps/api` não
 * pode importar esse módulo (processo separado), então o match manual precisa do próprio
 * cliente para iniciar `aiAgentRunWorkflow` diretamente.
 */
export interface AiAgentRunWorkflowInput {
  runId: string;
  organizationId: string;
  agentKey: string;
  targetType: string | null;
  targetId: string | null;
  mode: "real" | "dry_run";
  requestedByUserEmail: string;
  prompt: string | null;
  conversationId: string | null;
  history: Array<{ role: "user" | "assistant"; content: string }> | null;
}

const TASK_QUEUE = process.env.TEMPORAL_TASK_QUEUE ?? "cmcrm-prod-crm";

/**
 * Fase 7 do doc 14 — cliente Temporal do webhook do Read.ai (`ReadAiWebhookController`), mesmo
 * padrão de `WhatsappTemporalClientService`: só INICIA o workflow (`client.start`, não
 * `client.execute`) — o controller responde 200 ao Read.ai sem esperar o matching/disparo do
 * agente `reunioes` terminar, o trabalho de fato roda no worker (`pnpm --filter infra-temporal
 * worker`), processo separado. Conexão lazy (só na primeira notificação real) para não derrubar
 * o boot de `apps/api` se o Temporal ainda não estiver de pé em dev.
 */
@Injectable()
export class ReadAiTemporalClientService implements OnModuleDestroy {
  private readonly logger = new Logger(ReadAiTemporalClientService.name);
  private clientPromise: Promise<WorkflowClient> | undefined;
  private connection: Connection | undefined;

  private async getClient(): Promise<WorkflowClient> {
    if (!this.clientPromise) {
      this.clientPromise = Connection.connect({
        address: process.env.TEMPORAL_ADDRESS ?? "127.0.0.1:7233",
      }).then((connection) => {
        this.connection = connection;
        return new WorkflowClient({
          connection,
          namespace: process.env.TEMPORAL_NAMESPACE ?? "default",
        });
      });
    }
    return this.clientPromise;
  }

  /**
   * Workflow id determinístico por `readaiMeetingId` — reentrega real do webhook (o Read.ai,
   * como qualquer provedor de webhook, pode repetir a mesma notificação) tentando iniciar o
   * MESMO workflow de novo é esperada, não um erro: a idempotência de fato (não duplicar a
   * linha em `readai_meetings`) já é garantida pelo `unique (organization_id,
   * external_meeting_id)` da migration 0058 — aqui só evita acumular execuções de workflow
   * redundantes para o mesmo evento.
   */
  async startIngestWorkflow(input: ReadaiMeetingIngestWorkflowInput): Promise<void> {
    const client = await this.getClient();
    try {
      await client.start("readAiMeetingIngestWorkflow", {
        taskQueue: TASK_QUEUE,
        workflowId: `readai-meeting-ingest-${input.readaiMeetingId}`,
        args: [input],
      });
    } catch (err) {
      if (err instanceof WorkflowExecutionAlreadyStartedError) {
        this.logger.log(
          `workflow de ingestão já iniciado para readai_meeting_id=${input.readaiMeetingId} (reentrega do webhook) — ignorado`,
        );
        return;
      }
      throw err;
    }
  }

  /**
   * Fase 7 do doc 14 — match MANUAL (`POST /integrations/read-ai/:id/match`): o admin que
   * resolveu a fila é um humano real e AUTENTICADO, então `requestedByUserEmail` recebe o
   * e-mail dele (não o e-mail sintético `sistema-comunicacao@cmcrm.internal` usado pelo
   * gatilho automático) — atribuição mais honesta do disparo na trilha de `ai_runs`.
   */
  async startAgentRun(input: AiAgentRunWorkflowInput): Promise<void> {
    const client = await this.getClient();
    try {
      await client.start("aiAgentRunWorkflow", {
        taskQueue: TASK_QUEUE,
        workflowId: `ai-agent-run-${input.runId}`,
        args: [input],
      });
    } catch (err) {
      if (err instanceof WorkflowExecutionAlreadyStartedError) {
        this.logger.log(
          `workflow de execução de agente já iniciado para run_id=${input.runId} — ignorado`,
        );
        return;
      }
      throw err;
    }
  }

  async onModuleDestroy() {
    await this.connection?.close();
  }
}
