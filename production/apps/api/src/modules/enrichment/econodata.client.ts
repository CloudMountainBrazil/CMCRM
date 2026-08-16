import { Logger } from "@nestjs/common";

/**
 * Cliente real da **API v4 da Econodata** (`https://api.econodata.com.br/v4`).
 *
 * --- Por que este arquivo foi reescrito do zero ---------------------------------------------
 * A versão anterior (`account-intelligence/econodata.client.ts`, doc 12 Fase 16) foi escrita
 * contra a página de MARKETING da Econodata, porque na época não havia credencial para provar
 * nada e a documentação técnica é uma SPA. O próprio arquivo declarava isso honestamente. O
 * resultado é que ela **nunca funcionou uma única vez** — quatro erros fatais, cada um
 * suficiente sozinho para zerar a integração:
 *
 * | # | Antes | Real (verificado com HTTP 200 em 12/08/2026) |
 * |---|---|---|
 * | 1 | header `x-api-token` | `Authorization: Bearer` — o header antigo dá **401 sempre** |
 * | 2 | corpo `{cnpj}` | `{"criterios":{"cnpj":"…"}}` |
 * | 3 | nenhuma seleção de buckets | `"incluir":[…]` — **sem ele volta só o `cnpj`** |
 * | 4 | leitura em `body.decisores[]` | `body.empresa.contatosAvancados.decisores.itens[]` |
 *
 * E os campos do decisor também estavam errados: `cargos` e `emails` são **arrays**
 * (`cargo`/`email` singulares não existem) e **`telefone` não existe no decisor** — telefone é
 * da EMPRESA, vive em `contatosBasicos.telefones[]`.
 *
 * --- O que foi verificado ao vivo nesta fase (12/08/2026) ------------------------------------
 * Não é "implementado contra a documentação" desta vez. Chamadas reais, com a credencial real,
 * contra o CNPJ 47.960.950/0001-21 (Magazine Luiza):
 *   - `POST /v4/companies/search` com `Authorization: Bearer` → **200**;
 *   - buckets `cadastro`, `estrategico`, `contatosBasicos`, `contatosAvancados` → **200**, com
 *     o shape que os tipos abaixo declaram, campo por campo;
 *   - `GET /v4/companies/{cnpj}/people?papel=&pagina=&tamanho=` → **200**, `total: 4103`,
 *     `totalPaginas: 1368`, `X-Tokens-Charged: 350`;
 *   - `GET /v4/account/balance` → **200**, `{"saldoTokens": …}`;
 *   - `X-Estimate-Only: true` → **200** com `{"tokensEstimados": 14845}` e
 *     `X-Tokens-Charged: 0` (nada debitado, nenhum dado entregue);
 *   - saldo insuficiente → **402** RFC 7807 antes de entregar qualquer campo pago.
 *
 * ⚠ **`perfilNegocio` é o único bucket NÃO exercitado ao vivo**: sozinho custa 10.900 tokens e
 * o saldo da conta de teste não cobria. Está implementado contra o contrato publicado (§6 do
 * guia oficial) e **marcado como não verificado** — mesma disciplina dos adapters Anthropic/
 * Gemini na Fase 2. Não simula sucesso: se o bucket vier ausente, nenhum campo é gravado.
 *
 * --- Cota (D07) ------------------------------------------------------------------------------
 * A cobrança é **por campo/item entregue**, não por chamada, e o saldo é da conta inteira. Duas
 * consequências que este cliente expõe para o orquestrador poder respeitar um teto de verdade:
 *   1. `estimateSearch()` usa `X-Estimate-Only: true` — custo exato ANTES de gastar;
 *   2. toda resposta traz `X-Tokens-Charged`, devolvido em `tokensCharged` — consumo REAL, não
 *      a estimativa.
 * `limite` (default 5 por lista) corta as listas **antes** de cobrar, então é o controle de
 * custo mais direto: é ele, e não o número de chamadas, que define a conta.
 *
 * --- Erro ------------------------------------------------------------------------------------
 * Respostas de erro são `application/problem+json`. **Nunca** repassamos o corpo cru para cima
 * (Médio corrigido na Fase 2: corpo bruto de provedor exposto ao usuário) — o `detail` da
 * Econodata inclui, por exemplo, o identificador do cliente na conta. Traduzimos para mensagens
 * próprias, mantendo apenas o que o usuário precisa para agir.
 */

