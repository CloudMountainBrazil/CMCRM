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
import { withTenant, type Database, type TenantContext } from "db";
import { KYSELY_DB } from "../../db/db.module.js";
import { CompaniesService } from "../companies/companies.service.js";
import { LeadsService } from "../leads/leads.service.js";
import { OpportunitiesService } from "../opportunities/opportunities.service.js";
import { AGENT_CATALOG, agentReadsOrgWideData, getAgentDefinition } from "./agent-catalog.js";
import { AiAgentsTemporalClientService } from "./ai-agents-temporal-client.service.js";
import { AiRunsService } from "../ai-runs/ai-runs.service.js";
import type { UpdateAgentSettingsDto } from "./dto/update-agent-settings.dto.js";
import type { UpdateOrgAiSettingsDto } from "./dto/update-org-ai-settings.dto.js";

/**
 * Fase 3: passou a receber "existe alguma credencial própria?" em vez do ciphertext da chave
 * única — as credenciais viraram uma linha por provedor em `ai_credentials` (D01, migration
 * 0040), e a chave em si nunca precisa chegar até aqui para responder qual fonte está ativa.
 */
function aiActiveKeySource(
  hasOwnCredential: boolean,
  platformKeyConfigured: boolean,
): "byo" | "plataforma" | "nenhuma" {
  if (hasOwnCredential) return "byo";
  if (platformKeyConfigured) return "plataforma";
  return "nenhuma";
}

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
  mode?: "real" | "dry_run";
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
   * Fase 3 (doc 14 §2, decisão D01) — as credenciais saíram de `organizations.ai_byo_*` para a
   * tabela `ai_credentials` (uma por provedor, migration 0040) e são servidas por
   * `AiCredentialsService`. O que fica aqui é a configuração de IA da organização que **não** é
   * credencial: liga/desliga, orçamento, acumulado e seleção de modelo por tarefa.
   *
   * `activeSource` continua existindo, mas agora deriva de "existe QUALQUER credencial própria
   * cadastrada?" em vez de uma coluna única — é o que o fallback entre provedores da Fase 2
   * realmente considera ao montar a lista ordenada de credenciais.
   */
  async getOrgSettings(tenantContext: TenantContext) {
    return withTenant(this.db, tenantContext, async (trx) => {
      const org = await trx
        .selectFrom("organizations")
        .select([
          "ai_enabled as aiEnabled",
          "ai_monthly_budget_usd as monthlyBudgetUsd",
          "ai_current_month_usage_usd as currentMonthUsageUsd",
          "ai_current_month_key as currentMonthKey",
          "ai_model_overrides as modelOverrides",
        ])
        .where("id", "=", tenantContext.organizationId)
        .executeTakeFirstOrThrow();

      const ownCredentials = await trx.selectFrom("ai_credentials").select(["provider"]).execute();

      const platformKeyConfigured = Boolean(process.env.OPENAI_API_KEY);

      return {
        aiEnabled: org.aiEnabled,
        monthlyBudgetUsd: Number(org.monthlyBudgetUsd),
        // 6 casas desde a Fase 2 (migration 0039) — arredondar só na exibição.
        currentMonthUsageUsd: Number(org.currentMonthUsageUsd),
        currentMonthKey: org.currentMonthKey,
        /** Fase 3: seleção de modelo por tipo de tarefa — coluna existia sem tela (§4.3 item 18). */
        modelOverrides: (org.modelOverrides ?? null) as Record<string, unknown> | null,
        /** Provedores com credencial própria cadastrada — matéria-prima do fallback da Fase 2. */
        configuredProviders: ownCredentials.map((row) => row.provider),
        platformKeyConfigured,
        activeSource: aiActiveKeySource(ownCredentials.length > 0, platformKeyConfigured),
        // Fase 2 (doc 14 §2, "adapters não provados") — a tela precisa dizer quais provedores
        // foram REALMENTE executados contra uma credencial verdadeira e quais só existem como
        // implementação do contrato documentado.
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
      /**
       * Fase 3: `ai_model_overrides` ganhou tela (§4.3 item 18 fechado). `null` explícito volta
       * ao catálogo padrão do worker (`model-catalog.ts`) — é a forma de desfazer um override,
       * distinta de "não mandou o campo", que preserva o que está gravado.
       */
      if (dto.modelOverrides !== undefined) {
        patch.ai_model_overrides =
          dto.modelOverrides === null ? null : JSON.stringify(dto.modelOverrides);
      }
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
      triggerType: mode === "dry_run" ? "teste-admin" : "manual",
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
        `não foi possível iniciar a execução do agente (Temporal indisponível): ${err instanceof Error ? err.message : String(err)}`,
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
      else if (targetType === "company") await this.companies.findById(tenantContext, targetId);
      else throw new BadRequestException("targetType inválido");
    } catch (err) {
      if (err instanceof NotFoundException) throw err;
      throw new BadRequestException("alvo inválido");
    }
  }
}
