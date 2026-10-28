import { Logger } from "@nestjs/common";
import { createHash } from "node:crypto";
import { classifyPartner } from "./economic-link.js";
import type {
  CnpjEnrichmentResult,
  CnpjPartner,
  CnpjSimplesStatus,
  CnpjTaxRegimeYear,
} from "./cnpj-enrichment.types.js";

/**
 * BrasilAPI `GET /api/cnpj/v1/{cnpj}` — fonte real escolhida para a Fase 15 (doc 12 §3,
 * comparação registrada na migration 0022): gratuita, sem chave, sem CAPTCHA, agrega o
 * mesmo dado público da Receita Federal (CNAE principal+secundários, situação cadastral,
 * natureza jurídica, porte, endereço). `fetch` puro — mesma decisão já usada por
 * `openai-whisper.ts`/`briefing.ts` (doc 10 §6 item 1 espírito: nenhuma SDK nova para uma
 * chamada HTTP simples).
 *
 * Fase 4 do doc 19: a mesma resposta já trazia o **quadro de sócios** (`qsa`) e o
 * **identificador de matriz/filial**, e nenhum dos dois era lido. São eles que sustentam as
 * regras de grupo econômico — ver `economic-link.ts`.
 *
 * Ordem do dono, 23/09/2026: "me apresente tudo que o BrasilAPI entrega, configura tudo que o
 * CMCRM pode aproveitar" — até aqui o cliente extraía 16 dos 45+ campos de primeiro nível que a
 * Receita publica nesta mesma resposta (o `qsa` já vinha completo por sócio, mas só 3 dos 9
 * campos por sócio eram lidos). Este arquivo passa a extrair o CNPJ inteiro; quem decide o que
 * disso vira campo efetivo é `enrichment-fields.ts::fieldsFromBrasilApi`, não aqui.
 */

interface BrasilApiCnaeSecondary {
  codigo: number | string;
  descricao: string;
}

interface BrasilApiPartner {
  nome_socio: string | null;
  cnpj_cpf_do_socio: string | null;
  qualificacao_socio: string | null;
  pais: string | null;
  codigo_pais: number | null;
  identificador_de_socio: number | null;
  data_entrada_sociedade: string | null;
  faixa_etaria: string | null;
  nome_representante_legal: string | null;
  qualificacao_representante_legal: string | null;
}

interface BrasilApiTaxRegimeYear {
  ano: number;
  forma_de_tributacao: string | null;
}

/** A Receita mistura número e texto para o mesmo campo conforme o endpoint — nunca `boolean`/objeto. */
type NumericOrString = number | string | null;

interface BrasilApiResponse {
  razao_social: string | null;
  nome_fantasia: string | null;
  cnae_fiscal: NumericOrString;
  cnae_fiscal_descricao: string | null;
  cnaes_secundarios: BrasilApiCnaeSecondary[] | null;
  descricao_situacao_cadastral: string | null;
  situacao_cadastral: NumericOrString;
  data_situacao_cadastral: string | null;
  motivo_situacao_cadastral: NumericOrString;
  descricao_motivo_situacao_cadastral: string | null;
  descricao_identificador_matriz_filial: string | null;
  identificador_matriz_filial: NumericOrString;
  natureza_juridica: string | null;
  codigo_natureza_juridica: NumericOrString;
  porte: string | null;
  codigo_porte: NumericOrString;
  logradouro: string | null;
  numero: string | null;
  complemento: string | null;
  bairro: string | null;
  municipio: string | null;
  uf: string | null;
  cep: string | null;
  codigo_municipio_ibge: NumericOrString;
  capital_social: NumericOrString;
  ddd_telefone_1: string | null;
  ddd_telefone_2: string | null;
  email: string | null;
  data_inicio_atividade: string | null;
  opcao_pelo_simples: boolean | null;
  data_opcao_pelo_simples: string | null;
  data_exclusao_do_simples: string | null;
  opcao_pelo_mei: boolean | null;
  data_opcao_pelo_mei: string | null;
  data_exclusao_do_mei: string | null;
  regime_tributario: BrasilApiTaxRegimeYear[] | null;
  qsa: BrasilApiPartner[] | null;
}

export class CnpjLookupNotFoundError extends Error {}
export class CnpjLookupUpstreamError extends Error {}

const logger = new Logger("BrasilApiClient");

const BRASILAPI_TIMEOUT_MS = 10_000;

