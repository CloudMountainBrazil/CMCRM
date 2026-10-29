import { Body, Controller, Get, Inject, Param, Patch, Post, UseGuards } from "@nestjs/common";
import { ApiBearerAuth, ApiOperation, ApiTags } from "@nestjs/swagger";
import type { TenantContext } from "db";
import { JwtAuthGuard } from "../identity/infrastructure/jwt-auth.guard.js";
import { TenantCtx } from "../identity/infrastructure/tenant-context.decorator.js";
import { ViewerEmail } from "../identity/infrastructure/viewer-email.decorator.js";
import { BusinessWriteGuard } from "../permissions/business-write.guard.js";
import { DecideEnrichmentSuggestionDto } from "./dto/decide-enrichment-suggestion.dto.js";
import { OpportunityEnrichmentSuggestionsService } from "./opportunity-enrichment-suggestions.service.js";

/**
 * Fase 2 do roadmap, tarefa C2 — tela de revisão do enriquecimento da oportunidade por edital.
 *
 * `GET` só exige `JwtAuthGuard` (não `BusinessWriteGuard`): quem não tem `business.write` ainda
 * assim pode VER as sugestões (`canDecide: false` no corpo da resposta diz à tela para
 * esconder os botões) — 403 na listagem inteira esconderia a sugestão que a pessoa não pode
 * decidir, não o botão. `PATCH`/`POST` de decisão exigem `BusinessWriteGuard`: decisão do dono
 * C2-2, quem já edita a oportunidade decide, sem papel novo.
 */
@ApiTags("opportunities")
@Controller("opportunities/:opportunityId/enrichment-suggestions")
export class OpportunityEnrichmentSuggestionsController {
  constructor(
    @Inject(OpportunityEnrichmentSuggestionsService)
    private readonly suggestions: OpportunityEnrichmentSuggestionsService,
  ) {}

  @Get()
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth()
  @ApiOperation({
    summary:
      "Lista as sugestões de enriquecimento por edital da oportunidade (todo status) + se o usuário logado pode decidir",
  })
  list(
    @TenantCtx() tenantContext: TenantContext,
    @ViewerEmail() viewerEmail: string,
    @Param("opportunityId") opportunityId: string,
  ) {
    return this.suggestions.list(tenantContext, viewerEmail, opportunityId);
  }

  @Patch(":suggestionId/decidir")
  @UseGuards(JwtAuthGuard, BusinessWriteGuard)
  @ApiBearerAuth()
  @ApiOperation({
    summary:
      "Aceita ou rejeita uma sugestão pendente — aceitar aplica o valor na oportunidade (campo escalar substitui, `risks` adiciona) e grava o valor anterior para desfazer",
  })
  decide(
    @TenantCtx() tenantContext: TenantContext,
    @ViewerEmail() viewerEmail: string,
    @Param("opportunityId") opportunityId: string,
    @Param("suggestionId") suggestionId: string,
    @Body() dto: DecideEnrichmentSuggestionDto,
  ) {
    return this.suggestions.decide(
      tenantContext,
      viewerEmail,
      opportunityId,
      suggestionId,
      dto.decision,
    );
  }

  @Post(":suggestionId/desfazer")
  @UseGuards(JwtAuthGuard, BusinessWriteGuard)
  @ApiBearerAuth()
  @ApiOperation({
    summary:
      "Desfaz uma sugestão já aceita: reverte o valor na oportunidade e a sugestão volta a pendente",
  })
  desfazer(
    @TenantCtx() tenantContext: TenantContext,
    @ViewerEmail() viewerEmail: string,
    @Param("opportunityId") opportunityId: string,
    @Param("suggestionId") suggestionId: string,
  ) {
    return this.suggestions.desfazer(tenantContext, viewerEmail, opportunityId, suggestionId);
  }
}
