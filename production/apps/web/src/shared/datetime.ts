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