const logger = new Logger("EconodataClient");

const ECONODATA_BASE_URL = process.env.ECONODATA_BASE_URL ?? "https://api.econodata.com.br/v4";
const ECONODATA_TIMEOUT_MS = 15_000;

/** Os 5 buckets do contrato v4.1. Pedidos **sob demanda** — cada um custa (§2 Fase 4). */
export const ECONODATA_BUCKETS = [
  "cadastro",
  "estrategico",
  "perfilNegocio",
  "contatosBasicos",
  "contatosAvancados",
] as const;
export type EconodataBucket = (typeof ECONODATA_BUCKETS)[number];

/**
 * Buckets que o enriquecimento pede por padrão. `perfilNegocio` fica **fora** do default por
 * duas razões somadas: é o mais caro dos cinco por larga margem (10.900 tokens numa medição
 * real) e é o único cujo shape não foi exercitado ao vivo. Quem quiser, pede explicitamente.
 */
export const ECONODATA_DEFAULT_BUCKETS: readonly EconodataBucket[] = [
  "cadastro",
  "estrategico",
  "contatosBasicos",
  "contatosAvancados",
];

export class EconodataNotConfiguredError extends Error {}
export class EconodataUpstreamError extends Error {}
/** 402 — saldo de tokens insuficiente NA ECONODATA (distinto do teto interno da organização). */
export class EconodataInsufficientBalanceError extends Error {}
export class EconodataRateLimitError extends Error {
  constructor(
    message: string,
    readonly retryAfterSeconds: number | null,
  ) {
    super(message);
  }
}
export class EconodataNotFoundError extends Error {}

// --- Contrato de resposta (nomes exatamente como a API devolve) -------------------------------

export interface EconodataFaixa {
  de?: number | null;
  ate?: number | null;
  valor?: number | null;
  total?: number | null;
  origem?: string | null;
}

export interface EconodataPessoa {
  nome?: string | null;
  /** ⚠ ARRAY. O código antigo lia `cargo` (string) — campo que não existe. */
  cargos?: string[] | null;
  tipo?: string | null;
  /** `OPERACIONAIS` | `COORDENAÇÃO E SUPERVISÃO` | `GERÊNCIA` | `DIREÇÃO` | `C-LEVEL`. */
  nivelDecisao?: string | null;
  classificacaoMacro?: string[] | null;
  classificacaoMicro?: string[] | null;
  /** ⚠ ARRAY ou null. O código antigo lia `email` (string). */
  emails?: string[] | null;
  urlFoto?: string | null;
  redesSociais?: { rede?: string | null; url?: string | null }[] | null;
  /** Data em que a FONTE observou o dado — não a data da nossa consulta. */
  dataDado?: string | null;
  /** ⚠ NÃO existe `telefone` aqui. Telefone é da empresa (`contatosBasicos.telefones`). */
}

/** Envelope paginado de pessoas dentro de `contatosAvancados` (preview capado). */
export interface EconodataPessoasEnvelope {
  total?: number | null;
  temMais?: boolean | null;
  itens?: EconodataPessoa[] | null;
}

