import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Inject,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  UseGuards,
} from "@nestjs/common";
import { ApiBearerAuth, ApiOperation, ApiTags } from "@nestjs/swagger";
import type { TenantContext } from "db";
import { JwtAuthGuard } from "../identity/infrastructure/jwt-auth.guard.js";
import { TenantCtx } from "../identity/infrastructure/tenant-context.decorator.js";
import { OrgAdminGuard } from "../permissions/org-admin.guard.js";
import { CreateVerticalDto, LinkVerticalDto, UpdateVerticalDto } from "./dto/vertical.dto.js";
import { VerticalsService } from "./verticals.service.js";

/** Catálogo de vertical/subvertical: ler é de qualquer autenticado; manter é do administrador. */
@ApiTags("verticals")
@ApiBearerAuth()
@Controller("verticals")
export class VerticalsController {
  constructor(@Inject(VerticalsService) private readonly verticals: VerticalsService) {}

  @Get()
  @UseGuards(JwtAuthGuard)
  @ApiOperation({ summary: "Verticais e subverticais da organização, inclusive desativadas" })
  list(@TenantCtx() tenant: TenantContext) {
    return this.verticals.list(tenant);
  }

  @Get("unlinked")
  @UseGuards(JwtAuthGuard, OrgAdminGuard)
  @ApiOperation({ summary: "Textos antigos de vertical ainda não ligados, com contagem" })
  pending(@TenantCtx() tenant: TenantContext) {
    return this.verticals.pendentes(tenant);
  }

  @Get("usage")
  @UseGuards(JwtAuthGuard, OrgAdminGuard)
  @ApiOperation({ summary: "Quantas oportunidades usam cada item" })
  usage(@TenantCtx() tenant: TenantContext) {
    return this.verticals.uso(tenant);
  }

  @Post("link")
  @HttpCode(200)
  @UseGuards(JwtAuthGuard, OrgAdminGuard)
  @ApiOperation({ summary: "Liga às oportunidades sem vertical o texto antigo de nome igual" })
  link(@TenantCtx() tenant: TenantContext, @Body() dto: LinkVerticalDto) {
    if (dto.text === undefined && dto.verticalId === undefined) {
      return this.verticals.ligar(tenant);
    }
    if (!dto.text || !dto.verticalId) {
      throw new BadRequestException("informe o texto e a vertical");
    }
    return this.verticals.ligarTexto(tenant, dto.text, dto.verticalId);
  }

  @Post()
  @UseGuards(JwtAuthGuard, OrgAdminGuard)
  create(@TenantCtx() tenant: TenantContext, @Body() dto: CreateVerticalDto) {
    return this.verticals.create(tenant, dto);
  }

  @Patch(":id")
  @UseGuards(JwtAuthGuard, OrgAdminGuard)
  update(
    @TenantCtx() tenant: TenantContext,
    @Param("id", ParseUUIDPipe) id: string,
    @Body() dto: UpdateVerticalDto,
  ) {
    return this.verticals.update(tenant, dto, id);
  }

  @Delete(":id")
  @HttpCode(204)
  @UseGuards(JwtAuthGuard, OrgAdminGuard)
  remove(@TenantCtx() tenant: TenantContext, @Param("id", ParseUUIDPipe) id: string) {
    return this.verticals.remove(tenant, id);
  }

  @Post(":id/subverticals")
  @UseGuards(JwtAuthGuard, OrgAdminGuard)
  createSub(
    @TenantCtx() tenant: TenantContext,
    @Param("id", ParseUUIDPipe) id: string,
    @Body() dto: CreateVerticalDto,
  ) {
    return this.verticals.create(tenant, dto, id);
  }

  @Patch(":id/subverticals/:subId")
  @UseGuards(JwtAuthGuard, OrgAdminGuard)
  updateSub(
    @TenantCtx() tenant: TenantContext,
    @Param("id", ParseUUIDPipe) id: string,
    @Param("subId", ParseUUIDPipe) subId: string,
    @Body() dto: UpdateVerticalDto,
  ) {
    return this.verticals.update(tenant, dto, id, subId);
  }

  @Delete(":id/subverticals/:subId")
  @HttpCode(204)
  @UseGuards(JwtAuthGuard, OrgAdminGuard)
  removeSub(
    @TenantCtx() tenant: TenantContext,
    @Param("id", ParseUUIDPipe) id: string,
    @Param("subId", ParseUUIDPipe) subId: string,
  ) {
    return this.verticals.remove(tenant, id, subId);
  }
}
