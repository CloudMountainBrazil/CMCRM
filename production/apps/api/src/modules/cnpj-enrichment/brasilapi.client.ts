import { Logger } from "@nestjs/common";
import { classifyPartner } from "./economic-link.js";
import type { CnpjEnrichmentResult, CnpjPartner } from "./cnpj-enrichment.types.js";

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
}

interface BrasilApiResponse {
  razao_social: string | null;
  nome_fantasia: string | null;
  cnae_fiscal: number | string | null;
  cnae_fiscal_descricao: string | null;
  cnaes_secundarios: BrasilApiCnaeSecondary[] | null;
  descricao_situacao_cadastral: string | null;
  descricao_identificador_matriz_filial: string | null;
  natureza_juridica: string | null;
  porte: string | null;
  logradouro: string | null;
  numero: string | null;
  complemento: string | null;
  bairro: string | null;
  municipio: string | null;
  uf: string | null;
  cep: string | null;
  qsa: BrasilApiPartner[] | null;
}

export class CnpjLookupNotFoundError extends Error {}
export class CnpjLookupUpstreamError extends Error {}

const logger = new Logger("BrasilApiClient");

const BRASILAPI_TIMEOUT_MS = 10_000;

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
    };
  });
}

export async function fetchCnpjFromBrasilApi(cnpjDigits: string): Promise<CnpjEnrichmentResult> {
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

  if (response.status === 404)
    throw new CnpjLookupNotFoundError("CNPJ não encontrado na base da Receita Federal");
  if (!response.ok) {
    /**
     * O corpo cru do provedor NÃO sobe (Baixo B1 da revisão de segurança da Fase 4). Esta
     * mensagem passou a ser persistida em `enrichment_runs.error_message` e renderizada na ficha
     * da empresa desde a Fase 4 — repassar resposta de terceiro para dentro do CRM é a mesma
     * classe de achado que a Fase 2 corrigiu no provedor de IA. Fica no log, onde é útil.
     */
    logger.warn(`[brasilapi] ${response.status}: ${(await response.text()).slice(0, 500)}`);
    throw new CnpjLookupUpstreamError(
      `a BrasilAPI respondeu ${response.status} e não entregou os dados da Receita Federal`,
    );
  }

  const body = (await response.json()) as BrasilApiResponse;

  return {
    cnpj: cnpjDigits,
    legalName: body.razao_social,
    tradeName: body.nome_fantasia,
    cnaeCode:
      body.cnae_fiscal !== null && body.cnae_fiscal !== undefined ? String(body.cnae_fiscal) : null,
    cnaeDescription: body.cnae_fiscal_descricao,
    cnaeSecondary: (body.cnaes_secundarios ?? []).map((item) => ({
      code: String(item.codigo),
      description: item.descricao,
    })),
    registrationStatus: body.descricao_situacao_cadastral,
    legalNature: body.natureza_juridica,
    companySize: body.porte,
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
    partners: mapPartners(body.qsa),
    branchType: parseBranchType(body.descricao_identificador_matriz_filial),
    source: "brasilapi",
  };
}
