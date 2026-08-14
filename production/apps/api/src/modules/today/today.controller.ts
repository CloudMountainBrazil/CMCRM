import {
  Body,
  Controller,
  Get,
  Inject,
  NotFoundException,
  Post,
  Put,
  UseGuards,
} from "@nestjs/common";
import type { Kysely } from "kysely";
import { withTenant, type Database } from "db";
import { KYSELY_DB } from "../../db/db.module.js";
import { BusinessWriteGuard } from "../permissions/business-write.guard.js";
import { HeavyQuotaService } from "../shared/heavy-quota.service.js";
import { ApiBearerAuth, ApiOperation, ApiTags } from "@nestjs/swagger";
import type { TenantContext } from "db";
import { JwtAuthGuard } from "../identity/infrastructure/jwt-auth.guard.js";
import { TenantCtx } from "../identity/infrastructure/tenant-context.decorator.js";
import { ViewerEmail } from "../identity/infrastructure/viewer-email.decorator.js";
import { TodayService } from "./today.service.js";
import { TodayOverviewService } from "./today-overview.service.js";
import { TodayPreferencesService } from "./today-preferences.service.js";
import { TodayBriefingService } from "./today-briefing.service.js";
import { SaveMyDayPreferencesDto } from "./dto/save-my-day-preferences.dto.js";

/** doc 10 §6 item 1: @Inject() explícito em todo construtor Nest. */
@ApiTags("today")
@Controller("today")
export class TodayController {
  constructor(
    @Inject(TodayService) private readonly today: TodayService,
    @Inject(TodayOverviewService) private readonly overview: TodayOverviewService,
    @Inject(TodayPreferencesService) private readonly preferences: TodayPreferencesService,
    @Inject(TodayBriefingService) private readonly briefing: TodayBriefingService,
    @Inject(KYSELY_DB) private readonly db: Kysely<Database>,
    @Inject(HeavyQuotaService) private readonly heavyQuota: HeavyQuotaService,
  ) {}

  /**
   * **A chamada única da tela mais usada do CRM** (doc 14 §2 Fase 6, escopo 2). Substitui os 7
   * hooks independentes que o Meu Dia disparava — os endpoints antigos continuam existindo
   * (outras telas e a suíte e2e os usam), mas a tela passa a fazer uma requisição só.
   */
  @Get("overview")
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth()
  @ApiOperation({
    summary:
      "Meu Dia inteiro em uma resposta: pendências (aprovações de TODAS as categorias, tarefas vencidas, fechamentos atrasados, comunicações aguardando), painel comercial, briefing do dia, foco/contas em risco, metas pessoais, agenda e bloco de equipe para quem gerencia.",
  })
  getOverview(@TenantCtx() tenantContext: TenantContext, @ViewerEmail() viewerEmail: string) {
    return this.overview.getOverview(tenantContext, viewerEmail);
  }

  @Put("preferences")
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth()
  @ApiOperation({
    summary: "Salva quais blocos do Meu Dia ficam ocultos para o usuário autenticado (D17).",
  })
  async savePreferences(
    @TenantCtx() tenantContext: TenantContext,
    @ViewerEmail() viewerEmail: string,
    @Body() dto: SaveMyDayPreferencesDto,
  ) {
    const userId = await this.resolveViewerId(tenantContext, viewerEmail);
    return this.preferences.save(tenantContext, userId, dto.hiddenBlocks);
  }

  @Post("briefing")
  @UseGuards(JwtAuthGuard, BusinessWriteGuard)
  @ApiBearerAuth()
  @ApiOperation({
    summary:
      "Gera o briefing do dia (1 chamada de IA por dia por usuário, garantido por índice único). Se já existe o de hoje, devolve o existente sem custo.",
  })
  async generateBriefing(
    @TenantCtx() tenantContext: TenantContext,
    @ViewerEmail() viewerEmail: string,
  ) {
    // A cota pesada por usuário cobre o caso de várias abas/máquinas do mesmo usuário (A4).
    await this.heavyQuota.consume(viewerEmail, "today-briefing");
    const userId = await this.resolveViewerId(tenantContext, viewerEmail);
    return this.briefing.generate(tenantContext, viewerEmail, userId);
  }

  /**
   * `tenantContext.userId` é o `sub` do Keycloak, não `users.id` — mesma resolução já duplicada
   * em todo módulo do sistema.
   */
  private async resolveViewerId(tenantContext: TenantContext, email: string): Promise<string> {
    const user = await withTenant(this.db, tenantContext, (trx) =>
      trx.selectFrom("users").select("id").where("email", "=", email).executeTakeFirst(),
    );
    if (!user) throw new NotFoundException("usuário autenticado não encontrado na organização");
    return user.id;
  }

  @Get("metrics")
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth()
  @ApiOperation({
    summary:
      "4 KPIs reais de Meu Dia (doc 12 §3 Fase 2) — pipeline sob responsabilidade, tempo médio de resposta, aprovação de recomendações de IA, cobertura de stakeholders. Calculados ao vivo, nenhum valor fixo.",
  })
  getMetrics(@TenantCtx() tenantContext: TenantContext, @ViewerEmail() viewerEmail: string) {
    return this.today.getMetrics(tenantContext, viewerEmail);
  }

  @Get("recommendations")
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth()
  @ApiOperation({
    summary:
      "Fila real de recomendações de IA pendentes (doc 12 §3 Fase 2) — religa `approvals` categoria 'ia' (Fase 10 do Gate F) + `ai_runs` para a confiança, nenhum agente novo criado aqui.",
  })
  getRecommendations(
    @TenantCtx() tenantContext: TenantContext,
    @ViewerEmail() viewerEmail: string,
  ) {
    return this.today.getRecommendations(tenantContext, viewerEmail);
  }
}
