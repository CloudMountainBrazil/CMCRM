import { Body, Controller, Get, Inject, Param, Patch, Post, Req, UseGuards } from "@nestjs/common";
import { ApiBearerAuth, ApiOperation, ApiTags } from "@nestjs/swagger";
import type { FastifyRequest } from "fastify";
import type { Kysely } from "kysely";
import { withTenant, type Database, type TenantContext } from "db";
import { KYSELY_DB } from "../../db/db.module.js";
import { JwtAuthGuard } from "../identity/infrastructure/jwt-auth.guard.js";
import { TenantCtx } from "../identity/infrastructure/tenant-context.decorator.js";
import { ViewerEmail } from "../identity/infrastructure/viewer-email.decorator.js";
import { BusinessWriteGuard } from "../permissions/business-write.guard.js";
import { OrgAdminGuard } from "../permissions/org-admin.guard.js";
import {
  RunEnrichmentDto,
  SetManualFieldDto,
  UpdateEnrichmentSettingsDto,
} from "./dto/enrichment.dto.js";
import { EnrichmentService } from "./enrichment.service.js";

/**
 * Rotas do orquestrador único de enriquecimento (doc 14 §2 Fase 4).
 *
 * ### Por que estas rotas não vivem em `CompaniesController`
 * O padrão do repositório para inteligência de conta (doc 12 Fase 16) foi pendurar as rotas em
 * `CompaniesController`, para reusar a validação de empresa. Aqui não: enriquecer **gasta
 * dinheiro real** e tem cota, credencial e histórico próprios, e a superfície é grande demais
 * (execução, campos, histórico, cota, configuração) para caber na controller de empresa sem
 * transformá-la em duas coisas. `EnrichmentService` valida a empresa por conta própria — via
 * RLS, então uma empresa de outro tenant simplesmente não existe.
 *
 * ### Autorização
 * Ler o dado enriquecido é leitura de CRM (`JwtAuthGuard`). **Executar** exige
 * `BusinessWriteGuard`: é a mesma classe de risco do botão de inteligência de conta, e ali a
 * revisão de segurança da Fase 16 já concluiu que um usuário só-leitura não pode gerar custo.
 * Mexer no **teto de cota** é administração da organização (`OrgAdminGuard`) — quem define
 * quanto a empresa pode gastar não é quem gasta.
 */
@ApiTags("enrichment")
@Controller()
export class EnrichmentController {
  constructor(
    @Inject(EnrichmentService) private readonly enrichment: EnrichmentService,
    @Inject(KYSELY_DB) private readonly db: Kysely<Database>,
  ) {}

  private async resolveActorId(
    tenantContext: TenantContext,
    request: FastifyRequest,
  ): Promise<string | null> {
    const email = (request as FastifyRequest & { authClaims?: { email?: string } }).authClaims
      ?.email;
    if (!email) return null;
    return withTenant(this.db, tenantContext, async (trx) => {
      const user = await trx
        .selectFrom("users")
        .select(["id"])
        .where("email", "=", email)
        .executeTakeFirst();
      return user?.id ?? null;
    });
  }

  @Get("companies/:id/enrichment")
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth()
  @ApiOperation({
    summary:
      "Dados enriquecidos da empresa com proveniência POR CAMPO (fonte, detalhe da fonte, confiança e data em que a fonte observou), última execução e estado da cota.",
  })
  get(
    @TenantCtx() tenantContext: TenantContext,
    @ViewerEmail() viewerEmail: string,
    @Param("id") id: string,
  ) {
    return this.enrichment.getCompanyEnrichment(tenantContext, id, viewerEmail);
  }

  @Get("companies/:id/enrichment/runs")
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth()
  @ApiOperation({ summary: "Histórico real de enriquecimentos desta empresa (escopo 3)." })
  runs(
    @TenantCtx() tenantContext: TenantContext,
    @ViewerEmail() viewerEmail: string,
    @Param("id") id: string,
  ) {
    return this.enrichment.listRuns(tenantContext, id, viewerEmail);
  }

  @Post("companies/:id/enrichment/run")
  @UseGuards(JwtAuthGuard, BusinessWriteGuard)
  @ApiBearerAuth()
  @ApiOperation({
    summary:
      "Executa o enriquecimento real (BrasilAPI + Econodata). Estima o custo com X-Estimate-Only antes de gastar e recusa se estourar o teto do mês. Nunca sobrescreve campo editado à mão.",
  })
  async run(
    @TenantCtx() tenantContext: TenantContext,
    @Req() request: FastifyRequest,
    @ViewerEmail() viewerEmail: string,
    @Param("id") id: string,
    @Body() dto: RunEnrichmentDto,
  ) {
    return this.enrichment.enrichCompany(tenantContext, id, {
      trigger: "manual",
      viewerEmail,
      requestedByUserId: await this.resolveActorId(tenantContext, request),
      buckets: dto.buckets,
      includeFullOrgChart: dto.includeFullOrgChart ?? false,
    });
  }

  @Patch("companies/:id/enrichment/field")
  @UseGuards(JwtAuthGuard, BusinessWriteGuard)
  @ApiBearerAuth()
  @ApiOperation({
    summary:
      "Corrige à mão um campo enriquecido. O campo passa a ser protegido: nenhum enriquecimento posterior o sobrescreve — o valor da fonte fica guardado como sugestão.",
  })
  setField(
    @TenantCtx() tenantContext: TenantContext,
    @ViewerEmail() viewerEmail: string,
    @Param("id") id: string,
    @Body() dto: SetManualFieldDto,
  ) {
    return this.enrichment.setManualField(
      tenantContext,
      id,
      dto.fieldKey,
      dto.value ?? null,
      viewerEmail,
    );
  }

  @Get("enrichment/quota")
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth()
  @ApiOperation({
    summary:
      "Consumo do mês, teto configurado e saldo real da conta na Econodata (endpoint gratuito do provedor).",
  })
  quota(@TenantCtx() tenantContext: TenantContext) {
    return this.enrichment.getQuota(tenantContext);
  }

  @Patch("enrichment/settings")
  @UseGuards(JwtAuthGuard, OrgAdminGuard)
  @ApiBearerAuth()
  @ApiOperation({
    summary:
      "Teto mensal de tokens e periodicidade do re-enriquecimento automático. Restrito a administradores da organização.",
  })
  updateSettings(
    @TenantCtx() tenantContext: TenantContext,
    @Body() dto: UpdateEnrichmentSettingsDto,
  ) {
    return this.enrichment.updateQuotaSettings(tenantContext, dto);
  }
}
