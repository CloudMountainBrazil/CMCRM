import { randomUUID } from "node:crypto";
import { Injectable, OnModuleDestroy } from "@nestjs/common";
import {
  Connection,
  WorkflowClient,
  WorkflowExecutionAlreadyStartedError,
} from "@temporalio/client";

/**
 * `infra-temporal` não é dependência de workspace da API (mesmo achado registrado nos demais
 * clientes Temporal) — o shape abaixo é duplicado de propósito; manter em sincronia com
 * `RetentionSweepResult` de `infra/temporal/src/privacy/retention-sweep.ts`.
 */
export interface RetentionSweepWorkflowResult {
  organizationsScanned: number;
  deletedByType: Record<string, number>;
  storageObjectsDeleted: number;
  errors: string[];
}

const TASK_QUEUE = process.env.TEMPORAL_TASK_QUEUE ?? "cmcrm-prod-crm";

/**
 * Fase 1 do doc 14 (LGPD). `client.execute` (não `start`): "Executar expurgo agora" é ação
 * administrativa consciente e o admin precisa ver, na hora, quanta coisa foi apagada — a
 * durabilidade e o retry do Temporal continuam valendo, só que aguardados. O agendamento
 * diário usa o mesmo workflow por outro caminho (`ensure-retention-schedule.ts`).
 */
@Injectable()
export class PrivacyTemporalClientService implements OnModuleDestroy {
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

  /** Sempre escopado à organização de quem clicou — nunca varre a instalação inteira daqui. */
  async runRetentionSweep(
    organizationId: string,
    actorUserId?: string,
  ): Promise<RetentionSweepWorkflowResult> {
    const client = await this.getClient();
    return client.execute("retentionSweepWorkflow", {
      taskQueue: TASK_QUEUE,
      workflowId: `retention-sweep-manual-${randomUUID()}`,
      args: [{ organizationId, actorUserId }],
    });
  }

  /**
   * Redação da trilha de auditoria de um titular esquecido (achado ALTO da revisão de
   * segurança da Fase 1). Vai pelo worker porque só ele carrega a credencial da role
   * `cmcrm_retention` — a API não tem, e não deve ter, DELETE em `audit_log`.
   */
  async purgeSubjectAudit(
    organizationId: string,
    entityIds: string[],
    extra: { localUserIds?: string[]; externalIds?: string[]; keepActions?: string[] } = {},
  ): Promise<{ auditEntriesDeleted: number }> {
    if (entityIds.length === 0) return { auditEntriesDeleted: 0 };
    const client = await this.getClient();
    return client.execute("purgeSubjectAuditWorkflow", {
      taskQueue: TASK_QUEUE,
      workflowId: `purge-subject-audit-${randomUUID()}`,
      args: [{ organizationId, entityIds, ...extra }],
    });
  }

  /**
   * AUD12, item 2 — grava a eliminação no livro-razão FORA do banco (volume do worker). Só ids.
   * Idempotente: repetir a eliminação não duplica. Falhar aqui falha a chamada: a eliminação só
   * conta como registrada quando o livro tem a linha.
   */
  async recordErasure(input: {
    organizationId: string;
    kind: "pessoa" | "lead" | "usuario";
    subjectId: string;
    requestId?: string | null;
    origin?: "eliminacao" | "reaplicacao";
  }): Promise<{ seq: number; appended: boolean }> {
    const client = await this.getClient();
    return client.execute("recordErasureLedgerWorkflow", {
      taskQueue: TASK_QUEUE,
      workflowId: `record-erasure-${randomUUID()}`,
      args: [input],
    });
  }

  /** R10, seção 13: entrega o aviso desta eliminação. O id do workflow evita dois ao mesmo tempo. */
  async startPairErasureNotice(input: { organizationId: string; userId: string }): Promise<void> {
    const client = await this.getClient();
    try {
      await client.start("pairErasureNoticeWorkflow", {
        taskQueue: TASK_QUEUE,
        workflowId: `pair-erasure-${input.organizationId}-${input.userId}`,
        args: [input],
      });
    } catch (err) {
      if (!(err instanceof WorkflowExecutionAlreadyStartedError)) throw err;
    }
  }

  /** AUD12 — eliminações registradas depois de `since` (cadeia verificada pelo worker). Só ids. */
  async readErasureLedger(since: Date): Promise<
    Array<{
      seq: number;
      ts: string;
      org: string;
      tipo: "pessoa" | "lead" | "usuario";
      id: string;
      pedido: string | null;
    }>
  > {
    const client = await this.getClient();
    return client.execute("readErasureLedgerWorkflow", {
      taskQueue: TASK_QUEUE,
      workflowId: `read-erasure-ledger-${randomUUID()}`,
      args: [{ since: since.toISOString() }],
    });
  }

  /** `start`, não `execute`: a exportação roda no worker e a requisição volta na hora. */
  async startTenantExport(input: {
    organizationId: string;
    exportId: string;
    actorUserId: string;
  }): Promise<void> {
    const client = await this.getClient();
    await client.start("tenantExportWorkflow", {
      taskQueue: TASK_QUEUE,
      workflowId: `tenant-export-${input.exportId}`,
      args: [input],
    });
  }

  async onModuleDestroy() {
    await this.connection?.close();
  }
}
