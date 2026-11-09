import { Injectable, Logger, OnModuleDestroy } from "@nestjs/common";
import {
  Connection,
  WorkflowClient,
  WorkflowExecutionAlreadyStartedError,
} from "@temporalio/client";

/**
 * `infra-temporal` não é consumido como dependência de workspace (mesmo achado já registrado
 * em `communications/whatsapp/temporal-client.service.ts` e `documents/documents-temporal-
 * client.service.ts`) — shape do input duplicado deliberadamente, mantenha em sincronia com
 * `AiAgentRunWorkflowInput` de `infra/temporal/src/workflows.ts` se um campo mudar.
 */
export interface AiAgentRunWorkflowInput {
  runId: string;
  organizationId: string;
  agentKey: string;
  targetType: string | null;
  targetId: string | null;
  mode: "real" | "dry_run" | "teste_real";
  requestedByUserEmail: string;
  /** Fase 1 do doc 20, entregável 4 — mantido em sincronia com `RunAiAgentActivityInput` (infra/temporal). */
  communicationId?: string | null;
  /** Fase 19 (doc 12 §3, Parte B) — prompt livre, só usado pelo agente `analise-ia`. Fase 20 (copiloto): também o texto do novo turno de uma conversa. */
  prompt: string | null;
  /** Fase 20 (copiloto flutuante) — conversa dona deste turno, só usada pelo agente `copiloto`. */
  conversationId: string | null;
  /** Fase 20 (copiloto flutuante) — histórico real de turnos anteriores da mesma conversa, só usado pelo agente `copiloto`. */
  history: Array<{ role: "user" | "assistant"; content: string }> | null;
}

const TASK_QUEUE = process.env.TEMPORAL_TASK_QUEUE ?? "cmcrm-prod-crm";

/**
 * Cliente Temporal do módulo `ai-agents` (Fase 10, doc 10 §3) — mesma instalação real de
 * `production/infra/temporal` já em produção desde a Fase 3, nunca uma segunda instância. Só
 * INICIA o workflow (`client.start`, não `client.execute`) — o disparo de um agente responde
 * ao browser com o `runId` sem esperar a chamada de IA terminar (a interpretação/consulta/
 * proposta reais rodam no worker, `pnpm --filter infra-temporal worker`, processo separado);
 * `workflowId` determinístico por `runId` evita duplicar a mesma execução em caso de retry
 * de rede no cliente HTTP.
 */
@Injectable()
export class AiAgentsTemporalClientService implements OnModuleDestroy {
  private readonly logger = new Logger(AiAgentsTemporalClientService.name);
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

  async startRun(input: AiAgentRunWorkflowInput): Promise<void> {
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
