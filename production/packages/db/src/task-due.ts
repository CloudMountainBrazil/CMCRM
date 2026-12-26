import { diaNoFuso, somarDias } from "./automation-condition.js";

/**
 * Regra ÚNICA de "tarefa atrasada" (lista, Meu Dia, relatórios, saúde da conta, agente de IA).
 *
 * A tela só coleta a DATA e grava o meio-dia de Brasília (`dateOnlyToIsoBusinessNoon`, na web);
 * esse instante exato é a marca de "prazo só com data", que vence no FIM daquele dia no fuso da
 * empresa. Qualquer outro instante é prazo com hora e vence na hora.
 */
const FUSO_PADRAO = "America/Sao_Paulo";

function relogio(instante: Date, timeZone: string): number {
  const partes: Record<string, number> = {};
  for (const parte of new Intl.DateTimeFormat("en-US", {
    timeZone,
    hourCycle: "h23",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  }).formatToParts(instante)) {
    partes[parte.type] = Number(parte.value);
  }
  return Date.UTC(
    partes.year!,
    partes.month! - 1,
    partes.day,
    partes.hour,
    partes.minute,
    partes.second,
  );
}

export function fusoValido(fuso: string | null | undefined): string {
  if (!fuso) return FUSO_PADRAO;
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: fuso });
    return fuso;
  } catch {
    return FUSO_PADRAO;
  }
}

export function inicioDoDia(dia: string, fuso: string): number {
  const alvo = Date.parse(`${dia}T00:00:00.000Z`);
  let instante = alvo;
  // Duas voltas: a segunda acerta o dia em que o deslocamento do fuso muda.
  for (let volta = 0; volta < 2; volta += 1) {
    instante = alvo - (relogio(new Date(instante), fuso) - instante);
  }
  return instante;
}

function soData(prazo: Date): boolean {
  return (
    prazo.getUTCMilliseconds() === 0 &&
    new Date(relogio(prazo, FUSO_PADRAO)).toISOString().endsWith("T12:00:00.000Z")
  );
}

export function situacaoDoPrazo(
  dueAt: Date | string | null | undefined,
  fusoDaEmpresa: string | null | undefined,
  agora: Date = new Date(),
): { atrasada: boolean; venceHoje: boolean } {
  if (!dueAt) return { atrasada: false, venceHoje: false };
  const prazo = new Date(dueAt);
  const fuso = fusoValido(fusoDaEmpresa);
  const diaInteiro = soData(prazo);
  const dia = diaNoFuso(prazo, diaInteiro ? FUSO_PADRAO : fuso);
  const atrasada = diaInteiro
    ? agora.getTime() >= inicioDoDia(somarDias(dia, 1), fuso)
    : agora.getTime() > prazo.getTime();
  return { atrasada, venceHoje: !atrasada && dia === diaNoFuso(agora, fuso) };
}
