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

/** Tempo limite de cada chamada; o envio de arquivo tem mais folga. */
const TEMPO_LIMITE_MS = 30_000;
const TEMPO_LIMITE_DO_ARQUIVO_MS = 120_000;

export class PortaIndisponivelError extends Error {
  constructor(
    mensagem: string,
    /** Presente quando o CMPCP respondeu; ausente quando não houve resposta. */
    readonly status?: number,
  ) {
    super(mensagem);
    this.name = "PortaIndisponivelError";
  }
}

/** Temporário com motivo próprio, já em português: a fila o mostra como está. */
export class Aguardar extends PortaIndisponivelError {}

/** Não muda sozinho: a fila para, guarda o motivo e a tela oferece enviar de novo. */
export class RecusaDefinitiva extends Error {
  override name = "RecusaDefinitiva";
}

/** A recusa do CMPCP dita para quem vende: sem nome técnico, só o código para o suporte. */
export function motivoDaRecusa(status: number, codigo?: string): string {
  const fim = ` (código ${status}).`;
  if (codigo === "demand_closed") return `A demanda já foi encerrada no CMPCP${fim}`;
  if (status === 401 || status === 403) {
    return `O CMPCP recusou a ligação entre os dois produtos. Avise quem administra o sistema${fim}`;
  }
  if (status === 404) return `O CMPCP não encontrou o destino deste envio${fim}`;
  if (status === 409) return `O CMPCP recusou porque não combina com o que já recebeu${fim}`;
  if (status === 413) return `O conteúdo é grande demais para o CMPCP${fim}`;
  return `O CMPCP recusou o conteúdo enviado${fim}`;
}

/**
 * LOTE17 — a regra ÚNICA de todo envio ao CMPCP, e ela é aplicada aqui e em nenhum outro lugar:
 *
 * - sem resposta, 408, 425, 429, 5xx e "idempotency_in_progress" são TEMPORÁRIOS: viram
 *   `PortaIndisponivelError`, e a fila (`entregador.ts`) tenta de novo, sem teto.
 * - o resto volta como resposta: sucesso, ou recusa que não muda sozinha.
 */
export function respostaTemporaria(status: number, codigo?: string): boolean {
  if (status >= 500 || status === 408 || status === 425 || status === 429) return true;
  if (status === 409 && codigo === "idempotency_in_progress") return true;
  return status < 200 || (status >= 300 && status < 400);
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
      "o endereço do CMPCP não está configurado nesta instalação: avise quem administra o servidor",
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
  let bruto: string;
  try {
    resposta = await fetch(`${baseDaPorta()}${caminho}`, {
      method: metodo,
      headers: cabecalhos,
      body: body as never,
      // Redirecionamento é erro: segui-lo levaria a `X-Pair-Key` para outro endereço.
      redirect: "error",
      signal: AbortSignal.timeout(opcoes.binario ? TEMPO_LIMITE_DO_ARQUIVO_MS : TEMPO_LIMITE_MS),
    });
    bruto = await resposta.text();
  } catch (erro) {
    // Falha de transporte vira exceção de propósito: é o que o retry do Temporal existe para
    // tratar, e engoli-la aqui faria uma queda de rede virar "entrega falhou" definitivo.
    throw new PortaIndisponivelError(
      `não foi possível falar com o CMPCP: ${erro instanceof Error ? erro.message : String(erro)}`,
    );
  }
  let corpo: T | null;
  try {
    corpo = bruto ? (JSON.parse(bruto) as T) : null;
  } catch {
    corpo = null;
  }
  const erro = corpo as { error?: string; message?: string } | null;
  if (respostaTemporaria(resposta.status, erro?.error)) {
    const motivo = [erro?.error, erro?.message].filter(Boolean).join(" — ") || bruto.slice(0, 200);
    throw new PortaIndisponivelError(
      `o CMPCP respondeu ${resposta.status}: ${motivo || "sem corpo"}`,
      resposta.status,
    );
  }
  return { status: resposta.status, corpo, bruto: bruto.slice(0, 500) };
}

