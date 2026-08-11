import { Inject, Injectable } from "@nestjs/common";
import type { Kysely } from "kysely";
import type { Database } from "db";
import { KYSELY_DB } from "../../db/db.module.js";

export interface PlatformInstallationStatusDto {
  installation_id: string | null;
  customer_name: string | null;
  customer_city: string | null;
  customer_state: string | null;
  customer_logo_base64: string | null;
  license_status: string | null;
  block_mode: string | null;
  modules: string[];
  plan_name: string | null;
  contract_start_date: string | null;
  contract_end_date: string | null;
  license_valid_until: string | null;
  license_verified: boolean;
  last_heartbeat_at: string | null;
  last_heartbeat_ok: boolean | null;
  last_heartbeat_error: string | null;
}

/**
 * Dono de `platform_installation_status` (migration 0014, doc 10 §3 Fase 12) — só LEITURA
 * aqui (a escrita real é feita pela Activity `runCmsaasHeartbeat` do worker Temporal,
 * processo separado, mesmo padrão de `runSlaSweep`/`sla_events`, Fase 3). Sem `withTenant()`
 * de propósito: a tabela não tem `organization_id`/RLS (ver comentário da migration) —
 * qualquer usuário autenticado desta instalação lê o MESMO snapshot (correto no modelo
 * dedicado desta fase, 1 organização por instalação).
 */
@Injectable()
export class PlatformOperationsService {
  constructor(@Inject(KYSELY_DB) private readonly db: Kysely<Database>) {}

  async getStatus(): Promise<PlatformInstallationStatusDto | null> {
    const row = await this.db
      .selectFrom("platform_installation_status")
      .selectAll()
      .where("id", "=", "singleton")
      .executeTakeFirst();
    if (!row) return null;

    return {
      installation_id: row.installation_id,
      customer_name: row.customer_name,
      customer_city: row.customer_city,
      customer_state: row.customer_state,
      customer_logo_base64: row.customer_logo_base64,
      license_status: row.license_status,
      block_mode: row.block_mode,
      modules: (row.modules as unknown as string[] | null) ?? [],
      plan_name: row.plan_name,
      contract_start_date: row.contract_start_date
        ? new Date(row.contract_start_date).toISOString()
        : null,
      contract_end_date: row.contract_end_date
        ? new Date(row.contract_end_date).toISOString()
        : null,
      license_valid_until: row.license_valid_until
        ? new Date(row.license_valid_until).toISOString()
        : null,
      license_verified: row.license_verified,
      last_heartbeat_at: row.last_heartbeat_at
        ? new Date(row.last_heartbeat_at).toISOString()
        : null,
      last_heartbeat_ok: row.last_heartbeat_ok,
      last_heartbeat_error: row.last_heartbeat_error,
    };
  }

  /**
   * Consumido pelo módulo `billing` (`BillingService`, doc 10 §2 item 3 — regra absoluta de
   * módulo: nunca um SELECT direto de `billing` em `platform_installation_status`, sempre via
   * este serviço dono). Recorte deliberadamente menor que `getStatus()`: só o que a governança
   * de custo de IA do CMSaaS precisa (`ia_kb_billing`, módulos habilitados, plano).
   */
  async getIaKbBillingSnapshot(): Promise<{
    modules: string[];
    plan_name: string | null;
    license_status: string | null;
    ia_kb_billing: unknown | null;
    last_heartbeat_at: string | null;
  }> {
    const row = await this.db
      .selectFrom("platform_installation_status")
      .select(["modules", "plan_name", "license_status", "ia_kb_billing", "last_heartbeat_at"])
      .where("id", "=", "singleton")
      .executeTakeFirst();

    return {
      modules: (row?.modules as unknown as string[] | null) ?? [],
      plan_name: row?.plan_name ?? null,
      license_status: row?.license_status ?? null,
      ia_kb_billing: row?.ia_kb_billing ?? null,
      last_heartbeat_at: row?.last_heartbeat_at
        ? new Date(row.last_heartbeat_at).toISOString()
        : null,
    };
  }
}
