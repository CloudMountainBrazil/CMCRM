import { presalesBaseUrl } from "db";

/**
 * F2 de `fleet-manager:docs/cdc/16-integracao-cmcrm-presales.md` — o cliente da porta que a F1
 * abriu no PreSales (`docs/cdc/16-contratos/presales-inbound.v1.yaml`).
 *
 * ## Por que ele vive no worker, e não em `apps/api`
 *
 * Todo tráfego para o outro produto sai do Temporal: a entrega é em segundo plano com retentativa
 * (D10), e o upload de cada documento é uma chamada própria. Ter um segundo caminho de saída na
 * API criaria duas políticas de erro para a mesma porta — e a API já tem tudo o que precisa no
 * banco, escrito por estas activities.
 *
 * ## A distinção que organiza o tratamento de erro
 *
 * `RespostaDaPorta` separa **falha de negócio** (o outro lado respondeu, e respondeu não) de
 * **falha de transporte** (não houve resposta). A primeira não deve ser retentada: uma ficha
 * incompleta (422) continuará incompleta na décima tentativa, e insistir só enche o log. A
 * segunda deve, e quem retenta é o Temporal — não um laço escrito aqui.
 *
 * TLS: o certificado do PreSales é emitido pela CA interna, que o worker já carrega em
 * `NODE_EXTRA_CA_CERTS` (medido em 27/08/2026 do host do CMCRM). Nenhuma exceção de verificação é
 * feita aqui, e não deve ser: desligar a verificação para "funcionar" transformaria a chave do par
 * numa credencial entregue a quem responder no endereço.
 */

export const CAMINHO_DA_PORTA = "/api/external/crm/v1";

export class PortaIndisponivelError extends Error {
  constructor(mensagem: string) {
    super(mensagem);
    this.name = "PortaIndisponivelError";
  }
}

export interface RespostaDaPorta<T> {
  status: number;
  corpo: T | null;
  /** Corpo cru quando não é JSON — o suficiente para o erro dizer o que voltou, sem inventar. */
  bruto: string;
}

function baseDaPorta(): string {
  const base = presalesBaseUrl();
  if (!base) {
    throw new PortaIndisponivelError(
      "o endereço do PreSales não está configurado (PRESALES_BASE_URL) — a chave do par chega sozinha pela licença, o endereço não",
    );
  }
  return `${base}${CAMINHO_DA_PORTA}`;
}

async function chamar<T>(
  pairKey: string,
  metodo: string,
  caminho: string,
  opcoes: { corpo?: unknown; idempotencyKey?: string; binario?: Uint8Array } = {},
): Promise<RespostaDaPorta<T>> {
  const cabecalhos: Record<string, string> = { "X-Pair-Key": pairKey };
  if (opcoes.idempotencyKey) cabecalhos["Idempotency-Key"] = opcoes.idempotencyKey;
  // `string | Uint8Array`, e não `BodyInit`: os tipos DOM não entram no `lib` deste pacote (só
  // `types: ["node"]`), e é o `fetch` do Node que atende os dois.
  let body: string | Uint8Array | undefined;
  if (opcoes.binario) {
    cabecalhos["Content-Type"] = "application/octet-stream";
    body = opcoes.binario;
  } else if (opcoes.corpo !== undefined) {
    cabecalhos["Content-Type"] = "application/json";
    body = typeof opcoes.corpo === "string" ? opcoes.corpo : JSON.stringify(opcoes.corpo);
  }

  let resposta: Response;
  try {
    resposta = await fetch(`${baseDaPorta()}${caminho}`, { method: metodo, headers: cabecalhos, body: body as never });
  } catch (erro) {
    // Falha de transporte vira exceção de propósito: é o que o retry do Temporal existe para
    // tratar, e engoli-la aqui faria uma queda de rede virar "entrega falhou" definitivo.
    throw new PortaIndisponivelError(
      `não foi possível falar com o PreSales: ${erro instanceof Error ? erro.message : String(erro)}`,
    );
  }
  const bruto = await resposta.text();
  let corpo: T | null = null;
  try {
    corpo = bruto ? (JSON.parse(bruto) as T) : null;
  } catch {
    corpo = null;
  }
  return { status: resposta.status, corpo, bruto: bruto.slice(0, 500) };
}

export interface PairVerifyResposta {
  installation_id: string;
  customer_id: string;
  environment: string;
  product: string;
  queue_enabled?: boolean;
}

export interface DemandState {
  demand_ref: string;
  status: string;
  assigned_to?: string | null;
  assigned_at?: string | null;
  due_at?: string | null;
  presales_project_id?: string | null;
  returned_reason?: string | null;
}

export interface ErroDaPorta {
  error?: string;
  message?: string;
  details?: string[];
}

export function verificarPar(pairKey: string) {
  return chamar<PairVerifyResposta & ErroDaPorta>(pairKey, "GET", "/pair/verify");
}

/**
 * `Idempotency-Key` é OBRIGATÓRIA aqui (mínimo 8 caracteres), e o corpo tem de ser byte a byte o
 * mesmo entre tentativas: a mesma chave com corpo diferente é 409 do outro lado, com toda a razão.
 * Por isso quem chama passa o envelope guardado, e não um recém-montado.
 */
export function criarDemanda(pairKey: string, idempotencyKey: string, envelopeJson: string) {
  return chamar<DemandState & ErroDaPorta>(pairKey, "POST", "/demands", {
    corpo: envelopeJson,
    idempotencyKey,
  });
}

export function lerDemanda(pairKey: string, demandRef: string) {
  return chamar<DemandState & ErroDaPorta>(pairKey, "GET", `/demands/${encodeURIComponent(demandRef)}`);
}

/**
 * Sem `Idempotency-Key`: o contrato não a declara neste caminho, e a idempotência aqui é o próprio
 * `sha256` declarado na criação da demanda (D11) — hash já conhecido devolve 200 sem regravar.
 */
export function subirConteudo(pairKey: string, demandRef: string, documentRef: string, conteudo: Uint8Array) {
  return chamar<ErroDaPorta>(
    pairKey,
    "PUT",
    `/demands/${encodeURIComponent(demandRef)}/documents/${encodeURIComponent(documentRef)}/content`,
    { binario: conteudo },
  );
}
