import { Injectable, Logger, OnModuleDestroy } from "@nestjs/common";
import {
  Connection,
  WorkflowClient,
  WorkflowExecutionAlreadyStartedError,
} from "@temporalio/client";

/**
 * F2 do doc 16 — cliente Temporal do envio ao PreSales.
 *
 * `infra-temporal` não é dependência de workspace da API (mesmo achado já registrado nos outros
 * clientes deste tipo): o shape do input é duplicado de propósito. Mantenha em sincronia com
 * `PresalesDemandDeliveryInput` de `infra/temporal/src/workflows.ts`.
 */
export interface PresalesDemandDeliveryInput {
  organizationId: string;
  demandId: string;
  demandDocumentIds: string[];
}

const TASK_QUEUE = process.env.TEMPORAL_TASK_QUEUE ?? "cmcrm-prod-crm";

@Injectable()
export class PresalesTemporalClientService implements OnModuleDestroy {
  private readonly logger = new Logger(PresalesTemporalClientService.name);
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
   * `client.start`, não `execute`: o vendedor recebe a demanda criada na hora e acompanha o estado
   * da entrega pela tela — que é o que D10 pede. O `workflowId` é derivado da demanda, então um
   * duplo clique não abre duas entregas.
   */
  async entregarDemanda(input: PresalesDemandDeliveryInput): Promise<void> {
    const client = await this.getClient();
    try {
      await client.start("presalesDemandDeliveryWorkflow", {
        taskQueue: TASK_QUEUE,
        workflowId: `presales-demand-${input.demandId}`,
        args: [input],
      });
    } catch (err) {
      if (err instanceof WorkflowExecutionAlreadyStartedError) {
        this.logger.log(`entrega da demanda ${input.demandId} já em andamento — ignorado`);
        return;
      }
      throw err;
    }
  }

  /** Síncrono de propósito: quem clicou "verificar agora" está esperando a resposta na tela. */
  async verificarPar(): Promise<{
    ok: boolean;
    queueEnabled: boolean | null;
    erro: string | null;
  }> {
    const client = await this.getClient();
    return client.execute("presalesPairVerifyWorkflow", {
      taskQueue: TASK_QUEUE,
      workflowId: `presales-pair-verify-${Date.now()}`,
      args: [],
    });
  }

  async reconciliar(input: { organizationId: string; demandId: string }): Promise<{
    ok: boolean;
    status: number;
    remoteStatus: string | null;
  }> {
    const client = await this.getClient();
    return client.execute("presalesDemandReconcileWorkflow", {
      taskQueue: TASK_QUEUE,
      workflowId: `presales-demand-reconcile-${input.demandId}-${Date.now()}`,
      args: [input],
    });
  }

  async onModuleDestroy(): Promise<void> {
    await this.connection?.close();
  }
}
