import {
  BadRequestException,
  ForbiddenException,
  HttpException,
  HttpStatus,
  Inject,
  Injectable,
  NotFoundException,
} from "@nestjs/common";
import type { Kysely } from "kysely";
import { peekBudgetUsage, withTenant, type Database, type TenantContext } from "db";
import { KYSELY_DB } from "../../db/db.module.js";
import { ACCOUNT_AI_UNAVAILABLE, seesWholeAccount } from "../permissions/account-visibility.js";
import { CompaniesService } from "../companies/companies.service.js";
import { LeadsService } from "../leads/leads.service.js";
import { OpportunitiesService } from "../opportunities/opportunities.service.js";
import { AGENT_CATALOG, agentReadsOrgWideData, getAgentDefinition } from "./agent-catalog.js";
import { AiAgentsTemporalClientService } from "./ai-agents-temporal-client.service.js";
import { AiRunsService } from "../ai-runs/ai-runs.service.js";
import { AUTO_ANALYSIS_PER_USER_DAILY_DEFAULT } from "../account-intelligence/auto-analysis-limit.js";
import type { UpdateAgentSettingsDto } from "./dto/update-agent-settings.dto.js";
import type { UpdateOrgAiSettingsDto } from "./dto/update-org-ai-settings.dto.js";

/**
 * Fase 20 (copiloto flutuante) — superset estrutural de `RunAgentDto` (o DTO de `class-
 * validator` continua sendo a validação real do corpo do endpoint público `POST /ai-agents/
 * :key/run`; esta interface só existe para `run()` também aceitar as chamadas internas do
 * módulo `copilot`, que nunca passam pela validação de DTO porque não é uma rota pública —
 * mesmo padrão de reaproveitar um método de serviço a partir de outro módulo já usado em todo
 * o projeto, ex. `ProposalsService` chamando `OpportunitiesService.findById`).
 * `conversationId`/`history` só são preenchidos pelo módulo `copilot`, nunca pelo DTO público.
 */
export interface RunAgentTriggerInput {
  targetType?: "lead" | "opportunity" | "company";
  targetId?: string;
  mode?: "real" | "dry_run" | "teste_real";
  prompt?: string;
  conversationId?: string;
  history?: Array<{ role: "user" | "assistant"; content: string }>;
}

/**
 * Dona da configuração real de IA por organização (`organizations.ai_*`) e do catálogo de
 * agentes (`ai_agent_settings`) — orquestra o DISPARO real de uma execução (cria o `ai_runs`
 * e inicia o workflow Temporal, doc 10 §6: "chamada a provider de IA só dentro de Activity",
 * nunca aqui). Nunca chama a OpenAI diretamente (isso mora só na Activity, `infra/temporal`).
 */
import { PROVIDER_VERIFICATION } from "./provider-verification.js";

@Injectable()
export class AiAgentsService {
  constructor(
    @Inject(KYSELY_DB) private readonly db: Kysely<Database>,
    @Inject(LeadsService) private readonly leads: LeadsService,
    @Inject(OpportunitiesService) private readonly opportunities: OpportunitiesService,
    @Inject(CompaniesService) private readonly companies: CompaniesService,
    @Inject(AiRunsService) private readonly aiRuns: AiRunsService,
    @Inject(AiAgentsTemporalClientService)
    private readonly temporalClient: AiAgentsTemporalClientService,
  ) {}

  private async resolveActor(
    tenantContext: TenantContext,
    email: string,
  ): Promise<{ userId: string }> {
    return withTenant(this.db, tenantContext, async (trx) => {
      const user = await trx
        .selectFrom("users")
        .select(["id"])
        .where("email", "=", email)
        .executeTakeFirst();
      if (!user) throw new ForbiddenException("usuário autenticado não encontrado na organização");
      return { userId: user.id };
    });
  }

