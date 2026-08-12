import { Injectable, Logger, OnModuleDestroy } from "@nestjs/common";
import {
  Connection,
  WorkflowClient,
  WorkflowExecutionAlreadyStartedError,
} from "@temporalio/client";

/**
 * Fase 2 (doc 14 §2 item 13) — cliente Temporal do OCR de CNPJ.
 *
 * `infra-temporal` não é consumido como dependência de workspace (mesmo achado já registrado
 * em `ai-agents-temporal-client.service.ts` e nos demais) — o shape do input é duplicado
 * deliberadamente; mantenha em sincronia com `CnpjOcrWorkflowInput` de
 * `infra/temporal/src/workflows.ts` se um campo mudar.
 */
export interface CnpjOcrWorkflowInput {
  organizationId: string;
  runId: string;
  storageKey: string;
  mimeType: string;
}

const TASK_QUEUE = process.env.TEMPORAL_TASK_QUEUE ?? "cmcrm-prod-crm";

@Injectable()
export class CnpjOcrTemporalClientService implements OnModuleDestroy {
  private readonly logger = new Logger(CnpjOcrTemporalClientService.name);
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

  /** `client.start` (não `execute`): o endpoint responde com o `runId` sem esperar o OCR — que é justamente o ponto do item 13. */
  async startOcr(input: CnpjOcrWorkflowInput): Promise<void> {
    const client = await this.getClient();
    try {
      await client.start("cnpjOcrWorkflow", {
        taskQueue: TASK_QUEUE,
        workflowId: `cnpj-ocr-${input.runId}`,
        args: [input],
      });
    } catch (err) {
      if (err instanceof WorkflowExecutionAlreadyStartedError) {
        this.logger.log(
          `workflow de OCR de CNPJ já iniciado para run_id=${input.runId} — ignorado`,
        );
        return;
      }
      throw err;
    }
  }

  async onModuleDestroy(): Promise<void> {
    await this.connection?.close();
  }
}
