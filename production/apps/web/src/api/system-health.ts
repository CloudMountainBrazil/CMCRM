import { apiGet } from "./client.js";

// F11 (01/09/2026) - historico de hardware/servicos deste processo (Saude do Sistema). Mesmo
// programa ja implantado no Presales e no CMSaaS (fleet-manager PR #79).
export interface ServicoDeHardwareDto {
  key: string;
  label: string;
  status: "operational" | "degraded" | "down" | "unknown";
  latency_ms?: number;
  detail?: string;
}

export interface PontoDeHardwareDto {
  medido_em: string;
  cpu_load_percent: number | null;
  memory_used_mb: number | null;
  total_memory_mb: number | null;
  disk_used_mb: number | null;
  disk_total_mb: number | null;
  servicos: ServicoDeHardwareDto[];
}

export type GranularidadeDeHardware = "minute" | "hour" | "day";

export interface HistoricoDeHardwareDto {
  granularity: GranularidadeDeHardware;
  pontos: PontoDeHardwareDto[];
}

/**
 * Sem parametros, atalho pras ultimas 12h por minuto (os 4 cartoes da tela). Com
 * from/to/granularity (ISO 8601 / minute|hour|day), o popup de historico.
 */
export function getHardwareHistory(params?: {
  from?: Date;
  to?: Date;
  granularity?: GranularidadeDeHardware;
}): Promise<HistoricoDeHardwareDto> {
  const query = new URLSearchParams();
  if (params?.from) query.set("from", params.from.toISOString());
  if (params?.to) query.set("to", params.to.toISOString());
  if (params?.granularity) query.set("granularity", params.granularity);
  const qs = query.toString();
  const path = qs ? `/system-health/hardware?${qs}` : "/system-health/hardware";
  return apiGet(path);
}