  /**
   * Fase 4 do doc 14 (D11/D17) — a IA passou a ser fornecida pelo CMSaaS, sempre. O que fica
   * aqui é a configuração de IA da organização que não é credencial: liga/desliga, orçamento,
   * acumulado e seleção de modelo por tarefa.
   *
   * `configuredProviders`/`platformKeyConfigured`/`activeSource` SAÍRAM: eram a resposta a "de
   * onde vem a chave que este agente usa", e essa pergunta deixou de fazer sentido do lado do
   * CMCRM — a resposta é sempre "do CMSaaS", e QUAL chave o CMSaaS usa (o pool dele ou a própria
   * da instalação) é decisão de lá, não daqui. Nenhuma tela do CMCRM lia esses três campos.
   */
  async getOrgSettings(tenantContext: TenantContext) {
    return withTenant(this.db, tenantContext, async (trx) => {
      const org = await trx
        .selectFrom("organizations")
        .select([
          "ai_enabled as aiEnabled",
          "ai_monthly_budget_usd as monthlyBudgetUsd",
          "ai_monthly_budget_brl as monthlyBudgetBrl",
          "ai_auto_analysis_per_user_daily as autoAnalysisPerUserDaily",
        ])
        .where("id", "=", tenantContext.organizationId)
        .executeTakeFirstOrThrow();
      // Consumo do período vigente (ciclo de cobrança, ou mês civil sem heartbeat), sem gravar:
      // se o período virou e ninguém executou IA ainda, o valor vem refeito do ledger.
      const budget = await peekBudgetUsage(trx, tenantContext.organizationId);

      return {
        aiEnabled: org.aiEnabled,
        monthlyBudgetUsd: Number(org.monthlyBudgetUsd),
        monthlyBudgetBrl: org.monthlyBudgetBrl === null ? null : Number(org.monthlyBudgetBrl),
        /** CRM-Q3 (b): teto de análises automáticas por usuário em 24h, e o padrão que a tela mostra. */
        autoAnalysisPerUserDaily: org.autoAnalysisPerUserDaily,
        autoAnalysisPerUserDailyDefault: AUTO_ANALYSIS_PER_USER_DAILY_DEFAULT,
        // 6 casas desde a Fase 2 (migration 0039) — arredondar só na exibição.
        currentMonthUsageUsd: budget.usageUsd,
        /** Chave do período: `AAAA-MM-DD` do início do ciclo de cobrança, ou `AAAA-MM` (fallback mês civil). */
        currentMonthKey: budget.period.key,
        // Fase 2 (doc 14 §2, "adapters não provados") — a tela precisa dizer quais provedores
        // foram REALMENTE executados contra uma credencial verdadeira e quais só existem como
        // implementação do contrato documentado. Continua valendo: é sobre o ADAPTADOR (o
        // código de conversão de formato), não sobre onde a chave mora.
        providerVerification: PROVIDER_VERIFICATION,
      };
    });
  }

  /** `OrgAdminGuard` no controller — mesmo padrão de `commercial-rules` (Fase 9). */
  async updateOrgSettings(tenantContext: TenantContext, dto: UpdateOrgAiSettingsDto) {
    return withTenant(this.db, tenantContext, async (trx) => {
      const patch: Record<string, unknown> = {};
      if (dto.aiEnabled !== undefined) patch.ai_enabled = dto.aiEnabled;
      if (dto.monthlyBudgetUsd !== undefined) patch.ai_monthly_budget_usd = dto.monthlyBudgetUsd;
      if (dto.monthlyBudgetBrl !== undefined) patch.ai_monthly_budget_brl = dto.monthlyBudgetBrl;
      if (dto.autoAnalysisPerUserDaily !== undefined)
        patch.ai_auto_analysis_per_user_daily = dto.autoAnalysisPerUserDaily;
      if (Object.keys(patch).length > 0) {
        await trx
          .updateTable("organizations")
          .set(patch)
          .where("id", "=", tenantContext.organizationId)
          .execute();
      }
      return true;
    }).then(() => this.getOrgSettings(tenantContext));
  }

  async listAgents(tenantContext: TenantContext) {
    return withTenant(this.db, tenantContext, async (trx) => {
      const overrides = await trx
        .selectFrom("ai_agent_settings")
        .select(["agent_key as agentKey", "enabled", "autonomy_level as autonomyLevel"])
        .execute();
      const overrideByKey = new Map(overrides.map((row) => [row.agentKey, row]));

      return AGENT_CATALOG.map((agent) => {
        const override = overrideByKey.get(agent.key);
        return {
          ...agent,
          enabled: override?.enabled ?? true,
          autonomyLevel: override?.autonomyLevel ?? agent.baselineAutonomy,
          hasOverride: Boolean(override),
        };
      });
    });
  }

