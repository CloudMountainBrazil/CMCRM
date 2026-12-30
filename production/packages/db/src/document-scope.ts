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

async function comEditalDaCarteira(
  trx: Transaction<Database>,
  viewer: DocumentViewer,
  autoria: RawBuilder<boolean>,
): Promise<RawBuilder<boolean>> {
  const donos = [viewer.userId];
  if (viewer.profileSlug === "gestor-comercial") {
    const equipe = await trx
      .selectFrom("users")
      .innerJoin("teams", "teams.id", "users.team_id")
      .select("users.id")
      .where("teams.manager_user_id", "=", viewer.userId)
      .execute();
    donos.push(...equipe.map((u) => u.id));
  }
  const edital = sql`exists (select 1 from radar_pdf_imports p where p.document_id = documents.id)`;
  const dono = sql`coalesce(
    (select o.owner_user_id from opportunities o where o.id = documents.opportunity_id),
    (select l.owner_user_id from leads l where l.id = documents.lead_id)) in (${sql.join(donos)})`;
  return sql<boolean>`case when ${edital} then coalesce(${dono}, false) else ${autoria} end`;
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
  const daCarteira = autor && (await pelaCarteiraAtual(trx, viewer, "documents", autor));
  // PDF copiado do edital segue quem cuida hoje do lead ou da oportunidade, não quem clicou.
  const carteira = daCarteira && (await comEditalDaCarteira(trx, viewer, daCarteira));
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
