import { ConflictException, UnprocessableEntityException } from "@nestjs/common";
import type { Transaction } from "kysely";
import type { Database } from "db";
import { resolveDocumentRowCondition } from "../documents/document-scope.js";
import type { DocumentoElegivel } from "./presales.service.js";

/**
 * R4-3-008: o que vai ao CMPCP é exatamente o que o vendedor marcou e conferiu. Seleção ausente
 * ou inválida bloqueia; lista vazia é zero arquivo; nunca "todos" por omissão.
 */
export async function documentosQueQuemLeAlcanca(
  trx: Transaction<Database>,
  viewerEmail: string,
  opportunityId: string,
  incluirArquivados = false,
): Promise<Set<string>> {
  const viewer = await trx
    .selectFrom("users")
    .leftJoin("permission_profiles", "permission_profiles.id", "users.permission_profile_id")
    .select([
      "users.id as userId",
      "users.role",
      "permission_profiles.slug as profileSlug",
      "permission_profiles.data_scope as dataScope",
    ])
    .where("users.email", "=", viewerEmail)
    .executeTakeFirst();
  if (!viewer) return new Set();
  const recorte = await resolveDocumentRowCondition(trx, {
    ...viewer,
    profileSlug: viewer.profileSlug ?? null,
    dataScope: viewer.dataScope ?? "own",
  });
  let consulta = trx
    .selectFrom("documents")
    .select("documents.id")
    .where("documents.opportunity_id", "=", opportunityId)
    .where(recorte);
  if (!incluirArquivados) consulta = consulta.where("documents.archived_at", "is", null);
  return new Set((await consulta.execute()).map((d) => d.id));
}

export function conferirSelecao(
  documentos: DocumentoElegivel[],
  alcance: Set<string>,
  documentIds: string[] | undefined,
  documentHashes: Record<string, string> | undefined,
): DocumentoElegivel[] {
  if (!Array.isArray(documentIds)) {
    throw new UnprocessableEntityException(
      "a escolha dos arquivos não veio no pedido: marque o que vai (ou nenhum) e envie de novo",
    );
  }
  const porId = new Map(documentos.filter((d) => alcance.has(d.id)).map((d) => [d.id, d]));
  if (
    new Set(documentIds).size !== documentIds.length ||
    documentIds.some((id) => !porId.has(id))
  ) {
    throw new UnprocessableEntityException(
      "a escolha inclui um arquivo que não está disponível nesta oportunidade: abra o envio de novo e confira",
    );
  }
  const escolhidos = documentIds.map((id) => porId.get(id)!);
  const recusados = escolhidos.filter((d) => !d.enviavel);
  if (recusados.length > 0) {
    const lista = recusados.map((d) => `${d.fileName} (${d.motivo})`).join("; ");
    throw new UnprocessableEntityException(
      `estes documentos ainda não podem ser enviados: ${lista}`,
    );
  }
  const trocados = escolhidos.filter((d) => documentHashes?.[d.id] !== d.sha256);
  if (trocados.length > 0) {
    const lista = trocados.map((d) => d.fileName).join("; ");
    throw new ConflictException(
      `arquivo sem conferência ou alterado depois dela: ${lista}. Abra o envio de novo e confira`,
    );
  }
  return escolhidos;
}
