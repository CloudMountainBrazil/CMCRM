import {
  ROTULO_DO_EVENTO,
  type DemandaEventoDto,
  type DetalhesDoEvento,
} from "../../api/presales.js";

/**
 * Obra 2 (frente 1B) — o funil da aba PreSales: `passosDoFunil()` transforma os eventos que o
 * PreSales empurrou numa lista de passos (catálogo de eventos `cmcrm-inbound.v1`, seção 2).
 *
 * Função PURA, de propósito: nenhuma leitura de relógio, de rede ou de `is_milestone`. O selo de
 * marco decide só o selo na timeline e o sino; o funil lê o NOME do evento (decisão do dono,
 * 16/11/2026). Nome desconhecido, e os eventos de atividade (`analysis_failed`,
 * `section_reanalyzed`, `conformity_updated`, `documents_added`, `proposal_submitted`,
 * `proposal_step_approved`, `proposal_rejected`, `sla_breached`, `project_canceled`), não acendem
 * passo nenhum — vivem só na timeline.
 *
 * Requisitos (decisão do dono D8, adendo A7 de 17/11/2026): `requirements_reviewed` acende o passo
 * opcional "Requisitos revisados". Se o evento MAIS RECENTE entre ele e `requirements_review_reopened`
 * for o segundo, entra logo depois um passo âmbar "Revisão de requisitos reaberta" (rótulo do catálogo); uma
 * nova revisão o faz sumir. Um `reopened` sem nenhum `reviewed` antes não aparece no funil.
 */

export type ChaveDoPasso =
  | "enviada"
  | "assumida"
  | "em_analise"
  | "analise_ia"
  | "requisitos_revisados"
  | "editados_apos_revisao"
  | "poc"
  | "precificacao"
  | "proposta_gerada"
  | "aprovada_internamente"
  | "enviada_ao_cliente"
  | "decisao_do_cliente"
  | "concluida"
  | "devolvida"
  | "cancelada";

export type EstadoDoPasso = "aceso" | "atual" | "apagado" | "sem_registro" | "terminal";
export type ResultadoDoPasso = "won" | "lost" | "accepted" | "declined";

export interface UltimoDoPasso {
  occurred_at: string;
  actor_name: string | null;
  /** Sempre objeto: evento sem `details` (PreSales antigo) vira `{}`, nunca `undefined`. */
  details: DetalhesDoEvento;
}

export interface Passo {
  chave: ChaveDoPasso;
  rotulo: string;
  estado: EstadoDoPasso;
  /**
   * Só no terminal (vermelho = devolvida, cinza = cancelada), na decisão recusada (vermelho) e no
   * passo "Editados após revisão" (âmbar).
   */
  tom?: "vermelho" | "cinza" | "ambar";
  /** 0 = nunca aceso; "×N" só aparece na tela com N ≥ 2. */
  vezes: number;
  /** A ocorrência mais recente — data, ator e `details` que o passo mostra. */
  ultimo: UltimoDoPasso | null;
  resultado?: ResultadoDoPasso;
  opcional: boolean;
  /** Cada ocorrência que acendeu o passo, da mais recente para a mais antiga (o "expandir ×N"). */
  ocorrencias: DemandaEventoDto[];
}

/** O dado de "Enviada": o funil só tem o evento do outro lado; o envio é fato local da demanda. */
export interface EnvioDaDemanda {
  occurred_at: string;
  actor_name: string | null;
  /** `false`: ainda não chegou ao CMPCP, e o passo não conclui. */
  entregue?: boolean;
}

type Contagem = "eventos" | "unico" | { distintos: string };

interface DefinicaoDoPasso {
  chave: ChaveDoPasso;
  rotulo: string;
  /** Eventos que ACENDEM o passo. */
  acendem: readonly string[];
  /** Eventos que só fazem um passo opcional APARECER, sem acendê-lo. */
  aparecem?: readonly string[];
  opcional: boolean;
  contagem: Contagem;
}

