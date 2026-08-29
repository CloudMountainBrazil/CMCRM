import { Injectable, Logger, OnModuleDestroy } from "@nestjs/common";
import {
  Connection,
  WorkflowClient,
  WorkflowExecutionAlreadyStartedError,
} from "@temporalio/client";

/**
 * infra-temporal não é consumido como dependência de workspace (mesmo achado já registrado em
 * `documents-temporal-client.service.ts`/`communications/whatsapp/temporal-client.service.ts`)
 * — shape do input duplicado deliberadamente, mantenha em sincronia com
 * `MessageAttachmentScanWorkflowInput` de infra/temporal/src/workflows.ts se um campo mudar.
 */
export interface MessageAttachmentScanWorkflowInput {
  organizationId: string;
  opportunityId: string;
  attachmentId: string;
  storageKey: string;
}

const TASK_QUEUE = process.env.TEMPORAL_TASK_QUEUE ?? "cmcrm-prod-crm";

/**
 * Cliente Temporal do módulo `opportunity-messaging` (F5) — mesma instalação real de
 * `production/infra/temporal` já em produção, nunca uma segunda instância. Só INICIA o workflow
 * (`client.start`, não `client.execute`) — o envio da mensagem responde ao browser sem esperar
 * o scan terminar, mesmo padrão de `DocumentsTemporalClientService`.
 */
@Injectable()
export class OpportunityMessagingTemporalClientService implements OnModuleDestroy {
  private readonly logger = new Logger(OpportunityMessagingTemporalClientService.name);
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

  async startAttachmentScan(input: MessageAttachmentScanWorkflowInput): Promise<void> {
    const client = await this.getClient();
    try {
      await client.start("messageAttachmentScanWorkflow", {
        taskQueue: TASK_QUEUE,
        workflowId: `message-attachment-scan-${input.attachmentId}`,
        args: [input],
      });
    } catch (err) {
      if (err instanceof WorkflowExecutionAlreadyStartedError) {
        this.logger.log(
          `workflow de scan já iniciado para attachment_id=${input.attachmentId} — ignorado`,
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
