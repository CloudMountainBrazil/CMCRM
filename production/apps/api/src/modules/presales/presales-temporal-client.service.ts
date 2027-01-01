import { Injectable, OnModuleDestroy } from "@nestjs/common";
import { Connection, WorkflowClient } from "@temporalio/client";

/**
 * O que uma pessoa espera na tela: verificar o par e reler uma demanda. Envio nenhum passa por
 * aqui — sai pela fila do banco, que o worker entrega.
 */
const TASK_QUEUE = process.env.TEMPORAL_TASK_QUEUE ?? "cmcrm-prod-crm";

@Injectable()
export class PresalesTemporalClientService implements OnModuleDestroy {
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
