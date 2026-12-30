import {
  Inject,
  Injectable,
  Logger,
  type OnApplicationBootstrap,
  type OnModuleDestroy,
} from "@nestjs/common";
import { withScheduler, withTenant, type Database } from "db";
import { sql, type Kysely } from "kysely";
import { KYSELY_DB } from "../../db/db.module.js";
import {
  DocumentsTemporalClientService,
  type DocumentProcessingWorkflowInput,
} from "./documents-temporal-client.service.js";

const log = new Logger("DocumentDispatch");
const INTERVAL_MS = 30_000;

/** Até quando o agendador espera antes de pedir de novo o processamento. */
export const dispatchLease = () => new Date(Date.now() + 120_000).toISOString();

/** O arquivo já está gravado: se o Temporal não responder, o documento fica pendente. */
export async function dispatchDocument(
  temporal: DocumentsTemporalClientService,
  input: DocumentProcessingWorkflowInput,
): Promise<void> {
  try {
    await temporal.startProcessing(input);
  } catch {
    log.warn(`documento ${input.documentId} aguarda nova tentativa do agendador`);
  }
}

/**
 * Retomada dos documentos que ficaram em `processando`: API que caiu depois de gravar, Temporal
 * fora do ar, execução encerrada sem registrar o resultado. Pedir de novo é seguro: a execução
 * tem identificador único por documento e o texto já gravado não é lido outra vez.
 */
@Injectable()
export class DocumentDispatchService implements OnApplicationBootstrap, OnModuleDestroy {
  private timer: NodeJS.Timeout | undefined;
  private busy = false;

  constructor(
    @Inject(KYSELY_DB) private readonly db: Kysely<Database>,
    @Inject(DocumentsTemporalClientService)
    private readonly temporal: DocumentsTemporalClientService,
  ) {}

  onApplicationBootstrap(): void {
    this.timer = setInterval(() => {
      this.recover().catch(() => log.error("falha ao retomar documentos pendentes"));
    }, INTERVAL_MS);
    this.timer.unref();
  }

  onModuleDestroy(): void {
    if (this.timer) clearInterval(this.timer);
  }

  async recover(): Promise<void> {
    if (this.busy) return;
    this.busy = true;
    try {
      // Entre organizações lê-se só o `id`; o resto é dentro de `withTenant`.
      const orgs = await withScheduler(this.db, (trx) =>
        trx.selectFrom("organizations").select("id").execute(),
      );
      for (const org of orgs) await this.recoverOrganization(org.id);
    } finally {
      this.busy = false;
    }
  }

  async recoverOrganization(organizationId: string): Promise<void> {
    const due = await withTenant(this.db, { organizationId }, async (trx) => {
      const rows = await trx
        .selectFrom("documents")
        .select(["id", "storage_key"])
        // Sem data de despacho = gravado por versão anterior: vence dois minutos após o envio.
        .where(sql<boolean>`coalesce(dispatch_due_at, created_at + interval '2 minutes') <= now()`)
        .where("status", "=", "processando")
        .where("archived_at", "is", null)
        .orderBy("dispatch_due_at")
        .limit(10)
        .forUpdate()
        .skipLocked()
        .execute();
      if (rows.length > 0) {
        await trx
          .updateTable("documents")
          .set({ dispatch_due_at: dispatchLease() })
          .where(
            "id",
            "in",
            rows.map((row) => row.id),
          )
          .execute();
      }
      return rows;
    });
    for (const row of due) {
      await dispatchDocument(this.temporal, {
        organizationId,
        documentId: row.id,
        storageKey: row.storage_key,
      });
    }
  }
}
