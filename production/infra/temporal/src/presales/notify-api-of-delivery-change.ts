import { readFileSync } from "node:fs";
import { request as httpRequest } from "node:http";
import { request as httpsRequest } from "node:https";

/**
 * F12 de `fleet-manager:docs/cdc/16-integracao-cmcrm-presales.md` — o lado do worker do canal
 * worker→API que a Fase 1 do doc 20 abriu (`autonomy-api-client.ts`, mesmo padrão: TLS confiando
 * só no certificado apontado por `CMCRM_INTERNAL_API_CERT`, segredo compartilhado no header
 * `x-cmcrm-worker-secret`).
 *
 * ## Por que este canal existe, e o que ele NÃO é
 *
 * `presales-inbound.service.ts`, dentro da API, emite o sinal de push local quando um evento ou
 * uma proposta chega do PreSales. Mas a transição de `delivery_status` (pendente → entregando →
 * entregue/falhou) acontece AQUI, no worker — um processo separado, sem acesso ao
 * `EventEmitter2` da API. Sem esta ponte, a aba PreSales nunca saberia que uma demanda acabou de
 * ser entregue: era exatamente essa transição que o polling antigo (`emTransito`) existia para
 * cobrir, e que este canal cobre agora sem polling.
 *
 * Fire-and-forget best-effort, pelo mesmo motivo do cliente de autonomia: uma falha aqui (canal
 * não configurado, API fora, TLS) NUNCA pode impedir a entrega real de acontecer — o pior caso
 * degrada para "a tela só atualiza no próximo reconnect/mount", não para "a demanda não foi
 * entregue".
 */
export function notificarApiDaMudancaDeEntrega(sinal: {
  organizationId: string;
  opportunityId: string;
  demandId: string;
  reason: "delivering" | "delivered" | "failed";
}): void {
  const baseUrl = process.env.CMCRM_INTERNAL_API_URL;
  const secret = process.env.CMCRM_WORKER_API_SECRET;
  if (!baseUrl || !secret) return;

  try {
    const payload = JSON.stringify(sinal);
    const url = new URL("/api/presales/internal/demand-updated", baseUrl);
    postJson(url, payload, secret).catch((err) => {
      console.error(
        // nosemgrep: javascript.lang.security.audit.unsafe-formatstring.unsafe-formatstring -- o primeiro argumento e um template literal JA interpolado, sem nenhum especificador de formato; o segundo argumento e separado de proposito, para o Node imprimir o erro como valor e nao concatenado na mensagem.
        `[notify-api-of-delivery-change] falha ao notificar a demanda ${sinal.demandId} (${sinal.reason}):`,
        err instanceof Error ? err.message : err,
      );
    });
  } catch (err) {
    console.error(
      // nosemgrep: javascript.lang.security.audit.unsafe-formatstring.unsafe-formatstring -- o primeiro argumento e um template literal JA interpolado, sem nenhum especificador de formato; o segundo argumento e separado de proposito, para o Node imprimir o erro como valor e nao concatenado na mensagem.
      `[notify-api-of-delivery-change] falha ao montar a notificação da demanda ${sinal.demandId}:`,
      err instanceof Error ? err.message : err,
    );
  }
}

const DEFAULT_TIMEOUT_MS = 5_000;

function postJson(url: URL, payload: string, secret: string): Promise<void> {
  const isHttps = url.protocol === "https:";
  const send = isHttps ? httpsRequest : httpRequest;
  return new Promise((resolve, reject) => {
    const req = send(
      {
        protocol: url.protocol,
        hostname: url.hostname,
        port: url.port || (isHttps ? 443 : 80),
        path: url.pathname,
        method: "POST",
        headers: {
          "content-type": "application/json",
          "content-length": Buffer.byteLength(payload),
          "x-cmcrm-worker-secret": secret,
        },
        ...(isHttps ? { ca: readInternalApiCa() } : {}),
      },
      (res) => {
        // Drena o corpo para o socket poder ser reaproveitado; o conteúdo não importa aqui —
        // o único efeito que este canal produz é o sinal já emitido do outro lado.
        res.resume();
        res.on("end", () => resolve());
      },
    );
    req.setTimeout(DEFAULT_TIMEOUT_MS, () => req.destroy(new Error("timeout")));
    req.on("error", reject);
    req.write(payload);
    req.end();
  });
}

let cachedCa: Buffer | undefined;
let caLoadFailed = false;

function readInternalApiCa(): Buffer | undefined {
  if (cachedCa || caLoadFailed) return cachedCa;
  const path = process.env.CMCRM_INTERNAL_API_CERT;
  if (!path) {
    caLoadFailed = true;
    return undefined;
  }
  try {
    cachedCa = readFileSync(path);
    return cachedCa;
  } catch {
    caLoadFailed = true;
    return undefined;
  }
}