const DEFINICOES: readonly DefinicaoDoPasso[] = [
  { chave: "enviada", rotulo: "Enviada", acendem: [], opcional: false, contagem: "unico" },
  {
    chave: "assumida",
    rotulo: "Assumida",
    acendem: ["assigned", "reassigned"],
    opcional: false,
    contagem: "eventos",
  },
  {
    chave: "em_analise",
    rotulo: "Em análise",
    acendem: ["in_analysis"],
    opcional: false,
    contagem: "unico",
  },
  {
    chave: "analise_ia",
    rotulo: "Análise por IA",
    acendem: ["analysis_completed"],
    opcional: false,
    contagem: "eventos",
  },
  {
    chave: "requisitos_revisados",
    rotulo: "Requisitos revisados",
    acendem: ["requirements_reviewed"],
    opcional: true,
    contagem: "eventos",
  },
  {
    chave: "poc",
    rotulo: "POC",
    acendem: ["poc_started", "poc_accepted", "poc_lost"],
    aparecem: ["poc_created", "poc_pending_approval"],
    opcional: true,
    contagem: { distintos: "poc_id" },
  },
  {
    chave: "precificacao",
    rotulo: "Precificação",
    acendem: ["pricing_ready"],
    opcional: true,
    contagem: { distintos: "sheet_id" },
  },
  {
    chave: "proposta_gerada",
    rotulo: "Proposta gerada",
    acendem: ["proposal_generated"],
    opcional: false,
    contagem: "eventos",
  },
  {
    chave: "aprovada_internamente",
    rotulo: "Aprovada internamente",
    acendem: ["proposal_ready"],
    opcional: false,
    contagem: "eventos",
  },
  {
    chave: "enviada_ao_cliente",
    rotulo: "Entregue pelo CMPCP",
    // CRM-VIDEO2 (D5): a MESMA regra do sino e da aba Propostas — o servidor avisa a entrega em
    // `proposal_ready` ou `proposal_sent`. Só `proposal_sent` deixava o passo "Sem registro".
    acendem: ["proposal_ready", "proposal_sent"],
    opcional: false,
    // `proposal_ready` e `proposal_sent` da MESMA versão são uma entrega só.
    contagem: { distintos: "proposal_version" },
  },
  {
    chave: "decisao_do_cliente",
    rotulo: "Decisão do cliente",
    acendem: ["proposal_accepted", "proposal_declined"],
    opcional: false,
    contagem: "unico",
  },
  {
    chave: "concluida",
    rotulo: "Concluída",
    acendem: ["completed"],
    opcional: false,
    contagem: "unico",
  },
];

const RESULTADO_DO_EVENTO: Record<string, ResultadoDoPasso> = {
  poc_accepted: "won",
  poc_lost: "lost",
  proposal_accepted: "accepted",
  proposal_declined: "declined",
};

function detalhesDe(evento: DemandaEventoDto): DetalhesDoEvento {
  // Defensivo: o contrato proíbe `null` e aninhamento, mas o dado vem de fora e a tela não cai.
  const d: unknown = evento.details;
  return d !== null && typeof d === "object" && !Array.isArray(d) ? (d as DetalhesDoEvento) : {};
}

function ultimoDe(evento: DemandaEventoDto): UltimoDoPasso {
  return {
    occurred_at: evento.occurredAt,
    actor_name: evento.actorName,
    details: detalhesDe(evento),
  };
}

/** Do mais antigo para o mais novo pelo instante do fato; empata por chegada e, por fim, pelo id. */
function porOcorrencia(a: DemandaEventoDto, b: DemandaEventoDto): number {
  return (
    new Date(a.occurredAt).getTime() - new Date(b.occurredAt).getTime() ||
    new Date(a.receivedAt).getTime() - new Date(b.receivedAt).getTime() ||
    a.id.localeCompare(b.id)
  );
}

