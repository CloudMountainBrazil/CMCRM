import { readFileSync } from "node:fs";
import { request as httpRequest } from "node:http";
import { request as httpsRequest } from "node:https";

/**
 * F5 (mensageria interna Comercial↔PreSales) — o lado do worker do MESMO canal worker→API que
 * `presales/notify-api-of-delivery-change.ts` já abriu (Fase 12 do doc 16): TLS confiando só no
 * certificado apontado por `CMCRM_INTERNAL_API_CERT`, segredo compartilhado no header
 * `x-cmcrm-worker-secret`. Terceira cópia deste pequeno cliente HTTP no worker (a segunda é
 * `ai/autonomy-api-client.ts`) — mesma disciplina de "um cliente por concern", não um pacote
 * compartilhado (motivo documentado no cabeçalho do primeiro).
 *
 * ## Por que este canal existe
 *
 * `messageAttachmentScanWorkflow` roda no processo worker do Temporal — sem acesso ao
 * `EventEmitter2` da API, que é quem alimenta o SSE (`OpportunityMessagingService.
 * streamOpportunity`). Achado real da validação ponta a ponta desta fase: sem esta ponte, o
 * anexo terminava o scan em milissegundos e o banco já tinha `status=limpo`, mas a tela ficava
 * presa em "verificando…" para sempre, até um reload manual — exatamente o mesmo ponto cego que
 * a Fase 12 do doc 16 já tinha resolvido para a transição de `delivery_status`, aqui
 * reaparecendo porque o scan de anexo é um workflow novo.
 *
 * Fire-and-forget best-effort: uma falha aqui (canal não configurado, API fora, TLS) nunca pode
 * impedir o scan de concluir e persistir — o pior caso degrada para "a tela só atualiza no
 * próximo reconnect/mount", não para "o anexo não foi escaneado".
 */
export function notificarApiDeAnexoEscaneado(sinal: {
  organizationId: string;
  opportunityId: string;
  attachmentId: string;
}): void {
  const baseUrl = process.env.CMCRM_INTERNAL_API_URL;
  const secret = process.env.CMCRM_WORKER_API_SECRET;
  if (!baseUrl || !secret) return;

  try {
    const payload = JSON.stringify(sinal);
    const url = new URL("/api/opportunity-messaging/internal/attachment-scanned", baseUrl);
    postJson(url, payload, secret).catch((err) => {
      console.error(
        // nosemgrep: javascript.lang.security.audit.unsafe-formatstring.unsafe-formatstring -- o primeiro argumento e um template literal JA interpolado, sem nenhum especificador de formato; o segundo argumento e separado de proposito, para o Node imprimir o erro como valor e nao concatenado na mensagem.
        `[notify-api-of-message-event] falha ao notificar o anexo ${sinal.attachmentId}:`,
        err instanceof Error ? err.message : err,
      );
    });
  } catch (err) {
    console.error(
      // nosemgrep: javascript.lang.security.audit.unsafe-formatstring.unsafe-formatstring -- o primeiro argumento e um template literal JA interpolado, sem nenhum especificador de formato; o segundo argumento e separado de proposito, para o Node imprimir o erro como valor e nao concatenado na mensagem.
      `[notify-api-of-message-event] falha ao montar a notificação do anexo ${sinal.attachmentId}:`,
      err instanceof Error ? err.message : err,
    );
  }
}

/** A entrega ou a leitura mudou: a tela aberta relê. Best-effort, sem conteúdo. */
export function notificarApiDaMensagem(sinal: {
  organizationId: string;
  opportunityId: string;
}): void {
  const baseUrl = process.env.CMCRM_INTERNAL_API_URL;
  const secret = process.env.CMCRM_WORKER_API_SECRET;
  if (!baseUrl || !secret) return;
  try {
    const url = new URL("/api/opportunity-messaging/internal/delivery-changed", baseUrl);
    postJson(url, JSON.stringify(sinal), secret).catch(() => {
      console.error("[notify-api-of-message-event] aviso de entrega não chegou à API");
    });
  } catch {
    console.error("[notify-api-of-message-event] aviso de entrega não montado");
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
