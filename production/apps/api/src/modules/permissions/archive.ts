import { BadRequestException, ForbiddenException } from "@nestjs/common";
import type { Transaction } from "kysely";
import type { Database } from "db";

/**
 * D-ARQUIVAR (decisão do dono, 09/11/2026): "quem pode EDITAR pode arquivar, com confirmação
 * e auditoria" (fronteira já aplicada pelo `BusinessWriteGuard` no controller), mas
 * "DESARQUIVAR só org_admin". As duas ações compartilham o mesmo `PATCH :id` genérico (campo
 * `archived` no DTO, sem rota dedicada) — a diferença de alçada entre arquivar e desarquivar
 * só pode ser decidida DENTRO do service, depois de saber que `dto.archived === false` está
 * revertendo uma linha que já estava arquivada. Mesma checagem de `role` de
 * `OrgAdminGuard` (`org-admin.guard.ts`), reaproveitada aqui como função pura porque não há
 * `ExecutionContext` de guard dentro de um service — só a `trx` já aberta por `withTenant`.
 */
export async function assertOrgAdminForUnarchive(
  trx: Transaction<Database>,
  viewerEmail: string | undefined,
): Promise<void> {
  if (!viewerEmail) {
    throw new ForbiddenException("desarquivar é restrito ao Administrador da Organização");
  }
  const viewer = await trx
    .selectFrom("users")
    .select(["role"])
    .where("email", "=", viewerEmail)
    .executeTakeFirst();
  if (viewer?.role !== "org_admin") {
    throw new ForbiddenException("desarquivar é restrito ao Administrador da Organização");
  }
}

/** As 9 tabelas que ganharam `archived_at` (migration 0115, D-ARQUIVAR). */
export type ArchivableTable =
  | "companies"
  | "people"
  | "leads"
  | "tasks"
  | "meetings"
  | "economic_groups"
  | "documents"
  | "proposals"
  | "activities";

/**
 * Nota do agent-master (09/11/2026, item 2): "CRIAR registro novo apontando para cadastro
 * arquivado é recusado na validação (400 em pt-BR); registro antigo que já aponta não é
 * reescrito." Usado nos `create()`/`upload()` que recebem uma FK direta para uma das 9
 * tabelas acima — nunca em `update()` de um vínculo já existente, e nunca para reescrever
 * dado antigo.
 */
export async function assertNotArchived(
  trx: Transaction<Database>,
  table: ArchivableTable,
  id: string,
  label: string,
): Promise<void> {
  const row = await trx
    .selectFrom(table)
    .select(["archived_at"])
    .where("id", "=", id)
    .executeTakeFirst();
  if (row?.archived_at) {
    throw new BadRequestException(
      `${label} está arquivado(a) — não é possível vincular um registro novo a ele(a)`,
    );
  }
}
