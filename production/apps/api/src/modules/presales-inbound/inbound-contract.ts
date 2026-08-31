/**
 * F3 de `fleet-manager:docs/cdc/16-integracao-cmcrm-presales.md` — o contrato da porta de entrada,
 * escrito como funções puras: `docs/cdc/16-contratos/cmcrm-inbound.v1.yaml` é a fonte, e este
 * arquivo é a leitura dela que o servidor executa.
 *
 * ## Por que a validação é escrita à mão, e não por um `ValidationPipe`
 *
 * A API do CMCRM não tem zod, e o `ValidationPipe` global responde **400** com o formato de erro
 * do NestJS. O contrato desta porta declara um corpo de erro próprio (`{error, message, details}`)
 * e usa **422** para payload inválido — devolver o formato do framework faria o outro lado ler o
 * campo errado. Funções puras também são o que permite provar a máquina de estados sem subir
 * servidor nenhum.
 */

export interface ErroDoContrato {
  error: string;
  message: string;
  details?: string[];
}

export type Validacao<T> = { ok: true; valor: T } | { ok: false; erro: ErroDoContrato };

export interface AtorRef {
  name: string;
  presales_user_id?: string;
  crm_user_id?: string;
}

export const EVENTOS = [
  "assigned",
  "reassigned",
  "returned",
  "cancellation_ack",
  "in_analysis",
  "poc_started",
  "poc_accepted",
  "pricing_ready",
  "proposal_ready",
  "proposal_sent",
  "proposal_accepted",
  "proposal_rejected",
  // Item 18 do catalogo: a resposta do CLIENTE depois que a proposta foi liberada.
  //
  // Evento PROPRIO, e nao reuso de `proposal_rejected`, por decisao explicita do dono
  // (31/08/2026). `proposal_rejected` ja significa "a aprovacao INTERNA recusou" — os dois casos
  // sao lidos por pessoas diferentes e levam a acoes opostas: um pede correcao e reenvio, o
  // outro encerra o negocio. Reusar o nome faria a timeline pintar os dois com a mesma cor e o
  // mesmo rotulo, e nao haveria como distinguir depois nem no historico.
  //
  // O par positivo NAO precisou de nome novo: `proposal_accepted` ja existia no vocabulario
  // desde a F3 e nunca tinha sido emitido por ninguem.
  "proposal_declined",
  "completed",
  "sla_breached",
] as const;
export type NomeDeEvento = (typeof EVENTOS)[number];

/**
 * Marco dispara aviso ao vendedor; atividade só entra na timeline (D30).
 *
 * O contrato deixa `is_milestone` no corpo, então quem chama pode declarar. Quando não declara,
 * este mapa decide — e um padrão explícito é melhor que "tudo é atividade": um `returned` que
 * chegasse sem o campo passaria despercebido pelo vendedor que precisa corrigir a ficha.
 */
export const MARCO_POR_PADRAO: Record<NomeDeEvento, boolean> = {
  assigned: true,
  reassigned: true,
  returned: true,
  cancellation_ack: true,
  in_analysis: true,
  poc_started: false,
  poc_accepted: false,
  pricing_ready: false,
  proposal_ready: true,
  proposal_sent: false,
  proposal_accepted: false,
  proposal_rejected: false,
  // Simetrico ao `proposal_accepted` de proposito: os dois sao o MESMO fato visto dos dois lados
  // (o cliente respondeu), e tratar um como marco e o outro como atividade faria a timeline dar
  // pesos diferentes a ganhar e a perder. Se o dono quiser aviso ao vendedor, os dois mudam
  // juntos — nao so o negativo.
  proposal_declined: false,
  completed: true,
  sla_breached: true,
};

/**
 * Os três marcos fortes de D30, os únicos que geram e-mail. A lista é DAQUI, e não do corpo da
 * requisição, de propósito: quem decide o que merece tirar alguém do trabalho é o produto que
 * manda o e-mail, não quem pede que ele seja mandado.
 *
 * `proposal_ready` e `returned` estão no §2.8 pelo nome. `cancellation_ack` é o terceiro
 * ("cancelamento aprovado"); o fluxo de cancelamento em si é F7, mas o evento já existe no
 * contrato e um evento que chega sem tratamento é pior do que um tratamento sem uso.
 */
export const MARCOS_FORTES: ReadonlySet<string> = new Set([
  "returned",
  "proposal_ready",
  "cancellation_ack",
]);

/** O ciclo da Demanda do lado do PreSales, como a 0074 já o declara em CHECK. */
export type EstadoRemoto =
  "queued" | "assigned" | "in_analysis" | "returned" | "cancelled" | "completed";

const ESTADOS_TERMINAIS: ReadonlySet<EstadoRemoto> = new Set([
  "returned",
  "cancelled",
  "completed",
]);

/**
 * O estado para o qual cada evento move a demanda. `null` = atividade, que enriquece a timeline e
 * não mexe no ciclo — uma proposta enviada não muda o fato de a demanda estar em análise.
 */
export const TRANSICAO: Record<NomeDeEvento, EstadoRemoto | null> = {
  assigned: "assigned",
  reassigned: "assigned",
  returned: "returned",
  cancellation_ack: "cancelled",
  in_analysis: "in_analysis",
  completed: "completed",
  poc_started: null,
  poc_accepted: null,
  pricing_ready: null,
  proposal_ready: null,
  proposal_sent: null,
  proposal_accepted: null,
  proposal_rejected: null,
  // `null`: a resposta do cliente nao mexe no estado da DEMANDA de pre-vendas, que ja se
  // encerrou quando a proposta foi liberada. Quem passa a ganha/perdida e a OPORTUNIDADE, no
  // CRM, por caminho proprio (`opportunities.status`) — este evento so torna a resposta visivel
  // na timeline de quem acompanha.
  proposal_declined: null,
  sla_breached: null,
};

