import { randomUUID } from "node:crypto";
import { createServer, type IncomingMessage, type Server } from "node:http";
import type { AddressInfo } from "node:net";

/**
 * CMPCP SUBSTITUTO, não o produto: cumpre o contrato de mensagens v1
 * (CONTRATO-R10-MENSAGENS.md) para a prova do lado do CMCRM.
 */
export interface Substituto {
  url: string;
  mensagens: Map<string, { corpo: Record<string, unknown>; recibo: string }>;
  leituras: string[];
  /** Cada POST de mensagem como chegou: chave de idempotência e corpo. */
  recebidos: { chave: string; corpo: Record<string, unknown> }[];
  pedidos: number;
  /** `cair_apos_gravar`: grava e derruba a conexão; um número: responde aquele status. */
  modo: "normal" | "cair_apos_gravar" | number;
  anuncia: boolean;
  fechar(): Promise<void>;
}

const ler = (req: IncomingMessage) =>
  new Promise<Record<string, unknown>>((resolve) => {
    let texto = "";
    req.on("data", (p) => (texto += p));
    req.on("end", () => resolve(texto ? JSON.parse(texto) : {}));
  });

export async function subirSubstituto(chave: string): Promise<Substituto> {
  const s = {
    mensagens: new Map(),
    leituras: [] as string[],
    recebidos: [] as Substituto["recebidos"],
    pedidos: 0,
    modo: "normal",
    anuncia: true,
  } as unknown as Substituto;
  const servidor: Server = createServer((req, res) => {
    void (async () => {
      const corpo = await ler(req);
      const responder = (status: number, json: unknown) => {
        res.writeHead(status, { "content-type": "application/json", connection: "close" });
        res.end(JSON.stringify(json));
      };
      if (req.headers["x-pair-key"] !== chave) return responder(401, { error: "pair_key_invalid" });
      const caminho = (req.url ?? "").replace("/api/external/crm/v1", "");
      if (caminho === "/pair/verify") {
        return responder(200, {
          installation_id: "00000000-0000-4000-8000-000000000001",
          customer_id: "c",
          environment: "test",
          product: "presales",
          queue_enabled: true,
          ...(s.anuncia ? { demand_messages_version: 1 } : {}),
        });
      }
      const leitura = /^\/demands\/[^/]+\/messages\/([^/]+)\/read$/.exec(caminho);
      if (leitura) {
        s.leituras.push(leitura[1]!);
        return responder(200, { message_id: leitura[1], read_at: corpo.read_at });
      }
      if (!/^\/demands\/[^/]+\/messages$/.test(caminho)) return responder(404, {});
      s.pedidos++;
      s.recebidos.push({ chave: String(req.headers["idempotency-key"]), corpo });
      if (typeof s.modo === "number") return responder(s.modo, { error: "message_conflict" });
      const id = String(corpo.message_id);
      if (req.headers["idempotency-key"] !== id || corpo.schema_version !== 1) {
        return responder(422, { error: "invalid_payload" });
      }
      const anterior = s.mensagens.get(id);
      if (anterior && JSON.stringify(anterior.corpo) !== JSON.stringify(corpo)) {
        return responder(409, { error: "message_conflict" });
      }
      const gravada = anterior ?? { corpo, recibo: `presales-${randomUUID()}` };
      s.mensagens.set(id, gravada);
      if (s.modo === "cair_apos_gravar") return void req.socket.destroy();
      responder(201, {
        schema_version: 1,
        message_id: id,
        receipt_id: gravada.recibo,
        received_at: new Date().toISOString(),
      });
    })();
  });
  await new Promise<void>((r) => servidor.listen(0, "127.0.0.1", r));
  s.url = `http://127.0.0.1:${(servidor.address() as AddressInfo).port}`;
  s.fechar = () => new Promise<void>((r) => servidor.close(() => r()));
  return s;
}
