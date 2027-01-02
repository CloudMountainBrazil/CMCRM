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
import { sql } from "kysely";
import { Logger } from "@nestjs/common";

export interface ErroDoContrato {
  error: string;
  message: string;
  details?: string[];
  /** `unknown_event`: o nome recebido, truncado e reduzido a `[A-Za-z0-9_.-]` (A3). */
  event?: string;
  /** `invalid_payload` por `details` (A4): `details.<chave>`, ou `details` quando é o objeto todo. */
  field?: string;
  reason?: MotivoDeDetails;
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
  // Obra 2 (16/11/2026) — catálogo novo do PreSales (`/tmp/cmcrm-obra/CATALOGO-EVENTOS.md`): 13
  // nomes que enriquecem a timeline. Nenhum move o ciclo da demanda (`TRANSICAO` null) e nenhum
  // mexe na etapa da oportunidade (fora de `ETAPA_DO_EVENTO`).
  "analysis_completed",
  "analysis_failed",
  "section_reanalyzed",
  "conformity_updated",
  "documents_added",
  "proposal_generated",
  "proposal_submitted",
  "proposal_step_approved",
  "poc_created",
  "poc_pending_approval",
  "poc_lost",
  "requirements_reviewed",
  "project_canceled",
  // Adendo A6 (17/11/2026, decisão D8 do dono): edição de requisitos já revisados volta o status a
  // "pendente" no PreSales e o avisa aqui. 29º nome do catálogo.
  "requirements_review_reopened",
  // CRM-DISC (07/12/2026, decisão do dono "Avisar o CRM"): o PreSales DESCARTOU um rascunho de
  // proposta que já tinha entregue aqui. 30º nome do catálogo. O CRM não apaga nada: marca.
  "proposal_discarded",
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
  // Os 13 novos: marco só quando o PreSales declara. `analysis_completed` e `proposal_generated`
  // trazem `true` explícito na 1ª ocorrência do projeto — o padrão não adivinha qual é a 1ª.
  analysis_completed: false,
  analysis_failed: false,
  section_reanalyzed: false,
  conformity_updated: false,
  documents_added: false,
  proposal_generated: false,
  proposal_submitted: false,
  proposal_step_approved: false,
  poc_created: false,
  poc_pending_approval: false,
  poc_lost: false,
  requirements_reviewed: false,
  project_canceled: false,
  requirements_review_reopened: false,
  proposal_discarded: false,
};

export type AvisoDoEvento = "sempre" | "se_marco" | "nunca";

/**
 * Quando o evento acende o sino do vendedor (catálogo, coluna "Sino").
 *
 * `is_milestone` passa a significar só "selo de marco na timeline e gatilho do sino quando o
 * evento é `se_marco`". Os oito do A1 continuam `se_marco`. `proposal_sent` e `proposal_rejected`
 * (A8) passaram a `sempre` em S-INT-05 (07/12/2026): o CMPCP não envia `is_milestone` nesses dois
 * eventos, então `se_marco` os deixava sem sino. `sempre` é o resultado do CLIENTE ou da POC, que o vendedor precisa saber mesmo que o
 * PreSales não marque como marco; `nunca` é atividade que só povoa a timeline.
 */
export const AVISO_DO_EVENTO: Record<NomeDeEvento, AvisoDoEvento> = {
  assigned: "se_marco",
  reassigned: "se_marco",
  in_analysis: "se_marco",
  returned: "se_marco",
  cancellation_ack: "se_marco",
  completed: "se_marco",
  sla_breached: "se_marco",
  proposal_ready: "se_marco",
  // A8 (17/11/2026): o dono quer o sino nestes dois eventos. S-INT-05 (07/12/2026): `se_marco`
  // pressupunha que quem manda declara o marco, mas o CMPCP não envia `is_milestone` aqui
  // (crmEventosDaProposta.ts) e o sino nunca acendia. `sempre` não depende de quem chama.
  proposal_rejected: "sempre",
  proposal_sent: "sempre",
  proposal_accepted: "sempre",
  proposal_declined: "sempre",
  poc_started: "nunca",
  poc_accepted: "sempre",
  pricing_ready: "nunca",
  // Só a 1ª análise do projeto avisa: o PreSales manda `is_milestone: true` nela e `false` (ou
  // nada) nas seguintes, e é isso que faz a 2ª não criar notificação.
  analysis_completed: "se_marco",
  analysis_failed: "nunca",
  section_reanalyzed: "nunca",
  conformity_updated: "nunca",
  documents_added: "nunca",
  proposal_generated: "nunca",
  proposal_submitted: "nunca",
  proposal_step_approved: "nunca",
  poc_created: "nunca",
  poc_pending_approval: "nunca",
  poc_lost: "sempre",
  requirements_reviewed: "nunca",
  project_canceled: "nunca",
  requirements_review_reopened: "nunca",
  proposal_discarded: "nunca",
};

/** avisa = sempre || (se_marco && is_milestone). */
export function deveAvisarNoSino(evento: NomeDeEvento, isMilestone: boolean): boolean {
  const regra = AVISO_DO_EVENTO[evento];
  return regra === "sempre" || (regra === "se_marco" && isMilestone);
}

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
  analysis_completed: null,
  analysis_failed: null,
  section_reanalyzed: null,
  conformity_updated: null,
  documents_added: null,
  proposal_generated: null,
  proposal_submitted: null,
  proposal_step_approved: null,
  poc_created: null,
  poc_pending_approval: null,
  poc_lost: null,
  requirements_reviewed: null,
  project_canceled: null,
  requirements_review_reopened: null,
  proposal_discarded: null,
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
 * não uma repetição. O PreSales também aceita o repasse em `in_analysis` (não muda o status, só o
 * responsável); em estado terminal ele recusa, e o 409 daqui acompanha. O serviço NÃO aplica
 * `TRANSICAO.reassigned` ao estado: só troca o responsável (ver `registrarEvento`).
 */
