import { diaNoFuso } from "./automation-condition.js";
import { fusoValido } from "./task-due.js";

/** Hoje (AAAA-MM-DD) no fuso da organização: prazo por data e resumo do dia usam este corte. */
export function diaDaOrganizacao(
  fuso: string | null | undefined,
  agora: Date = new Date(),
): string {
  return diaNoFuso(agora, fusoValido(fuso));
}

/**
 * Dias de atraso do fechamento previsto. `expected_close_date` é DATE: comparar com um instante
 * dava atraso no próprio dia. Zero = sem data, vence hoje ou ainda vai vencer.
 */
export function diasDeAtrasoDoFechamento(
  data: Date | string | null | undefined,
  hoje: string,
): number {
  if (!data) return 0;
  const dia = data instanceof Date ? data.toISOString().slice(0, 10) : data.slice(0, 10);
  return Math.max(0, (Date.parse(hoje) - Date.parse(dia)) / 86_400_000);
}

/** A data prevista de fechamento como a pessoa lê: DD/MM/AAAA, sem hora nem fuso. */
export function fechamentoEmPortugues(data: Date | string): string {
  const dia = data instanceof Date ? data.toISOString().slice(0, 10) : data.slice(0, 10);
  return dia.split("-").reverse().join("/");
}
