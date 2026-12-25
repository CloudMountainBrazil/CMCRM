import {
  Body,
  Controller,
  Get,
  HttpCode,
  Inject,
  NotFoundException,
  Param,
  ParseUUIDPipe,
  Post,
  UseGuards,
} from "@nestjs/common";
import { ApiBearerAuth, ApiOperation, ApiTags } from "@nestjs/swagger";
import { withTenant, type Database, type TenantContext } from "db";
import type { Kysely } from "kysely";
import { KYSELY_DB } from "../../db/db.module.js";
import { AuditEventService } from "../audit/audit-event.service.js";
import { JwtAuthGuard } from "../identity/infrastructure/jwt-auth.guard.js";
import { TenantCtx } from "../identity/infrastructure/tenant-context.decorator.js";
import { OrgAdminGuard } from "../permissions/org-admin.guard.js";
import { CmpexOutboxDrainerService } from "./cmpex-outbox-drainer.service.js";
import { DesistirDoEnvioDto } from "./desistir-do-envio.dto.js";

/**
 * CMPEX F7, K1-CRM-B (C2) — a leitura da fila e a RETOMADA de evento rejeitado. Só administrador da
 * organização. A retomada grava `cmpex.outbox.resumed` em `audit_log` ANTES de mexer na fila (se a
 * auditoria falha, nada muda). Nunca devolve os bytes do evento nem a credencial: só o estado.
 */
@ApiTags("cmpex")
@Controller("integrations/cmpex/outbox")
@UseGuards(JwtAuthGuard, OrgAdminGuard)
@ApiBearerAuth()
export class CmpexAdminController {
  constructor(
    @Inject(KYSELY_DB) private readonly db: Kysely<Database>,
    @Inject(CmpexOutboxDrainerService) private readonly drenador: CmpexOutboxDrainerService,
    @Inject(AuditEventService) private readonly auditoria: AuditEventService,
  ) {}

  @Get()
  @ApiOperation({
    summary: "Estado da fila de eventos de venda para o CMPEX (sem conteúdo dos eventos)",
  })
  async estado(@TenantCtx() tenantContext: TenantContext) {
    return withTenant(this.db, tenantContext, async (trx) => {
      const itens = await trx
        .selectFrom("cmpex_outbox as o")
        .leftJoin("opportunities as op", "op.id", "o.opportunity_id")
        .select([
          "o.id",
          "o.event_type",
          "o.opportunity_id",
          "op.name as opportunity_name",
          "o.revision",
          "o.state",
          "o.attempts",
          "o.last_error_code",
          "o.delivered_at",
          "o.occurred_at",
          "o.next_attempt_at",
        ])
        .where("o.state", "<>", "sent")
        .orderBy("o.seq", "asc")
        .limit(200)
        .execute();
      return {
        pendentes: itens.map((i) => ({
          ...i,
          revision: Number(i.revision),
          attempts: Number(i.attempts),
        })),
      };
    });
  }

  @Post(":id/resume")
  @HttpCode(200)
  @ApiOperation({ summary: "Retoma um evento rejeitado ou pausado (auditado)" })
  async retomar(@TenantCtx() tenantContext: TenantContext, @Param("id", ParseUUIDPipe) id: string) {
    await this.auditoria.registrar(
      {
        organizationId: tenantContext.organizationId,
        actorUserId: tenantContext.actorUserId,
        requestId: tenantContext.requestId,
        traceId: tenantContext.traceId,
      },
      { action: "cmpex.outbox.resumed", entityTable: "cmpex_outbox", entityId: id },
      { obrigatorio: true },
    );
    const r = await this.drenador.retomar(tenantContext.organizationId, id);
    if (!r) throw new NotFoundException("este envio não está travado");
    return r;
  }

  @Post(":id/discard")
  @HttpCode(200)
  @ApiOperation({ summary: "Desiste de um envio travado, com motivo (auditado)" })
  async desistir(
    @TenantCtx() tenantContext: TenantContext,
    @Param("id", ParseUUIDPipe) id: string,
    @Body() dto: DesistirDoEnvioDto,
  ) {
    await this.auditoria.registrar(
      {
        organizationId: tenantContext.organizationId,
        actorUserId: tenantContext.actorUserId,
        requestId: tenantContext.requestId,
        traceId: tenantContext.traceId,
      },
      {
        action: "cmpex.outbox.discarded",
        entityTable: "cmpex_outbox",
        entityId: id,
        detalhes: { motivo: dto.motivo.trim() },
      },
      { obrigatorio: true },
    );
    const r = await this.drenador.desistir(
      tenantContext.organizationId,
      id,
      dto.motivo.trim(),
      tenantContext.actorUserId ?? null,
    );
    if (!r) throw new NotFoundException("este envio não está travado");
    return r;
  }
}
