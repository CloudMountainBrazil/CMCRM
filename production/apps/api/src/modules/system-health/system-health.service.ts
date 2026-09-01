import { Inject, Injectable } from "@nestjs/common";
import type { Kysely } from "kysely";
import type { Database } from "db";
import { KYSELY_DB } from "../../db/db.module.js";

/**
 * F11 (01/09/2026) - historico de hardware/servicos deste processo (Saude do Sistema).
 * Mesmo programa ja implantado no Presales e no CMSaaS (fleet-manager PR #79); aqui as amostras
 * vêm de hardware_samples/hardware_samples_hourly (migration 0085), gravadas pelas Activities do
 * Temporal (infra/temporal/src/activities.ts, runHardwareSample/runHardwareRollup).
 *
 * Mesma regra de fonte que os outros dois produtos: periodo inteiro dentro dos ultimos 7 dias lê
 * a bruta; periodo mais velho lê a horaria (ja agregada pelo rollup). Reagrupamento pra
 * granularidade mais grossa que a fonte acontece em memoria aqui (nao em SQL bruto) - o volume
 * (no maximo TETO_DE_PONTOS linhas) nunca justifica a complexidade de uma agregacao no banco.
 */
export interface ServicoDeHardware {
  key: string;
  label: string;
  status: "operational" | "degraded" | "down" | "unknown";
  latency_ms?: number;
  detail?: string;
}

export interface PontoDeHardware {
  medido_em: string;
  cpu_load_percent: number | null;
  memory_used_mb: number | null;
  total_memory_mb: number | null;
  disk_used_mb: number | null;
  disk_total_mb: number | null;
  servicos: ServicoDeHardware[];
}

export type GranularidadeDeHardware = "minute" | "hour" | "day";

const RETENCAO_BRUTA_MS = 7 * 24 * 60 * 60 * 1000;
const TETO_DE_PONTOS = 1000;

const GRAVIDADE: Record<ServicoDeHardware["status"], number> = {
  down: 3,
  degraded: 2,
  unknown: 1,
  operational: 0,
};

function piorServicoPorChave(listas: ServicoDeHardware[][]): ServicoDeHardware[] {
  const porChave = new Map<string, ServicoDeHardware>();
  for (const lista of listas) {
    for (const s of lista) {
      const atual = porChave.get(s.key);
      if (!atual || GRAVIDADE[s.status] > GRAVIDADE[atual.status]) {
        porChave.set(s.key, s);
      }
    }
  }
  return [...porChave.values()];
}

function media(valores: (number | null)[]): number | null {
  const validos = valores.filter((v): v is number => v !== null && Number.isFinite(v));
  if (validos.length === 0) return null;
  return validos.reduce((a, b) => a + b, 0) / validos.length;
}

function chaveHora(d: Date): string {
  return `${d.getUTCFullYear()}-${d.getUTCMonth()}-${d.getUTCDate()}-${d.getUTCHours()}`;
}
function inicioDaHora(chave: string): Date {
  const [ano, mes, dia, hora] = chave.split("-").map(Number) as [number, number, number, number];
  return new Date(Date.UTC(ano, mes, dia, hora));
}
function chaveDia(d: Date): string {
  return `${d.getUTCFullYear()}-${d.getUTCMonth()}-${d.getUTCDate()}`;
}
function inicioDoDia(chave: string): Date {
  const [ano, mes, dia] = chave.split("-").map(Number) as [number, number, number];
  return new Date(Date.UTC(ano, mes, dia));
}

function reagrupar(
  pontos: PontoDeHardware[],
  chaveDoBucket: (d: Date) => string,
  inicioDoBucket: (chave: string) => Date,
): PontoDeHardware[] {
  const porBucket = new Map<string, PontoDeHardware[]>();
  for (const p of pontos) {
    const chave = chaveDoBucket(new Date(p.medido_em));
    const lista = porBucket.get(chave) ?? [];
    lista.push(p);
    porBucket.set(chave, lista);
  }
  return [...porBucket.entries()]
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([chave, lista]) => ({
      medido_em: inicioDoBucket(chave).toISOString(),
      cpu_load_percent: media(lista.map((p) => p.cpu_load_percent)),
      memory_used_mb: media(lista.map((p) => p.memory_used_mb)),
      total_memory_mb: media(lista.map((p) => p.total_memory_mb)),
      disk_used_mb: media(lista.map((p) => p.disk_used_mb)),
      disk_total_mb: media(lista.map((p) => p.disk_total_mb)),
      servicos: piorServicoPorChave(lista.map((p) => p.servicos)),
    }));
}

@Injectable()
export class SystemHealthService {
  constructor(@Inject(KYSELY_DB) private readonly db: Kysely<Database>) {}

  async consultarHistorico({
    from,
    to,
    granularity,
  }: {
    from: Date;
    to: Date;
    granularity: GranularidadeDeHardware;
  }): Promise<PontoDeHardware[]> {
    const cutoff = new Date(Date.now() - RETENCAO_BRUTA_MS);
    // Simplificacao deliberada, mesma dos outros dois produtos: um periodo que comeca antes do
    // corte de 7 dias le SEMPRE da tabela horaria, mesmo que a ponta final ainda esteja na janela
    // bruta - evita misturar duas resolucoes na mesma serie.
    const usaBruta = from >= cutoff;

    let pontos: PontoDeHardware[];
    if (usaBruta) {
      const linhas = await this.db
        .selectFrom("hardware_samples")
        .selectAll()
        .where("measured_at", ">=", from)
        .where("measured_at", "<=", to)
        .orderBy("measured_at", "asc")
        .limit(TETO_DE_PONTOS)
        .execute();
      pontos = linhas.map((row) => ({
        medido_em: row.measured_at.toISOString(),
        cpu_load_percent: row.cpu_load_percent,
        memory_used_mb: row.memory_used_mb,
        total_memory_mb: row.total_memory_mb,
        disk_used_mb: row.disk_used_mb,
        disk_total_mb: row.disk_total_mb,
        servicos: row.services as unknown as ServicoDeHardware[],
      }));
    } else {
      const linhas = await this.db
        .selectFrom("hardware_samples_hourly")
        .selectAll()
        .where("bucket_start", ">=", from)
        .where("bucket_start", "<=", to)
        .orderBy("bucket_start", "asc")
        .limit(TETO_DE_PONTOS)
        .execute();
      pontos = linhas.map((row) => ({
        medido_em: row.bucket_start.toISOString(),
        cpu_load_percent: row.cpu_load_percent,
        memory_used_mb: row.memory_used_mb,
        total_memory_mb: row.total_memory_mb,
        disk_used_mb: row.disk_used_mb,
        disk_total_mb: row.disk_total_mb,
        servicos: row.services_summary as unknown as ServicoDeHardware[],
      }));
    }

    if (granularity === "hour" && usaBruta) {
      pontos = reagrupar(pontos, chaveHora, inicioDaHora);
    } else if (granularity === "day") {
      pontos = reagrupar(pontos, chaveDia, inicioDoDia);
    }

    return pontos.length > TETO_DE_PONTOS ? pontos.slice(-TETO_DE_PONTOS) : pontos;
  }
}
