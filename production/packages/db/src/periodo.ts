import type { Kysely } from "kysely";
import { diaNoFuso, somarDias } from "./automation-condition.js";
import { fusoValido, inicioDoDia } from "./task-due.js";
import type { Database } from "./types.js";

/**
 * Corte de mês, trimestre e ano: os dias do período começam e terminam no fuso da organização
 * (`organizations.timezone`), não em UTC. Um ganho de 31/12 às 21h30 em São Paulo é de dezembro.
 */
export async function fusoDaOrganizacao(
  db: Kysely<Database>,
  organizationId: string,
): Promise<string> {
  const organization = await db
    .selectFrom("organizations")
    .select("timezone")
    .where("id", "=", organizationId)
    .executeTakeFirst();
  return fusoValido(organization?.timezone);
}

const DIA = /^\d{4}-\d{2}-\d{2}$/;
const diaValido = (valor: string) =>
  DIA.test(valor) && !Number.isNaN(Date.parse(`${valor}T00:00:00.000Z`));

/** Primeiro instante do dia `AAAA-MM-DD`. Valor com hora passa como veio. */
export function inicioDoPeriodo(dia: string, fuso: string): Date {
  return diaValido(dia) ? new Date(inicioDoDia(dia, fuso)) : new Date(dia);
}

/** Último instante do dia `AAAA-MM-DD`; qualquer outra coisa é data inválida. */
export function fimDoPeriodo(dia: string, fuso: string): Date {
  return new Date(diaValido(dia) ? inicioDoDia(somarDias(dia, 1), fuso) - 1 : Number.NaN);
}

/** Primeiro e último dia do mês de `agora` no fuso; `deslocamento` -1 é o mês anterior. */
export function mesNoFuso(
  agora: Date,
  fuso: string,
  deslocamento = 0,
): { primeiroDia: string; ultimoDia: string } {
  const [ano, mes] = diaNoFuso(agora, fuso).split("-").map(Number) as [number, number];
  const dia = (m: number, d: number) => new Date(Date.UTC(ano, m, d)).toISOString().slice(0, 10);
  return {
    primeiroDia: dia(mes - 1 + deslocamento, 1),
    ultimoDia: dia(mes + deslocamento, 0),
  };
}
