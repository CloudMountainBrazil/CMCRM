import { sql, type Transaction } from "kysely";
import type { Database } from "db";
import { isOwnRowsProfile, resolveOwnRowsViewer } from "./row-scope.js";

/**
 * R5-02 nos textos de IA guardados (análise salva, execução, conversa). O texto é livre e não tem
 * vínculo de conta, então a carteira ATUAL é conferida pelo que ele CITA:
 * - citou conta, negócio ou pessoa que saiu da carteira: não aparece;
 * - resposta da IA anterior à troca que não cita nenhuma conta que continua sua: não aparece
 *   (pode ser um total que somava a conta perdida).
 * Nada é apagado: devolvida a conta, o texto volta.
 */
export type LeituraDeTexto = (texto: string, criadoEm: Date | string, daIa: boolean) => boolean;

interface Conta {
  id: string;
  name: string | null;
  legal_name: string | null;
  trade_name: string | null;
}
/** O apelido (nome fantasia) é como as pessoas citam a conta: vale como o nome. */
const nomesDaConta = (c: Conta) => [c.name, c.legal_name, c.trade_name];

const TUDO: LeituraDeTexto = () => true;
const SUFIXO = /( (ltda|s a|sa|eireli|me|epp))+$/;

const chave = (texto: string) =>
  texto
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();

function citaveis(nomes: Array<string | null>): string[] {
  return nomes
    .map((nome) => chave(nome ?? "").replace(SUFIXO, ""))
    .filter((nome) => nome.length >= 3)
    .map((nome) => ` ${nome} `);
}

export async function leituraPelaCarteira(
  trx: Transaction<Database>,
  viewerEmail: string,
): Promise<LeituraDeTexto> {
  const viewer = await resolveOwnRowsViewer(trx, viewerEmail);
  if (!viewer || viewer.role === "org_admin") return TUDO;
  const gestor = viewer.profileSlug === "gestor-comercial";
  if (!gestor && !isOwnRowsProfile(viewer)) return TUDO;

  const donos = [viewer.userId];
  if (gestor) {
    const equipe = await trx
      .selectFrom("users")
      .innerJoin("teams", "teams.id", "users.team_id")
      .select("users.id")
      .where("teams.manager_user_id", "=", viewer.userId)
      .execute();
    donos.push(...equipe.map((u) => u.id));
  }
  const meus = sql`in (${sql.join(donos)})`;

  // O que já saiu das mãos de quem lê, segundo a trilha (mesma fonte de `pelaCarteiraAtual`).
  const saidas = await sql<{ tabela: string; id: string; em: Date }>`
    select t.entity_table as tabela, t.entity_id as id, max(t.created_at) as em
    from audit_log as t
    where t.entity_table in ('companies', 'opportunities', 'people') and t.action = 'update'
      and (t.changes->'old'->>'owner_user_id')::uuid ${meus}
      and t.changes->'old'->>'owner_user_id' is distinct from t.changes->'new'->>'owner_user_id'
    group by t.entity_table, t.entity_id
  `.execute(trx);
  if (saidas.rows.length === 0) return TUDO;

  const contasMinhas = sql<Conta>`
    select c.id, c.name, c.legal_name, c.trade_name from companies as c
    where c.owner_user_id ${meus}
      or exists (select 1 from opportunities as o where o.company_id = c.id and o.deleted_at is null
                 and (o.owner_user_id ${meus} or o.presales_user_id ${meus}))
  `;
  const minhas = (await contasMinhas.execute(trx)).rows;
  const idsMinhas = new Set(minhas.map((c) => c.id));
  const ids = (tabela: string) => {
    const lista = saidas.rows.filter((s) => s.tabela === tabela).map((s) => s.id);
    return lista.length > 0 ? lista : ["00000000-0000-0000-0000-000000000000"];
  };

  const contas = (
    await sql<Conta>`
      select c.id, c.name, c.legal_name, c.trade_name from companies as c
      where c.id in (${sql.join(ids("companies"))})
        or c.id in (select company_id from opportunities where id in (${sql.join(ids("opportunities"))}))
    `.execute(trx)
  ).rows.filter((c) => !idsMinhas.has(c.id));
  const idsPerdidas = contas.length > 0 ? contas.map((c) => c.id) : ids("nenhuma");

  const negocios = (
    await sql<{ name: string }>`
      select o.name from opportunities as o where o.company_id in (${sql.join(idsPerdidas)})
    `.execute(trx)
  ).rows;
  const pessoas = (
    await sql<{ name: string }>`
      select p.name from people as p
      where (p.owner_user_id is null or not p.owner_user_id ${meus})
        and (p.id in (${sql.join(ids("people"))})
          or p.id in (select person_id from company_people where company_id in (${sql.join(idsPerdidas)})))
    `.execute(trx)
  ).rows;

  const perdidos = citaveis([
    ...contas.flatMap(nomesDaConta),
    ...negocios.map((n) => n.name),
    ...pessoas.map((p) => p.name),
  ]);
  if (perdidos.length === 0) return TUDO;
  const conservados = citaveis(minhas.flatMap(nomesDaConta));
  const ultimaTroca = Math.max(...saidas.rows.map((s) => new Date(s.em).getTime()));

  return (texto, criadoEm, daIa) => {
    const alvo = ` ${chave(texto)} `;
    if (perdidos.some((nome) => alvo.includes(nome))) return false;
    if (!daIa || new Date(criadoEm).getTime() >= ultimaTroca) return true;
    return conservados.some((nome) => alvo.includes(nome));
  };
}
