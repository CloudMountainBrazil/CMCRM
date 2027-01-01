/**
 * Transporte do relato de problema ao CMSaaS (B4a, PEÇA 2) — contrato exato obtido da sessão
 * que mantém o CMSaaS (medido no código dela, não inferido).
 *
 * **Duas chamadas, o ANEXO vai primeiro.** `POST /api/diagnostics/v1/attachments` devolve um
 * `reference`; só então `POST /api/diagnostics/v1/bug-reports` leva esse `reference` em
 * `screenshot_reference`. Nunca o inverso — o relato não tem como apontar para um anexo que
 * ainda não existe do lado do CMSaaS.
 *
 * **Autenticação das duas chamadas**, idêntica: `Authorization: Bearer <chave da instalação>`,
 * `X-Diagnostics-Timestamp: <epoch em ms>`, `X-Signature: <hex do HMAC-SHA256 usando a PRÓPRIA
 * CHAVE como segredo>`. O material assinado muda por chamada (comentado em cada função) — é
 * isto que amarra a assinatura ao corpo exato que sai, não só à chave.
 *
 * **Mesmo padrão de Result do resto do módulo `billing`** (`cmsaas-usage.client.ts`):
 * `try/catch` explícito, nunca lança para quem chama, mensagem real e em português (quem lê é
 * o usuário que reportou o problema, não um log).
 */

import { createHash, createHmac } from "node:crypto";

/** Allowlist real do CMSaaS para anexo de relato — MIME **e** magic bytes têm de concordar. */
const SCREENSHOT_MIME_TYPES = ["image/png", "image/jpeg", "image/webp"] as const;
type ScreenshotMimeType = (typeof SCREENSHOT_MIME_TYPES)[number];

/**
 * Magic bytes dos três formatos aceitos. Deliberadamente local a este arquivo, e não uma
 * extensão de `documents/storage/mime.ts` (que nem detecta webp hoje): aquele detector serve o
 * upload GERAL do CRM, com a allowlist DELE; esta é a allowlist ESPECÍFICA e mais estrita que o
 * CMSaaS exige para anexo de diagnóstico, e as duas evoluem por razões diferentes.
 */
function detectScreenshotMimeType(data: Buffer): ScreenshotMimeType | null {
  if (
    data.length >= 8 &&
    data.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))
  )
    return "image/png";
  if (data.length >= 3 && data[0] === 0xff && data[1] === 0xd8 && data[2] === 0xff)
    return "image/jpeg";
  if (
    data.length >= 12 &&
    data.subarray(0, 4).toString("ascii") === "RIFF" &&
    data.subarray(8, 12).toString("ascii") === "WEBP"
  )
    return "image/webp";
  return null;
}

export interface ScreenshotAttachment {
  fileName: string;
  declaredMimeType: string;
  data: Buffer;
}

export interface CmsaasBugReportPayload {
  /** Já redigida (PEÇA 1) — este cliente não redige nada, só transporta. */
  description: string;
  /** Contexto estruturado (navegador, URL, etc.), já redigido. Opcional. */
  context?: Record<string, unknown>;
  attachment?: ScreenshotAttachment;
}

export type CmsaasBugReportResult =
  { ok: true; confirmationCode: string } | { ok: false; httpStatus: number; message: string };

interface CmsaasClientOpts {
  baseUrl: string;
  apiKey: string;
  timeoutMs?: number;
}

const DEFAULT_TIMEOUT_MS = 15_000;

function assinar(apiKey: string, material: string): string {
  return createHmac("sha256", apiKey).update(material).digest("hex");
}

function headersDiagnostics(
  apiKey: string,
  timestamp: number,
  signature: string,
): Record<string, string> {
  return {
    Authorization: `Bearer ${apiKey}`,
    "X-Diagnostics-Timestamp": String(timestamp),
    "X-Signature": signature,
  };
}

/** Traduz as respostas de erro documentadas do CMSaaS numa mensagem legível, sem repassar a chave. */
function mensagemDeErro(status: number, corpo: unknown): string {
  const doServidor =
    corpo !== null &&
    typeof corpo === "object" &&
    typeof (corpo as { message?: unknown }).message === "string"
      ? (corpo as { message: string }).message
      : null;
  const code =
    corpo !== null && typeof corpo === "object" ? (corpo as { code?: unknown }).code : undefined;

  if (status === 401) {
    if (doServidor === "Request timestamp outside the allowed window.")
      return "O CMSaaS recusou o relato: o relógio desta instalação está fora da janela aceita de assinatura.";
    const detalhe = doServidor ? `: ${doServidor}` : "";
    return `O CMSaaS recusou a autenticação desta instalação ao enviar o relato (401${detalhe}).`;
  }
  if (status === 403 && code === "installation_suspended")
    return "Esta instalação está suspensa no CMSaaS e não pode enviar relatos de problema.";
  return doServidor ?? `O CMSaaS respondeu HTTP ${status} ao enviar o relato de problema.`;
}

/**
 * `POST /api/diagnostics/v1/attachments` — multipart, campo do arquivo `file`. Material
 * assinado: `${timestamp}.${sha256 hex do arquivo}` (o próprio conteúdo, não o corpo multipart
 * inteiro — o multipart tem fronteira/boundary gerada pelo cliente HTTP, que não é reproduzível
 * do lado do servidor para conferir assinatura).
 *
 * Recusa ANTES de qualquer chamada de rede se o mimetype declarado OU o detectado por magic
 * bytes não estiver na allowlist, ou se os dois discordarem — o mesmo cuidado de
 * `shared/multipart-upload.ts`, aplicado à allowlist mais estrita deste transporte.
 */
