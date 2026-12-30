import { createReadStream, type ReadStream } from "node:fs";
import { rm, stat } from "node:fs/promises";
import { join } from "node:path";
import {
  ConflictException,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
  ServiceUnavailableException,
} from "@nestjs/common";
import type { Kysely } from "kysely";
import { withTenant, type Database, type TenantContext } from "db";
import { KYSELY_DB } from "../../db/db.module.js";
import { AuditEventService } from "../audit/audit-event.service.js";
import { PrivacyTemporalClientService } from "./privacy-temporal-client.service.js";

/** Pedido em preparo há mais que isto perdeu o workflow: libera um novo. */
const PREPARO_PERDIDO_MS = 2 * 3_600_000;

export interface ExportacaoDto {
  id: string;
  status: "preparando" | "pronto" | "falhou" | "cancelado" | "expirado";
  pedidoPor: string | null;
  pedidoEm: string;
  terminadoEm: string | null;
  disponivelAte: string | null;
  registros: number | null;
  tamanhoBytes: number | null;
}

function ator(tenantContext: TenantContext) {
  return {
    organizationId: tenantContext.organizationId,
    actorUserId: tenantContext.actorUserId,
    requestId: tenantContext.requestId,
    traceId: tenantContext.traceId,
  };
}

/** Exportação da organização: a API só pede, mostra, cancela e entrega. Quem gera é o worker. */
@Injectable()
export class TenantExportJobService {
  private readonly logger = new Logger(TenantExportJobService.name);

  constructor(
    @Inject(KYSELY_DB) private readonly db: Kysely<Database>,
    @Inject(PrivacyTemporalClientService) private readonly temporal: PrivacyTemporalClientService,
    @Inject(AuditEventService) private readonly auditoria: AuditEventService,
  ) {}

  async ultima(tenantContext: TenantContext): Promise<ExportacaoDto | null> {
    const linha = await withTenant(this.db, tenantContext, (trx) =>
      trx
        .selectFrom("tenant_exports as e")
        .leftJoin("users as u", "u.id", "e.requested_by_user_id")
        .select([
          "e.id",
          "e.status",
          "e.created_at",
          "e.finished_at",
          "e.expires_at",
          "e.total_rows",
          "e.size_bytes",
          "u.name as pedido_por",
        ])
        .orderBy("e.created_at", "desc")
        .limit(1)
        .executeTakeFirst(),
    );
    if (!linha) return null;
    const vencida =
      linha.status === "pronto" && !!linha.expires_at && linha.expires_at.getTime() <= Date.now();
    return {
      id: linha.id,
      status: vencida ? "expirado" : linha.status,
      pedidoPor: linha.pedido_por,
      pedidoEm: linha.created_at.toISOString(),
      terminadoEm: linha.finished_at?.toISOString() ?? null,
      disponivelAte: linha.expires_at?.toISOString() ?? null,
      registros: linha.total_rows === null ? null : Number(linha.total_rows),
      tamanhoBytes: linha.size_bytes === null ? null : Number(linha.size_bytes),
    };
  }

  async pedir(tenantContext: TenantContext): Promise<ExportacaoDto> {
    const userId = tenantContext.actorUserId;
    if (!userId) throw new NotFoundException("Usuário não encontrado nesta organização.");
    const organizationId = tenantContext.organizationId;
    const anterior = await this.ultima(tenantContext);
    if (anterior?.status === "preparando") {
      if (Date.now() - Date.parse(anterior.pedidoEm) < PREPARO_PERDIDO_MS) {
        throw new ConflictException("Já há uma exportação em preparo nesta organização.");
      }
      await this.encerrar(tenantContext, anterior.id, "preparando", "falhou");
    }
    // O pedido entra na trilha antes de qualquer leitura; sem registro, nada é gerado.
    const linha = await withTenant(this.db, tenantContext, (trx) =>
      trx
        .insertInto("tenant_exports")
        .values({ organization_id: organizationId, requested_by_user_id: userId })
        .onConflict((oc) => oc.doNothing())
        .returning("id")
        .executeTakeFirst(),
    );
    if (!linha) throw new ConflictException("Já há uma exportação em preparo nesta organização.");
    try {
      await this.auditoria.registrar(
        ator(tenantContext),
        { action: "privacy.export", entityTable: "tenant_exports", entityId: linha.id },
        { obrigatorio: true },
      );
      await this.temporal.startTenantExport({
        organizationId,
        exportId: linha.id,
        actorUserId: userId,
      });
    } catch (erro) {
      await this.encerrar(tenantContext, linha.id, "preparando", "falhou");
      this.logger.error(
        `não consegui iniciar a exportação: ${erro instanceof Error ? erro.name : "erro"}`,
      );
      throw new ServiceUnavailableException(
        "Não foi possível iniciar a exportação agora. Tente de novo em instantes.",
      );
    }
    // Um arquivo por organização: o anterior deixa de existir quando se pede outro.
    if (anterior?.status === "pronto") {
      await this.apagarArquivo(organizationId, anterior.id);
      await this.encerrar(tenantContext, anterior.id, "pronto", "expirado");
    }
    return (await this.ultima(tenantContext))!;
  }

