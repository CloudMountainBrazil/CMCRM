import { Logger } from "@nestjs/common";
import { createHash } from "node:crypto";
import { classifyPartner } from "./economic-link.js";
import type { CnpjEnrichmentResult, CnpjPartner } from "./cnpj-enrichment.types.js";

/**
 * data-proxy do CMSaaS (`POST /api/data-proxy/cnpj`) — ponto único de saída para dado
 * cadastral de CNPJ desde a obra do roadmap, Fase 2, TAREFA X2.
 *
 * Substitui `brasilapi.client.ts` (BrasilAPI direta, `brasilapi.com.br`), removido nesta
 * mesma tarefa: ordem do dono, 23/09/2026 — "o produto instalado nunca fala com fornecedor
 * externo". O CMCRM passa a falar só com o CMSaaS (`CMSAAS_BASE_URL`, Tailscale, mesma
 * credencial de instalação já usada pelo OCR de imagem deste módulo e por `ai-gateway`), e é
 * o CMSaaS quem decide, por trás, qual fornecedor real responde (`opencnpj`, `minhareceita`
 * ou `brasilapi` — ver S3A-analise.md bloco c/d da Fase 2).
 *
 * Medido ao vivo contra o proxy do dev (29/10/2026, `/tmp/obra-f2/X2-campos.md`): o shape de
 * campo mudou em relação à BrasilAPI direta (nomes diferentes, `qsa` com outro formato,
 * `capital_social` em formato BR com vírgula decimal) e ~10 campos que a BrasilAPI direta
 * sempre devolveu (CNAE secundário, motivo da situação cadastral, códigos de natureza/porte,
 * complemento de endereço, código IBGE, Simples/MEI, regime tributário) **não vêm do proxy
 * hoje** — mapeados como ausentes (`null`/`[]`), nunca inventados. Quando o proxy passar a
 * devolvê-los, basta preencher aqui; o contrato público (`CnpjEnrichmentResult`) já tem onde.
 */

export class CnpjLookupNotFoundError extends Error {}

/**
 * Estado próprio (ponto 3 da missão X2) para TUDO que não é "achei" nem "não existe": o
 * proxy respondendo `status: "unavailable"`, falha de rede/timeout para chegar ao CMSaaS, e
 * qualquer HTTP que não seja 200 (5xx do CMSaaS, 429, 401/403 de credencial). Nunca é
 * confundido com `CnpjLookupNotFoundError` — quem chama decide a mensagem, mas a CAUSA
 * (indisponibilidade transitória) nunca pode aparecer como "CNPJ não encontrado".
 */
export class CnpjLookupUnavailableError extends Error {
  /** `Retry-After` cru do CMSaaS, quando presente — só para log/diagnóstico. Sem retry automático aqui (nenhum caminho do produto tem retry hoje; ver X1). */
  readonly retryAfter: string | null;
  constructor(message: string, retryAfter: string | null = null) {
    super(message);
    this.name = "CnpjLookupUnavailableError";
    this.retryAfter = retryAfter;
  }
}

const logger = new Logger("DataProxyClient");

/** Proposta do S3A-analise.md bloco c — bem menor que o timeout de IA (as 3 chamadas reais mediram 118-595ms). */
const DATA_PROXY_CALL_TIMEOUT_MS = 8_000;

const DATASET = "cadastro";

export interface DataProxyCallContext {
  organizationId?: string | null;
}

export interface DataProxyClientDeps {
  baseUrl: string;
  apiKey: string;
}

/** CNPJ nunca aparece em claro em log — mesma hash estável da TAREFA X1. */
function hashCnpj(digits: string): string {
  return createHash("sha256").update(digits).digest("hex");
}

type DataProxyOutcome = "found" | "not_found" | "unavailable";

/**
 * Registro estruturado por chamada (TAREFA X1, mantido). `provider` agora é o que o PROXY
 * informou nesta chamada (pode ser `null` quando nem chegou a responder), e `outcome` passa a
 * usar o vocabulário do PRÓPRIO proxy — ponto 4 da missão X2.
 */
function logDataProxyCall(fields: {
  organizationId: string | null;
  cnpjDigits: string;
  outcome: DataProxyOutcome;
  provider: string | null;
  httpStatus: number | null;
  latencyMs: number;
}): void {
  logger.log({
    event: "data_proxy_call",
    organizationId: fields.organizationId,
    cnpjHash: hashCnpj(fields.cnpjDigits),
    outcome: fields.outcome,
    provider: fields.provider,
    httpStatus: fields.httpStatus,
    latencyMs: fields.latencyMs,
  });
}

interface DataProxyFieldWrapper {
  value: unknown;
  provider: string;
  fetched_at: string;
}

type DataProxyFields = Record<string, DataProxyFieldWrapper>;

interface DataProxyBody {
  success?: boolean;
  status?: "found" | "not_found" | "unavailable";
  cnpj?: string;
  dataset?: string;
  fields?: DataProxyFields;
  served_from_cache?: boolean;
  stale?: boolean;
  as_of?: string;
  reason?: string;
  code?: string;
  message?: string;
}

