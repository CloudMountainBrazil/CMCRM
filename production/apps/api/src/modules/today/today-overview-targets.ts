import { toDateOnly } from "../../common/date-only.js";

const DAY_MS = 86_400_000;

/**
 * O recorte mínimo de `AnalyticsService.forecast()` que `pickCurrentOrgTarget` e
 * `sortPersonalTargets` precisam — generic de propósito, para não acoplar ao tipo completo do
 * forecast (mais de 20 campos por item) e continuar devolvendo o item INTEIRO para quem chama.
 */
export interface ForecastTargetLike {
  source: string;
  targetType: string;
  periodStart: Date | string;
  periodEnd: Date | string;
}

/**
 * "Hoje" no fuso do NEGÓCIO, não o do processo Node — `periodStart`/`periodEnd` são colunas
 * `date` (sem hora), e perto da meia-noite em UTC o dia calculado em UTC já é outro dia em
 * América/São Paulo (UTC-3). Mesma técnica de `shared/datetime.ts` no web, do lado do
 * servidor: `toLocaleDateString("en-CA", ...)` devolve direto `YYYY-MM-DD`, comparável com
 * `toDateOnly()`.
 */
function todayKeyInSaoPaulo(now: Date): string {
  return now.toLocaleDateString("en-CA", { timeZone: "America/Sao_Paulo" });
}

/** Duração do período em dias — só para decidir "o menor" entre vigentes, não para exibir. */
/** Período da meta como `AAAA-MM-DD`, do jeito que a tela recebe. */
export function periodoDaMeta(target: ForecastTargetLike): {
  periodStart: string;
  periodEnd: string;
} {
  return {
    periodStart: toDateOnly(target.periodStart),
    periodEnd: toDateOnly(target.periodEnd),
  };
}

function periodLengthDays(target: ForecastTargetLike): number {
  const start = new Date(`${toDateOnly(target.periodStart)}T00:00:00.000Z`).getTime();
  const end = new Date(`${toDateOnly(target.periodEnd)}T00:00:00.000Z`).getTime();
  return Math.round((end - start) / DAY_MS);
}

/** Limites do período (primeiro e último dia) contam como vigente. */
function isVigente(target: ForecastTargetLike, todayKey: string): boolean {
  return toDateOnly(target.periodStart) <= todayKey && todayKey <= toDateOnly(target.periodEnd);
}

/**
 * **Meta de organização VIGENTE** (achado medido 13/10/2026): o Painel comercial usava
 * `forecast.find(...)`, que pega a PRIMEIRA meta de organização do array — sem olhar período.
 * Como mês, trimestre, ano e até trimestres passados convivem no mesmo `forecast`, a tela
 * podia mostrar "0% de R$ 1,98M" de uma meta de 2027 enquanto a meta do mês corrente, com dado
 * real, ficava invisível.
 *
 * Critério: o período precisa CONTER hoje (limites incluídos), comparado no fuso do negócio.
 * Havendo mais de uma vigente — o caso normal, porque mês/trimestre/ano sempre coexistem —,
 * vence a de MENOR período (mês antes de trimestre antes de ano). Sem nenhuma vigente, `null`
 * — a tela já trata a ausência.
 */
export function pickCurrentOrgTarget<T extends ForecastTargetLike>(
  forecast: readonly T[],
  now: Date,
): T | null {
  const todayKey = todayKeyInSaoPaulo(now);
  const vigentes = forecast.filter(
    (target) =>
      target.source !== "pessoal" &&
      target.targetType === "organizacao" &&
      isVigente(target, todayKey),
  );
  if (vigentes.length === 0) return null;
  return vigentes.reduce((shortest, candidate) =>
    periodLengthDays(candidate) < periodLengthDays(shortest) ? candidate : shortest,
  );
}

/**
 * Ordena as metas PESSOAIS do cartão "Minhas metas" (achado medido: vinham na ordem bruta do
 * `forecast`, que começava pela meta de 2027). Três grupos, nesta ordem: vigente (menor
 * período primeiro), futura (mais próxima primeiro), passada (mais recente primeiro). O
 * `Array.sort` do V8 é estável, então metas do mesmo grupo e mesma duração mantêm a ordem de
 * chegada.
 */
export function sortPersonalTargets<T extends ForecastTargetLike>(
  targets: readonly T[],
  now: Date,
): T[] {
  const todayKey = todayKeyInSaoPaulo(now);
  const groupOf = (target: T): 0 | 1 | 2 => {
    if (isVigente(target, todayKey)) return 0;
    return toDateOnly(target.periodStart) > todayKey ? 1 : 2;
  };
  return [...targets].sort((a, b) => {
    const groupA = groupOf(a);
    const groupB = groupOf(b);
    if (groupA !== groupB) return groupA - groupB;
    if (groupA === 0) return periodLengthDays(a) - periodLengthDays(b);
    if (groupA === 1) return toDateOnly(a.periodStart).localeCompare(toDateOnly(b.periodStart));
    return toDateOnly(b.periodEnd).localeCompare(toDateOnly(a.periodEnd));
  });
}

/**
 * Evento de dia inteiro antes dos com hora (achado medido: `allDay` não ia para o DTO do
 * agregador, e a tela mostrava "00:00 · Visita técnica" para um evento sem hora real). Dentro
 * do mesmo grupo, mantém a ordem por horário de início.
 */
export function sortCalendarEventsForAgenda<T extends { allDay: boolean; startsAt: Date | string }>(
  events: readonly T[],
): T[] {
  return [...events].sort((a, b) => {
    if (a.allDay !== b.allDay) return a.allDay ? -1 : 1;
    return new Date(a.startsAt).getTime() - new Date(b.startsAt).getTime();
  });
}
