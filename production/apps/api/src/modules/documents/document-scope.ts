import { sql, type Transaction } from "kysely";
import type { Database } from "db";
import { isOwnRowsProfile } from "../permissions/row-scope.js";
import { pelaCarteiraAtual } from "db";
import { resolveMeetingRowCondition } from "../meetings/meeting-scope.js";

async function recorteDeAutoria(
  trx: Transaction<Database>,
  viewer: {
    userId: string;
    role: string;
    profileSlug: string | null;
    dataScope: string;
  },
) {
  // CRM-B (dono, 06/12/2026): Executivo e Visualizador NÃO veem mais a organização — caem no
  // predicado de dono do fim da função (`isOwnRowsProfile`).
  if (viewer.role === "org_admin") {
    return null;
  }
  if (viewer.profileSlug === "gestor-comercial") {
    const managedTeams = await trx
      .selectFrom("teams")
      .select("id")
      .where("manager_user_id", "=", viewer.userId)
      .execute();
    const teamIds = managedTeams.map((t) => t.id);
    if (teamIds.length === 0) return sql<boolean>`false`;
    return sql<boolean>`documents.uploaded_by_user_id in (select id from users where team_id in (${sql.join(teamIds)}))`;
  }
  if (viewer.profileSlug === "pre-vendas") {
    return sql<boolean>`documents.uploaded_by_user_id = ${viewer.userId}`;
  }
  // `data_scope` legacy (perfil de antes da migration 0122) mantém a visão da organização;
  // `own`, e usuário sem perfil, só enxergam o que é seu (decisão do dono, 18/11/2026).
  if (viewer.dataScope === "legacy" && !isOwnRowsProfile(viewer)) return null;
  return sql<boolean>`documents.uploaded_by_user_id = ${viewer.userId}`;
}

/**
 * Regra de linhas de Documentos: fonte única para o serviço do módulo e para quem lê a mesma tabela
 * em agregação (Inteligência da conta). `null` = perfil vê a organização.
 */
export async function resolveDocumentRowCondition(
  trx: Transaction<Database>,
  viewer: {
    userId: string;
    role: string;
    profileSlug: string | null;
    dataScope: string;
  },
) {
  const autor = await recorteDeAutoria(trx, viewer);
  if (!autor) return autor;
  const proprio = await pelaCarteiraAtual(trx, viewer, "documents", autor);
  // R4-3-005: arquivo de reunião exige também o acesso à reunião.
  const reuniao = await resolveMeetingRowCondition(trx, viewer);
  if (!reuniao) return proprio;
  return sql<boolean>`(${proprio}) and (documents.meeting_id is null or exists (select 1 from meetings where meetings.id = documents.meeting_id and (${reuniao})))`;
}