export function avaliarOrdem(atual: EstadoRemoto | null, evento: NomeDeEvento): VereditoDeOrdem {
  const alvo = TRANSICAO[evento];
  if (!alvo) return "aplicar";
  const de: EstadoRemoto = atual ?? "queued";
  if (evento === "reassigned" && de === "in_analysis") return "aplicar";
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

// ─── details: o que cada evento pode carregar (obra 2, A4/A5) ──────────────────────────────────

export type MotivoDeDetails =
  "unknown_key" | "type" | "range" | "required" | "too_large" | "not_flat";

export type ValorDeDetail = string | number | boolean;
export type DetailsDoEvento = Record<string, ValorDeDetail>;

/**
 * Como uma chave de `details` é lida. `pct` é número de 0 a 100 com no máximo uma casa; `date` é
 * `YYYY-MM-DD`; `ref` é id opaco `^[A-Za-z0-9_-]{1,64}$`; `slug` é `^[a-z_]{1,40}$`.
 */
export type RegraDeChave =
  | { tipo: "int"; min: number; max: number; obrigatoria?: boolean }
  | { tipo: "pct"; obrigatoria?: boolean }
  | { tipo: "bool"; obrigatoria?: boolean }
  | { tipo: "date"; obrigatoria?: boolean }
  | { tipo: "ref"; obrigatoria?: boolean }
  | { tipo: "slug"; obrigatoria?: boolean }
  | { tipo: "text"; max: number; obrigatoria?: boolean }
  | { tipo: "enum"; valores: readonly string[]; obrigatoria?: boolean };

/** Tamanho máximo de `details` serializado, em bytes (A5). */
export const DETAILS_MAX_BYTES = 2048;

const inteiro = (min: number, max: number, obrigatoria = false): RegraDeChave => ({
  tipo: "int",
  min,
  max,
  obrigatoria,
});
const pct: RegraDeChave = { tipo: "pct" };
const pctObrigatorio: RegraDeChave = { tipo: "pct", obrigatoria: true };
const booleano = (obrigatoria = false): RegraDeChave => ({ tipo: "bool", obrigatoria });
const data: RegraDeChave = { tipo: "date" };
const ref = (obrigatoria = false): RegraDeChave => ({ tipo: "ref", obrigatoria });
const slug = (obrigatoria = false): RegraDeChave => ({ tipo: "slug", obrigatoria });
/** Texto livre curto (nome de exibição): 1 a `max` caracteres, sem caractere de controle. */
const texto = (max: number, obrigatoria = false): RegraDeChave => ({
  tipo: "text",
  max,
  obrigatoria,
});
const enumerado = (valores: readonly string[], obrigatoria = false): RegraDeChave => ({
  tipo: "enum",
  valores,
  obrigatoria,
});

const VERSAO = inteiro(1, 999);
const VERSAO_OBRIGATORIA = inteiro(1, 999, true);
const ETAPAS = inteiro(1, 20);

/**
 * FONTE ÚNICA das chaves de `details`: a validação do POST e o `details_keys` do `event-catalog`
 * leem esta tabela — nenhum dos dois tem lista própria.
 *
 * Nos 15 eventos que já existiam, TODA chave é opcional: um PreSales antigo, que não manda
 * `details`, continua recebendo 202. A obrigatoriedade (`obrigatoria`) só existe nos 13 novos.
 */
export const DETALHES_DO_EVENTO: Record<NomeDeEvento, Readonly<Record<string, RegraDeChave>>> = {
  assigned: {
    documents_count: inteiro(0, 500),
    assignment_mode: enumerado(["manual", "auto", "directed"]),
  },
  reassigned: { assignment_mode: enumerado(["manual", "directed"]) },
  in_analysis: { documents_count: inteiro(0, 500) },
  returned: {},
  cancellation_ack: {},
  completed: {},
  sla_breached: { sla_stage: slug(), overdue_minutes: inteiro(0, 525600) },
  proposal_ready: { proposal_version: VERSAO, approval_stages: ETAPAS },
  proposal_rejected: { proposal_version: VERSAO, findings_count: inteiro(0, 200) },
  proposal_sent: { proposal_version: VERSAO, validity_days: inteiro(0, 365) },
  proposal_accepted: { proposal_version: VERSAO, days_since_sent: inteiro(0, 3650) },
  proposal_declined: { proposal_version: VERSAO, days_since_sent: inteiro(0, 3650) },
  poc_started: {
    poc_id: ref(),
    criteria_count: inteiro(0, 500),
    equipment_count: inteiro(0, 500),
    planned_end: data,
  },
  poc_accepted: {
    poc_id: ref(),
    test_cases_approved: inteiro(0, 1000),
    test_cases_total: inteiro(0, 1000),
    duration_days: inteiro(0, 3650),
  },
  pricing_ready: { sheet_id: ref(), lines_count: inteiro(0, 5000), lines_priced_pct: pct },
  analysis_completed: {
    first: booleano(true),
    analysis_version: inteiro(1, 9999, true),
    review_points: inteiro(0, 5000, true),
    conformity_pct: pct,
    requirements_count: inteiro(0, 5000),
    customer_confirmation_count: inteiro(0, 5000),
    bom_items_count: inteiro(0, 5000),
    risks_count: inteiro(0, 1000),
    documents_read: inteiro(0, 500),
    duration_seconds: inteiro(0, 86400),
  },
  analysis_failed: { attempts: inteiro(1, 20), duration_seconds: inteiro(0, 86400) },
  section_reanalyzed: { section: slug(true), review_points: inteiro(0, 5000) },
  conformity_updated: {
    conformity_pct: pctObrigatorio,
    conformity_pct_before: pct,
    review_points: inteiro(0, 5000),
  },
  documents_added: { documents_count: inteiro(1, 500, true), total_documents: inteiro(0, 1000) },
  proposal_generated: {
    proposal_version: VERSAO_OBRIGATORIA,
    first: booleano(true),
    origin: enumerado(["generated", "reopened"], true),
    items_count: inteiro(0, 5000),
  },
  proposal_submitted: { proposal_version: VERSAO_OBRIGATORIA, approval_stages: ETAPAS },
  proposal_step_approved: {
    proposal_version: VERSAO_OBRIGATORIA,
    step: inteiro(1, 20, true),
    steps_total: inteiro(1, 20, true),
    // CRM-FINAL1 D3: OPCIONAL. Nome de exibição de quem aprovou ESTA etapa; sem ele o CRM
    // mostra "Etapa N de M aprovada em …" sem nome.
    approver_name: texto(120),
    // CRM-FINAL2 D3: OPCIONAL. Papel/cargo de quem aprovou ESTA etapa (1 a 120, sem controle).
    approver_role: texto(120),
  },
  poc_created: { poc_id: ref(true), planned_start: data, planned_end: data },
  poc_pending_approval: { poc_id: ref(true), decision: enumerado(["won", "lost"], true) },
  poc_lost: {
    poc_id: ref(true),
    test_cases_approved: inteiro(0, 1000),
    test_cases_total: inteiro(0, 1000),
    duration_days: inteiro(0, 3650),
  },
  requirements_reviewed: {
    review_status: enumerado(["reviewed", "approved"], true),
    conformity_pct: pct,
    review_points: inteiro(0, 5000),
  },
  project_canceled: { previous_status: slug(true) },
  requirements_review_reopened: {
    origin: enumerado(["edit", "section_reanalysis", "analysis", "unmarked"], true),
    conformity_pct: pct,
    review_points: inteiro(0, 5000),
  },
  // CRM-DISC: qual proposta do PreSales (id) e qual versão do CONTRATO (não a do CRM) saiu de cena.
  proposal_discarded: { presales_proposal_id: ref(true), version: VERSAO_OBRIGATORIA },
};

/** `details_keys` do `GET /event-catalog`: as chaves aceitas por evento, derivadas da tabela acima. */
export function chavesDeDetailsPorEvento(): Record<NomeDeEvento, string[]> {
  return Object.fromEntries(EVENTOS.map((e) => [e, Object.keys(DETALHES_DO_EVENTO[e])])) as Record<
    NomeDeEvento,
    string[]
  >;
}

/** O corpo do `GET /event-catalog` (A2). `events` continua lista de textos. */
export function catalogoDeEventos() {
  return {
    contract: "cmcrm-inbound.v1",
    events: [...EVENTOS],
    details: true,
    details_keys: chavesDeDetailsPorEvento(),
  };
}

const REF = /^[A-Za-z0-9_-]{1,64}$/;
const SLUG = /^[a-z_]{1,40}$/;
const DATA = /^(\d{4})-(\d{2})-(\d{2})$/;

type ProblemaDeDetail = { motivo: MotivoDeDetails; mensagem: string };

/** `null` = o valor está conforme a regra. */
function problemaDoValor(valor: unknown, regra: RegraDeChave): ProblemaDeDetail | null {
  if (valor !== null && typeof valor === "object") {
    return {
      motivo: "not_flat",
      mensagem: "details só aceita valores simples (sem objeto nem lista).",
    };
  }
  switch (regra.tipo) {
    case "int":
      if (typeof valor !== "number" || !Number.isInteger(valor)) {
        return { motivo: "type", mensagem: "deve ser um número inteiro." };
      }
      return valor < regra.min || valor > regra.max
        ? { motivo: "range", mensagem: `deve estar entre ${regra.min} e ${regra.max}.` }
        : null;
    case "pct": {
      if (typeof valor !== "number" || !Number.isFinite(valor)) {
        return { motivo: "type", mensagem: "deve ser um número." };
      }
      const umaCasa = Math.abs(valor * 10 - Math.round(valor * 10)) < 1e-9;
      return valor < 0 || valor > 100 || !umaCasa
        ? { motivo: "range", mensagem: "deve estar entre 0 e 100, com no máximo 1 casa decimal." }
        : null;
    }
    case "bool":
      return typeof valor === "boolean" ? null : { motivo: "type", mensagem: "deve ser booleano." };
    case "date": {
      const m = typeof valor === "string" ? DATA.exec(valor) : null;
      if (!m) return { motivo: "type", mensagem: "deve ser uma data YYYY-MM-DD." };
      const d = new Date(`${valor as string}T00:00:00Z`);
      const real =
        !Number.isNaN(d.getTime()) &&
        d.getUTCFullYear() === Number(m[1]) &&
        d.getUTCMonth() + 1 === Number(m[2]) &&
        d.getUTCDate() === Number(m[3]);
      return real ? null : { motivo: "range", mensagem: "não é uma data do calendário." };
    }
    case "ref":
      return typeof valor === "string" && REF.test(valor)
        ? null
        : { motivo: "type", mensagem: "deve ser um id de até 64 caracteres [A-Za-z0-9_-]." };
    case "slug":
      return typeof valor === "string" && SLUG.test(valor)
        ? null
        : { motivo: "type", mensagem: "deve ser um slug de até 40 caracteres [a-z_]." };
    case "text": {
      if (typeof valor !== "string") return { motivo: "type", mensagem: "deve ser um texto." };
      // eslint-disable-next-line no-control-regex -- recusa justamente caractere de controle
      if (valor.trim().length === 0 || /[\u0000-\u001f\u007f]/.test(valor)) {
        return { motivo: "type", mensagem: "deve ser um texto sem quebra de linha nem controle." };
      }
      return valor.length > regra.max
        ? { motivo: "range", mensagem: `deve ter no máximo ${regra.max} caracteres.` }
        : null;
    }
    case "enum":
      if (typeof valor !== "string") return { motivo: "type", mensagem: "deve ser um texto." };
      return regra.valores.includes(valor)
        ? null
        : { motivo: "range", mensagem: `deve ser um de: ${regra.valores.join(", ")}.` };
  }
}

/**
 * Valida `details` contra a tabela do evento. Roda ANTES da reserva de idempotência (como o resto
 * da validação): um corpo que nunca vai ser aceito não pode consumir a chave.
 *
 * Devolve só o primeiro problema — `field` aponta uma chave, e quem corrige uma de cada vez não
 * precisa de uma lista que o contrato não declara.
 */
export function validarDetails(
  evento: NomeDeEvento,
  bruto: unknown,
): Validacao<DetailsDoEvento | undefined> {
  const recusa = (field: string, motivo: MotivoDeDetails, mensagem: string): Validacao<never> => ({
    ok: false,
    erro: { error: "invalid_payload", field, reason: motivo, message: mensagem },
  });

  if (bruto === undefined || bruto === null) {
    const faltando = Object.entries(DETALHES_DO_EVENTO[evento]).find(([, r]) => r.obrigatoria);
    return faltando
      ? recusa(
          `details.${faltando[0]}`,
          "required",
          `details.${faltando[0]} é obrigatório em ${evento}.`,
        )
      : { ok: true, valor: undefined };
  }
  if (!ehObjeto(bruto)) {
    return recusa("details", "not_flat", "details deve ser um objeto simples.");
  }
  if (Buffer.byteLength(JSON.stringify(bruto), "utf8") > DETAILS_MAX_BYTES) {
    return recusa("details", "too_large", `details excede ${DETAILS_MAX_BYTES} bytes.`);
  }

  const regras = DETALHES_DO_EVENTO[evento];
  const saida: DetailsDoEvento = {};
  for (const [chave, valor] of Object.entries(bruto)) {
    const regra = Object.hasOwn(regras, chave) ? regras[chave] : undefined;
    if (!regra) {
      return recusa(`details.${chave}`, "unknown_key", `details.${chave} não existe em ${evento}.`);
    }
    if (valor === null || valor === undefined) {
      return recusa(
        `details.${chave}`,
        "type",
        `details.${chave} não aceita null; omita a chave quando não há valor.`,
      );
    }
    const problema = problemaDoValor(valor, regra);
    if (problema) {
      return recusa(`details.${chave}`, problema.motivo, `details.${chave} ${problema.mensagem}`);
    }
    saida[chave] = valor as ValorDeDetail;
  }
  for (const [chave, regra] of Object.entries(regras)) {
    if (regra.obrigatoria && !Object.hasOwn(saida, chave)) {
      return recusa(`details.${chave}`, "required", `details.${chave} é obrigatório em ${evento}.`);
    }
  }
  return { ok: true, valor: Object.keys(saida).length > 0 ? saida : undefined };
}

/** O nome do evento que a recusa devolve: truncado em 64 e reduzido a `[A-Za-z0-9_.-]` (A3). */
export function nomeSeguroDeEvento(bruto: unknown): string {
  return typeof bruto === "string" ? bruto.slice(0, 64).replace(/[^A-Za-z0-9_.-]/g, "") : "";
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
  /** Obra 2: dados do fato, já conferidos contra `DETALHES_DO_EVENTO`. Ausente = nada a gravar. */
  details?: DetailsDoEvento;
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
  if (nome === "") {
    erros.push("event é obrigatório");
  } else if (!EVENTOS.includes(nome as NomeDeEvento)) {
    // A3: nome desconhecido tem erro PRÓPRIO — o PreSales distingue "o CMCRM ainda não conhece
    // este evento" (versão antiga, não adianta reenviar) de um corpo malformado.
    return {
      ok: false,
      erro: {
        error: "unknown_event",
        event: nomeSeguroDeEvento(nome),
        message: "Este evento não faz parte do catálogo do contrato. Consulte GET /event-catalog.",
      },
    };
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

  const detalhes = validarDetails(nome as NomeDeEvento, corpo.details);
  if (!detalhes.ok) return detalhes;

  return {
    ok: true,
    valor: {
      event: nome as NomeDeEvento,
      details: detalhes.valor,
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
  changed_at?: string;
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

  const mudouEm = instanteOpcional(corpo.changed_at, erros);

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
      changed_at: mudouEm,
    },
  };
}

/** Texto do aviso que o vendedor lê no sino. Um por evento, porque "evento X" não é notícia. */
export function tituloDoMarco(evento: NomeDeEvento, oportunidade: string): string {
  switch (evento) {
    case "assigned":
      return `Pré-vendas assumiu a demanda de ${oportunidade}`;
    case "reassigned":
      return `A demanda de ${oportunidade} passou para outra pessoa no CMPCP`;
    case "in_analysis":
      return `A análise técnica de ${oportunidade} começou`;
    case "returned":
      return `O CMPCP devolveu a demanda de ${oportunidade}`;
    case "cancellation_ack":
      return `O cancelamento da demanda de ${oportunidade} foi confirmado`;
    case "completed":
      return `O CMPCP concluiu a demanda de ${oportunidade}`;
    case "proposal_ready":
      return tituloDaPropostaEntregue(oportunidade);
    case "sla_breached":
      return `O prazo da demanda de ${oportunidade} venceu`;
    case "poc_started":
      return `A POC de ${oportunidade} começou`;
    case "poc_accepted":
      return `A POC de ${oportunidade} terminou com resultado ganho`;
    case "poc_lost":
      return `A POC de ${oportunidade} terminou com resultado perdido`;
    case "analysis_completed":
      return `A análise por IA de ${oportunidade} foi concluída`;
    case "pricing_ready":
      return `A precificação de ${oportunidade} ficou pronta`;
    case "proposal_sent":
      // CRM-ENT: o PreSales ENTREGA a proposta ao CRM; quem fala com o cliente é o vendedor.
      return tituloDaPropostaEntregue(oportunidade);
    case "proposal_accepted":
      return `O cliente aceitou a proposta de ${oportunidade}`;
    case "proposal_rejected":
      return `A proposta de ${oportunidade} foi recusada`;
    case "proposal_declined":
      return `O cliente recusou a proposta de ${oportunidade}`;
    default:
      return `Novidade na demanda de ${oportunidade}`;
  }
}

/**
 * Aviso aos administradores quando o PreSales cria a oportunidade aqui (CRM-F3N).
 *
 * CRM-ENT (interpretação da gerente, 07/12/2026): se a oportunidade JÁ nasce com responsável
 * (empresa com dono), não há o que atribuir e o aviso diz só que ela chegou. Sem responsável,
 * continua pedindo a atribuição.
 */
export function tituloDaOportunidadeVindaDoPresales(
  oportunidade: string,
  comResponsavel = false,
): string {
  const base = `Nova oportunidade vinda do CMPCP: ${oportunidade}`;
  return comResponsavel ? base : `${base} — atribua um responsável`;
}

/** O título do aviso quando o PreSales ENTREGA a proposta no CRM (CRM-ENT). */
export function tituloDaPropostaEntregue(oportunidade: string): string {
  return `Proposta entregue pelo CMPCP: ${oportunidade}`;
}

/**
 * O corpo do aviso de entrega: "Versão N · R$ 1.234,56". Proposta sem valor (tipo técnico ou
 * total 0) NÃO mostra "R$ 0,00": diz "Versão N · proposta técnica" ou só "Versão N".
 */
export function corpoDaPropostaEntregue(entrada: {
  versao: number;
  moeda: string;
  total: number;
  tipo?: string | null;
  semPreco?: boolean;
}): string {
  const versao = `Versão ${entrada.versao}`;
  if (entrada.tipo === "technical") return `${versao} · proposta técnica`;
  if (entrada.semPreco) return `${versao} · sem preço`;
  if (!Number.isFinite(entrada.total) || entrada.total <= 0) return versao;
  let valor: string;
  try {
    valor = entrada.total.toLocaleString("pt-BR", { style: "currency", currency: entrada.moeda });
  } catch {
    valor = `${entrada.moeda} ${entrada.total.toLocaleString("pt-BR", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
  }
  return `${versao} · ${valor}`;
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

export interface ItemDeProposta {
  code?: string;
  description: string;
  quantity: number;
  unit_price: number;
  discount_percent: number;
  line_total: number;
  /**
   * CRM-ENT2: opcionais do item. AUSENTES quando o envelope não os traz (nunca zero). Margem, custo
   * e markup não estão aqui de propósito: o contrato diz que nunca vêm, e se vierem são ignorados.
   */
  part_number?: string;
  manufacturer?: string;
  unit?: string;
  category?: string;
  specification?: string;
  confidence?: number;
  tax_percent?: number;
  taxes?: ImpostosDoItem;
  /** LOTE24: CBS e IBS da linha, em valor. */
  ibs_cbs?: CbsIbs;
}

export const MARCAS_DE_CBS_IBS = ["informativo", "soma ao preco"] as const;

/**
 * LOTE24: CBS e IBS como o CMPCP manda (moeda da proposta). "soma ao preco" já está dentro de
 * `line_total`/`total_value`; "informativo" não está. O CMCRM nunca soma nem calcula.
 */
export interface CbsIbs {
  marca: (typeof MARCAS_DE_CBS_IBS)[number];
  cbs: number;
  ibs: number;
  ibs_uf?: number;
  ibs_mun?: number;
}

/**
 * LOTE24/25: o que não fecha no CBS/IBS recebido, em texto para a pessoa. Nada é recusado nem
 * alterado: grava o que veio e leva a divergência às Pendências. O formato manda 2 casas e não
 * declara folga, então a conta é em centavos inteiros (diferença de 1 centavo aparece). Linha sem
 * o campo conta como zero: o CMPCP não manda total parcial.
 */
export function divergenciasDeCbsIbs(
  total: CbsIbs | undefined,
  linhas: ReadonlyArray<CbsIbs | undefined>,
  impostos: { cbs?: number; ibs?: number } = {},
): string[] {
  if (!total) return [];
  const centavos = (n: number | undefined) => Math.round((n ?? 0) * 100);
  const reparte = (v: CbsIbs) =>
    v.ibs_uf === undefined ||
    v.ibs_mun === undefined ||
    centavos(v.ibs_uf) + centavos(v.ibs_mun) === centavos(v.ibs);
  const achados: string[] = [];
  for (const k of ["cbs", "ibs"] as const) {
    const nome = k.toUpperCase();
    const soma = linhas.reduce((n, l) => n + centavos(l?.[k]), 0);
    if (soma !== centavos(total[k])) {
      achados.push(`A soma de ${nome} das linhas é diferente do total da proposta.`);
    }
    if (impostos[k] !== undefined && centavos(impostos[k]) !== centavos(total[k])) {
      achados.push(`O CMPCP mandou dois totais diferentes de ${nome}.`);
    }
  }
  if (!reparte(total) || linhas.some((l) => l && !reparte(l))) {
    achados.push("IBS do estado mais o do município é diferente do IBS.");
  }
  return achados;
}

/**
 * LOTE27: a mesma pergunta de `divergenciasDeCbsIbs`, feita no banco, para a consulta filtrar antes
 * de qualquer corte. Quem mudar uma muda a outra (`lote25-pendencia-cbs.spec.ts` compara as duas).
 * `p` é o apelido de `proposals` na consulta. O `numeric` guarda os centavos exatos.
 */
export function cbsIbsNaoFechaNoBanco() {
  const centavos = (expr: string) => `round(coalesce((${expr})::numeric, 0) * 100)`;
  const chave = (v: string, k: string) => centavos(`${v} ->> '${k}'`);
  const reparte = (v: string) => {
    const soma = [chave(v, "ibs_uf"), chave(v, "ibs_mun")].join(" + ");
    return `(${v} ->> 'ibs_uf' is not null and ${v} ->> 'ibs_mun' is not null and ${soma} <> ${chave(v, "ibs")})`;
  };
  const porImposto = (["cbs", "ibs"] as const).map((k) => {
    const total = chave("p.ibs_cbs", k);
    const linha = chave("i.ibs_cbs", k);
    const informado = centavos(`p.${k}_value`);
    return [
      `(select coalesce(sum(${linha}), 0) from proposal_items i where i.proposal_id = p.id) <> ${total}`,
      `(p.${k}_value is not null and ${informado} <> ${total})`,
    ].join(" or ");
  });
  const naLinha = `exists (select 1 from proposal_items i where i.proposal_id = p.id and ${reparte("i.ibs_cbs")})`;
  const algum = [...porImposto, reparte("p.ibs_cbs"), naLinha].join(" or ");
  const condicao = `(p.ibs_cbs is not null and (${algum}))`;
  return sql<boolean>`${sql.raw(condicao)}`;
}

/** Chaves sempre na mesma ordem: a reentrega compara texto com texto. */
export function cbsIbsEmOrdem(v: CbsIbs): CbsIbs {
  return {
    marca: v.marca,
    cbs: v.cbs,
    ibs: v.ibs,
    ...(v.ibs_uf !== undefined ? { ibs_uf: v.ibs_uf } : {}),
    ...(v.ibs_mun !== undefined ? { ibs_mun: v.ibs_mun } : {}),
  };
}

export interface ImpostosDoItem {
  icms?: number;
  ipi?: number;
  /** Valor do IPI do item, como o CMPCP manda (moeda da proposta). O CMCRM não calcula nem soma. */
  ipi_value?: number;
  pis_cofins?: number;
  iss?: number;
  st?: boolean;
}

export const FONTES_DO_BOM = ["pricing_sheet", "manual_table"] as const;
export type FonteDoBom = (typeof FONTES_DO_BOM)[number];

export interface DocumentoDeProposta {
  filename: string;
  mime_type: string;
  size_bytes?: number;
  sha256: string;
}

export interface PropostaValidada {
  changed_at?: string;
  proposal_chain_id?: string;
  presales_proposal_id: string;
  version: number;
  status: StatusDeProposta;
  proposal_type?: string;
  total_value: number;
  /** R2-07: opcionais, na moeda da proposta. */
  net_total_value?: number;
  cbs?: number;
  ibs?: number;
  /** LOTE24: total de CBS e IBS com a marca; CMPCP antigo não manda. */
  ibs_cbs?: CbsIbs;
  currency: string;
  /** CRM-FINAL3: o envelope não trouxe `currency` — a reentrega mantém a moeda gravada. */
  currency_ausente?: boolean;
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
  /** CRM-ENT2: opcionais da raiz. `tax_included` true = preço unitário e total de linha já incluem imposto. */
  tax_included?: boolean;
  delivery_days?: number;
  commercial_assumptions?: string;
  exclusions?: string;
  bom_source?: FonteDoBom;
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

/** Tetos de tamanho dos textos opcionais (CRM-ENT2): cortam o absurdo, não o conteúdo de verdade. */
const MAX_CAMPO_CURTO = 200;
const MAX_ESPECIFICACAO = 4000;
const MAX_TEXTO_COMERCIAL = 4000;

/** Texto opcional com tipo estrito (recusa número/objeto) e teto de tamanho (corta, não recusa). */
function textoComTeto(
  v: unknown,
  campo: string,
  teto: number,
  erros: string[],
): string | undefined {
  return textoOpcional(v, campo, erros)?.slice(0, teto);
}

/** Número opcional dentro de [min, max], arredondado a `casas` casas decimais. */
function numeroNaFaixa(
  v: unknown,
  campo: string,
  min: number,
  max: number,
  casas: number,
  erros: string[],
): number | undefined {
  if (v === undefined || v === null) return undefined;
  const n = numero(v, campo, erros);
  if (n === null) return undefined;
  if (n < min || n > max) {
    erros.push(`${campo} deve estar entre ${min} e ${max}`);
    return undefined;
  }
  const f = 10 ** casas;
  return Math.round(n * f) / f;
}

function booleanoOpcional(v: unknown, campo: string, erros: string[]): boolean | undefined {
  if (v === undefined || v === null) return undefined;
  if (typeof v !== "boolean") {
    erros.push(`${campo} deve ser verdadeiro ou falso`);
    return undefined;
  }
  return v;
}

function impostosDoItem(v: unknown, campo: string, erros: string[]): ImpostosDoItem | undefined {
  if (v === undefined || v === null) return undefined;
  if (!ehObjeto(v)) {
    erros.push(`${campo} deve ser objeto`);
    return undefined;
  }
  // Só as chaves conhecidas: o que mais vier é descartado, como todo o resto do envelope.
  const out: ImpostosDoItem = {};
  for (const chave of ["icms", "ipi", "pis_cofins", "iss"] as const) {
    const n = numeroNaFaixa(v[chave], `${campo}.${chave}`, 0, 100, 2, erros);
    if (n !== undefined) out[chave] = n;
  }
  const ipiValor = numeroNaFaixa(v.ipi_value, `${campo}.ipi_value`, 0, 1e12, 2, erros);
  if (ipiValor !== undefined) out.ipi_value = ipiValor;
  const st = booleanoOpcional(v.st, `${campo}.st`, erros);
  if (st !== undefined) out.st = st;
  return Object.keys(out).length > 0 ? out : undefined;
}

function cbsIbs(v: unknown, campo: string, erros: string[]): CbsIbs | undefined {
  if (v === undefined || v === null) return undefined;
  if (!ehObjeto(v)) {
    erros.push(`${campo} deve ser objeto`);
    return undefined;
  }
  const marca = MARCAS_DE_CBS_IBS.find((m) => m === v.marca);
  if (!marca) erros.push(`${campo}.marca deve ser um de: ${MARCAS_DE_CBS_IBS.join(", ")}`);
  const valor = (chave: string) => numeroNaFaixa(v[chave], `${campo}.${chave}`, 0, 1e12, 2, erros);
  const cbs = valor("cbs");
  const ibs = valor("ibs");
  const uf = valor("ibs_uf");
  const mun = valor("ibs_mun");
  if (v.cbs === undefined || v.cbs === null) erros.push(`${campo}.cbs é obrigatório`);
  if (v.ibs === undefined || v.ibs === null) erros.push(`${campo}.ibs é obrigatório`);
  if (!marca || cbs === undefined || ibs === undefined) return undefined;
  return cbsIbsEmOrdem({ marca, cbs, ibs, ibs_uf: uf, ibs_mun: mun });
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
    part_number: textoComTeto(v.part_number, `${campo}.part_number`, MAX_CAMPO_CURTO, erros),
    manufacturer: textoComTeto(v.manufacturer, `${campo}.manufacturer`, MAX_CAMPO_CURTO, erros),
    unit: textoComTeto(v.unit, `${campo}.unit`, 40, erros),
    category: textoComTeto(v.category, `${campo}.category`, MAX_CAMPO_CURTO, erros),
    specification: textoComTeto(
      v.specification,
      `${campo}.specification`,
      MAX_ESPECIFICACAO,
      erros,
    ),
    confidence: numeroNaFaixa(v.confidence, `${campo}.confidence`, 0, 1, 4, erros),
    tax_percent: numeroNaFaixa(v.tax_percent, `${campo}.tax_percent`, 0, 100, 2, erros),
    taxes: impostosDoItem(v.taxes, `${campo}.taxes`, erros),
    ibs_cbs: cbsIbs(v.ibs_cbs, `${campo}.ibs_cbs`, erros),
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

/** Diferença de relógio aceita entre o CMPCP e o CRM. */
export const TOLERANCIA_DE_RELOGIO_MS = 5 * 60_000;

/**
 * `changed_at`: quando o fato aconteceu na origem. Ausente é aceito. No futuro além da tolerância
 * vale a hora do recebimento, com aviso: gravado, deixaria como `stale` tudo o que viesse depois.
 */
function instanteOpcional(v: unknown, erros: string[]): string | undefined {
  if (v === undefined || v === null) return undefined;
  const instante = instanteObrigatorio(v, "changed_at", erros) ?? undefined;
  const agora = Date.now();
  if (!instante || Date.parse(instante) <= agora + TOLERANCIA_DE_RELOGIO_MS) return instante;
  new Logger("PresalesInbound").warn(
    `changed_at no futuro (${new Date(instante).toISOString()}): usada a hora do recebimento. Confira o relógio do CMPCP.`,
  );
  return new Date(agora).toISOString();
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

  // R2-07: `total_value` pode faltar (proposta sem preço); vale só sem item ou só técnica.
  const semTotal = corpo.total_value === undefined || corpo.total_value === null;
  const total = semTotal ? 0 : numero(corpo.total_value, "total_value", erros);
  if (total !== null && total < 0) erros.push("total_value não pode ser negativo");

  const opcional = (v: unknown, campo: string) => {
    if (v === undefined || v === null) return undefined;
    const n = numero(v, campo, erros);
    if (n !== null && n < 0) erros.push(`${campo} não pode ser negativo`);
    return n ?? undefined;
  };
  const liquido = opcional(corpo.net_total_value, "net_total_value");
  const tributos = (corpo.taxes ?? {}) as { cbs?: unknown; ibs?: unknown };
  const cbs = opcional(tributos.cbs, "taxes.cbs");
  const ibs = opcional(tributos.ibs, "taxes.ibs");
  const totalCbsIbs = cbsIbs(corpo.ibs_cbs, "ibs_cbs", erros);

  // CRM-FINAL3: moeda é código ISO 4217 de 3 letras (BRL, USD, EUR...). Ausente não é BRL: na
  // reentrega da mesma versão vale a moeda já gravada (`currency_ausente`); sem nenhuma, BRL.
  const moedaInformada = textoOpcional(corpo.currency, "currency", erros);
  const moeda = moedaInformada ?? "BRL";
  if (!/^[A-Za-z]{3}$/.test(moeda)) erros.push("currency deve ser um código ISO 4217 de 3 letras");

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
  if (semTotal && tipo !== "technical" && itens.length > 0) {
    erros.push("total_value é obrigatório em proposta com itens que não seja technical");
  }
  const validade = dataCivil(corpo.valid_until, "valid_until", erros);
  const pagamento = textoOpcional(corpo.payment_terms, "payment_terms", erros);
  const entrega = textoOpcional(corpo.delivery_terms, "delivery_terms", erros);
  const link = textoOpcional(corpo.link, "link", erros);
  // CRM-ENT2: opcionais da raiz, lidos AQUI pelo mesmo motivo dos de cima (acumulam erro).
  const impostoIncluso = booleanoOpcional(corpo.tax_included, "tax_included", erros);
  const prazoEmDias = inteiroOpcional(corpo.delivery_days, "delivery_days", erros);
  if (prazoEmDias !== undefined && (prazoEmDias < 0 || prazoEmDias > 3650)) {
    erros.push("delivery_days deve estar entre 0 e 3650");
  }
  const premissas = textoComTeto(
    corpo.commercial_assumptions,
    "commercial_assumptions",
    MAX_TEXTO_COMERCIAL,
    erros,
  );
  const exclusoes = textoComTeto(corpo.exclusions, "exclusions", MAX_TEXTO_COMERCIAL, erros);
  const origemDoBom = textoOpcional(corpo.bom_source, "bom_source", erros);
  if (origemDoBom !== undefined && !(FONTES_DO_BOM as readonly string[]).includes(origemDoBom)) {
    erros.push(`bom_source deve ser um de: ${FONTES_DO_BOM.join(", ")}`);
  }

  const mudouEm = instanteOpcional(corpo.changed_at, erros);
  const cadeia = textoOpcional(corpo.proposal_chain_id, "proposal_chain_id", erros);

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

  for (const achado of divergenciasDeCbsIbs(
    totalCbsIbs,
    itens.map((i) => i.ibs_cbs),
    { cbs, ibs },
  )) {
    new Logger("PresalesInbound").warn(`proposta ${presalesId} v${versao}: ${achado}`);
  }

  return {
    ok: true,
    valor: {
      presales_proposal_id: presalesId,
      version: versao,
      status: status as StatusDeProposta,
      proposal_type: tipo,
      total_value: total,
      net_total_value: liquido,
      cbs,
      ibs,
      ibs_cbs: totalCbsIbs,
      currency: moeda.toUpperCase(),
      currency_ausente: moedaInformada === undefined,
      valid_until: validade,
      payment_terms: pagamento,
      delivery_terms: entrega,
      items: itens,
      approval: aprovacao,
      document: documento,
      link,
      tax_included: impostoIncluso,
      delivery_days: prazoEmDias,
      commercial_assumptions: premissas,
      exclusions: exclusoes,
      bom_source: origemDoBom as FonteDoBom | undefined,
      changed_at: mudouEm,
      proposal_chain_id: cadeia,
    },
  };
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
  /** 0174 (contrato de verticais §7): opcionais; vertical nunca é motivo de recusa. */
  vertical_id?: string;
  vertical?: string;
  subvertical_id?: string;
  subvertical?: string;
}

/** Campo de classificação: texto útil ou nada. Tipo errado é ignorado, nunca 422. */
function classificacao(v: unknown): string | undefined {
  return typeof v === "string" && v.trim() ? v.trim().slice(0, 120) : undefined;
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
      vertical_id: classificacao(corpo.vertical_id),
      vertical: classificacao(corpo.vertical),
      subvertical_id: classificacao(corpo.subvertical_id),
      subvertical: classificacao(corpo.subvertical),
    },
  };
}
