import { HttpException, HttpStatus, Inject, Injectable } from "@nestjs/common";
import { PlatformOperationsService } from "../platform-operations/platform-operations.service.js";
import { BillingTemporalClientService } from "./billing-temporal-client.service.js";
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
  ia_kb_enabled: boolean;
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
  ) {}

  async getAiGovernanceStatus(): Promise<AiGovernanceStatusDto> {
    const snapshot = await this.platformOperations.getIaKbBillingSnapshot();
    return {
      ia_kb_enabled: snapshot.modules.includes("ia_kb"),
      plan_name: snapshot.plan_name,
      license_status: snapshot.license_status,
      billing_cycle: recortarCiclo(snapshot.ia_kb_billing),
      last_heartbeat_at: snapshot.last_heartbeat_at,
    };
  }

  /**
   * Toda chamada a provedor externo precisa de try/catch explícito relançando como
   * `HttpException` com a mensagem real, nunca deixar a exceção do SDK/rede vazar como 500
   * genérico (doc 10, achado geral já aplicado nas Fases 5-10) — aqui o "provedor externo" é
   * o próprio CMSaaS (que por sua vez governa a chamada ao provider real de IA).
   */
  async runAiProxyTest(dto: RunAiProxyTestDto): Promise<AiProxyTestResultDto> {
    let result;
    try {
      result = await this.temporalClient.runAiProxyTest({
        taskType: dto.taskType ?? "platform_operations_test",
        provider: dto.provider ?? "openai",
        model: dto.model ?? "gpt-4o-mini",
        prompt: dto.prompt,
      });
    } catch (err) {
      throw new HttpException(
        `falha ao chamar o CMSaaS: ${err instanceof Error ? err.message : String(err)}`,
        HttpStatus.BAD_GATEWAY,
      );
    }

    if (!result.ok) {
      const status = result.httpStatus === 403 ? HttpStatus.FORBIDDEN : HttpStatus.BAD_GATEWAY;
      throw new HttpException(result.errorMessage ?? "chamada de IA governada falhou", status);
    }

    return { text: result.text ?? "", billed_cost_usd: result.billedCostUsd ?? 0 };
  }
}
