import { HttpException, HttpStatus, Inject, Injectable } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import type { Kysely } from "kysely";
import { resolveCmsaasApiKey, type Database } from "db";
import { KYSELY_DB } from "../../db/db.module.js";
import { requireEnv } from "../../config/require-env.js";
import { PlatformOperationsService } from "../platform-operations/platform-operations.service.js";
import { BillingTemporalClientService } from "./billing-temporal-client.service.js";
import { fetchCmsaasUsageSummary } from "./cmsaas-usage.client.js";
import type { RunAiProxyTestDto } from "./dto/run-ai-proxy-test.dto.js";

/**
 * Recorte do ciclo de faturamento de IA que a INSTALAÇÃO pode ver.
 *
 * Era `unknown` e repassava o JSON cru de `platform_installation_status.ia_kb_billing` — que
 * inclui `markup_percent`, a margem da plataforma. Com a margem na mão, a tela conseguia (e
 * fazia, em `AdminOrganizationPage`) derivar o custo bruto por divisão e exibi-lo como "custo
 * real (antes do markup)". A chave de IA passa a viver no CMSaaS, uma por instalação, com
 * markup e ciclo próprios: custo bruto e margem são dado da plataforma e não descem para cá.
 * Tipar o recorte é o que impede a fronteira de vazar de novo por um campo novo do heartbeat.
 */
export interface AiBillingCycleDto {
  cycle_start: string | null;
  next_due_date: string | null;
  billing_due_day: number | null;
  cycle_call_count: number | null;
  cycle_billed_cost_usd: number | null;
}

export interface AiGovernanceStatusDto {
  plan_name: string | null;
  license_status: string | null;
  billing_cycle: AiBillingCycleDto | null;
  last_heartbeat_at: string | null;
}

/** Forma real gravada pelo heartbeat (medida no banco em 21/08/2026). */
interface IaKbBillingRaw {
  cycle_start?: string;
  next_due_date?: string;
  billing_due_day?: number;
  markup_percent?: number;
  cycle_call_count?: number;
  cycle_billed_cost_usd?: number | string;
}

function recortarCiclo(raw: unknown): AiBillingCycleDto | null {
  if (raw === null || typeof raw !== "object") return null;
  const cycle = raw as IaKbBillingRaw;
  return {
    cycle_start: cycle.cycle_start ?? null,
    next_due_date: cycle.next_due_date ?? null,
    billing_due_day: cycle.billing_due_day ?? null,
    cycle_call_count: cycle.cycle_call_count ?? null,
    cycle_billed_cost_usd:
      cycle.cycle_billed_cost_usd != null ? Number(cycle.cycle_billed_cost_usd) : null,
  };
}

export interface AiProxyTestResultDto {
  text: string;
  billed_cost_usd: number;
}

/**
 * Dono do módulo `billing` (doc 10 §3 Fase 12) — governança de custo/token de IA centralizada
 * no CMSaaS (ADR 0011 §6). Nunca lê `platform_installation_status` direto (regra absoluta de
 * módulo, doc 10 §2 item 3): sempre via `PlatformOperationsService`, dono real da tabela.
 */
@Injectable()
export class BillingService {
  constructor(
    @Inject(PlatformOperationsService)
    private readonly platformOperations: PlatformOperationsService,
    @Inject(BillingTemporalClientService)
    private readonly temporalClient: BillingTemporalClientService,
    @Inject(KYSELY_DB) private readonly db: Kysely<Database>,
    @Inject(ConfigService) private readonly config: ConfigService,
  ) {}

  /**
   * U-INT-09-cmcrm (QA F2, 08/11/2026, INT-008/INT-017): a IA gerenciada (e a KB global) é
   * BASE do produto para toda instalação desde a Fase 11 do CMSaaS -- o heartbeat não lista
   * mais `ia_kb` em `modules` (de propósito, nunca vai listar de novo) e o `/ai-proxy` do
   * CMSaaS só recusa por instalação suspensa (`requireActiveInstallationForAi`), nunca por
   * módulo ausente. Gatear esta tela pelo módulo era ler um sinal que o outro lado parou de
   * mandar -- a IA continuava sendo roteada e faturada por trás do botão "desabilitado".
   */
  async getAiGovernanceStatus(): Promise<AiGovernanceStatusDto> {
    const snapshot = await this.platformOperations.getIaKbBillingSnapshot();
    const cicloDoHeartbeat = recortarCiclo(snapshot.ia_kb_billing);
    return {
      plan_name: snapshot.plan_name,
      license_status: snapshot.license_status,
      billing_cycle: (await this.buscarCicloVivo(cicloDoHeartbeat)) ?? cicloDoHeartbeat,
      last_heartbeat_at: snapshot.last_heartbeat_at,
    };
  }

