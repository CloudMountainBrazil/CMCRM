import { sql, type RawBuilder, type Transaction } from "kysely";
import type { Database } from "./types.js";
import { isOwnRowsProfile, pelaCarteiraAtual } from "./carteira-atual.js";
import { resolveMeetingRowCondition } from "./meeting-scope.js";

export interface DocumentViewer {
  userId: string;
  role: string;
  profileSlug: string | null;
  dataScope: string;
}

async function recorteDeAutoria(
  trx: Transaction<Database>,
  viewer: DocumentViewer,
): Promise<RawBuilder<boolean> | null> {
  // CRM-B (dono, 06/12/2026): Executivo e Visualizador NÃO veem mais a organização — caem no
  // predicado de dono do fim da função (`isOwnRowsProfile`).
  if (viewer.role === "org_admin") return null;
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
  const meu = sql<boolean>`documents.uploaded_by_user_id = ${viewer.userId}`;
  if (viewer.profileSlug === "pre-vendas") return meu;
  // `data_scope` legacy (perfil de antes da migration 0122) mantém a visão da organização;
  // `own`, e usuário sem perfil, só enxergam o que é seu (decisão do dono, 18/11/2026).
  if (viewer.dataScope === "legacy" && !isOwnRowsProfile(viewer)) return null;
  return meu;
}

/**
 * Regra de linhas de Documentos: fonte única da API (serviço e agregações) e do worker (busca da
 * IA). Rascunho de oportunidade ainda não confirmado é só do autor, inclusive para administrador.
 */
export async function resolveDocumentRowCondition(
  trx: Transaction<Database>,
  viewer: DocumentViewer,
): Promise<RawBuilder<boolean>> {
  const autor = await recorteDeAutoria(trx, viewer);
  const carteira = autor && (await pelaCarteiraAtual(trx, viewer, "documents", autor));
  const rascunho = sql<boolean>`(documents.draft_state is null or documents.draft_state = 'criada' or documents.uploaded_by_user_id = ${viewer.userId})`;
  if (!carteira) return rascunho;
  // R4-3-005: arquivo de reunião exige também o acesso à reunião.
  const reuniao = await resolveMeetingRowCondition(trx, viewer);
  if (!reuniao) return sql<boolean>`(${rascunho} and ${carteira})`;
  return sql<boolean>`(${rascunho} and ${carteira} and (documents.meeting_id is null or exists (select 1 from meetings where meetings.id = documents.meeting_id and (${reuniao}))))`;
}

/** Só se entrega o arquivo que o antivírus aprovou. Em análise, reprovado ou com erro: não. */
export function arquivoLiberado(doc: { status: string; scanVerdict: string | null }): boolean {
  return doc.scanVerdict === "clean" && doc.status !== "infectado";
}