/**
 * Contexto opcional da chamada — só para o registro estruturado (obra do roadmap, Fase 1,
 * TAREFA X1: medir o volume real para dimensionar o proxy de enriquecimento do CMSaaS).
 * Nunca influencia a consulta em si; `organizationId` fica `null` nos caminhos que legitimamente
 * não têm tenant ainda (preview público do wizard de Setup, por exemplo).
 */
export interface BrasilApiCallContext {
  organizationId?: string | null;
}

/** CNPJ nunca aparece em claro em log — hash estável, permite contar CNPJs distintos sem reidentificar nenhum. */
function hashCnpj(digits: string): string {
  return createHash("sha256").update(digits).digest("hex");
}

type BrasilApiCallOutcome = "sucesso" | "nao_encontrado" | "limite_excedido" | "erro";

/**
 * Registro estruturado por chamada ao fornecedor (TAREFA X1). Só observa o que já aconteceu —
 * nunca decide retry nem altera o resultado devolvido a quem chamou `fetchCnpjFromBrasilApi`.
 */
function logBrasilApiCall(fields: {
  organizationId: string | null;
  cnpjDigits: string;
  outcome: BrasilApiCallOutcome;
  httpStatus: number | null;
  latencyMs: number;
}): void {
  logger.log({
    event: "brasilapi_call",
    provider: "brasilapi",
    organizationId: fields.organizationId,
    cnpjHash: hashCnpj(fields.cnpjDigits),
    outcome: fields.outcome,
    httpStatus: fields.httpStatus,
    latencyMs: fields.latencyMs,
  });
}

/**
 * Achado real desta fase: o WAF (Fastly) da BrasilAPI devolve 403 Forbidden para o
 * User-Agent default do `fetch` do Node (undici) — confirmado reproduzindo com/sem header
 * a partir do próprio host de produção; `curl` (UA próprio) passa normalmente. Um
 * User-Agent identificável resolve, sem precisar de nenhuma chave/token (a API segue sem
 * autenticação).
 */
const USER_AGENT = "CMCRM/1.0 (+cnpj-enrichment; doc12 Fase 15)";

/**
 * A Receita publica `MATRIZ`/`FILIAL` em texto. Fica normalizado aqui, porque é da forma
 * normalizada que a tela e as regras dependem — e porque um valor inesperado deve virar
 * `null` (dado que não se conhece) em vez de um terceiro estado silencioso.
 */
function parseBranchType(raw: string | null): "matriz" | "filial" | null {
  const normalizado = (raw ?? "").trim().toUpperCase();
  if (normalizado === "MATRIZ") return "matriz";
  if (normalizado === "FILIAL") return "filial";
  return null;
}

function mapPartners(qsa: BrasilApiPartner[] | null): CnpjPartner[] {
  return (qsa ?? []).map((socio) => {
    const document = socio.cnpj_cpf_do_socio?.trim() ?? null;
    const qualification = socio.qualificacao_socio?.trim() ?? null;
    const country = socio.pais?.trim() ? socio.pais.trim() : null;
    return {
      name: socio.nome_socio?.trim() ?? "",
      document,
      qualification,
      country,
      kind: classifyPartner({
        document,
        qualification,
        country,
        countryCode: socio.codigo_pais ?? null,
        partnerIdentifier: socio.identificador_de_socio ?? null,
      }),
      joinedOn: socio.data_entrada_sociedade ?? null,
      ageRange: socio.faixa_etaria?.trim() || null,
      // A Receita devolve string vazia (não null) quando não há representante — só o menor/
      // incapaz tem um; normalizado aqui para não gravar `""` como se fosse dado.
      legalRepresentativeName: socio.nome_representante_legal?.trim() || null,
      legalRepresentativeQualification: socio.qualificacao_representante_legal?.trim() || null,
    };
  });
}

function toStringOrNull(value: NumericOrString | undefined): string | null {
  return value === null || value === undefined ? null : String(value);
}

/** `ddd_telefone_1`/`_2` chegam vazios (`""`) quando a Receita não tem o dado, nunca `null`. */
function mapPhones(response: BrasilApiResponse): string[] {
  return [response.ddd_telefone_1, response.ddd_telefone_2].filter((phone): phone is string =>
    Boolean(phone?.trim()),
  );
}

function mapSimplesOrMei(
  optIn: boolean | null,
  optInDate: string | null,
  exclusionDate: string | null,
): CnpjSimplesStatus | null {
  if (optIn === null && !optInDate && !exclusionDate) return null;
  return { optIn, optInDate: optInDate ?? null, exclusionDate: exclusionDate ?? null };
}