/** De onde cada transição pode partir. `null` do estado atual conta como `queued`. */
const ORIGENS: Record<EstadoRemoto, ReadonlySet<EstadoRemoto>> = {
  queued: new Set<EstadoRemoto>([]),
  assigned: new Set<EstadoRemoto>(["queued"]),
  in_analysis: new Set<EstadoRemoto>(["assigned"]),
  returned: new Set<EstadoRemoto>(["assigned", "in_analysis"]),
  completed: new Set<EstadoRemoto>(["assigned", "in_analysis"]),
  cancelled: new Set<EstadoRemoto>(["queued", "assigned", "in_analysis"]),
};

export type VereditoDeOrdem = "aplicar" | "repetido" | "fora_de_ordem";

/**
 * O 409 do contrato: "evento fora de ordem para o estado atual da demanda".
 *
 * Três respostas, e não duas, porque repetir não é errar. A mesma transição chegando de novo (com
 * outra `Idempotency-Key`, por exemplo, depois de o PreSales ter reconstruído a fila) descreve um
 * fato que já é verdade: registrar na timeline e seguir é o certo. Recusar com 409 faria o outro
 * lado tratar um estado correto como falha e tentar para sempre.
 *
 * `reassigned` é o único caso em que a transição pode partir do estado que ela mesma produz — uma
 * demanda `assigned` sendo passada para outra pessoa continua `assigned`, e isso é um fato novo,
 * não uma repetição.
 */
export function avaliarOrdem(atual: EstadoRemoto | null, evento: NomeDeEvento): VereditoDeOrdem {
  const alvo = TRANSICAO[evento];
  if (!alvo) return "aplicar";
  const de: EstadoRemoto = atual ?? "queued";
  if (de === alvo) return evento === "reassigned" ? "aplicar" : "repetido";
  if (ESTADOS_TERMINAIS.has(de)) return "fora_de_ordem";
  return ORIGENS[alvo].has(de) ? "aplicar" : "fora_de_ordem";
}

// ─── validação do corpo ────────────────────────────────────────────────────────────────────────