async function enviarAnexo(
  opts: CmsaasClientOpts,
  attachment: ScreenshotAttachment,
): Promise<{ ok: true; reference: string } | { ok: false; httpStatus: number; message: string }> {
  const detectado = detectScreenshotMimeType(attachment.data);
  if (
    !detectado ||
    !SCREENSHOT_MIME_TYPES.includes(attachment.declaredMimeType as ScreenshotMimeType)
  ) {
    return {
      ok: false,
      httpStatus: 400,
      message: `anexo do relato precisa ser PNG, JPEG ou WebP (recebido: ${attachment.declaredMimeType || "desconhecido"})`,
    };
  }
  if (detectado !== attachment.declaredMimeType) {
    return {
      ok: false,
      httpStatus: 400,
      message: `o conteúdo do anexo não corresponde ao tipo declarado (${attachment.declaredMimeType})`,
    };
  }

  const timestamp = Date.now();
  const hashDoArquivo = createHash("sha256").update(attachment.data).digest("hex");
  const signature = assinar(opts.apiKey, `${timestamp}.${hashDoArquivo}`);

  const form = new FormData();
  // O nome do arquivo de quem relata fica na instalação; a imagem vai como está.
  form.set(
    "file",
    new Blob([attachment.data], { type: detectado }),
    `anexo.${detectado.split("/")[1]}`,
  );

  try {
    const response = await fetch(`${opts.baseUrl}/api/diagnostics/v1/attachments`, {
      method: "POST",
      headers: headersDiagnostics(opts.apiKey, timestamp, signature),
      body: form,
      signal: AbortSignal.timeout(opts.timeoutMs ?? DEFAULT_TIMEOUT_MS),
    });
    const corpo = await response.json().catch(() => null);
    if (!response.ok || (corpo as { success?: boolean })?.success !== true) {
      return {
        ok: false,
        httpStatus: response.status,
        message: mensagemDeErro(response.status, corpo),
      };
    }
    return { ok: true, reference: (corpo as { reference: string }).reference };
  } catch (error) {
    const causa = error instanceof Error ? error.message : String(error);
    return {
      ok: false,
      httpStatus: 0,
      message: `Não foi possível enviar o anexo do relato ao CMSaaS (${causa}).`,
    };
  }
}

/**
 * `POST /api/diagnostics/v1/bug-reports` — JSON. Material assinado: `${timestamp}.${corpo}`,
 * onde `corpo` é a STRING JSON exata que sai no `body` da requisição (não um recálculo a
 * partir do objeto — o servidor confere byte a byte o que recebeu).
 */
async function enviarRelato(
  opts: CmsaasClientOpts,
  payload: CmsaasBugReportPayload,
  screenshotReference: string | undefined,
): Promise<CmsaasBugReportResult> {
  const timestamp = Date.now();
  // Nomes do `CreateBugReportSchema` do CMSaaS (`server/routes/bugReports.ts`). Ele recusa `null`
  // nos campos opcionais: o que não existe fica de fora.
  const relato = payload.description.trim() || "Relato de problema sem descrição";
  const corpo = JSON.stringify({
    title: relato.split("\n")[0]!.slice(0, 200),
    what_happened: relato,
    ...(payload.context ? { diagnostic_context: payload.context } : {}),
    ...(screenshotReference ? { screenshot_reference: screenshotReference } : {}),
  });
  const signature = assinar(opts.apiKey, `${timestamp}.${corpo}`);

  try {
    const response = await fetch(`${opts.baseUrl}/api/diagnostics/v1/bug-reports`, {
      method: "POST",
      headers: {
        ...headersDiagnostics(opts.apiKey, timestamp, signature),
        "content-type": "application/json",
      },
      body: corpo,
      signal: AbortSignal.timeout(opts.timeoutMs ?? DEFAULT_TIMEOUT_MS),
    });
    const resposta = await response.json().catch(() => null);
    if (!response.ok || (resposta as { success?: boolean })?.success !== true) {
      return {
        ok: false,
        httpStatus: response.status,
        message: mensagemDeErro(response.status, resposta),
      };
    }
    return {
      ok: true,
      confirmationCode: (resposta as { confirmation_code: string }).confirmation_code,
    };
  } catch (error) {
    const causa = error instanceof Error ? error.message : String(error);
    return {
      ok: false,
      httpStatus: 0,
      message: `Não foi possível enviar o relato de problema ao CMSaaS (${causa}).`,
    };
  }
}

/**
 * Orquestra as duas chamadas na ordem certa. Se houver anexo e ele falhar (allowlist, rede ou
 * recusa do CMSaaS), o relato inteiro é abortado — enviar o relato sem a imagem que o usuário
 * anexou de propósito seria uma degradação silenciosa, e "tente de novo" é mais honesto do que
 * um relato capenga.
 */
export async function sendCmsaasBugReport(
  opts: CmsaasClientOpts,
  payload: CmsaasBugReportPayload,
): Promise<CmsaasBugReportResult> {
  let screenshotReference: string | undefined;
  if (payload.attachment) {
    const anexo = await enviarAnexo(opts, payload.attachment);
    if (!anexo.ok) return anexo;
    screenshotReference = anexo.reference;
  }
  return enviarRelato(opts, payload, screenshotReference);
}
