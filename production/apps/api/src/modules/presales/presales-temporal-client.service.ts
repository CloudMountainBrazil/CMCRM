import { randomUUID } from "node:crypto";
import { tentativaPendente, type TentativaPendente } from "../shared/tentativa-pendente.js";
import { Injectable, Logger, OnModuleDestroy } from "@nestjs/common";
import {
  Connection,
  WorkflowClient,
  WorkflowExecutionAlreadyStartedError,
  WorkflowNotFoundError,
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

/** F7 — mantenha em sincronia com `PresalesDemandUpdateInput` de `infra/temporal/src/workflows.ts`. */
export interface PresalesDemandUpdateInput {
  organizationId: string;
  demandId: string;
  idempotencyKey: string;
  corpo: unknown;
}

/** F7 — mantenha em sincronia com `PresalesDemandCancelInput` de `infra/temporal/src/workflows.ts`. */
export interface PresalesDemandCancelInput {
  organizationId: string;
  cancellationId: string;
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
   * 0174: a lista de verticais mudou — manda a lista inteira ao CMPCP. Falha não derruba o
   * cadastro: a conferência a cada heartbeat reenvia.
   */
  async sincronizarCatalogo(organizationId: string): Promise<void> {
    try {
      const client = await this.getClient();
      await client.start("presalesVerticalCatalogSyncWorkflow", {
        taskQueue: TASK_QUEUE,
        workflowId: `vertical-catalog-${organizationId}-${randomUUID()}`,
        args: [{ organizationId }],
      });
    } catch (err) {
      this.logger.warn(
        `envio da lista de verticais não iniciado: ${err instanceof Error ? err.name : "erro"}`,
      );
    }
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

  /** Hora da próxima tentativa quando o CMPCP não respondeu. */
  async tentativaDaEntrega(id: string): Promise<TentativaPendente | null> {
    try {
      return await tentativaPendente(await this.getClient(), `presales-demand-${id}`);
    } catch {
      return null; // Temporal fora ou execução já encerrada: a tela fica sem a hora
    }
  }

  /**
   * A entrega desta demanda ainda está rodando? `null` = não deu para saber (Temporal fora), e
   * quem pergunta não muda nada.
   */
  async entregaEmAndamento(demandId: string): Promise<boolean | null> {
    try {
      const client = await this.getClient();
      const descricao = await client.getHandle(`presales-demand-${demandId}`).describe();
      return descricao.status.name === "RUNNING";
    } catch (err) {
      if (err instanceof WorkflowNotFoundError) return false;
      this.logger.warn(`estado da entrega ${demandId} não lido`);
      return null;
    }
  }

  /**
   * F7 (D27/D29): a atualização pós-envio, uma por demanda alcançável.
   *
   * `workflowId` derivado da CHAVE DE IDEMPOTÊNCIA, e não só da demanda: uma oportunidade pode
   * mudar duas vezes no mesmo minuto, e um id por demanda faria a segunda mudança ser engolida
   * como "já em andamento" — que é exatamente o que o id por demanda faz de certo na ENTREGA, e
   * de errado aqui.
   */
  async atualizarDemanda(input: PresalesDemandUpdateInput): Promise<void> {
    const client = await this.getClient();
    try {
      await client.start("presalesDemandUpdateWorkflow", {
        taskQueue: TASK_QUEUE,
        workflowId: `presales-update-${input.idempotencyKey}`,
        args: [input],
      });
    } catch (err) {
      if (err instanceof WorkflowExecutionAlreadyStartedError) {
        this.logger.log(`atualização ${input.idempotencyKey} já em andamento — ignorado`);
        return;
      }
      throw err;
    }
  }

  /** F7 (D18): o cancelamento aprovado pelo líder direto, a caminho do PreSales. */
  async cancelarDemanda(input: PresalesDemandCancelInput): Promise<void> {
    const client = await this.getClient();
    try {
      await client.start("presalesDemandCancelWorkflow", {
        taskQueue: TASK_QUEUE,
        workflowId: `presales-cancel-${input.cancellationId}`,
        args: [input],
      });
    } catch (err) {
      if (err instanceof WorkflowExecutionAlreadyStartedError) {
        this.logger.log(`cancelamento ${input.cancellationId} já em andamento — ignorado`);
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