function ehObjeto(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

function textoOpcional(v: unknown, campo: string, erros: string[]): string | undefined {
  if (v === undefined || v === null) return undefined;
  if (typeof v !== "string") {
    erros.push(`${campo} deve ser texto`);
    return undefined;
  }
  const limpo = v.trim();
  return limpo.length > 0 ? limpo : undefined;
}

function inteiroOpcional(v: unknown, campo: string, erros: string[]): number | undefined {
  if (v === undefined || v === null) return undefined;
  if (typeof v !== "number" || !Number.isFinite(v) || !Number.isInteger(v)) {
    erros.push(`${campo} deve ser inteiro`);
    return undefined;
  }
  return v;
}

/**
 * Instante do fato. Recusa o que `new Date()` aceitaria calado: uma data inválida vira
 * `Invalid Date` e só apareceria muito depois, na timeline, como "31/12/1969".
 */
export function instanteObrigatorio(v: unknown, campo: string, erros: string[]): string | null {
  if (typeof v !== "string" || v.trim().length === 0) {
    erros.push(`${campo} é obrigatório`);
    return null;
  }
  const d = new Date(v);
  if (Number.isNaN(d.getTime())) {
    erros.push(`${campo} não é um instante válido`);
    return null;
  }
  return d.toISOString();
}

function ator(v: unknown, campo: string, erros: string[]): AtorRef | undefined {
  if (v === undefined || v === null) return undefined;
  if (!ehObjeto(v)) {
    erros.push(`${campo} deve ser objeto`);
    return undefined;
  }
  const name = textoOpcional(v.name, `${campo}.name`, erros);
  if (!name) {
    erros.push(`${campo}.name é obrigatório`);
    return undefined;
  }
  return {
    name,
    presales_user_id: textoOpcional(v.presales_user_id, `${campo}.presales_user_id`, erros),
    crm_user_id: textoOpcional(v.crm_user_id, `${campo}.crm_user_id`, erros),
  };
}

export interface EventoValidado {
  event: NomeDeEvento;
  occurred_at: string;
  actor?: AtorRef;
  note?: string;
  reason?: string;
  is_milestone: boolean;
  elapsed_since_sent_seconds?: number;
  elapsed_since_assigned_seconds?: number;
  /**
   * F5 (D19): o prazo da etapa que a demanda ainda deve, do lado do PreSales.
   *
   * OPCIONAL, e tem de continuar sendo: uma instalação sem SLA configurado — o
   * estado de todas até esta fase — simplesmente não manda o campo, e exigi-lo
   * recusaria um cliente conforme. Quando vem, é ele que mantém
   * `remote_due_at` verdadeiro: sem isto o prazo só chegaria na criação da
   * demanda e ficaria congelado na etapa de assumir para sempre, exibindo na
   * tela do vendedor um número que deixou de valer.
   */
  due_at?: string;
}

export function validarEvento(corpo: unknown): Validacao<EventoValidado> {
  const erros: string[] = [];
  if (!ehObjeto(corpo)) {
    return {
      ok: false,
      erro: { error: "invalid_payload", message: "O corpo deve ser um objeto JSON." },
    };
  }

  const nome = typeof corpo.event === "string" ? corpo.event.trim() : "";
  if (!EVENTOS.includes(nome as NomeDeEvento)) {
    erros.push(`event deve ser um de: ${EVENTOS.join(", ")}`);
  }
  const occurredAt = instanteObrigatorio(corpo.occurred_at, "occurred_at", erros);
  const quem = ator(corpo.actor, "actor", erros);
  const note = textoOpcional(corpo.note, "note", erros);
  const reason = textoOpcional(corpo.reason, "reason", erros);
  // Validado como instante, e não copiado como veio: uma data que `new Date()`
  // aceitaria calada viraria "Invalid Date" na tela do vendedor muito depois,
  // longe de quem a mandou. Mesma régua de `occurred_at`.
  const dueAt =
    corpo.due_at === undefined || corpo.due_at === null
      ? undefined
      : (instanteObrigatorio(corpo.due_at, "due_at", erros) ?? undefined);

  // "obrigatório em returned e em completed sem proposta" — a segunda metade dessa frase depende
  // da proposta, que é F4. Aqui vale o que é verificável hoje: devolver sem motivo é o caso que
  // deixa o vendedor sabendo que voltou e não por quê.
  if (nome === "returned" && !reason) {
    erros.push("reason é obrigatório em returned");
  }

  let marco: boolean;
  if (corpo.is_milestone === undefined || corpo.is_milestone === null) {
    marco = MARCO_POR_PADRAO[nome as NomeDeEvento] ?? false;
  } else if (typeof corpo.is_milestone === "boolean") {
    marco = corpo.is_milestone;
  } else {
    erros.push("is_milestone deve ser booleano");
    marco = false;
  }

  let desdeEnvio: number | undefined;
  let desdeAssumir: number | undefined;
  if (corpo.elapsed !== undefined && corpo.elapsed !== null) {
    if (!ehObjeto(corpo.elapsed)) {
      erros.push("elapsed deve ser objeto");
    } else {
      desdeEnvio = inteiroOpcional(
        corpo.elapsed.since_sent_seconds,
        "elapsed.since_sent_seconds",
        erros,
      );
      desdeAssumir = inteiroOpcional(
        corpo.elapsed.since_assigned_seconds,
        "elapsed.since_assigned_seconds",
        erros,
      );
    }
  }

  if (erros.length > 0 || !occurredAt) {
    return {
      ok: false,
      erro: {
        error: "invalid_payload",
        message: "O evento não está conforme o contrato.",
        details: erros,
      },
    };
  }

  return {
    ok: true,
    valor: {
      event: nome as NomeDeEvento,
      occurred_at: occurredAt,
      actor: quem,
      note,
      reason,
      is_milestone: marco,
      elapsed_since_sent_seconds: desdeEnvio,
      elapsed_since_assigned_seconds: desdeAssumir,
      due_at: dueAt,
    },
  };
}

export const STATUS_DE_PROJETO = [
  "draft",
  "analysis_in_progress",
  "waiting_customer",
  "waiting_internal",
  "completed",
  "canceled",
] as const;

export interface RiscoTecnico {
  description: string;
  severity?: "baixa" | "media" | "alta";
}

export interface EstadoDoProjetoValidado {
  presales_project_id: string;
  status: (typeof STATUS_DE_PROJETO)[number];
  owner?: AtorRef;
  scope_summary?: string;
  technical_risks: RiscoTecnico[];
  poc?: {
    exists?: boolean;
    status?: string;
    acceptance_decision?: string;
    accepted_at?: string;
  };
  working_value?: { amount: number; currency: string; computed_at?: string };
  link?: string;
}

export function validarEstadoDoProjeto(corpo: unknown): Validacao<EstadoDoProjetoValidado> {
  const erros: string[] = [];
  if (!ehObjeto(corpo)) {
    return {
      ok: false,
      erro: { error: "invalid_payload", message: "O corpo deve ser um objeto JSON." },
    };
  }

  const projeto = textoOpcional(corpo.presales_project_id, "presales_project_id", erros);
  if (!projeto) erros.push("presales_project_id é obrigatório");

  const status = typeof corpo.status === "string" ? corpo.status.trim() : "";
  if (!STATUS_DE_PROJETO.includes(status as (typeof STATUS_DE_PROJETO)[number])) {
    erros.push(`status deve ser um de: ${STATUS_DE_PROJETO.join(", ")}`);
  }

  const dono = ator(corpo.owner, "owner", erros);
  const escopo = textoOpcional(corpo.scope_summary, "scope_summary", erros);
  const link = textoOpcional(corpo.link, "link", erros);

  const riscos: RiscoTecnico[] = [];
  if (corpo.technical_risks !== undefined && corpo.technical_risks !== null) {
    if (!Array.isArray(corpo.technical_risks)) {
      erros.push("technical_risks deve ser lista");
    } else {
      corpo.technical_risks.forEach((r, i) => {
        if (!ehObjeto(r)) {
          erros.push(`technical_risks[${i}] deve ser objeto`);
          return;
        }
        const descricao = textoOpcional(r.description, `technical_risks[${i}].description`, erros);
        if (!descricao) {
          erros.push(`technical_risks[${i}].description é obrigatório`);
          return;
        }
        const sev = textoOpcional(r.severity, `technical_risks[${i}].severity`, erros);
        if (sev && !["baixa", "media", "alta"].includes(sev)) {
          erros.push(`technical_risks[${i}].severity deve ser baixa, media ou alta`);
          return;
        }
        riscos.push({ description: descricao, severity: sev as RiscoTecnico["severity"] });
      });
    }
  }

  let poc: EstadoDoProjetoValidado["poc"];
  if (corpo.poc !== undefined && corpo.poc !== null) {
    if (!ehObjeto(corpo.poc)) {
      erros.push("poc deve ser objeto");
    } else {
      let aceitoEm: string | undefined;
      if (corpo.poc.accepted_at !== undefined && corpo.poc.accepted_at !== null) {
        const v = instanteObrigatorio(corpo.poc.accepted_at, "poc.accepted_at", erros);
        aceitoEm = v ?? undefined;
      }
      poc = {
        exists: typeof corpo.poc.exists === "boolean" ? corpo.poc.exists : undefined,
        status: textoOpcional(corpo.poc.status, "poc.status", erros),
        acceptance_decision: textoOpcional(
          corpo.poc.acceptance_decision,
          "poc.acceptance_decision",
          erros,
        ),
        accepted_at: aceitoEm,
      };
    }
  }

  let valorEmTrabalho: EstadoDoProjetoValidado["working_value"];
  if (corpo.working_value !== undefined && corpo.working_value !== null) {
    if (!ehObjeto(corpo.working_value)) {
      erros.push("working_value deve ser objeto");
    } else if (
      typeof corpo.working_value.amount !== "number" ||
      !Number.isFinite(corpo.working_value.amount)
    ) {
      erros.push("working_value.amount deve ser número");
    } else {
      let calculadoEm: string | undefined;
      if (
        corpo.working_value.computed_at !== undefined &&
        corpo.working_value.computed_at !== null
      ) {
        const v = instanteObrigatorio(
          corpo.working_value.computed_at,
          "working_value.computed_at",
          erros,
        );
        calculadoEm = v ?? undefined;
      }
      valorEmTrabalho = {
        amount: corpo.working_value.amount,
        currency:
          textoOpcional(corpo.working_value.currency, "working_value.currency", erros) ?? "BRL",
        computed_at: calculadoEm,
      };
    }
  }

  if (erros.length > 0 || !projeto) {
    return {
      ok: false,
      erro: {
        error: "invalid_payload",
        message: "O estado do projeto não está conforme o contrato.",
        details: erros,
      },
    };
  }

  return {
    ok: true,
    valor: {
      presales_project_id: projeto,
      status: status as (typeof STATUS_DE_PROJETO)[number],
      owner: dono,
      scope_summary: escopo,
      technical_risks: riscos,
      poc,
      working_value: valorEmTrabalho,
      link,
    },
  };
}

/** Texto do aviso que o vendedor lê no sino. Um por evento, porque "evento X" não é notícia. */
export function tituloDoMarco(evento: NomeDeEvento, oportunidade: string): string {
  switch (evento) {
    case "assigned":
      return `Pré-vendas assumiu a demanda de ${oportunidade}`;
    case "reassigned":
      return `A demanda de ${oportunidade} passou para outra pessoa no pré-vendas`;
    case "in_analysis":
      return `A análise técnica de ${oportunidade} começou`;
    case "returned":
      return `O pré-vendas devolveu a demanda de ${oportunidade}`;
    case "cancellation_ack":
      return `O cancelamento da demanda de ${oportunidade} foi confirmado`;
    case "completed":
      return `O pré-vendas concluiu a demanda de ${oportunidade}`;
    case "proposal_ready":
      return `A proposta de ${oportunidade} está pronta`;
    case "sla_breached":
      return `O prazo da demanda de ${oportunidade} venceu`;
    case "poc_started":
      return `A POC de ${oportunidade} começou`;
    case "poc_accepted":
      return `A POC de ${oportunidade} foi aceita`;
    case "pricing_ready":
      return `A precificação de ${oportunidade} ficou pronta`;
    case "proposal_sent":
      return `A proposta de ${oportunidade} foi enviada ao cliente`;
    case "proposal_accepted":
      return `A proposta de ${oportunidade} foi aceita`;
    case "proposal_rejected":
      return `A proposta de ${oportunidade} foi recusada`;
    case "proposal_declined":
      return `O cliente recusou a proposta de ${oportunidade}`;
    default:
      return `Novidade na demanda de ${oportunidade}`;
  }
}

// ─── F4: a proposta (D22, D23, D24) ────────────────────────────────────────────────────────────

/** Os oito estados do contrato. Repare que não são os quatro de `proposals.status`. */
export const STATUS_DE_PROPOSTA = [
  "draft",
  "in_approval",
  "approved",
  "sent",
  "revised",
  "accepted",
  "rejected",
  "expired",
] as const;
export type StatusDeProposta = (typeof STATUS_DE_PROPOSTA)[number];

/**
 * O mapa para os estados que o CRM sabe exibir, e as duas escolhas que ele contém.
 *
 * `rejected` vira **rascunho**, e não `recusada`. No PreSales — de onde a spec foi escrita — o
 * estado `rejected` é a APROVAÇÃO INTERNA recusada, e a proposta volta para revisão; `recusada` no
 * CRM significa que o CLIENTE não quis. Mapear um no outro diria ao vendedor que ele perdeu um
 * negócio que ninguém sequer apresentou. Quem carrega a verdade é `presales_status`, que a
 * proveniência guarda inteira e a tela mostra ao lado.
 *
 * `expired` vira **enviada** pelo mesmo motivo, do outro lado: a proposta chegou ao cliente e a
 * validade passou sem resposta. Não é recusa, e chamar de recusa inventaria um desfecho.
 */
export const STATUS_NO_CRM: Record<StatusDeProposta, string> = {
  draft: "rascunho",
  in_approval: "aguardando_aprovacao",
  approved: "rascunho",
  revised: "rascunho",
  rejected: "rascunho",
  sent: "enviada",
  accepted: "aceita",
  expired: "enviada",
};

/**
 * O rótulo que o resumo da oportunidade mostra, igual ao que `ProposalsService` já usa para as
 * propostas nascidas no CRM. Duas propostas na mesma tela não podem escrever o mesmo estado de
 * dois jeitos ("Enviada" e "enviada") só porque vieram de lugares diferentes.
 */
export const ROTULO_DO_STATUS_NO_CRM: Record<string, string> = {
  rascunho: "Rascunho",
  aguardando_aprovacao: "Aguardando aprovação",
  enviada: "Enviada",
  aceita: "Aceita",
  recusada: "Recusada",
};

export interface ItemDeProposta {
  code?: string;
  description: string;
  quantity: number;
  unit_price: number;
  discount_percent: number;
  line_total: number;
}

export interface DocumentoDeProposta {
  filename: string;
  mime_type: string;
  size_bytes?: number;
  sha256: string;
}

export interface PropostaValidada {
  presales_proposal_id: string;
  version: number;
  status: StatusDeProposta;
  proposal_type?: string;
  total_value: number;
  currency: string;
  valid_until?: string;
  payment_terms?: string;
  delivery_terms?: string;
  items: ItemDeProposta[];
  approval?: {
    approved_by?: AtorRef;
    approved_at?: string;
    max_discount_percent?: number;
  };
  document?: DocumentoDeProposta;
  link?: string;
}

const SHA256 = /^[a-f0-9]{64}$/;

function numero(v: unknown, campo: string, erros: string[]): number | null {
  if (typeof v !== "number" || !Number.isFinite(v)) {
    erros.push(`${campo} deve ser número`);
    return null;
  }
  return v;
}

function numeroOpcional(v: unknown, campo: string, erros: string[]): number | undefined {
  if (v === undefined || v === null) return undefined;
  const n = numero(v, campo, erros);
  return n === null ? undefined : n;
}

/**
 * Data civil, e não instante: `valid_until` é `format: date` no contrato. Guardada como o texto
 * `YYYY-MM-DD` que chegou, porque uma validade é um DIA — convertê-la em instante e formatá-la de
 * volta em outro fuso já recuou vigência de contrato em um dia neste código antes.
 */
function dataCivil(v: unknown, campo: string, erros: string[]): string | undefined {
  const texto = textoOpcional(v, campo, erros);
  if (!texto) return undefined;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(texto)) {
    erros.push(`${campo} deve ser uma data no formato YYYY-MM-DD`);
    return undefined;
  }
  const d = new Date(`${texto}T00:00:00Z`);
  if (Number.isNaN(d.getTime())) {
    erros.push(`${campo} não é uma data válida`);
    return undefined;
  }
  return texto;
}

