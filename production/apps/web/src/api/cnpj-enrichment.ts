import { getActiveUser } from "../auth/sessao.js";
import { ApiError, redirecionarSeForGateDeSessao } from "./client.js";
import { API_BASE_URL } from "./base-url.js";

export interface CnaeSecondaryEntryDto {
  code: string;
  description: string;
}

export interface EnrichedAddressDto {
  street: string | null;
  number: string | null;
  complement: string | null;
  neighborhood: string | null;
  city: string | null;
  state: string | null;
  zipCode: string | null;
}

/**
 * Fase 4 do doc 19 — sócio do quadro societário. `document` é a **raiz de 8 dígitos** quando
 * o sócio é pessoa jurídica (nacional ou do exterior — o formato é o mesmo, achado A04) e o
 * CPF **mascarado** quando é pessoa física.
 */
export interface CnpjPartnerDto {
  name: string;
  document: string | null;
  qualification: string | null;
  country: string | null;
  kind: "pessoa-fisica" | "pessoa-juridica-nacional" | "pessoa-juridica-exterior";
}

export interface CnpjEnrichmentDto {
  cnpj: string;
  legalName: string | null;
  tradeName: string | null;
  cnaeCode: string | null;
  cnaeDescription: string | null;
  cnaeSecondary: CnaeSecondaryEntryDto[];
  registrationStatus: string | null;
  legalNature: string | null;
  companySize: string | null;
  address: EnrichedAddressDto | null;
  /** Fase 4 do doc 19 — quadro de sócios real, base das regras de grupo econômico. */
  partners: CnpjPartnerDto[];
  branchType: "matriz" | "filial" | null;
  source: "brasilapi";
}

export interface CnpjExtractionDto {
  cnpj: string;
  enrichment: CnpjEnrichmentDto;
}

/**
 * doc 12 Fase 15 — `cnpj-enrichment` usa `fetch` direto aqui (nunca `request()`/`apiUpload()` de
 * `client.ts`), porque o backend só exige sessão A PARTIR da primeira organização existir
 * (`PostInstallAuthGuard`, mesmo padrão de `organizations/bootstrap`): o wizard de Setup roda
 * ANTES de qualquer organização/sessão existir, e `publicRequest` nunca anexa token por conta
 * própria. Quem chama DEPOIS de logado (`CreateCompanyDialog`/`ImportCompaniesDialog`) precisa
 * anexar o próprio token — revisão de segurança da Fase 2 (TAREFA X2C, achado Médio #2): o
 * enriquecimento de CNPJ autenticado não pode mais viajar sem o header, senão o backend não
 * consegue separar o orçamento anônimo do autenticado.
 */
async function publicRequest<T>(path: string, init: RequestInit): Promise<T> {
  const response = await fetch(`${API_BASE_URL}${path}`, init);
  if (!response.ok) {
    const body = (await response.json().catch(() => ({}))) as { message?: string | string[] };
    const message = Array.isArray(body.message)
      ? body.message.join("; ")
      : (body.message ?? `${init.method ?? "GET"} ${path} -> ${response.status}`);
    // Só quem mandou token tinha sessão: o assistente de instalação chama sem ela.
    if (new Headers(init.headers).has("Authorization")) {
      redirecionarSeForGateDeSessao(response.status, body, init.method ?? "GET");
    }
    throw new ApiError(response.status, message);
  }
  return response.json() as Promise<T>;
}

export async function lookupCnpj(cnpj: string): Promise<CnpjEnrichmentDto> {
  // `getActiveUser()` só para não quebrar o fluxo autenticado (Empresas do CRM) — o wizard
  // de Setup (sem sessão) segue funcionando normalmente sem token, mesmo padrão de
  // `extractCnpjFromDocument`, abaixo.
  const user = await getActiveUser();
  const headers = new Headers({ "Content-Type": "application/json" });
  if (user) headers.set("Authorization", `Bearer ${user.access_token}`);
  return publicRequest("/cnpj-enrichment/lookup", {
    method: "POST",
    headers,
    body: JSON.stringify({ cnpj }),
  });
}

/** Resposta do POST quando o backend enfileirou o OCR no Temporal (Fase 2, doc 14 §2 item 13). */
interface CnpjExtractionJobDto {
  runId: string;
  status: "processando";
}

interface CnpjExtractionStatusDto {
  runId: string;
  status: "processando" | "concluido" | "sem_resultado" | "falha";
  cnpj: string | null;
  enrichment: CnpjEnrichmentDto | null;
  errorMessage: string | null;
}

/**
 * Espaçamento e teto do polling. 2s × 45 cobre 90 segundos — folga sobre o timeout da própria
 * Activity (30s) mais os retries do Temporal. O intervalo subiu de 1s para 2s na revisão de
 * segurança da fase (Médio #3): o polling agressivo somado ao rate limit por IP derrubava o
 * próprio fluxo com 429.
 */
const OCR_POLL_INTERVAL_MS = 2_000;
const OCR_POLL_MAX_ATTEMPTS = 45;

/**
 * Fase 2 (doc 14 §2 item 13) — o OCR de imagem saiu do request HTTP e virou job do Temporal,
 * então esta função pode receber DUAS formas de resposta:
 *
 * - `{cnpj, enrichment}` — resultado pronto (PDF, sempre; e imagem no wizard de Setup, que
 *   roda sem organização e por isso continua síncrono);
 * - `{runId, status: "processando"}` — job enfileirado; aqui acompanhamos até terminar.
 *
 * A assinatura pública não muda: quem chama continua recebendo o resultado final. O que muda é
 * que a conexão HTTP não fica mais presa por até 30 segundos esperando a OpenAI.
 */
export async function extractCnpjFromDocument(file: File): Promise<CnpjExtractionDto> {
  // `getActiveUser()` só para não quebrar o fluxo autenticado (Empresas do CRM) — o wizard
  // de Setup (sem sessão) segue funcionando normalmente sem token.
  const user = await getActiveUser();
  const headers = new Headers();
  if (user) headers.set("Authorization", `Bearer ${user.access_token}`);
  const form = new FormData();
  form.set("file", file);
  const started = await publicRequest<CnpjExtractionDto | CnpjExtractionJobDto>(
    "/cnpj-enrichment/extract",
    {
      method: "POST",
      headers,
      body: form,
    },
  );

  if (!("runId" in started)) return started;

  for (let attempt = 0; attempt < OCR_POLL_MAX_ATTEMPTS; attempt += 1) {
    await new Promise((resolve) => setTimeout(resolve, OCR_POLL_INTERVAL_MS));
    const status = await publicRequest<CnpjExtractionStatusDto>(
      `/cnpj-enrichment/extract/${started.runId}`,
      { method: "GET", headers },
    );
    if (status.status === "processando") continue;
    if (status.status === "concluido" && status.cnpj && status.enrichment) {
      return { cnpj: status.cnpj, enrichment: status.enrichment };
    }
    throw new ApiError(422, status.errorMessage ?? "não foi possível extrair o CNPJ deste arquivo");
  }
  throw new ApiError(
    504,
    "a extração do CNPJ demorou mais que o esperado — tente novamente ou digite o CNPJ manualmente",
  );
}
