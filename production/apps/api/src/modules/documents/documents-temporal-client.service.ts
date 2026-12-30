import { Injectable, Logger, OnModuleDestroy } from "@nestjs/common";
import {
  Connection,
  WorkflowClient,
  WorkflowExecutionAlreadyStartedError,
} from "@temporalio/client";

/**
 * infra-temporal não é consumido como dependência de workspace (mesmo achado já registrado em
 * `communications/whatsapp/temporal-client.service.ts`, Fase 5) — shape do input duplicado
 * deliberadamente, mantenha em sincronia com `DocumentProcessingWorkflowInput` de
 * infra/temporal/src/workflows.ts se um campo mudar.
 */
export interface DocumentProcessingWorkflowInput {
  organizationId: string;
  documentId: string;
  storageKey: string;
}

const TASK_QUEUE = process.env.TEMPORAL_TASK_QUEUE ?? "cmcrm-prod-crm";

/**
 * Cliente Temporal do módulo `documents` (Fase 6, doc 10 §3) — mesma instalação real de
 * `production/infra/temporal` já em produção desde a Fase 3, nunca uma segunda instância. Só
 * INICIA o workflow (`client.start`, não `client.execute`) — o upload responde ao browser sem
 * esperar scan/extração/embeddings terminarem (doc 10 §3 "backend-first"), o trabalho roda no
 * worker (`pnpm --filter infra-temporal worker`), processo separado.
 */
@Injectable()
export class DocumentsTemporalClientService implements OnModuleDestroy {
  private readonly logger = new Logger(DocumentsTemporalClientService.name);
  private clientPromise: Promise<WorkflowClient> | undefined;
  private connection: Connection | undefined;

  private async getClient(): Promise<WorkflowClient> {
    if (!this.clientPromise) {
      this.clientPromise = Connection.connect({
        address: process.env.TEMPORAL_ADDRESS ?? "127.0.0.1:7233",
      })
        .then((connection) => {
          this.connection = connection;
          return new WorkflowClient({
            connection,
            namespace: process.env.TEMPORAL_NAMESPACE ?? "default",
          });
        })
        .catch((error: unknown) => {
          // Temporal fora do ar não pode inutilizar o cliente até o próximo reinício.
          this.clientPromise = undefined;
          throw error;
        });
    }
    return this.clientPromise;
  }

  async startProcessing(input: DocumentProcessingWorkflowInput): Promise<void> {
    const client = await this.getClient();
    try {
      await client.start("documentProcessingWorkflow", {
        taskQueue: TASK_QUEUE,
        workflowId: `document-processing-${input.documentId}`,
        args: [input],
      });
    } catch (err) {
      if (err instanceof WorkflowExecutionAlreadyStartedError) {
        this.logger.log(
          `workflow de processamento já iniciado para document_id=${input.documentId} — ignorado`,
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