function itemDeProposta(v: unknown, campo: string, erros: string[]): ItemDeProposta | null {
  if (!ehObjeto(v)) {
    erros.push(`${campo} deve ser objeto`);
    return null;
  }
  const description = textoOpcional(v.description, `${campo}.description`, erros);
  if (!description) {
    erros.push(`${campo}.description é obrigatório`);
    return null;
  }
  const quantity = numero(v.quantity, `${campo}.quantity`, erros);
  const unitPrice = numero(v.unit_price, `${campo}.unit_price`, erros);
  const lineTotal = numero(v.line_total, `${campo}.line_total`, erros);
  const desconto = numeroOpcional(v.discount_percent, `${campo}.discount_percent`, erros) ?? 0;
  if (quantity === null || unitPrice === null || lineTotal === null) return null;
  if (quantity < 0 || unitPrice < 0 || lineTotal < 0) {
    erros.push(`${campo}: quantidade, preço e total não podem ser negativos`);
    return null;
  }
  if (desconto < 0 || desconto > 100) {
    erros.push(`${campo}.discount_percent deve estar entre 0 e 100`);
    return null;
  }
  return {
    code: textoOpcional(v.code, `${campo}.code`, erros),
    description: description.slice(0, 2000),
    quantity,
    unit_price: unitPrice,
    discount_percent: desconto,
    line_total: lineTotal,
  };
}

