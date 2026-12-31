import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterEach, describe, expect, it, vi } from "vitest";

const base = vi.hoisted(() => ({ url: "" }));
vi.mock("db", () => ({ presalesBaseUrl: () => base.url }));

const { verificarPar, PortaIndisponivelError } = await import("../src/presales/port-client.js");

/** CMCRM-REV-A (B2): a porta do par tem tempo limite próprio e não segue redirecionamento. */
describe("port-client do CMPCP", () => {
  const abertos: Server[] = [];
  const subir = async (handler: Parameters<typeof createServer>[1]): Promise<string> => {
    const s = createServer(handler);
    abertos.push(s);
    await new Promise<void>((ok) => s.listen(0, "127.0.0.1", ok));
    return `http://127.0.0.1:${(s.address() as AddressInfo).port}`;
  };
  afterEach(() => {
    vi.restoreAllMocks();
    for (const s of abertos.splice(0)) {
      s.closeAllConnections();
      s.close();
    }
  });

  it("redirecionamento é falha de transporte e a X-Pair-Key não vai ao outro endereço", async () => {
    const recebidas: unknown[] = [];
    const alheio = await subir((req, res) => {
      recebidas.push(req.headers["x-pair-key"]);
      res.end("{}");
    });
    base.url = await subir((_req, res) => {
      res.writeHead(307, { location: `${alheio}/x` }).end();
    });
    await expect(verificarPar("chave-de-teste")).rejects.toBeInstanceOf(PortaIndisponivelError);
    expect(recebidas).toEqual([]);
  });

  it("porta que não responde estoura o tempo limite do próprio cliente", async () => {
    const real = AbortSignal.timeout.bind(AbortSignal);
    const pedido = vi.spyOn(AbortSignal, "timeout").mockImplementation(() => real(200));
    base.url = await subir(() => undefined);
    await expect(verificarPar("chave-de-teste")).rejects.toBeInstanceOf(PortaIndisponivelError);
    expect(pedido).toHaveBeenCalledWith(30_000);
  }, 4_000);
});
