import { Injectable, Logger, OnModuleDestroy } from "@nestjs/common";
import {
  Connection,
  WorkflowClient,
  WorkflowExecutionAlreadyStartedError,
} from "@temporalio/client";

/** Shape duplicado deliberadamente — manter em sincronia com `MeetingProcessingWorkflowInput` de infra/temporal/src/workflows.ts. */
export interface MeetingProcessingWorkflowInput {
  organizationId: string;
  meetingId: string;
  storageKey: string;
  declaredMimeType: string;
  title: string;
  attendeeNames: string[];
}

const TASK_QUEUE = process.env.TEMPORAL_TASK_QUEUE ?? "cmcrm-prod-crm";

/**
 * Cliente Temporal do módulo `meetings` (Fase 6, doc 10 §3) — mesma instalação de
 * `production/infra/temporal`, mesma task queue `cmcrm-prod-crm` de `documents`/
 * `communications`/SLA, nunca um segundo cluster/worker.
 */
@Injectable()
export class MeetingsTemporalClientService implements OnModuleDestroy {
  private readonly logger = new Logger(MeetingsTemporalClientService.name);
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

  async startProcessing(input: MeetingProcessingWorkflowInput): Promise<void> {
    const client = await this.getClient();
    try {
      await client.start("meetingProcessingWorkflow", {
        taskQueue: TASK_QUEUE,
        workflowId: `meeting-processing-${input.meetingId}`,
        args: [input],
      });
    } catch (err) {
      if (err instanceof WorkflowExecutionAlreadyStartedError) {
        this.logger.log(
          `workflow de processamento já iniciado para meeting_id=${input.meetingId} — ignorado`,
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