function documentoDeProposta(
  v: unknown,
  campo: string,
  erros: string[],
): DocumentoDeProposta | undefined {
  if (v === undefined || v === null) return undefined;
  if (!ehObjeto(v)) {
    erros.push(`${campo} deve ser objeto`);
    return undefined;
  }
  const filename = textoOpcional(v.filename, `${campo}.filename`, erros);
  const mime = textoOpcional(v.mime_type, `${campo}.mime_type`, erros);
  const sha = textoOpcional(v.sha256, `${campo}.sha256`, erros);
  if (!filename) erros.push(`${campo}.filename é obrigatório`);
  if (!mime) erros.push(`${campo}.mime_type é obrigatório`);
  if (!sha) erros.push(`${campo}.sha256 é obrigatório`);
  else if (!SHA256.test(sha)) erros.push(`${campo}.sha256 deve ser 64 caracteres hexadecimais`);
  const tamanho = inteiroOpcional(v.size_bytes, `${campo}.size_bytes`, erros);
  if (!filename || !mime || !sha || !SHA256.test(sha)) return undefined;
  // O nome do arquivo NUNCA entra no caminho físico (CMCRM-P3-003); aqui ele é só metadado, e o
  // que se corta é a possibilidade de um nome absurdo virar linha de log de quilômetros.
  return {
    filename: filename.slice(0, 400),
    mime_type: mime.slice(0, 200),
    sha256: sha,
    size_bytes: tamanho,
  };
}

