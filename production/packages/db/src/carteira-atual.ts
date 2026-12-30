import { sql, type RawBuilder, type Transaction } from "kysely";
import type { Database } from "./types.js";

/**
 * Perfis que só enxergam o que é seu (CRM-B, dono, 06/12/2026). Vive aqui porque a API e o worker
 * (copiloto) precisam decidir igual.
 */
export const OWN_ROWS_PROFILE_SLUGS: readonly string[] = ["executivo-comercial", "visualizador"];

/** `true` quando o perfil do viewer só enxerga os próprios registros. */
export function isOwnRowsProfile(viewer: {
  role?: string | null;
  profileSlug: string | null;
}): boolean {
  if (viewer.role === "org_admin") return false;
  return viewer.profileSlug !== null && OWN_ROWS_PROFILE_SLUGS.includes(viewer.profileSlug);
}

type Tabela = "tasks" | "activities" | "meetings" | "communications" | "documents";

/** Quem responde pelo registro: é o que o dono novo herda quando essa pessoa perde a conta. */
const RESPONSAVEL: Record<Tabela, string> = {
  tasks: "assignee_user_id",
  activities: "created_by_user_id",
  meetings: "created_by_user_id",
  communications: "assignee_user_id",
  documents: "uploaded_by_user_id",
};

/**
 * R5-02 — a carteira que vale é a ATUAL. Os recortes de tarefa, atividade, reunião, conversa e
 * documento olhavam só quem criou ou recebeu o registro: transferida a conta, o antigo seguia
 * lendo e decidindo, e o novo responsável não via a pendência.
 *
 * Vale para quem tem carteira (executivo, visualizador e gestor, este pela equipe) e só quando a
 * trilha mostra TROCA DE DONO, posterior ao registro, de um vínculo dele (empresa, oportunidade ou
 * pessoa). Sem troca, fica a regra de autoria (`autor`), como sempre.
 * - Quem perdeu a conta perde o registro, salvo se ainda tem negócio nela.
 * - O dono atual herda o registro de quem a perdeu.
 * Administrador, pré-vendas e os demais perfis ficam com `autor`.
 */
export async function pelaCarteiraAtual(
  trx: Transaction<Database>,
  viewer: { userId: string; role: string; profileSlug: string | null },
  tabela: Tabela,
  autor: RawBuilder<boolean>,
): Promise<RawBuilder<boolean>> {
  if (viewer.role === "org_admin") return autor;
  const gestor = viewer.profileSlug === "gestor-comercial";
  if (!gestor && !isOwnRowsProfile(viewer)) return autor;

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
  const colunaDoResponsavel = `${tabela}.${RESPONSAVEL[tabela]}`;
  const responsavel = sql`= ${sql.ref(colunaDoResponsavel)}`;

  const vinculos: Array<readonly [string, string]> = [
    ["companies", "company_id"],
    ["opportunities", "opportunity_id"],
  ];
  if (tabela !== "meetings" && tabela !== "documents") vinculos.push(["people", "person_id"]);
  const coluna = (nome: string) => sql.ref(`${tabela}.${nome}`);
  const ou = sql` or `;
  const qualquer = (partes: RawBuilder<unknown>[]) => sql<boolean>`(${sql.join(partes, ou)})`;

  // Anexo do lead: o lead só decide enquanto o arquivo não passou a uma oportunidade.
  const vigentes: Array<readonly [string, RawBuilder<unknown>]> = vinculos.map(([pai, c]) => [
    pai,
    sql`${coluna(c)}`,
  ]);
  const historico = [...vinculos];
  if (tabela === "documents") {
    vigentes.push([
      "leads",
      sql`case when documents.opportunity_id is null then documents.lead_id end`,
    ]);
    historico.push(["leads", "lead_id"]);
  }
  const eDono = qualquer(
    vigentes.map(
      ([pai, id]) =>
        sql`exists (select 1 from ${sql.table(pai)} as v where v.id = ${id} and v.owner_user_id ${meus})`,
    ),
  );
  /** Ainda ligado à conta: dono de um vínculo ou de algum negócio da empresa. */
  const ligado = (quem: RawBuilder<unknown>) =>
    qualquer([
      ...vigentes.map(
        ([pai, id]) =>
          sql`exists (select 1 from ${sql.table(pai)} as v where v.id = ${id} and v.owner_user_id ${quem})`,
      ),
      sql`exists (select 1 from opportunities as o where o.company_id = ${coluna("company_id")} and o.deleted_at is null and (o.owner_user_id ${quem} or o.presales_user_id ${quem}))`,
      sql`exists (select 1 from opportunities as o where o.id = ${coluna("opportunity_id")} and o.presales_user_id ${quem})`,
    ]);
  /** A trilha mostra que um vínculo saiu das mãos de `quem` depois que o registro nasceu. */
  const passou = (quem: RawBuilder<unknown>) =>
    qualquer(
      historico.map(
        ([pai, c]) =>
          sql`exists (select 1 from audit_log as t where t.organization_id = ${coluna("organization_id")} and t.entity_id = ${coluna(c)} and t.entity_table = ${pai} and t.action = 'update' and t.created_at > ${coluna("created_at")} and (t.changes->'old'->>'owner_user_id')::uuid ${quem} and t.changes->'old'->>'owner_user_id' is distinct from t.changes->'new'->>'owner_user_id')`,
      ),
    );

  const perdido = sql<boolean>`(${passou(meus)} and not ${ligado(meus)})`;
  const herdado = sql<boolean>`(${eDono} and ${passou(responsavel)} and not ${ligado(responsavel)})`;
  // `coalesce`: sem responsável, as comparações dão nulo, que não pode apagar a regra de autoria.
  return sql<boolean>`((${autor} and not coalesce(${perdido}, false)) or coalesce(${herdado}, false))`;
}
