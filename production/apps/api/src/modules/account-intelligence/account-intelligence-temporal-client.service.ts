import { Injectable, Logger, OnModuleDestroy } from "@nestjs/common";
import {
  Connection,
  WorkflowClient,
  WorkflowExecutionAlreadyStartedError,
} from "@temporalio/client";

/**
 * Duplicado deliberadamente de `ai-agents/ai-agents-temporal-client.service.ts` (mesmo
 * motivo já documentado lá e em `communications/whatsapp/temporal-client.service.ts`/
 * `documents/documents-temporal-client.service.ts`: `infra-temporal` não é dependência de
 * workspace, cada módulo que precisa iniciar um workflow tem seu próprio cliente fino).
 * Existe como serviço PRÓPRIO (em vez de importar `AiAgentsModule`) para não criar um ciclo
 * de módulos: `AiAgentsModule` já importa `CompaniesModule`, e este módulo é importado por
 * `CompaniesModule` (doc 12 §3 Fase 16) — importar `AiAgentsModule` aqui fecharia o ciclo.
 * Inicia o MESMO workflow genérico (`aiAgentRunWorkflow`) usado pelos outros 7 agentes —
 * nenhum workflow novo, só mais um chamador.
 */
export interface AiAgentRunWorkflowInput {
  runId: string;
  organizationId: string;
  agentKey: string;
  targetType: string | null;
  targetId: string | null;
  mode: "real" | "dry_run";
  requestedByUserEmail: string;
  /**
   * Fase 6 do doc 14 — os FATOS determinísticos da conta (health score e fatores, riscos,
   * whitespace, benchmark) vão no prompt, já contados pelo Postgres. O campo é o MESMO que o
   * agente `analise-ia` já usa; nenhum contrato novo de workflow.
   */
  prompt?: string;
}

const TASK_QUEUE = process.env.TEMPORAL_TASK_QUEUE ?? "cmcrm-prod-crm";

@Injectable()
export class AccountIntelligenceTemporalClientService implements OnModuleDestroy {
  private readonly logger = new Logger(AccountIntelligenceTemporalClientService.name);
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