function mapTaxRegimeHistory(regime: BrasilApiTaxRegimeYear[] | null): CnpjTaxRegimeYear[] {
  return (regime ?? [])
    .filter((entry) => entry?.ano)
    .map((entry) => ({ year: entry.ano, taxationMethod: entry.forma_de_tributacao ?? null }));
}

export async function fetchCnpjFromBrasilApi(
  cnpjDigits: string,
  context: BrasilApiCallContext = {},
): Promise<CnpjEnrichmentResult> {
  const startedAt = Date.now();
  let httpStatus: number | null = null;
  let outcome: BrasilApiCallOutcome = "erro";
  try {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), BRASILAPI_TIMEOUT_MS);
    let response: Response;
    try {
      response = await fetch(`https://brasilapi.com.br/api/cnpj/v1/${cnpjDigits}`, {
        signal: controller.signal,
        headers: { "User-Agent": USER_AGENT },
      });
    } catch (err) {
      throw new CnpjLookupUpstreamError(
        `falha ao consultar BrasilAPI: ${err instanceof Error ? err.message : String(err)}`,
      );
    } finally {
      clearTimeout(timeout);
    }

    httpStatus = response.status;

    if (response.status === 404) {
      outcome = "nao_encontrado";
      throw new CnpjLookupNotFoundError("CNPJ não encontrado na base da Receita Federal");
    }
    if (!response.ok) {
      /**
       * O corpo cru do provedor NÃO sobe (Baixo B1 da revisão de segurança da Fase 4). Esta
       * mensagem passou a ser persistida em `enrichment_runs.error_message` e renderizada na ficha
       * da empresa desde a Fase 4 — repassar resposta de terceiro para dentro do CRM é a mesma
       * classe de achado que a Fase 2 corrigiu no provedor de IA. Fica no log, onde é útil.
       */
      logger.warn(`[brasilapi] ${response.status}: ${(await response.text()).slice(0, 500)}`);
      outcome = response.status === 429 ? "limite_excedido" : "erro";
      throw new CnpjLookupUpstreamError(
        `a BrasilAPI respondeu ${response.status} e não entregou os dados da Receita Federal`,
      );
    }

    const body = (await response.json()) as BrasilApiResponse;
    outcome = "sucesso";

    return {
      cnpj: cnpjDigits,
      legalName: body.razao_social,
      tradeName: body.nome_fantasia,
      cnaeCode:
        body.cnae_fiscal !== null && body.cnae_fiscal !== undefined
          ? String(body.cnae_fiscal)
          : null,
      cnaeDescription: body.cnae_fiscal_descricao,
      cnaeSecondary: (body.cnaes_secundarios ?? []).map((item) => ({
        code: String(item.codigo),
        description: item.descricao,
      })),
      registrationStatus: body.descricao_situacao_cadastral,
      registrationStatusReason: body.descricao_motivo_situacao_cadastral,
      registrationStatusDate: body.data_situacao_cadastral,
      legalNature: body.natureza_juridica,
      legalNatureCode: toStringOrNull(body.codigo_natureza_juridica),
      companySize: body.porte,
      companySizeCode: toStringOrNull(body.codigo_porte),
      address:
        body.logradouro || body.municipio
          ? {
              street: body.logradouro,
              number: body.numero,
              complement: body.complemento,
              neighborhood: body.bairro,
              city: body.municipio,
              state: body.uf,
              zipCode: body.cep,
            }
          : null,
      municipalityIbgeCode: toStringOrNull(body.codigo_municipio_ibge),
      partners: mapPartners(body.qsa),
      branchType: parseBranchType(body.descricao_identificador_matriz_filial),
      shareCapital:
        body.capital_social === null || body.capital_social === undefined
          ? null
          : Number(body.capital_social),
      phones: mapPhones(body),
      email: body.email?.trim() || null,
      openedOn: body.data_inicio_atividade,
      simplesStatus: mapSimplesOrMei(
        body.opcao_pelo_simples,
        body.data_opcao_pelo_simples,
        body.data_exclusao_do_simples,
      ),
      meiStatus: mapSimplesOrMei(
        body.opcao_pelo_mei,
        body.data_opcao_pelo_mei,
        body.data_exclusao_do_mei,
      ),
      taxRegimeHistory: mapTaxRegimeHistory(body.regime_tributario),
      source: "brasilapi",
    };
  } finally {
    logBrasilApiCall({
      organizationId: context.organizationId ?? null,
      cnpjDigits,
      outcome,
      httpStatus,
      latencyMs: Date.now() - startedAt,
    });
  }
}
