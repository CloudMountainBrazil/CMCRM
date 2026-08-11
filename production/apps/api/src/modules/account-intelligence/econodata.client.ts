/**
 * Econodata `POST /companies/search` — fonte real escolhida para a Fase 16 (doc 12 §3) pelo
 * proprietário do produto após comparação real com Apollo.io (pesquisa web feita ao iniciar
 * a fase, registrada no relatório): Apollo.io tem cobertura confirmadamente fraca em PMEs
 * brasileiras fora dos grandes centros; Econodata é nativa do mercado BR (~20M empresas
 * mapeadas), com plano Premium trazendo organograma/e-mails/telefones de decisores reais
 * (não só dado cadastral de CNPJ). Autenticação via header `x-api-token` (confirmado na
 * página pública `econodata.com.br/api`).
 *
 * Achado honesto desta fase: a documentação técnica completa (`econodata-tecnologia.github.io/
 * api-v4-docs`) é uma SPA que exige JavaScript — não renderizável por fetch simples, e
 * nenhuma credencial real (`ECONODATA_API_KEY`) foi provisionada nesta sessão para provar o
 * schema de resposta ponta a ponta. Os nomes de campo abaixo (`decisores[].nome/cargo/email/
 * telefone/nivelDecisao`) vêm da página de marketing pública (únicos exemplos documentados
 * publicamente sem login) — mesma disciplina já registrada para os adaptadores Anthropic/
 * Gemini (`infra/temporal/src/ai/agent-runtime.ts`) e para as integrações Google/Microsoft
 * (Fase 7): implementado contra o contrato documentado disponível, sem prova real ponta a
 * ponta nesta sessão. `ECONODATA_API_KEY` ausente falha com erro real e visível
 * (`EconodataNotConfiguredError`), nunca simula sucesso.
 */

export interface EconodataContact {
  name: string;
  role: string | null;
  decisionLevel: string | null;
  email: string | null;
  phone: string | null;
}

export interface EconodataLookupResult {
  contacts: EconodataContact[];
}

export class EconodataNotConfiguredError extends Error {}
export class EconodataUpstreamError extends Error {}

interface EconodataDecisor {
  nome?: string;
  cargo?: string;
  email?: string;
  telefone?: string;
  nivelDecisao?: string;
}

interface EconodataSearchResponse {
  decisores?: EconodataDecisor[] | null;
}

const ECONODATA_TIMEOUT_MS = 10_000;

export async function fetchContactsFromEconodata(params: {
  taxId: string | null;
  domain: string | null;
  name: string;
}): Promise<EconodataLookupResult> {
  const apiKey = process.env.ECONODATA_API_KEY;
  if (!apiKey)
    throw new EconodataNotConfiguredError(
      "Econodata indisponível (ECONODATA_API_KEY não configurada)",
    );

  const digits = params.taxId?.replace(/\D/g, "");
  if (!digits && !params.domain) {
    throw new EconodataUpstreamError(
      "empresa sem CNPJ nem domínio real para consultar a Econodata",
    );
  }

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), ECONODATA_TIMEOUT_MS);
  let response: Response;
  try {
    response = await fetch("https://api.econodata.com.br/v4/companies/search", {
      method: "POST",
      headers: { "x-api-token": apiKey, "content-type": "application/json" },
      body: JSON.stringify(digits ? { cnpj: digits } : { site: params.domain }),
      signal: controller.signal,
    });
  } catch (err) {
    throw new EconodataUpstreamError(
      `falha ao consultar Econodata: ${err instanceof Error ? err.message : String(err)}`,
    );
  } finally {
    clearTimeout(timeout);
  }

  if (!response.ok) {
    throw new EconodataUpstreamError(
      `Econodata respondeu ${response.status}: ${await response.text()}`,
    );
  }

  const body = (await response.json()) as EconodataSearchResponse;
  const decisores = body.decisores ?? [];

  return {
    contacts: decisores
      .filter((d) => d && (d.nome || d.email))
      .map((d) => ({
        name: d.nome ?? "Contato sem nome",
        role: d.cargo ?? null,
        decisionLevel: d.nivelDecisao ?? null,
        email: d.email ?? null,
        phone: d.telefone ?? null,
      })),
  };
}