function contar(def: DefinicaoDoPasso, acesos: DemandaEventoDto[]): number {
  if (acesos.length === 0) return 0;
  if (def.contagem === "unico") return 1;
  if (def.contagem === "eventos") return acesos.length;
  const chave = def.contagem.distintos;
  const ids = new Set<string>();
  for (const e of acesos) {
    const v = detalhesDe(e)[chave];
    if ((typeof v === "string" && v) || typeof v === "number") ids.add(String(v));
  }
  if (ids.size > 0) return ids.size;
  // Sem o id opaco (PreSales anterior ao 1A) não dá para distinguir uma POC de outra: conta as
  // aberturas (`poc_started`), que é 1 por POC; sem elas, as decisões. Precificação: 1 por evento.
  const aberturas = acesos.filter((e) => e.event === "poc_started").length;
  return aberturas > 0 ? aberturas : acesos.length;
}

/**
 * O `requirements_review_reopened` que deixou a revisão pendente: só existe quando o evento mais
 * recente entre os dois de requisitos é o reopened E já houve ao menos uma revisão (o passo
 * "Requisitos revisados" está aceso). `ordenados` já vem do mais antigo para o mais novo.
 */
function reaberturaPendente(ordenados: DemandaEventoDto[]): DemandaEventoDto | null {
  const doTema = ordenados.filter(
    (e) => e.event === "requirements_reviewed" || e.event === "requirements_review_reopened",
  );
  const ultimo = doTema[doTema.length - 1];
  const houveRevisao = doTema.some((e) => e.event === "requirements_reviewed");
  return ultimo?.event === "requirements_review_reopened" && houveRevisao ? ultimo : null;
}

function terminalDe(
  ordenados: DemandaEventoDto[],
  remoteStatus: string | null,
): { chave: "devolvida" | "cancelada"; evento: DemandaEventoDto | null } | null {
  const encerramentos = ordenados.filter(
    (e) => e.event === "returned" || e.event === "cancellation_ack",
  );
  const ultimo = encerramentos[encerramentos.length - 1];
  if (ultimo) {
    return { chave: ultimo.event === "returned" ? "devolvida" : "cancelada", evento: ultimo };
  }
  // O estado do outro lado vale quando o evento não chegou (SSE perdido, demanda anterior à obra).
  if (remoteStatus === "returned") return { chave: "devolvida", evento: null };
  if (remoteStatus === "cancelled") return { chave: "cancelada", evento: null };
  return null;
}

/**
 * @param eventos      os eventos da demanda, em qualquer ordem.
 * @param remoteStatus `demanda.remoteStatus` — só desempata o que o evento não contou (terminal e
 *                     concluída que chegaram pelo estado, não pelo evento).
 * @param envio        quando e por quem a demanda saiu; sem ele o passo "Enviada" fica sem data.
 */