export function validarProposta(corpo: unknown): Validacao<PropostaValidada> {
  const erros: string[] = [];
  if (!ehObjeto(corpo)) {
    return {
      ok: false,
      erro: { error: "invalid_payload", message: "O corpo deve ser um objeto JSON." },
    };
  }

  const presalesId = textoOpcional(corpo.presales_proposal_id, "presales_proposal_id", erros);
  if (!presalesId) erros.push("presales_proposal_id é obrigatório");

  const versao = inteiroOpcional(corpo.version, "version", erros);
  if (versao === undefined) erros.push("version é obrigatório");
  else if (versao < 1) erros.push("version deve ser >= 1");

  const status = typeof corpo.status === "string" ? corpo.status.trim() : "";
  if (!STATUS_DE_PROPOSTA.includes(status as StatusDeProposta)) {
    erros.push(`status deve ser um de: ${STATUS_DE_PROPOSTA.join(", ")}`);
  }

  const total = numero(corpo.total_value, "total_value", erros);
  if (total !== null && total < 0) erros.push("total_value não pode ser negativo");

  const moeda = textoOpcional(corpo.currency, "currency", erros) ?? "BRL";
  if (moeda.length !== 3) erros.push("currency deve ter 3 letras");

  let itens: ItemDeProposta[] = [];
  if (!Array.isArray(corpo.items)) {
    erros.push("items é obrigatório e deve ser lista");
  } else {
    itens = corpo.items
      .map((it, i) => itemDeProposta(it, `items[${i}]`, erros))
      .filter((it): it is ItemDeProposta => it !== null);
  }

  let aprovacao: PropostaValidada["approval"];
  if (corpo.approval !== undefined && corpo.approval !== null) {
    if (!ehObjeto(corpo.approval)) {
      erros.push("approval deve ser objeto");
    } else {
      const quando =
        corpo.approval.approved_at === undefined || corpo.approval.approved_at === null
          ? undefined
          : (instanteObrigatorio(corpo.approval.approved_at, "approval.approved_at", erros) ??
            undefined);
      const teto = numeroOpcional(
        corpo.approval.max_discount_percent,
        "approval.max_discount_percent",
        erros,
      );
      aprovacao = {
        approved_by: ator(corpo.approval.approved_by, "approval.approved_by", erros),
        approved_at: quando,
        max_discount_percent: teto,
      };
    }
  }

  const documento = documentoDeProposta(corpo.document, "document", erros);

  /*
   * Os opcionais são lidos AQUI, antes do teste de erros — e não dentro do objeto de retorno.
   *
   * Um teste desta fase pegou o defeito: com as leituras lá embaixo, `dataCivil` empurrava o erro
   * para `erros` DEPOIS de `erros.length` já ter sido conferido, e um `valid_until: "2026-13-40"`
   * atravessava validado. É a armadilha de acumular erro por efeito colateral: a ordem das linhas
   * vira parte da regra, em silêncio.
   */
  const tipo = textoOpcional(corpo.proposal_type, "proposal_type", erros);
  const validade = dataCivil(corpo.valid_until, "valid_until", erros);
  const pagamento = textoOpcional(corpo.payment_terms, "payment_terms", erros);
  const entrega = textoOpcional(corpo.delivery_terms, "delivery_terms", erros);
  const link = textoOpcional(corpo.link, "link", erros);

  if (erros.length > 0 || !presalesId || versao === undefined || total === null) {
    return {
      ok: false,
      erro: {
        error: "invalid_payload",
        message: "A proposta não está conforme o contrato.",
        details: erros,
      },
    };
  }

  return {
    ok: true,
    valor: {
      presales_proposal_id: presalesId,
      version: versao,
      status: status as StatusDeProposta,
      proposal_type: tipo,
      total_value: total,
      currency: moeda.toUpperCase(),
      valid_until: validade,
      payment_terms: pagamento,
      delivery_terms: entrega,
      items: itens,
      approval: aprovacao,
      document: documento,
      link,
    },
  };
}

/**
 * Uma proposta que declara documento e ainda não o recebeu não é um erro — é o meio do caminho que
 * a regra 2 do §4 do plano descreve ("o binário sobe separado do registro"). Esta função existe
 * para que a tela possa dizer isso com essas palavras em vez de mostrar um botão de download que
 * dá 404.
 */
export function documentoPendente(p: {
  document_sha256: string | null;
  document_storage_key: string | null;
}): boolean {
  return p.document_sha256 !== null && p.document_storage_key === null;
}

// ─── F6: o caminho secundário ──────────────────────────────────────────────────────────────────
//
// `GET /companies/search`, `POST /companies` e `POST /opportunities` da spec. Os três existem para
// o pré-vendas que sobe um edital DIRETO (D12): sem demanda, sem `demand_ref`, e portanto sem o
// que resolvia a organização nos cinco caminhos anteriores. Ver `resolverOrganizacao` no serviço.

