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
    default:
      return `Novidade na demanda de ${oportunidade}`;
  }
}
