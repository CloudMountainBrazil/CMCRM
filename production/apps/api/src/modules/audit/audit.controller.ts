import { Controller, Get, Inject, Query, UseGuards } from "@nestjs/common";
import { ApiBearerAuth, ApiOperation, ApiTags } from "@nestjs/swagger";
import type { TenantContext } from "db";
import { JwtAuthGuard } from "../identity/infrastructure/jwt-auth.guard.js";
import { TenantCtx } from "../identity/infrastructure/tenant-context.decorator.js";
import { OrgAdminGuard } from "../permissions/org-admin.guard.js";
import { AuditService } from "./audit.service.js";

/**
 * `GET /audit-log` (doc 10 §3 Fase 11) — decisão explícita registrada no relatório desta
 * fase: a trilha de auditoria GERAL (toda ação de negócio da organização) é visão de
 * Administrador da Organização (`OrgAdminGuard`), diferente do padrão de herança de
 * visibilidade que `proposals`/`approvals`/`ai-agents` usam (escopo herdado da entidade
 * associada) — aqui não existe uma entidade "dona" única para herdar escopo de, é o primeiro
 * recorte real "org_admin vê tudo da organização" do sistema desde o zero.
 */
@ApiTags("audit")
@Controller("audit-log")
export class AuditController {
  constructor(@Inject(AuditService) private readonly audit: AuditService) {}

  @Get()
  @UseGuards(JwtAuthGuard, OrgAdminGuard)
  @ApiBearerAuth()
  @ApiOperation({
    summary:
      "Trilha de auditoria geral real (ledger imutável, gravado por trigger de banco), paginada, restrita ao Administrador da Organização",
  })
  list(
    @TenantCtx() tenantContext: TenantContext,
    @Query("entityTable") entityTable?: string,
    @Query("entityId") entityId?: string,
    @Query("action") action?: string,
    @Query("actorUserId") actorUserId?: string,
    @Query("autor") autor?: string,
    @Query("page") page?: string,
    @Query("pageSize") pageSize?: string,
  ) {
    return this.audit.list(tenantContext, {
      entityTable,
      entityId,
      action,
      actorUserId,
      autor: autor === "pessoas" || autor === "sistema" ? autor : undefined,
      page: page ? Number(page) : undefined,
      pageSize: pageSize ? Number(pageSize) : undefined,
    });
  }

  @Get("chain/verify")
  @UseGuards(JwtAuthGuard, OrgAdminGuard)
  @ApiBearerAuth()
  @ApiOperation({
    summary:
      "Confere a cadeia de hashes da trilha de auditoria da organização (CRM-CADEIA): ok=false aponta o primeiro registro quebrado; headHash é a âncora para guardar fora do banco",
  })
  verifyChain(@TenantCtx() tenantContext: TenantContext) {
    return this.audit.verifyChain(tenantContext);
  }
}
