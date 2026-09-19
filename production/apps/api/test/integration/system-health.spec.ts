import { randomUUID } from "node:crypto";
import { afterAll, describe, expect, it } from "vitest";
import {
  SystemHealthService,
  type ServicoDeHardware,
} from "../../src/modules/system-health/system-health.service.js";
import { closeTestDbConnections, getAppDb, getMigratorDb } from "../helpers/test-db.js";

/**
 * Módulo `system-health` (245 linhas, 3 arquivos) sem nenhuma cobertura até esta suíte — ordem
 * do dono de 19/09/2026. `hardware_samples`/`hardware_samples_hourly` (migration 0085) são
 * globais da INSTALAÇÃO, sem `organization_id` e sem RLS (mesma decisão de
 * `platform_installation_status`) — não existe "outra organização" para provar isolamento
 * aqui; o que existe para provar é a regra de fonte (bruta vs horária, decidida só pelo `from`)
 * e o reagrupamento em memória (`reagrupar`/`piorServicoPorChave`, ambos privados — só
 * exercitáveis através de `consultarHistorico`, o único método público do serviço).
 *
 * `getAppDb()` (o mesmo pool de `cmcrm_app` que a API real usa) é passado direto ao construtor,
 * sem DI do Nest — mesmo padrão de `documents-path-traversal.spec.ts` para um serviço com uma
 * única dependência. Cada caso usa uma janela de tempo disjunta das outras, para nunca
 * depender de ordem de execução nem vazar dado de um teste para o outro.
 */
