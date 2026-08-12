/**
 * Fase 3 do plano de produção (doc 14 §2, escopo 5 / auditoria A4) — **contagem de SLA em dias
 * úteis**, com horário comercial e feriados por organização.
 *
 * O problema que isto resolve: até aqui o SLA contava **dias corridos**
 * (`Math.floor((Date.now() - lastContactAt) / 86_400_000)`). Uma oportunidade que para numa
 * sexta-feira vence com o mesmo peso de uma que para numa segunda, e o Natal conta como dia de
 * trabalho. Para uma equipe comercial isso significa alerta e reatribuição disparando em cima
 * de fim de semana e feriado — exatamente quando ninguém podia ter feito contato.
 *
 * **Nasce desligado.** `organizations.business_days_only` é `false` por default (migration 0041),
 * então nenhuma organização muda de comportamento sem o administrador optar. Ligado, a contagem
 * passa a pular dias sem horário comercial configurado e datas de `organization_holidays`.
 *
 * ⚠ **Contagem por DIA, não por hora.** O horário comercial (`business_hours`) é usado aqui para
 * responder "este dia é útil?" — se o dia da semana tem faixa configurada, conta; se não tem, não
 * conta. Não descontamos horas parciais (uma parada às 17h de terça não vira "0,1 dia"). O SLA do
 * produto é expresso em dias inteiros (`sla_alert_threshold_days`), então medir em horas
 * introduziria uma precisão que a configuração não tem e que a tela não mostra. Registrado aqui
 * para a próxima pessoa não achar que é esquecimento.
 *
 * ⚠ **Fuso**: os dias são recortados no fuso da organização (`organizations.timezone`), não no do
 * processo do worker. Sem isso, uma parada às 22h de sexta em São Paulo cairia no sábado UTC e a
 * contagem começaria um dia depois para metade das organizações.
 */

export interface BusinessHoursDay {
  start: string;
  end: string;
}

/** Chave = dia da semana ISO em string ("1" = segunda … "7" = domingo). Ausente = não é dia útil. */
export type BusinessHours = Record<string, BusinessHoursDay>;

export interface HolidayRow {
  /** `YYYY-MM-DD` (coluna `date` do Postgres). */
  holidayDate: string;
  recurringYearly: boolean;
}

export interface BusinessCalendar {
  businessDaysOnly: boolean;
  businessHours: BusinessHours;
  holidays: HolidayRow[];
  /** IANA, ex. `America/Sao_Paulo`. */
  timezone: string;
}

/**
 * Partes de data (ano/mês/dia) e o dia da semana ISO de um instante, **no fuso informado**.
 * Usa `Intl` em vez de aritmética manual de offset porque só ele acerta horário de verão e
 * mudanças históricas de fuso.
 */
/**
 * Formatters memoizados por fuso — achado da revisão de segurança desta fase.
 *
 * `elapsedDays` percorre um dia por iteração, e a versão anterior instanciava um
 * `Intl.DateTimeFormat` **dentro do laço**. Uma oportunidade com `last_contact_at` muito antigo
 * (importação, campo retrodatado) gerava dezenas de milhares de construções de formatter dentro da
 * transação do sweep de SLA, por oportunidade. Não era travamento — é custo puro, evitável com um
 * formatter por fuso.
 */
const FORMATTER_CACHE = new Map<string, Intl.DateTimeFormat>();

function formatterFor(timeZone: string): Intl.DateTimeFormat {
  let formatter = FORMATTER_CACHE.get(timeZone);
  if (!formatter) {
    formatter = new Intl.DateTimeFormat("en-CA", {
      timeZone,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      weekday: "short",
    });
    FORMATTER_CACHE.set(timeZone, formatter);
  }
  return formatter;
}

function zonedParts(instant: Date, timeZone: string): {
  year: number;
  month: number;
  day: number;
  isoWeekday: number;
} {
  const parts = formatterFor(timeZone).formatToParts(instant);
  const get = (type: string) => parts.find((part) => part.type === type)?.value ?? "";
  const weekdayMap: Record<string, number> = {
    Mon: 1,
    Tue: 2,
    Wed: 3,
    Thu: 4,
    Fri: 5,
    Sat: 6,
    Sun: 7,
  };
  return {
    year: Number(get("year")),
    month: Number(get("month")),
    day: Number(get("day")),
    isoWeekday: weekdayMap[get("weekday")] ?? 1,
  };
}

function isHoliday(
  parts: { year: number; month: number; day: number },
  holidays: HolidayRow[],
): boolean {
  const monthDay = `${String(parts.month).padStart(2, "0")}-${String(parts.day).padStart(2, "0")}`;
  const fullDate = `${parts.year}-${monthDay}`;
  return holidays.some((holiday) => {
    // A coluna é `date`; o driver pode devolver `Date` ou string — normaliza para `YYYY-MM-DD`
    // sem passar por `new Date()` num valor já string (o que reinterpretaria o fuso).
    const raw =
      typeof holiday.holidayDate === "string"
        ? holiday.holidayDate.slice(0, 10)
        : new Date(holiday.holidayDate).toISOString().slice(0, 10);
    return holiday.recurringYearly ? raw.slice(5) === monthDay : raw === fullDate;
  });
}

/** Um dia é útil quando tem faixa de horário comercial configurada e não é feriado. */
export function isBusinessDay(instant: Date, calendar: BusinessCalendar): boolean {
  const parts = zonedParts(instant, calendar.timezone);
  if (!calendar.businessHours[String(parts.isoWeekday)]) return false;
  return !isHoliday(parts, calendar.holidays);
}

/**
 * Dias decorridos entre `from` e `to` segundo o calendário da organização.
 *
 * Com `businessDaysOnly = false` devolve **exatamente** o que o código fazia antes desta fase
 * (`floor(delta / 86_400_000)`), para a mudança ser um no-op provável em toda organização que não
 * optou por dias úteis. Com `true`, conta apenas os dias úteis completos decorridos.
 *
 * O dia de `from` não é contado (o contato aconteceu nele), e o dia de `to` é contado se for
 * útil — mesma semântica de "quantos dias úteis se passaram desde o último contato".
 */
export function elapsedDays(from: Date, to: Date, calendar: BusinessCalendar): number {
  const rawDays = Math.floor((to.getTime() - from.getTime()) / 86_400_000);
  if (!calendar.businessDaysOnly) return rawDays;
  if (rawDays <= 0) return 0;

  // Nenhum dia útil configurado seria uma armadilha: a contagem travaria em 0 e o SLA nunca
  // dispararia, silenciosamente. Cai para dias corridos, que é o comportamento anterior.
  if (Object.keys(calendar.businessHours).length === 0) return rawDays;

  /**
   * Teto no passeio: nenhum SLA de produto se expressa em mais de ~400 dias úteis, e um
   * `last_contact_at` retrodatado por importação não deve custar um laço de dezenas de milhares de
   * iterações dentro da transação do sweep. Acima do teto o resultado já está muito além de
   * qualquer limite configurável, então o valor exato não muda decisão nenhuma.
   */
  const MAX_WALK_DAYS = 400;
  let count = 0;
  const cursor = new Date(from.getTime());
  for (let step = 0; step < Math.min(rawDays, MAX_WALK_DAYS); step += 1) {
    cursor.setTime(cursor.getTime() + 86_400_000);
    if (isBusinessDay(cursor, calendar)) count += 1;
  }
  return count;
}
