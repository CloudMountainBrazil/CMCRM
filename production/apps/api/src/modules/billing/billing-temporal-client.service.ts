import { randomUUID } from "node:crypto";
import { Inject, Injectable, OnModuleDestroy } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { Connection, WorkflowClient } from "@temporalio/client";

/**
 * `infra-temporal` não é consumido como dependência de workspace (mesmo achado já registrado
 * em `ai-agents-temporal-client.service.ts`/`communications/whatsapp/temporal-client.service.ts`)
 * — shape do input duplicado deliberadamente, manter em sincronia com `CmsaasAiProxyTestInput`
 * de `infra/temporal/src/activities.ts` se um campo mudar.
 */
export interface CmsaasAiProxyTestWorkflowInput {
  taskType: string;
  provider: string;
  model: string;
  prompt: string;
}

export interface CmsaasAiProxyTestWorkflowResult {
  ok: boolean;
  httpStatus: number;
  text?: string;
  billedCostUsd?: number;
  errorCode?: string;
  errorMessage?: string;
}

/**
 * Cliente Temporal do módulo `billing` (Fase 12, doc 10 §3) — mesma instalação real de
 * `production/infra/temporal` já em produção desde a Fase 3. Diferente de
 * `AiAgentsTemporalClientService` (`client.start`, fire-and-forget): aqui é `client.execute`
 * de propósito — ação administrativa síncrona sob demanda ("Testar chamada de IA governada"),
 * o admin espera o resultado na hora; a garantia de durabilidade/retry do Temporal continua
 * real, só que aguardada em vez de consultada depois via polling.
 */
@Injectable()
export class BillingTemporalClientService implements OnModuleDestroy {
  private clientPromise: Promise<WorkflowClient> | undefined;
  private connection: Connection | undefined;
  private readonly taskQueue: string;

  constructor(@Inject(ConfigService) private readonly config: ConfigService) {
    this.taskQueue = this.config.get<string>("TEMPORAL_TASK_QUEUE") ?? "cmcrm-prod-crm";
  }

  private async getClient(): Promise<WorkflowClient> {
    if (!this.clientPromise) {
      this.clientPromise = Connection.connect({
        address: this.config.get<string>("TEMPORAL_ADDRESS") ?? "127.0.0.1:7233",
      }).then((connection) => {
        this.connection = connection;
        return new WorkflowClient({
          connection,
          namespace: this.config.get<string>("TEMPORAL_NAMESPACE") ?? "default",
        });
      });
    }
    return this.clientPromise;
  }

  async runAiProxyTest(
    input: CmsaasAiProxyTestWorkflowInput,
  ): Promise<CmsaasAiProxyTestWorkflowResult> {
    const client = await this.getClient();
    return client.execute("cmsaasAiProxyTestWorkflow", {
      taskQueue: this.taskQueue,
      workflowId: `cmsaas-ai-proxy-test-${randomUUID()}`,
      args: [input],
    });
  }

  async onModuleDestroy() {
    await this.connection?.close();
  }
}
