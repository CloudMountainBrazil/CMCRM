import {
  Body,
  Controller,
  Delete,
  Get,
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
import { ViewerEmail } from "../identity/infrastructure/viewer-email.decorator.js";
import { BusinessWriteGuard } from "../permissions/business-write.guard.js";
import { ConfirmStakeholderDto } from "./dto/confirm-stakeholder.dto.js";
import { UpdateStakeholderDto } from "./dto/update-stakeholder.dto.js";
import { StakeholdersService } from "./stakeholders.service.js";

/** doc 10 §6 item 1: @Inject() explícito em todo construtor Nest. */
@ApiTags("stakeholders")
@Controller("stakeholders")
export class StakeholdersController {
  constructor(@Inject(StakeholdersService) private readonly stakeholders: StakeholdersService) {}

  @Get()
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth()
  @ApiOperation({
    summary: "Stakeholders CONFIRMADOS de uma oportunidade (?opportunityId= obrigatório)",
  })
  list(
    @TenantCtx() tenantContext: TenantContext,
    @ViewerEmail() viewerEmail: string,
    @Query("opportunityId") opportunityId?: string,
  ) {
    return this.stakeholders.list(tenantContext, viewerEmail, opportunityId);
  }

  @Get("candidates")
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth()
  @ApiOperation({
    summary:
      "Candidatos: contatos da empresa da oportunidade ainda não confirmados como stakeholder, com sugestão herdada de influence/decisionRole/stance",
  })
  listCandidates(
    @TenantCtx() tenantContext: TenantContext,
    @ViewerEmail() viewerEmail: string,
    @Query("opportunityId") opportunityId?: string,
  ) {
    return this.stakeholders.listCandidates(tenantContext, viewerEmail, opportunityId);
  }

  @Post()
  @UseGuards(JwtAuthGuard, BusinessWriteGuard)
  @ApiBearerAuth()
  @ApiOperation({
    summary:
      "Confirma um candidato como stakeholder real desta oportunidade (?opportunityId= obrigatório) — nunca automático",
  })
  confirm(
    @TenantCtx() tenantContext: TenantContext,
    @ViewerEmail() viewerEmail: string,
    @Query("opportunityId") opportunityId: string | undefined,
    @Body() dto: ConfirmStakeholderDto,
  ) {
    return this.stakeholders.confirm(
      tenantContext,
      viewerEmail,
      opportunityId,
      // `actorUserId` (users.id real), não `userId` (sub do Keycloak) — é o campo que
      // `confirmed_by_user_id` referencia (mesma distinção documentada em tenant-context.ts).
      tenantContext.actorUserId ?? null,
      dto,
    );
  }

  @Patch(":id")
  @UseGuards(JwtAuthGuard, BusinessWriteGuard)
  @ApiBearerAuth()
  @ApiOperation({
    summary: "Edita papel/influência/interesse/postura/hierarquia de um stakeholder confirmado",
  })
  update(
    @TenantCtx() tenantContext: TenantContext,
    @ViewerEmail() viewerEmail: string,
    @Query("opportunityId") opportunityId: string | undefined,
    @Param("id") id: string,
    @Body() dto: UpdateStakeholderDto,
  ) {
    return this.stakeholders.update(tenantContext, viewerEmail, opportunityId, id, dto);
  }

  @Delete(":id")
  @UseGuards(JwtAuthGuard, BusinessWriteGuard)
  @ApiBearerAuth()
  @ApiOperation({ summary: "Desconfirma um stakeholder (volta a aparecer como candidato)" })
  remove(
    @TenantCtx() tenantContext: TenantContext,
    @ViewerEmail() viewerEmail: string,
    @Query("opportunityId") opportunityId: string | undefined,
    @Param("id") id: string,
  ) {
    return this.stakeholders.remove(tenantContext, viewerEmail, opportunityId, id);
  }
}