export interface PairVerifyResposta {
  installation_id: string;
  customer_id: string;
  environment: string;
  product: string;
  queue_enabled?: boolean;
  demand_clear_supported?: boolean;
  demand_messages_version?: number;
  /** R10, seção 13: o CMPCP recebe o aviso de esquecimento. */
  erasure_notice_version?: number;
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

export interface RespostaDoCatalogo extends ErroDaPorta {
  catalog_version?: number;
  applied?: boolean;
  current_version?: number;
}

/** 0174 — a lista inteira de verticais de uma organização; a versão no corpo faz a idempotência. */
export function enviarCatalogoDeVerticais(pairKey: string, corpo: unknown) {
  return chamar<RespostaDoCatalogo>(pairKey, "PUT", "/vertical-catalog", { corpo });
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
  return chamar<DemandState & ErroDaPorta>(
    pairKey,
    "GET",
    `/demands/${encodeURIComponent(demandRef)}`,
  );
}

/**
 * Sem `Idempotency-Key`: o contrato não a declara neste caminho, e a idempotência aqui é o próprio
 * `sha256` declarado na criação da demanda (D11) — hash já conhecido devolve 200 sem regravar.
 */
/**
 * F7 (D27): o que mudou na oportunidade DEPOIS do envio.
 *
 * O corpo é montado agora, e não congelado como o da criação — e a diferença é deliberada. O
 * envelope da criação é congelado porque a RETENTATIVA precisa reenviar os mesmos bytes com a
 * mesma chave; aqui cada atualização é uma mensagem própria, com a própria chave, e o que ela
 * descreve é o estado do CRM no instante em que ela nasceu. Congelá-la seria congelar o retrato
 * errado: a atualização seguinte descreveria a mesma oportunidade mais tarde.
 */
export function atualizarDemanda(
  pairKey: string,
  demandRef: string,
  idempotencyKey: string,
  corpo: unknown,
) {
  return chamar<{ pending_updates?: number } & ErroDaPorta>(
    pairKey,
    "PATCH",
    `/demands/${encodeURIComponent(demandRef)}`,
    { corpo, idempotencyKey },
  );
}

/**
 * F7 (D18): o cancelamento, já aprovado pelo líder direto DESTE lado.
 *
 * Sem `Idempotency-Key`, e é leitura do contrato: a spec declara o cabeçalho em `POST /demands` e
 * em `PATCH`, e não aqui. Mandar um que o contrato não declara não quebraria nada, mas passaria a
 * mensagem errada sobre onde está a idempotência deste caminho — que é o próprio estado da
 * demanda do outro lado: cancelar o que já está cancelado devolve o mesmo 200.
 */
export function cancelarDemanda(
  pairKey: string,
  demandRef: string,
  corpo: {
    justification: string;
    approved_by: { crm_user_id: string; name: string; email?: string };
    /** Quem pediu. Opcional: o CMPCP antigo não o conhece. */
    requested_by?: { crm_user_id: string; name: string };
  },
) {
  return chamar<{ outcome?: string; state?: DemandState } & ErroDaPorta>(
    pairKey,
    "POST",
    `/demands/${encodeURIComponent(demandRef)}/cancel`,
    { corpo },
  );
}

/**
 * F7 (D35): o expurgo em cascata.
 *
 * Caminho de RAIZ, e não endereçado por demanda: o que se apaga é tudo o que veio daquele
 * documento ou daquela empresa, em qualquer estado do ciclo. Conformidade não espera o trabalho
 * terminar.
 */
export function expurgar(
  pairKey: string,
  corpo: {
    reason: "retention" | "data_subject_request";
    targets: Array<{ kind: "document" | "company"; crm_id: string }>;
  },
) {
  return chamar<
    { purged?: Array<{ crm_id: string; deleted: number }>; executed_at?: string } & ErroDaPorta
  >(pairKey, "POST", "/purge", { corpo });
}

export function subirConteudo(
  pairKey: string,
  demandRef: string,
  documentRef: string,
  conteudo: Uint8Array,
) {
  return chamar<ErroDaPorta>(
    pairKey,
    "PUT",
    `/demands/${encodeURIComponent(demandRef)}/documents/${encodeURIComponent(documentRef)}/content`,
    { binario: conteudo },
  );
}

/** Contrato de mensagens v1: o `message_id` é a Idempotency-Key e não muda em retentativa. */
export function enviarMensagem(
  pairKey: string,
  demandRef: string,
  messageId: string,
  corpo: unknown,
) {
  return chamar<{ message_id?: string; receipt_id?: string } & ErroDaPorta>(
    pairKey,
    "POST",
    `/demands/${encodeURIComponent(demandRef)}/messages`,
    { corpo, idempotencyKey: messageId },
  );
}

/** R10, seção 13: só identificador e instante. */
export function enviarEsquecimento(pairKey: string, idempotencyKey: string, corpo: unknown) {
  return chamar<{ user_id?: string; receipt_id?: string } & ErroDaPorta>(
    pairKey,
    "POST",
    "/erasures",
    { corpo, idempotencyKey },
  );
}

/** Aviso de que a mensagem do CMPCP foi lida aqui. */
export function enviarLeitura(
  pairKey: string,
  demandRef: string,
  messageId: string,
  corpo: unknown,
) {
  return chamar<ErroDaPorta>(
    pairKey,
    "POST",
    `/demands/${encodeURIComponent(demandRef)}/messages/${encodeURIComponent(messageId)}/read`,
    { corpo },
  );
}