export interface EconodataCompany {
  cnpj?: string | null;
  cadastro?: {
    razaoSocial?: string | null;
    nomeFantasia?: string | null;
    tipoUnidade?: string | null;
    situacao?: string | null;
    uf?: string | null;
    cidade?: string | null;
    melhorNomeInferido?: string | null;
    setores?: string[] | null;
    cnaePrimario?: { codigo?: string | null; descricao?: string | null } | null;
    cnaesSecundarios?: { cnae?: string | null; descricao?: string | null }[] | null;
    endereco?: {
      logradouro?: string | null;
      bairro?: string | null;
      cidade?: string | null;
      uf?: string | null;
      cep?: string | null;
    } | null;
    naturezaJuridica?: { codigo?: string | null; nome?: string | null } | null;
    situacaoCadastral?: {
      tipo?: string | null;
      data?: string | null;
      motivo?: string | null;
      tipoEspecial?: string | null;
      dataEspecial?: string | null;
    } | null;
    regimeTributario?: { anterior?: string | null; atual?: string | null } | null;
    situacaoSimples?: {
      situacao?: string | null;
      dataOpcao?: string | null;
      dataExclusao?: string | null;
      mei?: boolean | null;
    } | null;
    enquadramentoPorte?: string | null;
    dataAbertura?: string | null;
    capitalSocial?: number | null;
    socios?:
      | {
          nome?: string | null;
          qualificacao?: string | null;
          /** Mascarado pela própria Econodata (`***.571.038-**`) por LGPD. */
          cpf?: string | null;
          cnpjSocio?: string | null;
          email?: string | null;
          dataEntrada?: string | null;
          representanteLegal?: string | null;
        }[]
      | null;
    nivelAtividade?: string | null;
  } | null;
  estrategico?: {
    headcountCnpj?: EconodataFaixa | null;
    faturamentoCnpj?: EconodataFaixa | null;
    headcountMatrizFiliais?: EconodataFaixa | null;
    faturamentoMatrizFiliais?: EconodataFaixa | null;
    tecnologias?: { categorias?: string[] | null; tecnologias?: string[] | null } | null;
  } | null;
  /** ⚠ Bucket NÃO exercitado ao vivo nesta fase (custo). Contrato do guia oficial §6. */
  perfilNegocio?: {
    porte?: string | null;
    recebimentosGoverno?: number | null;
    comercioExterior?: {
      exportacaoAnos?: number[] | null;
      importacaoAnos?: number[] | null;
    } | null;
    situacaoCrescimentoSetor?: string | null;
    raizCnpj?: string | null;
    nome?: string | null;
    ufs?: string[] | null;
  } | null;
  contatosBasicos?: {
    telefones?:
      | {
          numero?: string | null;
          tipo?: string | null;
          unidade?: string | null;
          temWhatsapp?: boolean | null;
          assertividade?: string | null;
          verificado?: boolean | null;
          prioridade?: number | null;
        }[]
      | null;
    emailReceita?: string | null;
    emailsValidadosSetores?: string[] | null;
    emailsPublicos?:
      | {
          email?: string | null;
          origem?: string | null;
          prioridade?: number | null;
          posicao?: number | null;
          similaridade?: number | null;
        }[]
      | null;
  } | null;
  contatosAvancados?: {
    decisores?: EconodataPessoasEnvelope | null;
    colaboradores?: EconodataPessoasEnvelope | null;
    websites?:
      | {
          dominio?: string | null;
          prioridade?: number | null;
          assertividade?: string | null;
          valido?: boolean | null;
          temMx?: boolean | null;
        }[]
      | null;
    redesSociais?:
      { rede?: string | null; dominio?: string | null; posicao?: number | null }[] | null;
    assertividadeTelefones?: number | null;
  } | null;
}

export interface EconodataSearchResponse {
  empresa?: EconodataCompany | null;
}

/** Página do organograma completo (`GET /companies/{cnpj}/people`). */
export interface EconodataPeoplePage {
  papel: string;
  total: number;
  pagina: number;
  tamanho: number;
  totalPaginas: number;
  itens: EconodataPessoa[];
}

/** Toda chamada devolve o consumo REAL (header `X-Tokens-Charged`), não a estimativa. */
export interface EconodataCall<T> {
  body: T;
  tokensCharged: number;
}

// --- Transporte -------------------------------------------------------------------------------

interface ProblemJson {
  title?: string;
  detail?: string;
  status?: number;
}

/**
 * Traduz o erro do provedor para uma mensagem nossa. O corpo cru **não sobe**: o `detail` do
 * 402 da Econodata carrega o identificador do cliente na conta dela
 * (`"… cliente ALVAROSAKAEGMAILCOM"`), que não tem por que aparecer para um vendedor.
 */
