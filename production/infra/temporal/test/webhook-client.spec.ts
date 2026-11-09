import { createHmac } from "node:crypto";
import * as http from "node:http";
import type { AddressInfo } from "node:net";
import { afterEach, describe, expect, it } from "vitest";
import { sendToResolvedIp, sendWebhook } from "../src/automations/webhook-client.js";

/**
 * U-CRMB-22 onda 3 (CMCRM-050, D-AUTOMACOES, dono 09/11/2026). As garantias de segurança da
 * ação `chamar_webhook`, cada uma provada na camada certa:
 *
 * - `sendWebhook` é o caminho de PRODUÇÃO: resolve o host (`resolvePublicHost`) e só then
 *   conecta. Testado aqui contra endereço interno/loopback/metadata — rejeita ANTES de abrir
 *   qualquer conexão (nenhum servidor precisa estar escutando).
 * - `sendToResolvedIp` é a MECÂNICA de conexão/assinatura por baixo do host-guard (mesma
 *   função que `sendWebhook` chama depois de resolver) — testada aqui contra um servidor HTTP
 *   real em loopback para provar "redirect nunca seguido" e "assinatura HMAC confere" sem
 *   precisar de um host público de teste.
 */
describe("webhook-client (U-CRMB-22 onda 3)", () => {
  const servers: http.Server[] = [];

  afterEach(async () => {
    while (servers.length > 0) {
      const server = servers.pop()!;
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });

  async function startServer(handler: http.RequestListener): Promise<{ port: number }> {
    const server = http.createServer(handler);
    servers.push(server);
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const { port } = server.address() as AddressInfo;
    return { port };
  }

  it("sendWebhook: host interno/localhost/metadata é recusado antes de qualquer conexão", async () => {
    await expect(sendWebhook("http://127.0.0.1:1/hook", "segredo", { a: 1 })).rejects.toThrow(
      /não permitido/i,
    );
    await expect(
      sendWebhook("http://169.254.169.254/latest/meta-data/", "segredo", {}),
    ).rejects.toThrow(/não permitido/i);
  });

  it("sendToResolvedIp: redirect (3xx) é devolvido como resposta final — nunca uma segunda requisição contra Location", async () => {
    let requestCount = 0;
    const { port } = await startServer((_req, res) => {
      requestCount += 1;
      // Location aponta para um endereço que não existe na rede de teste — se o cliente
      // seguisse, o teste falharia por timeout/erro de conexão, nunca silenciosamente.
      res.writeHead(302, { Location: "http://169.254.169.254/latest/meta-data/" });
      res.end();
    });

    const result = await sendToResolvedIp(
      new URL(`http://127.0.0.1:${port}/hook`),
      "127.0.0.1",
      "segredo",
      { entityType: "company" },
    );

    expect(result.statusCode).toBe(302);
    expect(requestCount).toBe(1);
  });

  it("sendToResolvedIp: corpo chega assinado HMAC-SHA256 e o servidor confere", async () => {
    const secret = "segredo-hmac-para-teste";
    const payload = { organizationId: "org-1", entityType: "company", entityId: "e-1" };

    let receivedSignatureHeader: string | null = null;
    let signatureMatches = false;
    const { port } = await startServer((req, res) => {
      const chunks: Buffer[] = [];
      req.on("data", (chunk: Buffer) => chunks.push(chunk));
      req.on("end", () => {
        const body = Buffer.concat(chunks).toString("utf8");
        receivedSignatureHeader = (req.headers["x-cmcrm-signature"] as string) ?? null;
        const expected = `sha256=${createHmac("sha256", secret).update(body, "utf8").digest("hex")}`;
        signatureMatches = receivedSignatureHeader === expected;
        res.writeHead(200, { "content-type": "application/json" });
        res.end(JSON.stringify({ ok: true }));
      });
    });

    const result = await sendToResolvedIp(
      new URL(`http://127.0.0.1:${port}/hook`),
      "127.0.0.1",
      secret,
      payload,
    );

    expect(result.statusCode).toBe(200);
    expect(receivedSignatureHeader).toMatch(/^sha256=[0-9a-f]{64}$/);
    expect(signatureMatches).toBe(true);

    // Assinatura com o segredo ERRADO não confere — prova que a comparação não é vácua.
    const wrongSignature = `sha256=${createHmac("sha256", "segredo-errado").update(JSON.stringify(payload), "utf8").digest("hex")}`;
    expect(wrongSignature).not.toBe(receivedSignatureHeader);
  });
});
