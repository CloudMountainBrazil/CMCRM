import { diaNoFuso, somarDias } from "db";

/**
 * R4-3-004: atraso histórico e tempo até a primeira resposta CONFIRMADA ao cliente, em horas úteis.
 * Funções puras: quem lê o banco e aplica a carteira é o `TasksService`.
 */

export type Expediente = Record<string, { start: string; end: string }>;
export interface Feriado {
  data: string;
  todoAno: boolean;
}

const minutos = (hhmm: string) => Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(3, 5));

/** Instante em que o relógio do fuso marca `minuto` depois da meia-noite do dia. */
function instante(dia: string, minuto: number, fuso: string): number {
  const alvo = Date.parse(`${dia}T00:00:00.000Z`) + minuto * 60_000;
  const formato = new Intl.DateTimeFormat("sv-SE", {
    timeZone: fuso,
    dateStyle: "short",
    timeStyle: "medium",
  });
  const relogio = (t: number) => Date.parse(`${formato.format(t).replace(" ", "T")}Z`);
  let t = alvo;
  // Duas voltas: a segunda acerta o dia em que o deslocamento do fuso muda.
  for (let volta = 0; volta < 2; volta += 1) t = alvo - (relogio(t) - t);
  return t;
}

export function minutosUteis(
  inicio: Date,
  fim: Date,
  fuso: string,
  expediente: Expediente,
  feriados: Feriado[],
): number {
  let total = 0;
  const ultimo = diaNoFuso(fim, fuso);
  for (let dia = diaNoFuso(inicio, fuso); dia <= ultimo; dia = somarDias(dia, 1)) {
    // ISO: 1 = segunda … 7 = domingo.
    const semana = new Date(`${dia}T00:00:00.000Z`).getUTCDay() || 7;
    const horario = expediente[String(semana)];
    if (!horario) continue;
    if (feriados.some((f) => (f.todoAno ? f.data.slice(5) === dia.slice(5) : f.data === dia)))
      continue;
    const de = Math.max(inicio.getTime(), instante(dia, minutos(horario.start), fuso));
    const ate = Math.min(fim.getTime(), instante(dia, minutos(horario.end), fuso));
    if (ate > de) total += (ate - de) / 60_000;
  }
  return Math.round(total);
}

export function mediana(valores: number[]): number | null {
  if (valores.length === 0) return null;
  const v = [...valores].sort((a, b) => a - b);
  const meio = Math.floor(v.length / 2);
  return v.length % 2 ? v[meio]! : Math.round((v[meio - 1]! + v[meio]!) / 2);
}

export type SituacaoDoVencimento = "no-prazo" | "com-atraso" | "em-atraso";

export interface LinhaDeDesempenho {
  id: string;
  titulo: string;
  responsavelId: string | null;
  responsavel: string | null;
  cliente: string | null;
  prazo: string | null;
  /** Nulo: a tarefa não entra na base de atraso do período. */
  vencimento: SituacaoDoVencimento | null;
  /** Nulo: fora da base de resposta (sem cliente, sem responsável ou atribuída fora do período). */
  resposta: { minutosUteis: number | null } | null;
}

export function resumir(linhas: LinhaDeDesempenho[]) {
  const vencidas = linhas.filter((l) => l.vencimento);
  const conta = (s: SituacaoDoVencimento) => vencidas.filter((l) => l.vencimento === s).length;
  const comAtraso = conta("com-atraso");
  const emAtraso = conta("em-atraso");
  const tempos = linhas.flatMap((l) =>
    l.resposta && l.resposta.minutosUteis !== null ? [l.resposta.minutosUteis] : [],
  );
  return {
    atraso: {
      base: vencidas.length,
      noPrazo: conta("no-prazo"),
      comAtraso,
      emAtraso,
      // Sem base não vira zero.
      percentual: vencidas.length
        ? Math.round(((comAtraso + emAtraso) / vencidas.length) * 100)
        : null,
    },
    resposta: {
      respondidas: tempos.length,
      pendentes: linhas.filter((l) => l.resposta && l.resposta.minutosUteis === null).length,
      medianaMinutosUteis: mediana(tempos),
    },
  };
}