describe("system-health: histórico real de hardware, fonte por período e reagrupamento (serviço direto)", () => {
  const service = new SystemHealthService(getAppDb());
  const idsBrutos: string[] = [];
  const idsHorarios: string[] = [];

  afterAll(async () => {
    const db = getMigratorDb();
    if (idsBrutos.length > 0) {
      await db.deleteFrom("hardware_samples").where("id", "in", idsBrutos).execute();
    }
    if (idsHorarios.length > 0) {
      await db.deleteFrom("hardware_samples_hourly").where("id", "in", idsHorarios).execute();
    }
    await closeTestDbConnections();
  });

  function servico(key: string, status: ServicoDeHardware["status"]): ServicoDeHardware {
    return { key, label: key, status };
  }

  async function inserirBruto(measuredAt: Date, cpu: number, servicos: ServicoDeHardware[]) {
    const id = randomUUID();
    await getMigratorDb()
      .insertInto("hardware_samples")
      .values({
        id,
        measured_at: measuredAt.toISOString(),
        cpu_load_percent: cpu,
        memory_used_mb: Math.round(cpu * 10),
        total_memory_mb: 1000,
        disk_used_mb: 5000,
        disk_total_mb: 20000,
        services: JSON.stringify(servicos),
      })
      .execute();
    idsBrutos.push(id);
    return id;
  }

  async function inserirHorario(bucketStart: Date, cpu: number, servicos: ServicoDeHardware[]) {
    const id = randomUUID();
    await getMigratorDb()
      .insertInto("hardware_samples_hourly")
      .values({
        id,
        bucket_start: bucketStart.toISOString(),
        cpu_load_percent: cpu,
        memory_used_mb: Math.round(cpu * 10),
        total_memory_mb: 1000,
        disk_used_mb: 5000,
        disk_total_mb: 20000,
        services_summary: JSON.stringify(servicos),
        sample_count: 60,
      })
      .execute();
    idsHorarios.push(id);
    return id;
  }

  it("caminho feliz: janela recente (bruta) por minuto, sem reagrupamento — pontos como gravados", async () => {
    const agora = Date.now();
    const t1 = new Date(agora - 3 * 60_000);
    const t2 = new Date(agora - 2 * 60_000);
    await inserirBruto(t1, 10, [servico("db", "operational")]);
    await inserirBruto(t2, 20, [servico("db", "operational")]);

    const pontos = await service.consultarHistorico({
      from: new Date(agora - 4 * 60_000),
      to: new Date(agora - 1 * 60_000),
      granularity: "minute",
    });

    expect(pontos).toHaveLength(2);
    expect(pontos[0].medido_em).toBe(t1.toISOString());
    expect(pontos[0].cpu_load_percent).toBe(10);
    expect(pontos[1].medido_em).toBe(t2.toISOString());
    expect(pontos[1].cpu_load_percent).toBe(20);
  });

  it("borda vazia: janela sem nenhuma amostra retorna lista vazia, sem lançar", async () => {
    const agora = Date.now();
    const pontos = await service.consultarHistorico({
      from: new Date(agora - 45 * 60_000),
      to: new Date(agora - 35 * 60_000),
      granularity: "minute",
    });
    expect(pontos).toEqual([]);
  });

  it("regra de fonte: from antes do corte de 7 dias lê SEMPRE da horária, mesmo com to dentro da janela bruta (borda)", async () => {
    const agora = Date.now();
    const oitoDiasAtras = new Date(agora - 8 * 24 * 60 * 60 * 1000);

    // amostra bruta bem recente — se a rota lesse da bruta por engano, ela apareceria aqui.
    await inserirBruto(new Date(agora - 10_000), 99, [servico("db", "down")]);
    // amostra horária dentro do período pedido — é a ÚNICA que deveria voltar.
    await inserirHorario(oitoDiasAtras, 42, [servico("db", "operational")]);

    const pontos = await service.consultarHistorico({
      from: oitoDiasAtras,
      to: new Date(agora),
      granularity: "minute",
    });

    expect(pontos).toHaveLength(1);
    expect(pontos[0].medido_em).toBe(oitoDiasAtras.toISOString());
    expect(pontos[0].cpu_load_percent).toBe(42);
  });

  it("reagrupamento por hora dentro da janela bruta: média dos números, PIOR status por serviço", async () => {
    const agora = Date.now();
    const baseDia = new Date(agora - 6 * 24 * 60 * 60 * 1000);
    const inicioDaHora = new Date(
      Date.UTC(
        baseDia.getUTCFullYear(),
        baseDia.getUTCMonth(),
        baseDia.getUTCDate(),
        baseDia.getUTCHours(),
      ),
    );
    const t1 = new Date(inicioDaHora.getTime() + 5 * 60_000);
    const t2 = new Date(inicioDaHora.getTime() + 25 * 60_000);
    const t3 = new Date(inicioDaHora.getTime() + 45 * 60_000);
    await inserirBruto(t1, 10, [servico("db", "operational")]);
    await inserirBruto(t2, 20, [servico("db", "degraded")]);
    await inserirBruto(t3, 30, [servico("db", "operational")]);

    const pontos = await service.consultarHistorico({
      from: inicioDaHora,
      to: new Date(inicioDaHora.getTime() + 59 * 60_000),
      granularity: "hour",
    });

    expect(pontos).toHaveLength(1);
    expect(pontos[0].medido_em).toBe(inicioDaHora.toISOString());
    expect(pontos[0].cpu_load_percent).toBeCloseTo(20, 5); // média de 10, 20, 30
    // "degraded" é pior que "operational" — o pior status de cada chave sobrevive ao reagrupamento.
    expect(pontos[0].servicos).toEqual([{ key: "db", label: "db", status: "degraded" }]);
  });

  it("reagrupamento por dia usa dados da horária: média dos números, PIOR status por serviço", async () => {
    const agora = Date.now();
    const baseDia = new Date(agora - 20 * 24 * 60 * 60 * 1000);
    const inicioDoDia = new Date(
      Date.UTC(baseDia.getUTCFullYear(), baseDia.getUTCMonth(), baseDia.getUTCDate()),
    );
    const hora1 = new Date(inicioDoDia.getTime() + 2 * 60 * 60_000);
    const hora2 = new Date(inicioDoDia.getTime() + 14 * 60 * 60_000);
    await inserirHorario(hora1, 40, [servico("clamav", "down")]);
    await inserirHorario(hora2, 60, [servico("clamav", "operational")]);

    const pontos = await service.consultarHistorico({
      from: inicioDoDia,
      to: new Date(inicioDoDia.getTime() + 23 * 60 * 60_000 + 59 * 60_000),
      granularity: "day",
    });

    expect(pontos).toHaveLength(1);
    expect(pontos[0].medido_em).toBe(inicioDoDia.toISOString());
    expect(pontos[0].cpu_load_percent).toBeCloseTo(50, 5); // média de 40, 60
    expect(pontos[0].servicos).toEqual([{ key: "clamav", label: "clamav", status: "down" }]);
  });
});