interface QsaEntryFromProxy {
  nome_socio?: string | null;
  cnpj_cpf_socio?: string | null;
  qualificacao_socio?: string | null;
  pais?: { codigo?: string | null; descricao?: string | null } | null;
  data_entrada_sociedade?: string | null;
  faixa_etaria?: string | null;
  nome_representante?: string | null;
  qualificacao_representante?: { codigo?: string | null; descricao?: string | null } | null;
}

interface TelefoneEntryFromProxy {
  ddd?: string | null;
  numero?: string | null;
  is_fax?: boolean;
}

function fieldValue<T>(fields: DataProxyFields, key: string): T | null {
  const wrapper = fields[key];
  if (!wrapper || wrapper.value === null || wrapper.value === undefined) return null;
  return wrapper.value as T;
}

/**
 * Provider/data real desta resposta. Medido ao vivo (X2-campos.md): numa mesma resposta,
 * TODOS os campos vêm do mesmo `provider`/`fetched_at` — propriedade do cache do proxy (uma
 * linha por `dataset`+`identifier`, S3A-analise.md bloco c), não um acaso. Lê do primeiro
 * campo presente em vez de cravar uma chave, porque nenhuma chave individual é garantida.
 */
function firstWrapper(fields: DataProxyFields): DataProxyFieldWrapper | null {
  for (const key of Object.keys(fields)) {
    const wrapper = fields[key];
    if (wrapper) return wrapper;
  }
  return null;
}

/** `capital_social` chega como STRING em formato BR (`"205.431.960.490,52"` ou `"1000,00"`) — vírgula decimal, ponto de milhar. `Number()` direto quebra nos dois formatos. */
function parseBrlNumber(raw: unknown): number | null {
  if (raw === null || raw === undefined) return null;
  if (typeof raw === "number") return Number.isFinite(raw) ? raw : null;
  if (typeof raw !== "string") return null;
  const normalizado = raw.trim().replace(/\./g, "").replace(",", ".");
  if (!normalizado) return null;
  const parsed = Number(normalizado);
  return Number.isFinite(parsed) ? parsed : null;
}

function toStringOrNull(value: unknown): string | null {
  if (value === null || value === undefined) return null;
  const text = String(value).trim();
  return text.length > 0 ? text : null;
}

/** Igual a `brasilapi.client.ts::parseBranchType` — o proxy manda `"Matriz"`/`"Filial"` capitalizado em vez do `"MATRIZ"`/`"FILIAL"` da BrasilAPI direta; a normalização por `toUpperCase()` cobre os dois sem mudar nada aqui. */
function parseBranchType(raw: string | null): "matriz" | "filial" | null {
  const normalizado = (raw ?? "").trim().toUpperCase();
  if (normalizado === "MATRIZ") return "matriz";
  if (normalizado === "FILIAL") return "filial";
  return null;
}

/** `telefones` do proxy é array de objetos (`{ddd, numero, is_fax}`), não duas strings já concatenadas como a BrasilAPI direta mandava. Concatena todas (fax incluído — a BrasilAPI direta também nunca distinguiu fax de voz nos dois campos que tinha). */
function mapPhones(telefones: TelefoneEntryFromProxy[] | null): string[] {
  return (telefones ?? [])
    .map((item) => `${item.ddd ?? ""}${item.numero ?? ""}`.trim())
    .filter((phone) => phone.length > 0);
}

/**
 * `qsa` do proxy tem shape diferente da BrasilAPI direta (ver X2-campos.md): `identificador_socio`
 * vem como RÓTULO (`"Pessoa Física"`), não o código numérico 1/2/3 que `classifyPartner` sabia
 * ler; `codigo_pais` vem como string vazia, não número. Em vez de inventar uma tradução
 * rótulo→código, passa `partnerIdentifier`/`countryCode` como `null` — `classifyPartner` já tem
 * o fallback por formato de documento para exatamente este caso ("provedor que não devolve o
 * campo", `economic-link.ts`), testado e correto sem alteração nenhuma nele.
 */
function mapPartners(qsa: QsaEntryFromProxy[] | null): CnpjPartner[] {
  return (qsa ?? []).map((socio) => {
    const document = toStringOrNull(socio.cnpj_cpf_socio);
    const qualification = toStringOrNull(socio.qualificacao_socio);
    const country = toStringOrNull(socio.pais?.descricao);
    return {
      name: toStringOrNull(socio.nome_socio) ?? "",
      document,
      qualification,
      country,
      kind: classifyPartner({
        document,
        qualification,
        country,
        countryCode: null,
        partnerIdentifier: null,
      }),
      joinedOn: toStringOrNull(socio.data_entrada_sociedade),
      ageRange: toStringOrNull(socio.faixa_etaria),
      legalRepresentativeName: toStringOrNull(socio.nome_representante),
      legalRepresentativeQualification: toStringOrNull(socio.qualificacao_representante?.descricao),
    };
  });
}