  /** `OrgAdminGuard` no controller. */
  async updateAgentSettings(
    tenantContext: TenantContext,
    viewerEmail: string,
    agentKey: string,
    dto: UpdateAgentSettingsDto,
  ) {
    if (!getAgentDefinition(agentKey)) throw new NotFoundException("agente desconhecido");
    const actor = await this.resolveActor(tenantContext, viewerEmail);

    await withTenant(this.db, tenantContext, async (trx) => {
      const existing = await trx
        .selectFrom("ai_agent_settings")
        .select(["id"])
        .where("agent_key", "=", agentKey)
        .executeTakeFirst();
      if (existing) {
        await trx
          .updateTable("ai_agent_settings")
          .set({
            ...(dto.enabled !== undefined ? { enabled: dto.enabled } : {}),
            ...(dto.autonomyLevel !== undefined ? { autonomy_level: dto.autonomyLevel } : {}),
            updated_by_user_id: actor.userId,
          })
          .where("id", "=", existing.id)
          .execute();
      } else {
        await trx
          .insertInto("ai_agent_settings")
          .values({
            organization_id: tenantContext.organizationId,
            agent_key: agentKey,
            enabled: dto.enabled ?? true,
            autonomy_level: dto.autonomyLevel ?? null,
            updated_by_user_id: actor.userId,
          })
          .execute();
      }
    });

    return this.listAgents(tenantContext);
  }

  /**
   * Disparo real de uma execução (doc 10 §3: "trace/dry-run real na tela de administração de
   * IA" + critério central "um agente real sugere uma ação sobre um lead real"). Valida
   * alvo real via o SERVIÇO do módulo dono (nunca SELECT direto) — 404 se não existir/fora do
   * escopo do viewer, ANTES de gastar uma chamada real de IA. Cria o `ai_runs` aqui (para
   * poder devolver `runId` já no HTTP síncrono) e só então inicia a Activity real via Temporal
   * — a chamada à OpenAI em si roda inteiramente na Activity (ADR 0005 §4 item 6), nunca aqui.
   */
  /**
   * Mesmo critério de `ReportsViewGuard` + o recorte de visibilidade de `OpportunitiesService`:
   * quem enxerga só a própria carteira não recebe o agregado da organização por outro caminho.
   */
  private async assertCanReadOrgWideData(
    tenantContext: TenantContext,
    viewerEmail: string,
    agentName: string,
  ): Promise<void> {
    const allowed = await withTenant(this.db, tenantContext, async (trx) => {
      const user = await trx
        .selectFrom("users")
        .leftJoin("permission_profiles", "permission_profiles.id", "users.permission_profile_id")
        .select(["users.role", "permission_profiles.capabilities as capabilities"])
        .where("users.email", "=", viewerEmail)
        .executeTakeFirst();
      if (!user) return false;
      if (user.role === "org_admin") return true;
      const capabilities = Array.isArray(user.capabilities) ? (user.capabilities as string[]) : [];
      return capabilities.includes("reports.view");
    });
    if (!allowed) {
      throw new ForbiddenException(
        `o agente "${agentName}" lê números consolidados da organização e exige permissão de relatórios`,
      );
    }
    const restricted = await this.opportunities.viewerHasScopeRestriction(
      tenantContext,
      viewerEmail,
    );
    if (restricted) {
      throw new ForbiddenException(
        `o agente "${agentName}" lê números consolidados da organização, além do seu escopo de visibilidade`,
      );
    }
  }

  /** A trava do pedido direto, para quem agenda o mesmo agente (dono do agendamento). */
  async assertCanRequest(tenantContext: TenantContext, viewerEmail: string, agentKey: string) {
    const definition = getAgentDefinition(agentKey);
    if (!definition) throw new NotFoundException("agente desconhecido");
    if (agentReadsOrgWideData(definition)) {
      await this.assertCanReadOrgWideData(tenantContext, viewerEmail, definition.name);
    }
  }