  async cancelar(tenantContext: TenantContext, id: string): Promise<ExportacaoDto> {
    const mudou = await this.encerrar(tenantContext, id, "preparando", "cancelado");
    if (!mudou) throw new ConflictException("Essa exportação não está mais em preparo.");
    await this.auditoria.registrar(
      ator(tenantContext),
      { action: "privacy.export.cancelled", entityTable: "tenant_exports", entityId: id },
      { obrigatorio: true },
    );
    return (await this.ultima(tenantContext))!;
  }

  async entregar(
    tenantContext: TenantContext,
    id: string,
  ): Promise<{ arquivo: ReadStream; nome: string; tamanho: number }> {
    const linha = await withTenant(this.db, tenantContext, (trx) =>
      trx
        .selectFrom("tenant_exports")
        .select(["status", "storage_key", "expires_at", "created_at"])
        .where("id", "=", id)
        .executeTakeFirst(),
    );
    const disponivel =
      linha?.status === "pronto" &&
      !!linha.storage_key &&
      !!linha.expires_at &&
      linha.expires_at.getTime() > Date.now();
    if (!disponivel)
      throw new NotFoundException("Arquivo indisponível. Peça a exportação de novo.");
    const caminho = this.caminho(tenantContext.organizationId, id);
    const info = await stat(caminho).catch(() => null);
    if (!info) throw new NotFoundException("Arquivo indisponível. Peça a exportação de novo.");
    await this.auditoria.registrar(
      ator(tenantContext),
      { action: "privacy.export.delivered", entityTable: "tenant_exports", entityId: id },
      { obrigatorio: true },
    );
    const dia = linha.created_at.toISOString().slice(0, 10);
    return {
      arquivo: createReadStream(caminho),
      nome: `cmcrm-export-${dia}.json`,
      tamanho: info.size,
    };
  }

  /**
   * R5-04: depois de um esquecimento, o arquivo pronto ou em preparo ainda teria o dado eliminado.
   * Sai o arquivo; o pedido e a trilha ficam.
   */
  async descartarAposEsquecimento(tenantContext: TenantContext): Promise<void> {
    const atual = await this.ultima(tenantContext);
    if (!atual) return;
    if (atual.status === "preparando") {
      await this.encerrar(tenantContext, atual.id, "preparando", "cancelado");
    } else if (atual.status === "pronto" || atual.status === "expirado") {
      await this.apagarArquivo(tenantContext.organizationId, atual.id);
      await this.encerrar(tenantContext, atual.id, "pronto", "expirado");
    }
  }

  private async encerrar(
    tenantContext: TenantContext,
    id: string,
    de: "preparando" | "pronto",
    para: "falhou" | "cancelado" | "expirado",
  ): Promise<boolean> {
    const linha = await withTenant(this.db, tenantContext, (trx) =>
      trx
        .updateTable("tenant_exports")
        .set({ status: para, finished_at: new Date().toISOString() })
        .where("id", "=", id)
        .where("status", "=", de)
        .returning("id")
        .executeTakeFirst(),
    );
    return !!linha;
  }

  private caminho(organizationId: string, id: string): string {
    const raiz = process.env.FILESYSTEM_STORAGE_ROOT;
    if (!raiz) throw new ServiceUnavailableException("Armazenamento não configurado.");
    // `organizationId` vem da sessão e `id` já foi achado na tabela: os dois são UUID.
    return join(raiz, organizationId, "exports", `${id}.json`);
  }

  private async apagarArquivo(organizationId: string, id: string): Promise<void> {
    await rm(this.caminho(organizationId, id), { force: true });
  }
}