function buildResult(cnpjDigits: string, fields: DataProxyFields): CnpjEnrichmentResult {
  const logradouro = fieldValue<string>(fields, "logradouro");
  const municipio = fieldValue<string>(fields, "municipio");
  const provenance = firstWrapper(fields);

  return {
    cnpj: cnpjDigits,
    legalName: fieldValue<string>(fields, "razao_social"),
    tradeName: fieldValue<string>(fields, "nome_fantasia"),
    cnaeCode: toStringOrNull(fieldValue(fields, "cnae_principal")),
    // Ausentes na resposta do proxy hoje (X2-campos.md) — nunca inventados.
    cnaeDescription: null,
    cnaeSecondary: [],
    registrationStatus: fieldValue<string>(fields, "situacao_cadastral"),
    registrationStatusReason: null,
    registrationStatusDate: fieldValue<string>(fields, "data_situacao_cadastral"),
    legalNature: fieldValue<string>(fields, "natureza_juridica"),
    legalNatureCode: null,
    companySize: fieldValue<string>(fields, "porte_empresa"),
    companySizeCode: null,
    address:
      logradouro || municipio
        ? {
            street: logradouro,
            number: fieldValue<string>(fields, "numero"),
            complement: null,
            neighborhood: fieldValue<string>(fields, "bairro"),
            city: municipio,
            state: fieldValue<string>(fields, "uf"),
            zipCode: fieldValue<string>(fields, "cep"),
          }
        : null,
    municipalityIbgeCode: null,
    partners: mapPartners(fieldValue<QsaEntryFromProxy[]>(fields, "qsa")),
    branchType: parseBranchType(fieldValue<string>(fields, "matriz_filial")),
    shareCapital: parseBrlNumber(fieldValue(fields, "capital_social")),
    phones: mapPhones(fieldValue<TelefoneEntryFromProxy[]>(fields, "telefones")),
    email: fieldValue<string>(fields, "email")?.trim() || null,
    openedOn: fieldValue<string>(fields, "data_inicio_atividade"),
    simplesStatus: null,
    meiStatus: null,
    taxRegimeHistory: [],
    source: "brasilapi",
    provider: provenance?.provider ?? null,
    observedAt: provenance?.fetched_at ?? null,
  };
}

export async function fetchCnpjFromDataProxy(
  cnpjDigits: string,
  deps: DataProxyClientDeps,
  context: DataProxyCallContext = {},
): Promise<CnpjEnrichmentResult> {
  const startedAt = Date.now();
  let httpStatus: number | null = null;
  let outcome: DataProxyOutcome = "unavailable";
  let provider: string | null = null;

  if (!deps.apiKey) {
    logDataProxyCall({
      organizationId: context.organizationId ?? null,
      cnpjDigits,
      outcome,
      provider: null,
      httpStatus: null,
      latencyMs: Date.now() - startedAt,
    });
    throw new CnpjLookupUnavailableError(
      "o enriquecimento de CNPJ está indisponível agora (a chave de instalação do CMSaaS não está configurada) — tente novamente mais tarde",
    );
  }

  try {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), DATA_PROXY_CALL_TIMEOUT_MS);
    let response: Response;
    try {
      response = await fetch(`${deps.baseUrl}/api/data-proxy/cnpj`, {
        method: "POST",
        signal: controller.signal,
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${deps.apiKey}` },
        body: JSON.stringify({ cnpj: cnpjDigits, dataset: DATASET }),
      });
    } catch (err) {
      throw new CnpjLookupUnavailableError(
        `o enriquecimento de CNPJ está indisponível agora: não foi possível falar com o CMSaaS (${err instanceof Error ? err.message : String(err)}) — tente novamente em instantes`,
      );
    } finally {
      clearTimeout(timeout);
    }

    httpStatus = response.status;
    const retryAfter = response.headers.get("retry-after");

    if (!response.ok) {
      /** Corpo cru de terceiro não sobe para o CRM — mesma disciplina de `brasilapi.client.ts`/revisão de segurança da Fase 4. */
      logger.warn(`[data-proxy] ${response.status}: ${(await response.text()).slice(0, 500)}`);
      throw new CnpjLookupUnavailableError(
        "o enriquecimento de CNPJ está indisponível agora — tente novamente em instantes",
        retryAfter,
      );
    }

    const body = (await response.json()) as DataProxyBody;

    if (body.status === "found" && body.fields) {
      outcome = "found";
      const result = buildResult(cnpjDigits, body.fields);
      provider = result.provider;
      return result;
    }

    if (body.status === "not_found") {
      outcome = "not_found";
      throw new CnpjLookupNotFoundError("CNPJ não encontrado na base da Receita Federal");
    }

    // `status: "unavailable"` explícito do proxy, ou corpo em formato inesperado — os dois
    // caem no mesmo estado (`outcome` já nasce "unavailable"): nunca "não encontrado", nunca
    // resultado vazio silencioso.
    throw new CnpjLookupUnavailableError(
      "o enriquecimento de CNPJ está indisponível agora — tente novamente em instantes",
      retryAfter,
    );
  } finally {
    logDataProxyCall({
      organizationId: context.organizationId ?? null,
      cnpjDigits,
      outcome,
      provider,
      httpStatus,
      latencyMs: Date.now() - startedAt,
    });
  }
}
