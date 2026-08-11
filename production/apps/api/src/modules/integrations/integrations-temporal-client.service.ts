import { Injectable, Logger, OnModuleDestroy } from "@nestjs/common";
import {
  Connection,
  WorkflowClient,
  WorkflowExecutionAlreadyStartedError,
} from "@temporalio/client";

const TASK_QUEUE = process.env.TEMPORAL_TASK_QUEUE ?? "cmcrm-prod-crm";

export interface GoogleWatchRenewalWorkflowInput {
  organizationId: string;
  connectionId: string;
  gmailExpiresAtMs: number;
  calendarExpiresAtMs: number;
}

export interface MicrosoftSubscriptionRenewalWorkflowInput {
  organizationId: string;
  connectionId: string;
  mailExpiresAtMs: number;
  calendarExpiresAtMs: number;
}

export interface IngestGoogleNotificationWorkflowInput {
  organizationId: string;
  connectionId: string;
}

export interface IngestMicrosoftNotificationWorkflowInput {
  organizationId: string;
  connectionId: string;
  resource: "graph_mail" | "graph_calendar";
}

/**
 * Fase 7 (doc 10 §3) — mesma instalação real de Temporal já em produção desde a Fase 3
 * (`production/infra/temporal`, task queue `cmcrm-prod-crm`), nunca uma segunda instância (doc
 * 10 §2 item 6). Conexão lazy (só na primeira chamada real), mesmo padrão de
 * `WhatsappTemporalClientService` (Fase 5).
 */
@Injectable()
export class IntegrationsTemporalClientService implements OnModuleDestroy {
  private readonly logger = new Logger(IntegrationsTemporalClientService.name);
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
   * Um workflow de longa duração POR conexão (não por resource) — mesmo desenho do
   * `watchRenewalWorkflow` do ADR 0008 §7 (Gmail+Calendar juntos num só workflow, `sleep` até
   * o mais próximo dos dois prazos, `continueAsNew`). `workflowId` determinístico por
   * `connectionId`: reconectar a MESMA conta antes do workflow anterior terminar (não deveria
   * acontecer no fluxo normal, mas é uma reentrega real possível) tenta iniciar o mesmo
   * workflow de novo — tratado como no-op, mesma disciplina do `WhatsappTemporalClientService`.
   */
  async startGoogleWatchRenewalWorkflow(input: GoogleWatchRenewalWorkflowInput): Promise<void> {
    const client = await this.getClient();
    try {
      await client.start("googleWatchRenewalWorkflow", {
        taskQueue: TASK_QUEUE,
        workflowId: `google-watch-renewal-${input.connectionId}`,
        args: [input],
      });
    } catch (err) {
      if (err instanceof WorkflowExecutionAlreadyStartedError) {
        this.logger.log(
          `googleWatchRenewalWorkflow já em execução para connectionId=${input.connectionId} — ignorado`,
        );
        return;
      }
      throw err;
    }
  }

  async startMicrosoftSubscriptionRenewalWorkflow(
    input: MicrosoftSubscriptionRenewalWorkflowInput,
  ): Promise<void> {
    const client = await this.getClient();
    try {
      await client.start("microsoftSubscriptionRenewalWorkflow", {
        taskQueue: TASK_QUEUE,
        workflowId: `microsoft-subscription-renewal-${input.connectionId}`,
        args: [input],
      });
    } catch (err) {
      if (err instanceof WorkflowExecutionAlreadyStartedError) {
        this.logger.log(
          `microsoftSubscriptionRenewalWorkflow já em execução para connectionId=${input.connectionId} — ignorado`,
        );
        return;
      }
      throw err;
    }
  }

  /** Disparado pelo webhook real (Pub/Sub) — `client.start`, nunca `client.execute` (o webhook responde rápido, mesma disciplina do WhatsApp). WorkflowId por notificação (timestamp) — reentrega do Pub/Sub é esperada, a idempotência de fato mora na Activity (dedup por `gmailMessageId`, ADR 0008 §4.5). */
  async startIngestGoogleNotificationWorkflow(
    input: IngestGoogleNotificationWorkflowInput,
  ): Promise<void> {
    const client = await this.getClient();
    await client.start("ingestGoogleNotificationWorkflow", {
      taskQueue: TASK_QUEUE,
      workflowId: `google-ingest-${input.connectionId}-${Date.now()}`,
      args: [input],
    });
  }

  async startIngestMicrosoftNotificationWorkflow(
    input: IngestMicrosoftNotificationWorkflowInput,
  ): Promise<void> {
    const client = await this.getClient();
    await client.start("ingestMicrosoftNotificationWorkflow", {
      taskQueue: TASK_QUEUE,
      workflowId: `microsoft-ingest-${input.connectionId}-${input.resource}-${Date.now()}`,
      args: [input],
    });
  }

  async onModuleDestroy() {
    await this.connection?.close();
  }
}