/**
 * O mínimo de caracteres de uma busca por NOME.
 *
 * Buscar empresa por nome é a superfície de vazamento desta fase: quem tem a chave do par pode, em
 * princípio, varrer a carteira do CRM por tentativa e erro. Três limites, juntos, é o que torna
 * isso inútil como varredura e suficiente como busca: mínimo de caracteres (uma letra devolveria
 * meia carteira), teto de candidatas por resposta, e o recorte por organização — que é o mesmo de
 * sempre, só que agora declarado em vez de derivado da demanda.
 *
 * Três e não dois: "SA", "ME" e "LTDA" são sufixos de razão social, e um mínimo de dois deixaria
 * "SA" devolver toda empresa que tem "S.A." no nome.
 */
export const MINIMO_DE_CARACTERES_DA_BUSCA_POR_NOME = 3;

/**
 * O teto de candidatas por resposta.
 *
 * Dez porque a resposta existe para uma pessoa ESCOLHER: uma lista maior do que isso não é
 * escolha, é listagem — e listagem é justamente o que não se quer oferecer a quem só tem a chave
 * do par. Quem tem mais de dez candidatas por nome deve refinar o nome ou usar o CNPJ.
 */
export const MAXIMO_DE_CANDIDATAS = 10;

export type TipoDeCasamento = "exact_tax_id" | "cnpj_root" | "name_candidates" | "none";

export interface BuscaDeEmpresaValidada {
  tax_id?: string;
  cnpj_root?: string;
  name?: string;
}

/** Só os dígitos. O CNPJ chega formatado de um lado e cru do outro, e os dois são o mesmo número. */
export function normalizarCnpj(v: string | undefined | null): string | undefined {
  if (!v) return undefined;
  const digitos = v.replace(/\D/g, "");
  return digitos.length > 0 ? digitos : undefined;
}

/**
 * A raiz de 8 dígitos, que identifica a EMPRESA — o CNPJ inteiro identifica o ESTABELECIMENTO.
 *
 * É a mesma conta de `cnpjRoot` do módulo de empresas (doc 19 Fase 4), repetida aqui de propósito:
 * este arquivo é a leitura do contrato e não pode depender de um módulo de domínio, que é o que
 * mantém as funções puras e prováveis sem subir servidor.
 */
export function raizDoCnpj(v: string | undefined | null): string | undefined {
  const digitos = normalizarCnpj(v);
  return digitos && digitos.length >= 8 ? digitos.slice(0, 8) : undefined;
}

export function validarBuscaDeEmpresa(
  query: Record<string, unknown>,
): Validacao<BuscaDeEmpresaValidada> {
  const erros: string[] = [];
  const taxId = textoOpcional(query.tax_id, "tax_id", erros);
  const raiz = textoOpcional(query.cnpj_root, "cnpj_root", erros);
  const nome = textoOpcional(query.name, "name", erros);

  if (!taxId && !raiz && !nome) {
    erros.push("informe tax_id, cnpj_root ou name");
  }
  if (nome && nome.length < MINIMO_DE_CARACTERES_DA_BUSCA_POR_NOME) {
    erros.push(`name deve ter ao menos ${MINIMO_DE_CARACTERES_DA_BUSCA_POR_NOME} caracteres`);
  }
  if (taxId && !normalizarCnpj(taxId)) {
    erros.push("tax_id deve conter dígitos");
  }
  if (raiz && !normalizarCnpj(raiz)) {
    erros.push("cnpj_root deve conter dígitos");
  }

  if (erros.length > 0) {
    return {
      ok: false,
      erro: { error: "invalid_query", message: "Busca inválida.", details: erros },
    };
  }
  return { ok: true, valor: { tax_id: taxId, cnpj_root: raiz, name: nome } };
}

/**
 * O grau de confiança de uma candidata por NOME.
 *
 * Nunca 1: a spec e a ADR 0001 §2.9 dizem que busca por nome **sempre** volta para confirmação
 * humana, e devolver 1 convidaria o outro lado a decidir sozinho quando o nome batesse exato.
 * "PETROBRAS - EDISE" é o nome fantasia da matriz da Petrobras, e bate com "PETROBRAS" muito
 * melhor do que "PETRÓLEO BRASILEIRO S.A." — que é a razão social certa. O número serve para
 * ORDENAR a lista que a pessoa vê, e para mais nada.
 */
export function confiancaDoNome(procurado: string, candidata: string): number {
  const a = normalizarParaComparacao(procurado);
  const b = normalizarParaComparacao(candidata);
  if (a.length === 0 || b.length === 0) return 0;
  // A comparação é feita DUAS vezes: com os separadores virados em espaço e com eles removidos.
  // Sem a segunda, "PETRÓLEO BRASILEIRO S.A." e "PETROLEO BRASILEIRO SA" — que são a MESMA
  // empresa, escrita como os dois cadastros de fato a escrevem — caem no pior grau de todos, e a
  // candidata certa desce para o fim da lista que a pessoa vai olhar. Foi o caso que o teste desta
  // fase pegou, e é o mesmo nome que a ADR 0001 §2.9 usa de exemplo.
  const compactoA = a.replace(/ /g, "");
  const compactoB = b.replace(/ /g, "");
  if (a === b || compactoA === compactoB) return 0.9;
  if (
    b.startsWith(a) ||
    a.startsWith(b) ||
    compactoB.startsWith(compactoA) ||
    compactoA.startsWith(compactoB)
  )
    return 0.75;
  if (
    b.includes(a) ||
    a.includes(b) ||
    compactoB.includes(compactoA) ||
    compactoA.includes(compactoB)
  )
    return 0.6;
  return 0.4;
}

