import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Inject,
  Param,
  Patch,
  Post,
  Query,
  UseGuards,
} from "@nestjs/common";
import { ApiBearerAuth, ApiOperation, ApiTags } from "@nestjs/swagger";
import type { TenantContext } from "db";
import { JwtAuthGuard } from "../identity/infrastructure/jwt-auth.guard.js";
import { TenantCtx } from "../identity/infrastructure/tenant-context.decorator.js";
import { OrgAdminGuard } from "../permissions/org-admin.guard.js";
import { AutomationRulesService } from "./automation-rules.service.js";
import { CreateAutomationRuleDto } from "./dto/create-automation-rule.dto.js";
import { SimulateAutomationRuleDto } from "./dto/simulate-automation-rule.dto.js";
import { UpdateAutomationRuleDto } from "./dto/update-automation-rule.dto.js";

/**
 * U-CRMB-22 onda 2 — CRUD de regra de automação é Administração, mesmo guard de
 * `CustomFieldDefinitionsController`/`OrganizationsController` (`OrgAdminGuard`). Diferente
 * de campo personalizado, LER a lista também é restrito a admin aqui: a regra expõe
 * `actionPayload` (ex. para quem vai a tarefa, texto de notificação), dado operacional da
 * configuração do tenant, não algo que todo usuário precise para desenhar formulário.
 */
@ApiTags("automation-rules")
@Controller("automation-rules")
@UseGuards(JwtAuthGuard, OrgAdminGuard)
@ApiBearerAuth()
export class AutomationsController {
  constructor(@Inject(AutomationRulesService) private readonly rules: AutomationRulesService) {}

  @Get()
  @ApiOperation({
    summary:
      "Lista regras de automação ativas da organização; ?entityType= filtra por entidade. Só Administrador.",
  })
  list(@TenantCtx() tenantContext: TenantContext, @Query("entityType") entityType?: string) {
    return this.rules.list(tenantContext, entityType);
  }

  @Get(":id")
  @ApiOperation({ summary: "Regra de automação por id. Só Administrador." })
  findById(@TenantCtx() tenantContext: TenantContext, @Param("id") id: string) {
    return this.rules.findById(tenantContext, id);
  }

  @Get(":id/runs")
  @ApiOperation({
    summary:
      "Onda 3 — histórico de execução/erro da regra (até 100, mais recente primeiro). Só Administrador.",
  })
  listRuns(@TenantCtx() tenantContext: TenantContext, @Param("id") id: string) {
    return this.rules.listRuns(tenantContext, id);
  }

  @Post()
  @ApiOperation({ summary: "Cria regra de automação. Só Administrador." })
  create(@TenantCtx() tenantContext: TenantContext, @Body() dto: CreateAutomationRuleDto) {
    return this.rules.create(tenantContext, dto);
  }

  @Post("simulate")
  @HttpCode(200)
  @ApiOperation({
    summary: "Avalia a condição contra um registro, sem executar nem gravar. Só Administrador.",
  })
  simulate(@TenantCtx() tenantContext: TenantContext, @Body() dto: SimulateAutomationRuleDto) {
    return this.rules.simulate(tenantContext, dto);
  }

  @Patch(":id")
  @ApiOperation({
    summary:
      "Edita regra de automação (nunca entityType/triggerType/actionType). Só Administrador.",
  })
  update(
    @TenantCtx() tenantContext: TenantContext,
    @Param("id") id: string,
    @Body() dto: UpdateAutomationRuleDto,
  ) {
    return this.rules.update(tenantContext, id, dto);
  }

  @Delete(":id")
  @ApiOperation({
    summary:
      "Exclui (soft delete) regra de automação — preserva automation_runs já gravado. Só Administrador.",
  })
  async remove(@TenantCtx() tenantContext: TenantContext, @Param("id") id: string) {
    await this.rules.remove(tenantContext, id);
    return { ok: true };
  }
}
