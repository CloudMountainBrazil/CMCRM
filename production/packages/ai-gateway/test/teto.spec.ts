import { afterEach, describe, expect, it, vi } from "vitest";
import { gerarTextoViaGateway, RecusaDeSaldoError, type GatewayOptions } from "../src/gateway.js";
import { comTeto, type Substituto } from "./cmsaas-substituto.js";

/** O caminho do teto no gateway. CMSaaS SUBSTITUÍDO (só o `fetch`). */
const passos: string[] = [];
const reservarSaldo: GatewayOptions["reservarSaldo"] = async (p) => {
  passos.push(`reserva:${p.tetoUsd}:${p.quoteId}`);
  return {
    liquidar: async (c, perdida) => void passos.push(`liquida:${c}:${perdida ?? false}`),
    cancelar: async () => void passos.push("cancela"),
    marcarIncerta: async () => void passos.push("incerta"),
  };
};
const opts: GatewayOptions = {
  reservarSaldo,
  baseUrl: "https://cmsaas.substituto",
  apiKey: "k",
  natureza: "sincrono",
};
const pedido = { taskType: "analise-ia", prompt: "olá" };
const ok = () => new Response(JSON.stringify({ success: true, text: "a", billed_cost_usd: 0.01 }));

function montar(paga: () => Response | Promise<Response>, o: Substituto = {}) {
  passos.length = 0;
  const f = vi.fn(async (_url: string, _init: RequestInit) => paga());
  vi.stubGlobal("fetch", comTeto(f, o));
  return f;
}
afterEach(() => vi.unstubAllGlobals());

describe("teto antes da chamada", () => {
  it("reserva pelo teto, envia a chave e o teto, liquida pelo cobrado", async () => {
    const f = montar(ok, { tetoUsd: 0.002 });
    expect((await gerarTextoViaGateway(opts, pedido)).ok).toBe(true);
    const cabecalhos = f.mock.calls[0]![1].headers as Record<string, string>;
    expect(cabecalhos["Ai-Quote-Id"]).toBe("aiq_1");
    expect(cabecalhos["Idempotency-Key"]).toBeTruthy();
    expect(passos).toEqual(["reserva:0.002:aiq_1", "liquida:0.01:false"]);
  });

  it("sem teto disponível não gasta e diz por quê", async () => {
    const f = montar(ok, {
      quote: () =>
        new Response(
          JSON.stringify({
            available: false,
            reason: "model_without_price",
            message: "Sem preço.",
          }),
        ),
    });
    const r = await gerarTextoViaGateway(opts, pedido);
    expect(r).toMatchObject({ ok: false, codigo: "model_without_price" });
    expect(!r.ok && r.motivo).toContain("Sem preço.");
    await expect(
      gerarTextoViaGateway({ ...opts, natureza: "assincrono" }, pedido),
    ).rejects.toBeInstanceOf(RecusaDeSaldoError);
    expect(f).not.toHaveBeenCalled();
  });

  it("teto vencido: cancela, pede outro e chama uma vez mais", async () => {
    let n = 0;
    const f = montar(() =>
      ++n === 1
        ? new Response(JSON.stringify({ success: false, code: "quote_expired" }), { status: 409 })
        : ok(),
    );
    expect((await gerarTextoViaGateway(opts, pedido)).ok).toBe(true);
    expect(f).toHaveBeenCalledTimes(2);
    expect(passos).toEqual([
      "reserva:0.5:aiq_1",
      "cancela",
      "reserva:0.5:aiq_2",
      "liquida:0.01:false",
    ]);
  });

  it("PDF não tem teto e não sai; entrada acima do máximo também não", async () => {
    const f = montar(ok);
    const pdf = await gerarTextoViaGateway(opts, {
      ...pedido,
      files: [{ mimeType: "application/pdf", base64Data: "JVBERg==" }],
    });
    expect(pdf).toMatchObject({ ok: false, codigo: "arquivo_sem_teto" });
    const grande = await gerarTextoViaGateway(opts, {
      ...pedido,
      prompt: "x".repeat(400 * 1024),
    });
    expect(grande).toMatchObject({ ok: false, codigo: "entrada_grande" });
    expect(f).not.toHaveBeenCalled();
    expect(passos).toEqual([]);
  });

  it("queda após o envio: consulta pela chave e liquida o que foi cobrado", async () => {
    montar(
      () => {
        throw new TypeError("fetch failed");
      },
      { desfecho: () => ({ outcome: "charged", charged_usd: 0.004 }) },
    );
    expect((await gerarTextoViaGateway(opts, pedido)).ok).toBe(false);
    expect(passos).toEqual(["reserva:0.5:aiq_1", "incerta", "liquida:0.004:true"]);
  });
});