function throwForStatus(status: number, problem: ProblemJson, retryAfter: string | null): never {
  if (status === 401) {
    throw new EconodataNotConfiguredError(
      "credencial da Econodata recusada (401) — a chave configurada para esta organização é inválida ou foi revogada",
    );
  }
  if (status === 402) {
    throw new EconodataInsufficientBalanceError(
      "saldo de tokens insuficiente na conta Econodata para esta consulta — nada foi debitado e nenhum dado foi entregue",
    );
  }
  if (status === 404) {
    throw new EconodataNotFoundError("empresa não encontrada na base da Econodata");
  }
  if (status === 429) {
    const seconds = retryAfter ? Number(retryAfter) : null;
    throw new EconodataRateLimitError(
      "limite de requisições da Econodata atingido — tente novamente em instantes",
      Number.isFinite(seconds) ? seconds : null,
    );
  }
  if (status === 422) {
    // O 422 é nosso erro de programação (bucket/path inexistente), não do usuário. O `title`
    // da Econodata aqui é genérico e seguro; o `detail` diz qual propriedade está errada.
    /**
     * O `detail` do 422 é texto controlado pelo provedor. Ele é útil no LOG (diz qual parâmetro
     * está errado, e um 422 aqui é erro NOSSO de programação, não do usuário), mas não sobe para
     * a resposta — mesma disciplina do 402, cujo `detail` carrega o identificador do cliente na
     * conta. Ressalva levantada pela revisão de segurança da Fase 4.
     */
    if (problem.detail) {
      logger.warn(`[econodata] 422 recusou os parâmetros: ${problem.detail}`);
    }
    throw new EconodataUpstreamError(
      "a Econodata recusou os parâmetros da consulta (422) — erro de integração, não de dado do usuário",
    );
  }
  throw new EconodataUpstreamError(`a Econodata respondeu ${status} e não entregou os dados`);
}

async function request<T>(
  apiKey: string,
  path: string,
  init: { method: "GET" | "POST"; body?: unknown; estimateOnly?: boolean },
): Promise<EconodataCall<T>> {
  if (!apiKey) {
    throw new EconodataNotConfiguredError(
      "Econodata não configurada para esta organização — cadastre a chave em Administração › Integrações",
    );
  }

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), ECONODATA_TIMEOUT_MS);
  let response: Response;
  try {
    response = await fetch(`${ECONODATA_BASE_URL}${path}`, {
      method: init.method,
      headers: {
        authorization: `Bearer ${apiKey}`,
        "content-type": "application/json",
        ...(init.estimateOnly ? { "X-Estimate-Only": "true" } : {}),
      },
      ...(init.body !== undefined ? { body: JSON.stringify(init.body) } : {}),
      signal: controller.signal,
    });
  } catch (err) {
    throw new EconodataUpstreamError(
      `falha de rede ao consultar a Econodata: ${err instanceof Error ? err.message : String(err)}`,
    );
  } finally {
    clearTimeout(timeout);
  }

  const raw = await response.text();
  if (!response.ok) {
    let problem: ProblemJson = {};
    try {
      problem = JSON.parse(raw) as ProblemJson;
    } catch {
      /* corpo não-JSON: seguimos só com o status */
    }
    throwForStatus(response.status, problem, response.headers.get("retry-after"));
  }

  // `X-Tokens-Charged` é o consumo REAL desta chamada. Ausente = 0 (endpoints grátis).
  const charged = Number(response.headers.get("x-tokens-charged") ?? "0");
  return {
    body: JSON.parse(raw) as T,
    tokensCharged: Number.isFinite(charged) ? charged : 0,
  };
}

// --- API ---------------------------------------------------------------------------------------

export interface EconodataSearchParams {
  cnpjDigits: string;
  buckets: readonly EconodataBucket[];
  /**
   * Cap global de itens por lista. **Ausente = 5** no lado da Econodata, e o corte acontece
   * ANTES da cobrança — por isso este é o controle de custo mais efetivo que existe aqui.
   * `0` traz tudo e cobra tudo; o orquestrador nunca usa 0.
   */
  itemLimit?: number;
}