  /**
   * CMCRM-055 (QA F2, 08/11/2026): esta tela ("Dados e branding" → Governança de IA) e a tela
   * "Consumo de IA" (`AiUsageService.getUsage`) respondiam o MESMO ciclo com números
   * diferentes — medido: 11 chamadas/US$ 0,279342 aqui contra 15/US$ 0,376301 lá, minutos
   * depois das mesmas execuções. A causa não era cálculo errado, era frescor: esta tela lia
   * só o snapshot do heartbeat (`platform_installation_status`, até ~1800s atrasado), e a
   * outra já chamava o CMSaaS ao vivo. A partir daqui as duas leem o MESMO agregado vivo
   * (`fetchCmsaasUsageSummary`); o heartbeat só cobre a lacuna quando o CMSaaS não responde ou
   * a instalação não tem chave — a mesma prioridade "CMSaaS vivo manda, heartbeat é
   * complemento" que `resolverCiclo` já aplica em `ai-usage.service.ts`. `billing_due_day` não
   * existe no agregado ao vivo (só no heartbeat) e continua vindo de lá nos dois casos.
   */
  private async buscarCicloVivo(
    cicloDoHeartbeat: AiBillingCycleDto | null,
  ): Promise<AiBillingCycleDto | null> {
    const baseUrl = requireEnv(this.config, "CMSAAS_BASE_URL");
    const { apiKey } = await resolveCmsaasApiKey(this.db);
    if (!apiKey) return null;
    const resultado = await fetchCmsaasUsageSummary({ baseUrl, apiKey }, "user");
    if (!resultado.ok) return null;
    return {
      cycle_start: resultado.summary.cycle_start,
      next_due_date: resultado.summary.cycle_end,
      billing_due_day: cicloDoHeartbeat?.billing_due_day ?? null,
      cycle_call_count: resultado.summary.total_calls,
      cycle_billed_cost_usd: resultado.summary.total_billed_cost_usd,
    };
  }

  /**
   * Toda chamada a provedor externo precisa de try/catch explícito relançando como
   * `HttpException` com a mensagem real, nunca deixar a exceção do SDK/rede vazar como 500
   * genérico (doc 10, achado geral já aplicado nas Fases 5-10) — aqui o "provedor externo" é
   * o próprio CMSaaS (que por sua vez governa a chamada ao provider real de IA).
   */
  async runAiProxyTest(
    organizationId: string,
    dto: RunAiProxyTestDto,
  ): Promise<AiProxyTestResultDto> {
    let result;
    try {
      result = await this.temporalClient.runAiProxyTest({
        organizationId,
        // CM2: só o task_type — o modelo é decisão do CMSaaS (curadoria/override da instalação).
        // `analise-ia` é um task_type do catálogo do CMCRM no CMSaaS; `platform_operations_test`
        // não consta nele.
        taskType: dto.taskType ?? "analise-ia",
        prompt: dto.prompt,
      });
    } catch (err) {
      throw new HttpException(
        `falha ao chamar o CMSaaS: ${err instanceof Error ? err.message : String(err)}`,
        HttpStatus.BAD_GATEWAY,
      );
    }

    if (!result.ok) {
      const status =
        result.httpStatus === 403 || result.httpStatus === 402
          ? HttpStatus.FORBIDDEN
          : HttpStatus.BAD_GATEWAY;
      throw new HttpException(result.errorMessage ?? "chamada de IA governada falhou", status);
    }

    return { text: result.text ?? "", billed_cost_usd: result.billedCostUsd ?? 0 };
  }
}
