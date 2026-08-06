import { apiGet } from "./client.js";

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

/** Fase 12 (doc 10 §3): `null` quando nenhum heartbeat rodou ainda (worker do Temporal ainda não subiu ou instalação não registrada no CMSaaS) — telas consumidoras tratam como estado vazio real, nunca fabricam dado. */
export function getPlatformOperationsStatus(): Promise<PlatformInstallationStatusDto | null> {
  return apiGet("/platform-operations/status");
}