export function passosDoFunil(
  eventos: readonly DemandaEventoDto[],
  remoteStatus: string | null,
  envio?: EnvioDaDemanda | null,
): Passo[] {
  const ordenados = [...eventos].sort(porOcorrencia);
  const terminal = terminalDe(ordenados, remoteStatus);

  const candidatos = DEFINICOES.map((def) => {
    const acesos = ordenados.filter((e) => def.acendem.includes(e.event));
    // Enquanto não chegou, "Enviada" é o passo atual, não um passo concluído.
    const chegou = envio?.entregue !== false || ordenados.length > 0;
    const aceso =
      (def.chave === "enviada" && chegou) ||
      acesos.length > 0 ||
      (def.chave === "concluida" && remoteStatus === "completed");
    const aparece =
      !def.opcional || acesos.length > 0 || ordenados.some((e) => def.aparecem?.includes(e.event));
    return { def, acesos, aceso, aparece };
  }).filter((c) => c.aparece);

  let ultimoAceso = 0;
  candidatos.forEach((c, i) => {
    if (c.aceso) ultimoAceso = i;
  });
  let atualJaMarcado = terminal !== null; // terminal: nenhum passo é "atual"

  const passos: Passo[] = candidatos.map((c, i) => {
    const { def, acesos } = c;
    const recente = acesos[acesos.length - 1];
    let estado: EstadoDoPasso;
    if (c.aceso) {
      estado = "aceso";
    } else if (def.opcional) {
      estado = "apagado"; // opcional nunca é "sem registro" nem "atual"
    } else if (i < ultimoAceso) {
      estado = "sem_registro";
    } else if (!atualJaMarcado) {
      estado = "atual";
      atualJaMarcado = true;
    } else {
      estado = "apagado";
    }

    const resultado = recente ? RESULTADO_DO_EVENTO[recente.event] : undefined;
    let ultimo: UltimoDoPasso | null = recente ? ultimoDe(recente) : null;
    if (def.chave === "enviada") {
      ultimo =
        envio && c.aceso
          ? { occurred_at: envio.occurred_at, actor_name: envio.actor_name, details: {} }
          : null;
    }
    return {
      chave: def.chave,
      rotulo: def.rotulo,
      estado,
      ...(resultado === "declined" ? { tom: "vermelho" as const } : {}),
      vezes: c.aceso && acesos.length === 0 ? 1 : contar(def, acesos),
      ultimo,
      ...(resultado ? { resultado } : {}),
      opcional: def.opcional,
      ocorrencias: [...acesos].reverse(),
    };
  });

  const reaberto = reaberturaPendente(ordenados);
  if (reaberto) {
    const i = passos.findIndex((p) => p.chave === "requisitos_revisados");
    passos.splice(i + 1, 0, {
      chave: "editados_apos_revisao",
      // CRM-FINAL1 D9: o MESMO rótulo do catálogo que a faixa mostra — um texto só, nos dois lugares.
      rotulo: ROTULO_DO_EVENTO.requirements_review_reopened,
      estado: "aceso",
      tom: "ambar",
      vezes: 1,
      ultimo: ultimoDe(reaberto),
      opcional: true,
      ocorrencias: [reaberto],
    });
  }

  if (terminal) {
    const devolvida = terminal.chave === "devolvida";
    passos.push({
      chave: terminal.chave,
      rotulo: devolvida ? "Devolvida" : "Cancelada",
      estado: "terminal",
      tom: devolvida ? "vermelho" : "cinza",
      vezes: 1,
      ultimo: terminal.evento ? ultimoDe(terminal.evento) : null,
      opcional: false,
      ocorrencias: terminal.evento ? [terminal.evento] : [],
    });
  }
  return passos;
}

// ---------------------------------------------------------------------------------------------
// Chips: os números do `details` com rótulo humano. Chave desconhecida, valor de tipo errado ou
// ausente simplesmente não gera chip — nunca "undefined", nunca o nome cru da chave.
// ---------------------------------------------------------------------------------------------

const numero = new Intl.NumberFormat("pt-BR", { maximumFractionDigits: 1 });

function num(d: DetalhesDoEvento, chave: string): number | null {
  const v = d[chave];
  return typeof v === "number" && Number.isFinite(v) ? v : null;
}

function texto(d: DetalhesDoEvento, chave: string): string | null {
  const v = d[chave];
  return typeof v === "string" && v.trim() ? v : null;
}

function plural(n: number, singular: string, pluralTexto: string): string {
  return `${numero.format(n)} ${n === 1 ? singular : pluralTexto}`;
}

/** "YYYY-MM-DD" → "dd/mm/aaaa" na unha: `new Date()` deslocaria o dia pelo fuso. */
function dataCurta(iso: string | null): string | null {
  const m = iso ? /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso) : null;
  return m ? `${m[3]}/${m[2]}/${m[1]}` : null;
}

const ORIGEM_DA_EDICAO: Record<string, string> = {
  edit: "Edição manual",
  section_reanalysis: "Reanálise de seção",
  analysis: "Nova análise completa",
  unmarked: "Revisão desmarcada",
};

const MODO_DE_ATRIBUICAO: Record<string, string> = {
  manual: "Atribuição manual",
  auto: "Atribuição automática",
  directed: "Atribuição direcionada",
};

type FormatadorDeChip = (d: DetalhesDoEvento) => string | null;

