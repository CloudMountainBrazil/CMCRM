import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("../src/platform/logs-collector.js", () => ({
  coletarLogsRecentes: async () => ({ logs: [], ate: new Date(), graves: 0 }),
}));
vi.mock("../src/platform/vulnerability-scan.js", () => ({
  rodarScanDeVulnerabilidade: async () => null,
}));
vi.mock("../src/platform/services-check.js", () => ({
  coletarStatusDosServicos: async () => undefined,
}));
vi.mock("../src/platform/system-info.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../src/platform/system-info.js")>()),
  coletarConfigSnapshot: async () => undefined,
}));

import { montarPayloadDoHeartbeat } from "../src/platform/heartbeat-payload.js";

/**
 * B-F4-004 (QA F4, 11/11/2026): o CMSaaS lê `heartbeat_interval_s` NO TOPO do corpo (inteiro em
 * segundos, 60–86400); o CMCRM só mandava aninhado em `system_info`. Os dois lugares precisam
 * carregar o MESMO valor, vindo da mesma função.
 */
const dbSemEstado = {
  selectFrom: () => ({
    select: () => ({ where: () => ({ executeTakeFirst: async () => undefined }) }),
  }),
} as never;

describe("heartbeat: heartbeat_interval_s no topo do corpo (B-F4-004)", () => {
  const original = process.env.CMSAAS_HEARTBEAT_INTERVAL_SECONDS;
  afterEach(() => {
    if (original === undefined) delete process.env.CMSAAS_HEARTBEAT_INTERVAL_SECONDS;
    else process.env.CMSAAS_HEARTBEAT_INTERVAL_SECONDS = original;
  });

  it("manda 1800 no topo por padrão, igual ao aninhado", async () => {
    delete process.env.CMSAAS_HEARTBEAT_INTERVAL_SECONDS;
    const { body } = await montarPayloadDoHeartbeat(dbSemEstado);
    expect(body.heartbeat_interval_s).toBe(1800);
    expect(Number.isInteger(body.heartbeat_interval_s)).toBe(true);
    expect(body.system_info?.heartbeat_interval_s).toBe(1800);
  });

  it("acompanha CMSAAS_HEARTBEAT_INTERVAL_SECONDS nos dois lugares", async () => {
    process.env.CMSAAS_HEARTBEAT_INTERVAL_SECONDS = "120";
    const { body } = await montarPayloadDoHeartbeat(dbSemEstado);
    expect(body.heartbeat_interval_s).toBe(120);
    expect(body.system_info?.heartbeat_interval_s).toBe(120);
  });
});
