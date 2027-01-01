import { Injectable, OnModuleDestroy } from "@nestjs/common";
import { tentativaPendente, type TentativaPendente } from "../shared/tentativa-pendente.js";
import {
  Connection,
  WorkflowClient,
  WorkflowExecutionAlreadyStartedError,
} from "@temporalio/client";

/**
 * infra-temporal não é consumido como dependência de workspace: o formato do input é duplicado,
 * em sincronia com `PresalesMessageInput` de infra/temporal/src/workflows.ts.
 */
export interface PresalesMessageWorkflowInput {
  organizationId: string;
  messageId: string;
}

const TASK_QUEUE = process.env.TEMPORAL_TASK_QUEUE ?? "cmcrm-prod-crm";

/**
 * Cliente Temporal do módulo `opportunity-messaging` (F5) — mesma instalação real de
 * `production/infra/temporal` já em produção, nunca uma segunda instância. Só INICIA o workflow
 * (`client.start`, não `client.execute`) — o envio responde ao browser sem esperar
 * o CMPCP, mesmo padrão de `DocumentsTemporalClientService`.
 */
@Injectable()
export class OpportunityMessagingTemporalClientService implements OnModuleDestroy {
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

  /** Envia a mensagem (ou o aviso de leitura). O id do workflow evita duas entregas ao mesmo tempo. */
  async startDelivery(input: PresalesMessageWorkflowInput): Promise<void> {
    const client = await this.getClient();
    try {
      await client.start("presalesMessageWorkflow", {
        taskQueue: TASK_QUEUE,
        workflowId: `presales-message-${input.messageId}`,
        args: [input],
      });
    } catch (err) {
      if (!(err instanceof WorkflowExecutionAlreadyStartedError)) throw err;
    }
  }

  /** Hora da próxima tentativa quando o CMPCP não respondeu. */
  async tentativaDoEnvio(id: string): Promise<TentativaPendente | null> {
    try {
      return await tentativaPendente(await this.getClient(), `presales-message-${id}`);
    } catch {
      return null; // Temporal fora ou execução já encerrada: a tela fica sem a hora
    }
  }

  async onModuleDestroy() {
    await this.connection?.close();
  }
}
