/**
 * Fase 2 (doc 18 §2): fuso horário único para timestamp de evento (`timestamptz`). Antes
 * havia 3 estratégias divergentes para o MESMO tipo de dado:
 *   1. `pages/economic-groups/format.ts` (`formatDateBR`) ancorava em UTC — correto só para
 *      coluna `date` pura (sem hora), mas usado em `lastReviewedAt`/`lastActivityAt`/
 *      `occurredAt`/`createdAt`, que são `timestamptz` reais (migrations 0008/0011).
 *      Resultado: evento perto da meia-noite em América/São Paulo (UTC-3) troca de dia na
 *      tela — bug real, não só inconsistência de estilo.
 *   2. `pages/today/format.ts` (`formatMeetingTime`) já ancorava em `America/Sao_Paulo`
 *      (correto).
 *   3. `pages/meetings/format.ts`, `pages/approvals/format.ts` e `pages/tasks/format.ts`
 *      não especificavam fuso nenhum — cai no fuso do NAVEGADOR, frágil (depende da máquina
 *      de quem está vendo, não do negócio).
 *
 * Esta função é a única fonte de fuso para timestamp de evento — sempre
 * `America/Sao_Paulo` (fuso do negócio, não o de quem está olhando a tela). Campo `date`
 * puro (sem hora, ex. `expected_close_date`) usa `formatDateOnly`, que ancora em UTC de
 * propósito: a string ISO não tem componente de hora, então UTC evita que o fuso do
 * navegador puxe a data um dia para trás — não é o mesmo bug, é o helper certo para outro
 * tipo de coluna.
 */
function formatInSaoPaulo(iso: string, options: Intl.DateTimeFormatOptions): string {
  return new Date(iso).toLocaleString("pt-BR", { ...options, timeZone: "America/Sao_Paulo" });
}

/** Para coluna `date` (sem hora) do backend, ex. `opportunities.expected_close_date`. */
export function formatDateOnly(iso: string | null | undefined): string {
  if (!iso) return "—";
  return new Date(iso).toLocaleDateString("pt-BR", {
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    timeZone: "UTC",
  });
}

/**
 * Para coluna `date` (sem hora) exibindo só dia/mês — mesma âncora UTC de `formatDateOnly`.
 * Ciclo de cobrança do CMSaaS (`cycleStart`/`cycleEnd`) chega como `2026-11-10`: passar por
 * `formatEventDateShort` (São Paulo) mostrava 09/11 (QA F4 B-F4-001).
 */
export function formatDateOnlyShort(iso: string | null | undefined): string {
  if (!iso) return "—";
  return new Date(iso).toLocaleDateString("pt-BR", {
    day: "2-digit",
    month: "2-digit",
    timeZone: "UTC",
  });
}

/** Para `timestamptz` de evento, exibindo dia/mês/ano (sem hora). */
export function formatEventDate(iso: string | null | undefined): string {
  if (!iso) return "—";
  return formatInSaoPaulo(iso, { day: "2-digit", month: "2-digit", year: "numeric" });
}

/** Para `timestamptz` de evento, exibindo só dia/mês (sem ano, sem hora). */
export function formatEventDateShort(iso: string): string {
  return formatInSaoPaulo(iso, { day: "2-digit", month: "2-digit" });
}

/** Para `timestamptz` de evento, exibindo dia/mês + hora/minuto. */
export function formatEventDateTime(iso: string): string {
  return formatInSaoPaulo(iso, {
    day: "2-digit",
    month: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  });
}

/**
 * Para `timestamptz` de evento, exibindo data completa com hora, minuto e segundo.
 *
 * doc 19 Fase 0: substitui as **12 chamadas diretas** a `new Date(x).toLocaleString("pt-BR")`
 * que sobreviveram à consolidação da Fase 2 do doc 18 — todas espalhadas por trilha de
 * auditoria, execuções de IA e cartões de integração, e todas caindo no fuso do NAVEGADOR.
 * É o mesmo bug que o cabeçalho deste arquivo descreve, reintroduzido fora dos `format.ts` de
 * página onde ele foi corrigido: um evento perto da meia-noite trocava de dia conforme a
 * máquina de quem estava olhando.
 *
 * Mantém os SEGUNDOS de propósito. A saída fica idêntica à de `toLocaleString("pt-BR")`
 * exceto pelo fuso — e em trilha de auditoria o segundo é o que separa dois eventos da mesma
 * operação.
 */
export function formatEventTimestamp(iso: string | null | undefined): string {
  if (!iso) return "—";
  return formatInSaoPaulo(iso, {
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  });
}

/**
 * Para `timestamptz` de evento, exibindo data completa (com ano) + hora e minuto, sem
 * segundos.
 *
 * doc 19 Fase 3: é a data que um cabeçalho de e-mail mostra. `formatEventDateTime` omite o
 * ano — numa conversa que atravessa a virada do ano, "12/08 10:31" não diz qual 12 de agosto
 * —, e `formatEventTimestamp` traz os segundos, que existem para trilha de auditoria (onde
 * separam dois eventos da mesma operação) e viram ruído no cabeçalho de uma mensagem.
 */
export function formatEventDateTimeLong(iso: string | null | undefined): string {
  if (!iso) return "—";
  return formatInSaoPaulo(iso, {
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

/** Para `timestamptz` de evento, exibindo só hora/minuto. */
export function formatEventTime(iso: string): string {
  return formatInSaoPaulo(iso, { hour: "2-digit", minute: "2-digit" });
}

/**
 * Consolidação de `pages/companies/format.ts` (`formatLastInteraction`) e
 * `pages/opportunities/format.ts` (`formatRelative`) — implementações idênticas
 * copy-pasted (doc 18 §2 item 4).
 */
export function formatRelativeDays(iso: string | null | undefined): string {
  if (!iso) return "—";
  const days = Math.max(
    0,
    Math.round((Date.now() - new Date(iso).getTime()) / (24 * 60 * 60 * 1000)),
  );
  if (days === 0) return "Hoje";
  if (days === 1) return "Ontem";
  return `${days} dias atrás`;
}

/** Rótulo gravado com datas no formato do banco (`2026-10-01`) mostrado como dd/mm/aaaa. */
export function semDataIso(texto: string): string {
  return texto.replace(/\b(\d{4})-(\d{2})-(\d{2})\b/g, "$3/$2/$1");
}
