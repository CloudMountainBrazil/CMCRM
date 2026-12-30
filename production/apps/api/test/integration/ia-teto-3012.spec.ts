import { randomUUID } from "node:crypto";
import { ConfigService } from "@nestjs/config";
import { afterAll, afterEach, describe, expect, it, vi } from "vitest";
import { gerarTextoViaGateway, type GatewayOptions } from "ai-gateway";
import * as banco from "db";
import { AiCostNoticeService } from "../../src/modules/ai-agents/ai-cost-notice.service.js";
import {
  comTeto,
  type Substituto,
} from "../../../../packages/ai-gateway/test/cmsaas-substituto.js";
import {
  closeTestDbConnections,
  createSyntheticOrg,
  deleteSyntheticOrg,
  getAppDb,
  getMigratorDb,
  tenantOf,
  type SyntheticOrg,
} from "../helpers/test-db.js";

vi.mock("db", async (original) => ({
  ...(await original<typeof import("db")>()),
  resolveCmsaasApiKey: vi.fn(async () => ({ apiKey: "chave-de-teste" })),
}));

/**
 * Teto por chamada, resposta perdida e limite em reais, contra o banco de teste.
 * O CMSaaS é SUBSTITUÍDO (só o `fetch`): a prova com o CMSaaS real está PENDENTE.
 */
const orgs: SyntheticOrg[] = [];
afterEach(() => vi.unstubAllGlobals());
afterAll(async () => {
  for (const o of orgs) await deleteSyntheticOrg(o.id);
  await closeTestDbConnections();
});

async function org(limiteUsd: number, limiteBrl?: number): Promise<SyntheticOrg> {
  const o = await createSyntheticOrg("ia-teto");
  orgs.push(o);
  await getMigratorDb()
    .updateTable("organizations")
    .set({
      ai_monthly_budget_usd: String(limiteUsd),
      ...(limiteBrl === undefined ? {} : { ai_monthly_budget_brl: String(limiteBrl) }),
    })
    .where("id", "=", o.id)
    .execute();
  return o;
}

const ok = (custo: number) => async () => {
  await new Promise((r) => setTimeout(r, 100));
  return new Response(JSON.stringify({ success: true, text: "ok", billed_cost_usd: custo }));
};
const queda = async () => {
  throw new TypeError("fetch failed");
};

function substituto(paga: () => Promise<Response>, o: Substituto = {}) {
  const f = vi.fn(paga);
  vi.stubGlobal("fetch", comTeto(f, o));
  return f;
}

function pedir(
  o: SyntheticOrg,
  contexto: { operacao?: string; tentativa?: number } = {},
  chave: string = randomUUID(),
) {
  const opts: GatewayOptions = {
    baseUrl: "https://cmsaas.substituto",
    apiKey: "chave-de-teste",
    natureza: "sincrono",
    idempotencyKey: chave,
    reservarSaldo: banco.reservadorDeSaldoDeIa(getAppDb(), o.id, contexto),
  };
  return gerarTextoViaGateway(opts, { taskType: "analise-ia", prompt: "resuma" });
}

const reservas = (o: SyntheticOrg) =>
  getMigratorDb()
    .selectFrom("ai_budget_reservations")
    .selectAll()
    .where("organization_id", "=", o.id)
    .execute();

const gasto = async (o: SyntheticOrg) =>
  Number(
    (
      await getMigratorDb()
        .selectFrom("organizations")
        .select("ai_current_month_usage_usd as u")
        .where("id", "=", o.id)
        .executeTakeFirstOrThrow()
    ).u,
  );

describe("teto por chamada", () => {
  it("seis simultâneas: a reserva é pelo teto e só passam as que cabem", async () => {
    const o = await org(1);
    // Nenhuma resposta volta antes de as seis decidirem: senão o saldo liberado deixa entrar mais.
    let abrir!: () => void;
    const porta = new Promise<void>((r) => (abrir = r));
    const prazo = setTimeout(abrir, 4000);
    let recusas = 0;
    const f = substituto(
      async () => {
        await porta;
        return ok(0.01)();
      },
      { tetoUsd: 0.4 },
    );
    const rs = await Promise.all(
      Array.from({ length: 6 }, async () => {
        const r = await pedir(o);
        if (!r.ok && ++recusas === 4) abrir();
        return r;
      }),
    );
    clearTimeout(prazo);
    expect(rs.filter((r) => r.ok)).toHaveLength(2);
    expect(f).toHaveBeenCalledTimes(2);
    expect((await reservas(o)).map((r) => Number(r.reserved_usd))).toEqual([0.4, 0.4]);
    expect(await gasto(o)).toBeCloseTo(0.02, 6);
  });

  it("CMSaaS antigo, sem a rota do teto: nada sai e a tela ouve o motivo", async () => {
    const o = await org(5);
    const f = substituto(ok(0.01), { quote: () => new Response("Not Found", { status: 404 }) });
    const r = await pedir(o);
    expect(r).toMatchObject({ ok: false, codigo: "cmsaas_sem_teto" });
    expect(f).not.toHaveBeenCalled();
    expect(await reservas(o)).toHaveLength(0);
  });
});