  async run(
    tenantContext: TenantContext,
    viewerEmail: string,
    agentKey: string,
    dto: RunAgentTriggerInput,
  ) {
    const definition = getAgentDefinition(agentKey);
    if (!definition) throw new NotFoundException("agente desconhecido");

    const agents = await this.listAgents(tenantContext);
    const agentSettings = agents.find((a) => a.key === agentKey)!;
    if (!agentSettings.enabled)
      throw new BadRequestException("este agente está desabilitado para a organização");

    if (dto.targetType && dto.targetId) {
      await this.assertTargetInScope(tenantContext, viewerEmail, dto.targetType, dto.targetId);
      // O disparo genérico é outro caminho para a mesma análise da conta: mesma regra.
      const targetId = dto.targetId;
      if (agentKey === "inteligencia-conta" && dto.targetType === "company") {
        const whole = await withTenant(this.db, tenantContext, (trx) =>
          seesWholeAccount(trx, viewerEmail, targetId),
        );
        if (!whole) throw new ForbiddenException(ACCOUNT_AI_UNAVAILABLE);
      }
    }

    /**
     * Achado M5 da revisão de segurança da Fase 5. `BusinessWriteGuard` (no controller) diz
     * apenas que o usuário pode escrever no CRM — nada sobre poder ver os números da
     * organização inteira. Agentes como o Gestor Comercial leem agregados org-wide
     * (`ORG_WIDE_TOOLS`) e devolvem em texto o que `GET /analytics/*` só entrega a quem tem
     * `reports.view` **e** sem recorte de escopo: um `pre-vendas`, que na tela de Pipeline
     * enxerga zero, podia pedir ao agente o forecast ponderado do pipeline inteiro.
     *
     * A verificação é aqui e não num guard porque depende do AGENTE pedido, que só se conhece
     * depois de resolver `agentKey` — e porque agente sem tool org-wide continua funcionando
     * para qualquer usuário com escrita, como antes.
     */
    if (agentReadsOrgWideData(definition)) {
      await this.assertCanReadOrgWideData(tenantContext, viewerEmail, definition.name);
    }

    const actor = await this.resolveActor(tenantContext, viewerEmail);
    const mode = dto.mode ?? "real";

    const run = await this.aiRuns.create(tenantContext, {
      agentKey,
      triggerType: mode === "dry_run" || mode === "teste_real" ? "teste-admin" : "manual",
      mode,
      targetType: dto.targetType ?? null,
      targetId: dto.targetId ?? null,
      inputSnapshot: {
        targetType: dto.targetType ?? null,
        targetId: dto.targetId ?? null,
        prompt: dto.prompt ?? null,
        conversationId: dto.conversationId ?? null,
      },
      createdByUserId: actor.userId,
    });

    try {
      await this.temporalClient.startRun({
        runId: run.id,
        organizationId: tenantContext.organizationId,
        agentKey,
        targetType: dto.targetType ?? null,
        targetId: dto.targetId ?? null,
        mode,
        requestedByUserEmail: viewerEmail,
        prompt: dto.prompt ?? null,
        conversationId: dto.conversationId ?? null,
        history: dto.history ?? null,
      });
    } catch (err) {
      await this.aiRuns.complete(tenantContext, run.id, {
        status: "falha",
        errorMessage: err instanceof Error ? err.message : String(err),
      });
      throw new HttpException(
        `não foi possível iniciar a execução agora; tente de novo em instantes`,
        HttpStatus.SERVICE_UNAVAILABLE,
      );
    }

    return { runId: run.id };
  }

  private async assertTargetInScope(
    tenantContext: TenantContext,
    viewerEmail: string,
    targetType: string,
    targetId: string,
  ): Promise<void> {
    try {
      if (targetType === "lead") await this.leads.findById(tenantContext, viewerEmail, targetId);
      else if (targetType === "opportunity")
        await this.opportunities.findById(tenantContext, viewerEmail, targetId);
      else if (targetType === "company")
        await this.companies.findById(tenantContext, targetId, viewerEmail);
      else throw new BadRequestException("targetType inválido");
    } catch (err) {
      if (err instanceof NotFoundException) throw err;
      throw new BadRequestException("alvo inválido");
    }
  }
}
