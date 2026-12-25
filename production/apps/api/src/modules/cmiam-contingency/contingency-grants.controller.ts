import {
  Body,
  Controller,
  Get,
  HttpCode,
  Inject,
  Param,
  Post,
  Req,
  Res,
  UseGuards,
} from "@nestjs/common";
import { ApiBearerAuth, ApiOperation, ApiTags } from "@nestjs/swagger";
import type { FastifyReply, FastifyRequest } from "fastify";
import type { TenantContext } from "db";
import { JwtAuthGuard } from "../identity/infrastructure/jwt-auth.guard.js";
import { TenantCtx } from "../identity/infrastructure/tenant-context.decorator.js";
import { OrgAdminGuard } from "../permissions/org-admin.guard.js";
import { ContingencyGrants } from "./contingency-grants.js";

/**
 * F4 do CMIaM, C6 — `POST /auth/cmiam/contingency/grants` e `.../grants/{id}/approve` (doc 02 §4 e
 * §9; regra 9 do plano F4). Rotas LOCAIS do produto, sem tela nova: o administrador chama pela API
 * (ou por comando) durante a contingência. Toda a regra mora em `ContingencyGrants`.
 */
@ApiTags("auth")
@Controller("auth/cmiam/contingency/grants")
export class ContingencyGrantsController {
  constructor(@Inject(ContingencyGrants) private readonly grants: ContingencyGrants) {}

  @Get()
  @UseGuards(JwtAuthGuard, OrgAdminGuard)
  @ApiBearerAuth()
  @ApiOperation({
    summary: "Se a contingência está aberta e quais liberações aguardam o 2º administrador.",
  })
  situacao(
    @TenantCtx() tenant: TenantContext,
    @Req() request: FastifyRequest & { authClaims?: { sub?: string } },
  ) {
    return this.grants.situacao(tenant.organizationId, request.authClaims?.sub ?? "");
  }

  @Post()
  @HttpCode(201)
  @UseGuards(JwtAuthGuard, OrgAdminGuard)
  @ApiBearerAuth()
  @ApiOperation({
    summary:
      "Libera acesso temporário a uma conta durante a contingência. 201 com `grant_code` (exibido uma vez); 202 `awaiting_approval` quando o alvo é administrador.",
  })
  async criar(
    @TenantCtx() tenant: TenantContext,
    @Req() request: FastifyRequest & { authClaims?: { sub?: string; sid?: string } },
    @Body() corpo: unknown,
    @Res({ passthrough: true }) reply: FastifyReply,
  ) {
    const r = await this.grants.criar(
      {
        organizationId: tenant.organizationId,
        userId: request.authClaims?.sub ?? "",
        sid: request.authClaims?.sid,
      },
      corpo,
    );
    reply.status(r.status);
    return r.corpo;
  }

  @Post(":id/approve")
  @HttpCode(200)
  @UseGuards(JwtAuthGuard, OrgAdminGuard)
  @ApiBearerAuth()
  @ApiOperation({
    summary:
      "Um SEGUNDO administrador aprova a liberação pendente de um alvo administrador. Corpo `{}`; devolve o `grant_code` uma vez.",
  })
  async aprovar(
    @TenantCtx() tenant: TenantContext,
    @Req() request: FastifyRequest & { authClaims?: { sub?: string; sid?: string } },
    @Param("id") id: string,
    @Body() corpo: unknown,
  ) {
    const r = await this.grants.aprovar(
      {
        organizationId: tenant.organizationId,
        userId: request.authClaims?.sub ?? "",
        sid: request.authClaims?.sid,
      },
      id,
      corpo,
    );
    return r.corpo;
  }
}