describe("resposta perdida", () => {
  it("cobrada: liquida uma vez pelo cobrado e a repetição automática não paga de novo", async () => {
    const o = await org(5);
    let visivel = false;
    const f = substituto(queda, {
      desfecho: () => (visivel ? { outcome: "charged", charged_usd: 0.07 } : null),
    });
    const operacao = `wf/${randomUUID()}/1`;
    expect((await pedir(o, { operacao, tentativa: 1 })).ok).toBe(false);
    expect((await reservas(o))[0]).toMatchObject({ status: "incerta" });
    visivel = true;
    const repetida = await pedir(o, { operacao, tentativa: 2 });
    expect(repetida).toMatchObject({ ok: false, codigo: "resposta_perdida" });
    expect(f).toHaveBeenCalledTimes(1);
    expect((await reservas(o))[0]).toMatchObject({ status: "liquidada", lost: true });
    expect(await gasto(o)).toBeCloseTo(0.07, 6);
  });

  it("não cobrada: libera e o ciclo não fica preso", async () => {
    const o = await org(0.5);
    substituto(queda, { desfecho: () => ({ outcome: "not_charged" }) });
    await pedir(o);
    expect((await reservas(o))[0]).toMatchObject({ status: "cancelada" });
    substituto(ok(0.01), { tetoUsd: 0.5 });
    expect((await pedir(o)).ok).toBe(true);
  });

  it("incerta no CMSaaS: o novo clique reenvia com a MESMA chave", async () => {
    const o = await org(5);
    const chaves: string[] = [];
    let cair = true;
    vi.stubGlobal(
      "fetch",
      comTeto(
        async (_u: string, init: RequestInit) => {
          chaves.push((init.headers as Record<string, string>)["Idempotency-Key"]!);
          if (cair) throw new TypeError("fetch failed");
          return ok(0.02)();
        },
        { desfecho: () => ({ outcome: "uncertain" }) },
      ),
    );
    const operacao = "ficha:x";
    await pedir(o, { operacao });
    // A consulta imediata não marca o reenvio; a conciliação sob demanda marca.
    const segunda = await pedir(o, { operacao });
    cair = false;
    const terceira = segunda.ok ? segunda : await pedir(o, { operacao });
    expect(terceira.ok).toBe(true);
    expect(new Set(chaves).size).toBe(1);
    expect(await reservas(o)).toHaveLength(1);
    expect(await gasto(o)).toBeCloseTo(0.02, 6);
  });

  it("queda no meio: reserva aberta abandonada é conciliada; a recente espera", async () => {
    const o = await org(5);
    const reservador = banco.reservadorDeSaldoDeIa(getAppDb(), o.id);
    for (const chave of ["a", "b"])
      await reservador({ taskType: "analise-ia", chave, tetoUsd: 0.3, quoteId: "q", ptax: 5 });
    const consultar = async (chave: string) =>
      chave === "a"
        ? { outcome: "charged" as const, chargedUsd: 0.11 }
        : { outcome: "not_received" as const, chargedUsd: 0 };
    const agora = await banco.conciliarReservasDeIa(getAppDb(), o.id, consultar);
    expect(agora.consultadas).toBe(0);
    const depois = new Date(Date.now() + banco.ABERTA_ABANDONADA_MS + 60_000);
    const r = await banco.conciliarReservasDeIa(getAppDb(), o.id, consultar, depois);
    expect(r).toEqual({ consultadas: 2, liquidadas: 1, liberadas: 1 });
    await banco.conciliarReservasDeIa(getAppDb(), o.id, consultar, depois);
    expect(await gasto(o)).toBeCloseTo(0.11, 6);
  });
});

describe("limite em reais", () => {
  it("conta a última PTAX com 10% de margem", async () => {
    // US$ 0,50 x 5 = R$ 2,50; com a margem, R$ 2,75.
    const apertado = await org(10, 2.6);
    const f = substituto(ok(0.01), { tetoUsd: 0.5, ptax: 5 });
    expect(await pedir(apertado)).toMatchObject({ ok: false, codigo: "limite_em_reais" });
    const folgado = await org(10, 2.8);
    expect((await pedir(folgado)).ok).toBe(true);
    expect(f).toHaveBeenCalledTimes(1);
  });

  it("sem câmbio informado, nada é gasto", async () => {
    const o = await org(10, 100);
    const f = substituto(ok(0.01), { ptax: null });
    expect(await pedir(o)).toMatchObject({ ok: false, codigo: "sem_cambio" });
    expect(f).not.toHaveBeenCalled();
  });
});

describe("aviso antes do clique", () => {
  const servico = () =>
    new AiCostNoticeService(
      getAppDb(),
      new ConfigService({ CMSAAS_BASE_URL: "https://cmsaas.substituto" }),
    );

  it("soma o pior caso da ação, sem chamar a rota paga", async () => {
    const o = await org(100);
    const f = substituto(ok(0), { tetoUsd: 0.03, ptax: 5 });
    const a = await servico().aviso(tenantOf(o), "agente:copiloto");
    expect(a).toMatchObject({ disponivel: true });
    expect(a.maximoUsd).toBeCloseTo(0.3, 6);
    expect(a.mensagem).toContain("até US$ 0,30");
    expect(a.mensagem).toContain("R$ 1,50");
    expect(f).not.toHaveBeenCalled();
  });

  it("CMSaaS antigo: a ação não é oferecida", async () => {
    const o = await org(100);
    substituto(ok(0), { quote: () => new Response("Not Found", { status: 404 }) });
    const a = await servico().aviso(tenantOf(o), "ficha");
    expect(a.disponivel).toBe(false);
    expect(a.mensagem).toMatch(/custo máximo/);
  });
});
