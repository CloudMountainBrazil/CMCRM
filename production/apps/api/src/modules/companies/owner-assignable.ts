import { UnprocessableEntityException } from "@nestjs/common";
import type { Transaction } from "kysely";
import type { Database } from "db";

/**
 * Validação ÚNICA do responsável (decisão do dono, achado do AN1; estendida a pessoas pela D7 de
 * 17/11/2026): o usuário tem de existir NESTA organização e estar `ativo`. A FK
 * `owner_user_id → users` é checada pelo Postgres IGNORANDO RLS, então um UUID de outro tenant
 * entrava calado — esta leitura roda na sessão com RLS, onde usuário de outro tenant simplesmente
 * não aparece. `convite-pendente` fica de fora de propósito: `listUsers()` só devolve ativos, e a
 * tela e a API precisam concordar.
 *
 * Quem chama: `CompaniesService` (`create`, `update`, atribuição do card) e `PeopleService`
 * (`create`, `update`). Função solta, e não método, para as duas serem a MESMA regra.
 */
export async function assertOwnerAssignable(
  trx: Transaction<Database>,
  ownerUserId: string,
): Promise<void> {
  const owner = await trx
    .selectFrom("users")
    .select(["id", "status"])
    .where("id", "=", ownerUserId)
    .executeTakeFirst();
  if (!owner || owner.status !== "ativo") {
    throw new UnprocessableEntityException(
      "o responsável precisa ser um usuário ativo desta organização",
    );
  }
}
