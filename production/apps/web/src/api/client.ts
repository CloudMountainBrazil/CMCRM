import { getActiveUser } from "../auth/oidc.js";
import { generateRequestId, generateTraceparent } from "../observability/trace-propagation.js";

const API_BASE_URL = import.meta.env.VITE_API_BASE_URL as string;

/**
 * Fase 6, item 1/2/4 (doc 10 §3): todo request real ao backend leva `x-request-id`
 * (correlação com log estruturado/auditoria) + `traceparent` (correlação com trace
 * distribuído) -- aplicado nos 4 pontos de construção de header deste arquivo
 * (`request()`/`apiUpload`/`apiDownload`), nunca só num deles.
 */
function withTraceHeaders(headers: Headers): void {
  headers.set("x-request-id", generateRequestId());
  headers.set("traceparent", generateTraceparent());
}

export class ApiError extends Error {
  readonly status: number;

  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

/**
 * Achado novo desta fase (doc 10 §6): `@nestjs/swagger` também depende de
 * `emitDecoratorMetadata`/reflect-metadata para inferir tipo de propriedade de DTO — o
 * mesmo motivo pelo qual `esbuild`/`tsx` não emite `design:paramtypes` para DI (Fase 0,
 * doc 10 §6 item 1) faz `packages/contracts` gerar `content?: never`/`requestBody?: never`
 * para todo endpoint desta fase, mesmo com `@ApiProperty()` nos DTOs. Corrigir isso exigiria
 * `@ApiBody`/`@ApiOkResponse` explícitos com DTOs de resposta em cada handler — não feito
 * aqui (ganho marginal para o volume de trabalho). Fase 1 usa `fetch` cru + interfaces TS
 * manuais no frontend, mesmo padrão que `AppShellPage.tsx` já usava para `/session` na Fase
 * 0 — decisão consciente, registrada para a próxima fase decidir se vale investir.
 */
async function request<T>(path: string, init: RequestInit & { auth?: boolean } = {}): Promise<T> {
  const { auth = true, ...rest } = init;
  const headers = new Headers(rest.headers);
  withTraceHeaders(headers);
  // Achado real da Fase 4 (doc 10 §6): `PATCH /tasks/:id/complete` não tem corpo (ação sem
  // payload, como `moveOpportunityStage` tinha na Fase 3) — declarar `Content-Type:
  // application/json` sem body faz o parser do Fastify rejeitar com "Body cannot be empty
  // when content-type is set to 'application/json'", só reproduzível clicando de verdade no
  // navegador (`page.request` do e2e não passa por este `fetch`, então não pegava o bug).
  if (rest.body !== undefined) headers.set("Content-Type", "application/json");
  if (auth) {
    const user = await getActiveUser();
    if (user) headers.set("Authorization", `Bearer ${user.access_token}`);
  }
  const response = await fetch(`${API_BASE_URL}${path}`, { ...rest, headers });
  if (!response.ok) {
    const body = (await response.json().catch(() => ({}))) as { message?: string | string[] };
    const message = Array.isArray(body.message)
      ? body.message.join("; ")
      : (body.message ?? `${rest.method ?? "GET"} ${path} -> ${response.status}`);
    throw new ApiError(response.status, message);
  }
  if (response.status === 204) return undefined as T;
  return response.json() as Promise<T>;
}

export function apiGet<T>(path: string): Promise<T> {
  return request<T>(path);
}

export function apiPost<T>(path: string, body?: unknown): Promise<T> {
  return request<T>(path, {
    method: "POST",
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
}

export function apiPatch<T>(path: string, body?: unknown): Promise<T> {
  return request<T>(path, {
    method: "PATCH",
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
}

/**
 * Fase 3 do doc 14 (escopo 5): primeiro `PUT` real do frontend — a escada de alçadas de
 * aprovação é substituída por inteiro (`PUT /approval-tiers`), não faixa por faixa, porque a
 * validação de contiguidade só faz sentido olhando o conjunto.
 */
export function apiPut<T>(path: string, body?: unknown): Promise<T> {
  return request<T>(path, {
    method: "PUT",
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
}

/** Fase 7 (doc 10 §3): primeiro `DELETE` real do frontend (desconectar integração) — sem corpo, mesmo cuidado de `Content-Type` do achado da Fase 4 (`PATCH /tasks/:id/complete`). */
export function apiDelete<T>(path: string): Promise<T> {
  return request<T>(path, { method: "DELETE" });
}

/**
 * Upload multipart real (import de CSV, Fase 2, doc 10 §3) — sem `Content-Type` manual: o
 * browser define o boundary do multipart sozinho a partir do `FormData`; setar
 * `application/json` (como `request()` faz para todo o resto) quebraria o parse no
 * `@fastify/multipart` do backend.
 */
export async function apiUpload<T>(path: string, file: File): Promise<T> {
  const user = await getActiveUser();
  const headers = new Headers();
  withTraceHeaders(headers);
  if (user) headers.set("Authorization", `Bearer ${user.access_token}`);
  const form = new FormData();
  form.set("file", file);
  const response = await fetch(`${API_BASE_URL}${path}`, { method: "POST", headers, body: form });
  if (!response.ok) {
    const body = (await response.json().catch(() => ({}))) as { message?: string | string[] };
    const message = Array.isArray(body.message)
      ? body.message.join("; ")
      : (body.message ?? `POST ${path} -> ${response.status}`);
    throw new ApiError(response.status, message);
  }
  return response.json() as Promise<T>;
}

/**
 * Fase 12 (doc 12), "interface de leitura" — download real de anexo de e-mail: diferente de
 * `request()`, a resposta não é JSON (é o conteúdo binário do arquivo), e o nome do arquivo
 * real vem do header `Content-Disposition` que o backend já monta (não do path/query).
 */
export async function apiDownload(path: string): Promise<{ blob: Blob; fileName: string }> {
  const user = await getActiveUser();
  const headers = new Headers();
  withTraceHeaders(headers);
  if (user) headers.set("Authorization", `Bearer ${user.access_token}`);
  const response = await fetch(`${API_BASE_URL}${path}`, { headers });
  if (!response.ok) {
    const body = (await response.json().catch(() => ({}))) as { message?: string | string[] };
    const message = Array.isArray(body.message)
      ? body.message.join("; ")
      : (body.message ?? `GET ${path} -> ${response.status}`);
    throw new ApiError(response.status, message);
  }
  const disposition = response.headers.get("Content-Disposition") ?? "";
  const match = /filename="?([^";]+)"?/.exec(disposition);
  const fileName = match?.[1] ? decodeURIComponent(match[1]) : "anexo";
  return { blob: await response.blob(), fileName };
}

/** Sem token — só os 2 endpoints que precisam existir antes de qualquer sessão (bootstrap-status/bootstrap). */
export function apiPublicGet<T>(path: string): Promise<T> {
  return request<T>(path, { auth: false });
}

export function apiPublicPost<T>(path: string, body: unknown): Promise<T> {
  return request<T>(path, { method: "POST", body: JSON.stringify(body), auth: false });
}