function searchBody(params: EconodataSearchParams) {
  return {
    criterios: { cnpj: params.cnpjDigits },
    incluir: [...params.buckets],
    ...(params.itemLimit !== undefined ? { limite: params.itemLimit } : {}),
  };
}

/**
 * Custo EXATO da consulta, sem debitar nada e sem receber dado (`X-Estimate-Only: true`,
 * verificado: `X-Tokens-Charged: 0`). É o que permite o teto do escopo 1 ser aplicado **antes**
 * do gasto, em vez de um contador que descobre o estouro depois de já ter pago.
 */
export async function estimateSearch(
  apiKey: string,
  params: EconodataSearchParams,
): Promise<number> {
  const { body } = await request<{ tokensEstimados?: number }>(apiKey, "/companies/search", {
    method: "POST",
    body: searchBody(params),
    estimateOnly: true,
  });
  const estimated = Number(body.tokensEstimados ?? 0);
  return Number.isFinite(estimated) ? estimated : 0;
}

export async function searchCompany(
  apiKey: string,
  params: EconodataSearchParams,
): Promise<EconodataCall<EconodataSearchResponse>> {
  return request<EconodataSearchResponse>(apiKey, "/companies/search", {
    method: "POST",
    body: searchBody(params),
  });
}

/**
 * Organograma **completo**, paginado — o que o escopo 1 chama de "paginação obrigatória". O
 * bucket `contatosAvancados` traz apenas um preview capado (`total` e `temMais` dizem quanto
 * ficou de fora: 4.103 decisores na medição real, contra 5 devolvidos no preview). Quem quiser
 * o conjunto inteiro passa por aqui.
 *
 * ⚠ Cobra por pessoa entregue. O chamador decide quantas páginas puxar — este cliente nunca
 * pagina sozinho até o fim.
 */
export async function fetchPeoplePage(
  apiKey: string,
  cnpjDigits: string,
  params: { role: "decisores" | "colaboradores"; page: number; pageSize: number },
): Promise<EconodataCall<EconodataPeoplePage>> {
  const query = new URLSearchParams({
    papel: params.role,
    pagina: String(params.page),
    tamanho: String(params.pageSize),
  });
  return request<EconodataPeoplePage>(
    apiKey,
    `/companies/${encodeURIComponent(cnpjDigits)}/people?${query.toString()}`,
    { method: "GET" },
  );
}

/**
 * Custo de UMA página do organograma, sem debitar (Alto A2 da revisão de segurança da Fase 4).
 *
 * Existe porque o gate de cota cobria só a busca: cada página de pessoas é cobrada por item
 * entregue (medido: 350 tokens numa página de 3) e o laço somava isso **depois** do fato. Com
 * esta função o chamador reserva antes de pedir, página a página.
 */
export async function estimatePeoplePage(
  apiKey: string,
  cnpjDigits: string,
  params: { role: "decisores" | "colaboradores"; page: number; pageSize: number },
): Promise<number> {
  const query = new URLSearchParams({
    papel: params.role,
    pagina: String(params.page),
    tamanho: String(params.pageSize),
  });
  const { body } = await request<{ tokensEstimados?: number }>(
    apiKey,
    `/companies/${encodeURIComponent(cnpjDigits)}/people?${query.toString()}`,
    { method: "GET", estimateOnly: true },
  );
  const estimated = Number(body.tokensEstimados ?? 0);
  return Number.isFinite(estimated) ? estimated : 0;
}

/** Saldo da conta na Econodata, em tokens. Endpoint grátis (`X-Tokens-Charged: 0`). */
export async function fetchBalance(apiKey: string): Promise<number> {
  const { body } = await request<{ saldoTokens?: number }>(apiKey, "/account/balance", {
    method: "GET",
  });
  const balance = Number(body.saldoTokens ?? 0);
  return Number.isFinite(balance) ? balance : 0;
}
