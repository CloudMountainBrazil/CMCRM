import { afterAll, describe, expect, it, vi } from "vitest";
import type { AiUsageGroupBy } from "../../src/modules/billing/cmsaas-usage.client.js";

/** Execuções locais de mentira: sistema, agente, sem pessoa e sem provedor. */
const EXECUCOES = [
  ["sistema:transcricao", "u1", "manual", "openai"],
  ["copiloto", "u1", "evento", "openai"],
  ["qualidade-crm", null, "agenda", null],
  ["qualidade-crm", "u2", null, "anthropic"],
].map(([agent_key, created_by_user_id, trigger_type, provider]) => ({
  agent_key,
  created_by_user_id,
  trigger_type,
  provider,
}));

function consulta(tabela: string) {
  let coluna = "";
  let soSistema = false;
  const q = {
    select: () => q,
    where: (filtro: unknown) => {
      const no = (filtro as { toOperationNode?: () => unknown }).toOperationNode?.();
      soSistema ||= JSON.stringify(no ?? "").includes("agent_key like");
      return q;
    },
    groupBy: (c: string) => {
      coluna = c;
      return q;
    },
    executeTakeFirstOrThrow: async () => ({ total: EXECUCOES.length }),
    execute: async () => {
      if (tabela === "users") return [{ id: "u1", name: "Maria" }];
      const grupos = new Map<unknown, Record<string, unknown>>();
      for (const e of EXECUCOES) {
        if (soSistema && !e.agent_key!.startsWith("sistema:")) continue;
        const valor = e[coluna as keyof typeof e];
        const g = grupos.get(valor) ?? {
          [coluna]: valor,
          runs: 0,
          inputTokens: 0,
          outputTokens: 0,
        };
        g.runs = (g.runs as number) + 1;
        g.inputTokens = (g.inputTokens as number) + 100;
        g.outputTokens = (g.outputTokens as number) + 10;
        grupos.set(valor, g);
      }
      return [...grupos.values()];
    },
  };
  return q;
}

vi.mock("db", () => ({
  resolveCmsaasApiKey: async () => ({ apiKey: "chave-de-teste" }),
  withTenant: async (_db: unknown, _ctx: unknown, fn: (trx: unknown) => unknown) =>
    fn({ selectFrom: consulta }),
}));
vi.mock("../../src/modules/platform-operations/platform-operations.service.js", () => ({
  PlatformOperationsService: class {},
}));

const { AiUsageService } = await import("../../src/modules/billing/ai-usage.service.js");

/** As chaves que o CMSaaS devolve em cada recorte; cada linha custa e conta o mesmo. */
const CHAVES: Record<string, (string | null)[]> = {
  actor: ["Maria", "u1", "Desconhecido", null],
  agent: ["copiloto", "qualidade-crm", "analise-ia", null],
  task: ["sistema:transcricao", "copiloto", "analise-ia", null],
  trigger: ["manual", "evento", "agenda", null],
  provider: ["openai", "anthropic", "google", null],
  day: ["2026-12-01", "2026-12-02", "2026-12-03", "2026-12-04"],
};

vi.stubGlobal("fetch", async (url: string) => {
  const chaves = CHAVES[new URL(url).searchParams.get("group_by")!]!;
  return {
    ok: true,
    status: 200,
    json: async () => ({
      success: true,
      cycle_start: "2026-12-01",
      cycle_end: "2027-01-01",
      total_billed_cost_usd: 0.04,
      total_calls: 4,
      rows: chaves.map((key) => ({
        key,
        calls: 1,
        input_tokens: 100,
        output_tokens: 10,
        billed_cost_usd: 0.01,
      })),
    }),
  };
});
afterAll(() => vi.unstubAllGlobals());

// `satisfies Record`: um recorte novo sem entrada aqui não passa no typecheck.
const RECORTES = Object.keys({
  user: 1,
  agent: 1,
  task: 1,
  trigger: 1,
  provider: 1,
} satisfies Record<AiUsageGroupBy, 1>) as AiUsageGroupBy[];

describe("consumo de IA: todo recorte fecha com o total", () => {
  const servico = new AiUsageService(
    {} as never,
    { getIaKbBillingSnapshot: async () => ({ ia_kb_billing: null }) } as never,
    { get: () => "https://cmsaas.teste" } as never,
  );

  it.each(RECORTES)("%s", async (recorte) => {
    const dto = await servico.getUsage({} as never, recorte);
    const soma = (campo: "billedCostUsd" | "billedCalls" | "localRuns" | "localInputTokens") =>
      dto.rows.reduce((total, linha) => total + (linha[campo] ?? 0), 0);

    expect(soma("billedCostUsd")).toBeCloseTo(dto.totalBilledCostUsd!, 6);
    expect(soma("billedCalls")).toBe(dto.totalBilledCalls);
    expect(soma("localRuns")).toBe(dto.totalLocalRuns);
    expect(soma("localInputTokens")).toBe(EXECUCOES.length * 100);
    // A série por dia é acumulada: o último ponto é o total do cartão.
    expect(dto.billedTrend!.sparkline.at(-1)).toBeCloseTo(dto.totalBilledCostUsd!, 6);
    expect(new Set(dto.rows.map((linha) => linha.key)).size).toBe(dto.rows.length);
  });
});