function normalizarParaComparacao(v: string): string {
  return v
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

export interface CriacaoDeEmpresaValidada {
  name: string;
  legal_name?: string;
  tax_id?: string;
  sector?: string;
  type: string;
  created_from?: { presales_project_id?: string; document_ref?: string };
}

/**
 * Os tipos que `companies.type` aceita. A spec declara `type` com `default: prospect` e não fecha
 * o conjunto; fechá-lo aqui é o que impede o outro lado de gravar um valor que a tela deste não
 * sabe desenhar — e um 422 dizendo quais valem é mais útil do que uma empresa com tipo inventado.
 */
const TIPOS_DE_EMPRESA: ReadonlySet<string> = new Set([
  "prospect",
  "cliente",
  "parceiro",
  "distribuidor",
  "integrador",
  "fornecedor",
  "concorrente",
  "orgao-publico",
  "inativa",
]);

export function validarCriacaoDeEmpresa(corpo: unknown): Validacao<CriacaoDeEmpresaValidada> {
  const erros: string[] = [];
  if (!ehObjeto(corpo)) {
    return {
      ok: false,
      erro: { error: "invalid_payload", message: "O corpo deve ser um objeto JSON." },
    };
  }

  const name = textoOpcional(corpo.name, "name", erros);
  if (!name) erros.push("name é obrigatório");

  const legalName = textoOpcional(corpo.legal_name, "legal_name", erros);
  const taxId = textoOpcional(corpo.tax_id, "tax_id", erros);
  const sector = textoOpcional(corpo.sector, "sector", erros);
  const tipo = textoOpcional(corpo.type, "type", erros) ?? "prospect";
  if (!TIPOS_DE_EMPRESA.has(tipo)) {
    erros.push(`type deve ser um de: ${[...TIPOS_DE_EMPRESA].join(", ")}`);
  }
  // Recusado quando vem e não é CNPJ: um `tax_id` de 3 dígitos entraria no cadastro, não casaria
  // com nada, e reapareceria como empresa duplicada meses depois.
  if (taxId !== undefined && normalizarCnpj(taxId)?.length !== 14) {
    erros.push("tax_id deve ser um CNPJ de 14 dígitos");
  }

  let createdFrom: CriacaoDeEmpresaValidada["created_from"];
  if (corpo.created_from !== undefined && corpo.created_from !== null) {
    if (!ehObjeto(corpo.created_from)) {
      erros.push("created_from deve ser objeto");
    } else {
      createdFrom = {
        presales_project_id: textoOpcional(
          corpo.created_from.presales_project_id,
          "created_from.presales_project_id",
          erros,
        ),
        document_ref: textoOpcional(
          corpo.created_from.document_ref,
          "created_from.document_ref",
          erros,
        ),
      };
    }
  }

  if (erros.length > 0) {
    return {
      ok: false,
      erro: { error: "invalid_payload", message: "Empresa inválida.", details: erros },
    };
  }
  return {
    ok: true,
    valor: {
      name: name as string,
      legal_name: legalName,
      tax_id: taxId,
      sector,
      type: tipo,
      created_from: createdFrom,
    },
  };
}

export interface CriacaoDeOportunidadeValidada {
  crm_company_id: string;
  name: string;
  presales_project_id: string;
  expected_close_date?: string;
  value?: number;
  currency: string;
  origin: string;
  created_by?: AtorRef;
}

export function validarCriacaoDeOportunidade(
  corpo: unknown,
): Validacao<CriacaoDeOportunidadeValidada> {
  const erros: string[] = [];
  if (!ehObjeto(corpo)) {
    return {
      ok: false,
      erro: { error: "invalid_payload", message: "O corpo deve ser um objeto JSON." },
    };
  }

  const companyId = textoOpcional(corpo.crm_company_id, "crm_company_id", erros);
  if (!companyId) erros.push("crm_company_id é obrigatório");
  const name = textoOpcional(corpo.name, "name", erros);
  if (!name) erros.push("name é obrigatório");
  const projectId = textoOpcional(corpo.presales_project_id, "presales_project_id", erros);
  if (!projectId) erros.push("presales_project_id é obrigatório");

  // Data CIVIL, e pela mesma régua de `valid_until` da F4: `expected_close_date` é `format: date`
  // no contrato, e a coluna daqui é `date`. Um instante convertido e reformatado noutro fuso já
  // recuou vigência em um dia neste código.
  const fechamento = dataCivil(corpo.expected_close_date, "expected_close_date", erros);
  const valor = numeroOpcional(corpo.value, "value", erros);
  if (valor !== undefined && valor < 0) erros.push("value não pode ser negativo");
  const moeda = textoOpcional(corpo.currency, "currency", erros) ?? "BRL";
  const origem = textoOpcional(corpo.origin, "origin", erros) ?? "presales";
  const criadoPor = ator(corpo.created_by, "created_by", erros);

  if (erros.length > 0) {
    return {
      ok: false,
      erro: { error: "invalid_payload", message: "Oportunidade inválida.", details: erros },
    };
  }
  return {
    ok: true,
    valor: {
      crm_company_id: companyId as string,
      name: name as string,
      presales_project_id: projectId as string,
      expected_close_date: fechamento,
      value: valor,
      currency: moeda,
      origin: origem,
      created_by: criadoPor,
    },
  };
}
