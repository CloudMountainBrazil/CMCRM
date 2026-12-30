import { BadRequestException } from "@nestjs/common";
import { diaNoFuso, fusoDaOrganizacao, withTenant, type Database, type TenantContext } from "db";
import { sql, type Kysely } from "kysely";

/** R4-3-007: nascimento (dia e mês, com ou sem ano) e o lembrete de aniversário. */
export interface Nascimento {
  day: number;
  month: number;
  year?: number | null;
}

/** Sem o ano, 29 de fevereiro vale (o ano bissexto 2000 serve só para conferir o calendário). */
export function colunasDoNascimento(nascimento: Nascimento | null) {
  if (nascimento === null) {
    return { birth_day: null, birth_month: null, birth_date: null, birthday_reminder: false };
  }
  const { day, month } = nascimento;
  const year = nascimento.year ?? null;
  const lido = new Date(Date.UTC(year ?? 2000, month - 1, day));
  const valido =
    lido.getUTCDate() === day &&
    lido.getUTCMonth() === month - 1 &&
    (year === null || (year >= 1900 && lido.getTime() <= Date.now()));
  if (!valido) throw new BadRequestException("a data de nascimento não existe ou é futura");
  return {
    birth_day: day,
    birth_month: month,
    birth_date: year === null ? null : lido.toISOString().slice(0, 10),
  };
}

export interface Aniversario {
  personId: string;
  name: string;
  day: number;
  month: number;
  inDays: number;
}

const DIA = 86_400_000;

/** Dias até o próximo aniversário; 29/02 cai em 28/02 nos anos sem ele. */
function diasAte(hoje: string, day: number, month: number): number {
  const base = Date.parse(`${hoje}T00:00:00Z`);
  const em = (ano: number) => {
    const ultimo = new Date(Date.UTC(ano, month, 0)).getUTCDate();
    return Date.UTC(ano, month - 1, Math.min(day, ultimo));
  };
  const ano = Number(hoje.slice(0, 4));
  return Math.round(((em(ano) >= base ? em(ano) : em(ano + 1)) - base) / DIA);
}

/**
 * Calculado na hora, sem aviso guardado nem envio: tirar a data, desligar o lembrete ou trocar o
 * responsável cancela na mesma hora. Só o responsável ATUAL recebe.
 */
export async function aniversariosProximos(
  db: Kysely<Database>,
  tenantContext: TenantContext,
  agora: Date = new Date(),
): Promise<Aniversario[]> {
  const userId = tenantContext.userId;
  if (!userId) return [];
  return withTenant(db, tenantContext, async (trx) => {
    const hoje = diaNoFuso(agora, await fusoDaOrganizacao(trx, tenantContext.organizationId));
    const pessoas = await trx
      .selectFrom("people")
      .select([
        "id",
        "name",
        sql<number>`coalesce(birth_day, extract(day from birth_date))::int`.as("day"),
        sql<number>`coalesce(birth_month, extract(month from birth_date))::int`.as("month"),
      ])
      .where("owner_user_id", "=", userId)
      .where("birthday_reminder", "=", true)
      .where("anonymized_at", "is", null)
      .where("archived_at", "is", null)
      .where(sql<boolean>`(birth_day is not null or birth_date is not null)`)
      .execute();
    return pessoas
      .map((p) => ({
        personId: p.id,
        name: p.name,
        day: p.day,
        month: p.month,
        inDays: diasAte(hoje, p.day, p.month),
      }))
      .filter((p) => p.inDays <= 7)
      .sort((x, y) => x.inDays - y.inDays || x.name.localeCompare(y.name, "pt-BR"));
  });
}
