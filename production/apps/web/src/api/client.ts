import { getActiveUser } from "../auth/oidc.js";

const API_BASE_URL = import.meta.env.VITE_API_BASE_URL as string;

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
  headers.set("Content-Type", "application/json");
  if (auth) {
    const user = await getActiveUser();
    if (user) headers.set("Authorization", `Bearer ${user.access_token}`);
  }
  const response = await fetch(`${API_BASE_URL}${path}`, { ...rest, headers });
  if (!response.ok) {
    const body = (await response.json().catch(() => ({}))) as { message?: string | string[] };
    const message = Array.isArray(body.message) ? body.message.join("; ") : (body.message ?? `${rest.method ?? "GET"} ${path} -> ${response.status}`);
    throw new ApiError(response.status, message);
  }
  if (response.status === 204) return undefined as T;
  return response.json() as Promise<T>;
}

export function apiGet<T>(path: string): Promise<T> {
  return request<T>(path);
}

export function apiPost<T>(path: string, body?: unknown): Promise<T> {
  return request<T>(path, { method: "POST", body: body !== undefined ? JSON.stringify(body) : undefined });
}

export function apiPatch<T>(path: string, body?: unknown): Promise<T> {
  return request<T>(path, { method: "PATCH", body: body !== undefined ? JSON.stringify(body) : undefined });
}

/** Sem token — só os 2 endpoints que precisam existir antes de qualquer sessão (bootstrap-status/bootstrap). */
export function apiPublicGet<T>(path: string): Promise<T> {
  return request<T>(path, { auth: false });
}

export function apiPublicPost<T>(path: string, body: unknown): Promise<T> {
  return request<T>(path, { method: "POST", body: JSON.stringify(body), auth: false });
}
