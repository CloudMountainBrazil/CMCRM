import { ApiError, redirecionarSeForGateDeSessao } from "./client.js";
import { getActiveUser } from "../auth/sessao.js";
import { API_BASE_URL } from "./base-url.js";

/** Espelha `ReportProblemResponseDto` do backend — e só isto chega ao front (B4a). */
export interface ReportProblemResponseDto {
  confirmationCode: string;
}

export interface ReportProblemInput {
  description: string;
  pageUrl?: string;
  context?: Record<string, unknown>;
  /** Opcional — a descrição sozinha já é um relato válido. */
  screenshot?: File;
}

/**
 * `POST /report-problem` (B4b, consumindo `ReportProblemController` da B4a).
 *
 * `description`/`pageUrl`/`context` vão como CAMPOS do CORPO multipart, não em query string
 * (achado de segurança do backend: `description` é texto livre digitado por um humano —
 * mensagem de erro colada, às vezes com segredo dentro — e por query string ela vazaria em log
 * de acesso e de proxy ANTES da redação do backend rodar). Por isso este cliente não usa
 * `apiPost` (só JSON) nem `apiUpload` de `client.ts` (só o campo `file`, sem os demais campos):
 * é `fetch` cru + `FormData`, mesmo padrão do envio sem progresso de `sendOpportunityMessage`
 * (`opportunity-messaging.ts`).
 */
export async function reportProblem(input: ReportProblemInput): Promise<ReportProblemResponseDto> {
  const user = await getActiveUser();
  const headers = new Headers();
  if (user) headers.set("Authorization", `Bearer ${user.access_token}`);
  const form = new FormData();
  form.set("description", input.description);
  if (input.pageUrl) form.set("pageUrl", input.pageUrl);
  if (input.context) form.set("context", JSON.stringify(input.context));
  if (input.screenshot) form.set("file", input.screenshot);

  const response = await fetch(`${API_BASE_URL}/report-problem`, {
    method: "POST",
    headers,
    body: form,
  });
  if (!response.ok) {
    const body = (await response.json().catch(() => ({}))) as { message?: string | string[] };
    const message = Array.isArray(body.message)
      ? body.message.join("; ")
      : (body.message ?? `POST /report-problem -> ${response.status}`);
    redirecionarSeForGateDeSessao(response.status, body, "POST");
    throw new ApiError(response.status, message);
  }
  return response.json() as Promise<ReportProblemResponseDto>;
}
