import type { Database } from "db";
import { sql, type Transaction } from "kysely";

/**
 * Primeiro administrador pela tela (CMIaM ESPEC-PRIMEIRO-ADMIN, "CONTRATO DE MÁQUINA FINAL (2B)").
 * A porta só existe na instalação que nasceu integrada (migration 0182) e fecha, para sempre, na
 * primeira entrada da pessoa reservada; quem fecha é o gatilho de `user_sessions`.
 */

/** Marcas de R01 (`accepted_features`): a segunda só com a porta aberta. */
export const FIRST_ADMIN_FEATURE = "first_admin";
export const FIRST_ADMIN_OPEN_FEATURE = "first_admin_open";

type Trx = Transaction<Database>;

export interface PortaDoPrimeiroAdmin {
  aberta: boolean;
  reservada: string | null;
}

export async function lerPorta(trx: Trx, organizationId: string): Promise<PortaDoPrimeiroAdmin> {
  const linha = await trx
    .selectFrom("iam_integration")
    .select(["first_admin", "first_admin_external_id"])
    .where("organization_id", "=", organizationId)
    .executeTakeFirst();
  const aberta = linha?.first_admin === "open";
  return { aberta, reservada: aberta ? (linha.first_admin_external_id ?? null) : null };
}

/** Grava (ou libera, com `null`) a pessoa reservada. O banco recusa com a porta fechada. */
export async function reservar(
  trx: Trx,
  organizationId: string,
  externalId: string | null,
): Promise<void> {
  await sql`select iam_first_admin_reservar(${organizationId}::uuid, ${externalId}::uuid)`.execute(
    trx,
  );
}