/** A ordem desta lista é a ordem dos chips na tela. */
const FORMATADORES: readonly FormatadorDeChip[] = [
  (d) => {
    const n = num(d, "conformity_pct");
    return n === null ? null : `Conformidade ${numero.format(n)}%`;
  },
  (d) => {
    const n = num(d, "review_points");
    if (n === null) return null;
    return n === 0
      ? "Nenhum ponto a confirmar"
      : plural(n, "ponto a confirmar", "pontos a confirmar");
  },
  (d) => {
    const origem = texto(d, "origin");
    return origem ? (ORIGEM_DA_EDICAO[origem] ?? null) : null;
  },
  (d) => {
    const n = num(d, "analysis_version");
    return n === null ? null : `Análise v${n}`;
  },
  (d) => {
    const n = num(d, "proposal_version");
    return n === null ? null : `v${n}`;
  },
  (d) => {
    const n = num(d, "approval_stages");
    return n === null ? null : plural(n, "etapa de aprovação", "etapas de aprovação");
  },
  (d) => {
    const n = num(d, "items_count");
    return n === null ? null : plural(n, "item", "itens");
  },
  (d) => {
    const n = num(d, "documents_count");
    return n === null ? null : plural(n, "documento", "documentos");
  },
  (d) => {
    const modo = texto(d, "assignment_mode");
    return modo ? (MODO_DE_ATRIBUICAO[modo] ?? null) : null;
  },
  (d) => {
    const n = num(d, "requirements_count");
    return n === null ? null : plural(n, "requisito", "requisitos");
  },
  (d) => {
    const n = num(d, "customer_confirmation_count");
    return n === null ? null : `${numero.format(n)} a confirmar com o cliente`;
  },
  (d) => {
    const n = num(d, "bom_items_count");
    return n === null
      ? null
      : plural(n, "item de lista de materiais", "itens de lista de materiais");
  },
  (d) => {
    const n = num(d, "risks_count");
    return n === null ? null : plural(n, "risco", "riscos");
  },
  (d) => {
    const n = num(d, "documents_read");
    return n === null ? null : plural(n, "documento lido", "documentos lidos");
  },
  (d) => {
    const n = num(d, "criteria_count");
    return n === null ? null : plural(n, "critério", "critérios");
  },
  (d) => {
    const n = num(d, "equipment_count");
    return n === null ? null : plural(n, "equipamento", "equipamentos");
  },
  (d) => {
    const fim = dataCurta(texto(d, "planned_end"));
    return fim ? `Fim previsto ${fim}` : null;
  },
  (d) => {
    const aprovados = num(d, "test_cases_approved");
    const total = num(d, "test_cases_total");
    if (aprovados === null) return null;
    return total === null
      ? `${plural(aprovados, "caso de teste aprovado", "casos de teste aprovados")}`
      : `${numero.format(aprovados)} de ${numero.format(total)} casos de teste aprovados`;
  },
  (d) => {
    const n = num(d, "duration_days");
    return n === null ? null : `${plural(n, "dia", "dias")} de duração`;
  },
  (d) => {
    const n = num(d, "lines_count");
    return n === null ? null : plural(n, "linha", "linhas");
  },
  (d) => {
    const n = num(d, "lines_priced_pct");
    return n === null ? null : `${numero.format(n)}% das linhas precificadas`;
  },
  (d) => {
    const n = num(d, "validity_days");
    return n === null ? null : `Validade de ${plural(n, "dia", "dias")}`;
  },
  (d) => {
    const n = num(d, "days_since_sent");
    return n === null ? null : `${plural(n, "dia", "dias")} após o envio`;
  },
];

/** Os chips de um `details`, com rótulo humano, na ordem de leitura. */
export function chipsDoEvento(details: DetalhesDoEvento | null | undefined): string[] {
  if (!details || typeof details !== "object") return [];
  const chips: string[] = [];
  for (const formatar of FORMATADORES) {
    const chip = formatar(details);
    if (chip) chips.push(chip);
  }
  return chips;
}

const RESULTADO_EM_TEXTO: Record<ResultadoDoPasso, string> = {
  won: "Ganha",
  lost: "Perdida",
  accepted: "Aceita",
  declined: "Recusada",
};

/** Chips do passo: o resultado (POC ganha/perdida, proposta aceita/recusada) e os números. */
export function chipsDoPasso(passo: Pick<Passo, "resultado" | "ultimo">): string[] {
  const chips = chipsDoEvento(passo.ultimo?.details);
  return passo.resultado ? [RESULTADO_EM_TEXTO[passo.resultado], ...chips] : chips;
}
