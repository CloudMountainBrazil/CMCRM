import { Injectable, Logger, OnModuleDestroy } from "@nestjs/common";
import {
  Connection,
  WorkflowClient,
  WorkflowExecutionAlreadyStartedError,
} from "@temporalio/client";

/**
 * infra-temporal não é consumido como dependência de workspace (não tem build/main/types —
 * só roda via tsx direto, mesmo padrão de scripts/*.ts), então o shape do input é duplicado
 * aqui deliberadamente (contrato entre 2 processos deployáveis independentes: apps/api
 * inicia o workflow, o worker do Temporal o executa) — mantenha em sincronia com
 * IngestWhatsappMessageInput de infra/temporal/src/activities.ts se um campo mudar.
 */
export interface WhatsappIngestWorkflowInput {
  organizationId: string;
  waId: string;
  contactName: string | null;
  waMessageId: string;
  body: string;
  occurredAt: string;
}

const TASK_QUEUE = process.env.TEMPORAL_TASK_QUEUE ?? "cmcrm-prod-crm";

/**
 * Cliente Temporal do lado do webhook (apps/api) — mesma instalação real de
 * production/infra/temporal já em produção desde a Fase 3 (ADR 0003), nunca uma segunda
 * instância. Só INICIA o workflow (client.start, não client.execute) — o controller do
 * webhook responde 200 ao Meta sem esperar a activity terminar (doc 10 §3 "webhook deve
 * responder rápido"), o trabalho de fato roda no worker (pnpm --filter infra-temporal
 * worker), processo separado. Conexão lazy (só na primeira mensagem inbound real) para não
 * derrubar o boot de apps/api se o Temporal ainda não estiver de pé em dev.
 */
@Injectable()
export class WhatsappTemporalClientService implements OnModuleDestroy {
  private readonly logger = new Logger(WhatsappTemporalClientService.name);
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
   * Workflow id determinístico por waMessageId — reentrega real do webhook da Meta (ADR
   * 0007 §4.4) tentando iniciar o MESMO workflow de novo é esperada, não um erro: a
   * idempotência de fato (não inserir a mensagem duas vezes) já é garantida dentro da
   * activity via checagem de wa_message_id (doc 10 §6 v1.7); aqui só evita acumular
   * execuções de workflow redundantes para o mesmo evento.
   */
  async startIngestWorkflow(input: WhatsappIngestWorkflowInput): Promise<void> {
    const client = await this.getClient();
    try {
      await client.start("ingestWhatsappMessageWorkflow", {
        taskQueue: TASK_QUEUE,
        workflowId: `whatsapp-msg-${input.waMessageId}`,
        args: [input],
      });
    } catch (err) {
      if (err instanceof WorkflowExecutionAlreadyStartedError) {
        this.logger.log(
          `workflow para wa_message_id=${input.waMessageId} já iniciado (reentrega do webhook) — ignorado`,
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
