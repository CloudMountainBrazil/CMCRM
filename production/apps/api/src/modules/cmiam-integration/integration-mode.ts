import { withTenant, type Database } from "db";
import type { Kysely, Transaction } from "kysely";

/**
 * F3 do CMIaM (19/11/2026) — o interruptor da integração, POR ORGANIZAÇÃO.
 *
 * O valor vive no produto, em `iam_integration` (migration 0123), e só muda pelo comando local
 * `cmiam-integration` (`scripts/cmiam-integration.ts`). Nenhuma rota da API altera o modo e o
 * CMIaM apenas o lê. AUSÊNCIA de linha vale `local`: depois da migration nada muda até alguém
 * rodar o comando.
 *
 * Fonte: CMIaM `docs/03-api-de-maquina.md` §4.
 */
export const INTEGRATION_MODES = ["local", "preparing", "managed", "frozen"] as const;
export type IntegrationMode = (typeof INTEGRATION_MODES)[number];

/** Transições permitidas (doc 03 §4): local→preparing→managed, managed→frozen, frozen→preparing, preparing→local. */
export const MODE_TRANSITIONS: Readonly<Record<IntegrationMode, readonly IntegrationMode[]>> = {
  local: ["preparing"],
  preparing: ["managed", "local"],
  managed: ["frozen"],
  frozen: ["preparing"],
};

/** As quatro classes de chave de máquina (doc 03 §3): cada chave só assina os escopos da sua classe. */
export const KEY_CLASSES = ["read", "write", "admin", "contingency"] as const;
export type KeyClass = (typeof KEY_CLASSES)[number];

/** `contract_version` do contrato de máquina (CMIaM f2-fecho: `"1"`). */
export const CMIAM_CONTRACT_VERSION = "1";

export function isIntegrationMode(value: unknown): value is IntegrationMode {
  return typeof value === "string" && (INTEGRATION_MODES as readonly string[]).includes(value);
}

/**
 * Lê o modo da organização. Sempre dentro de `withTenant` (a policy de `iam_integration` é por
 * `current_org_id()`): o contexto de uma organização nunca lê a linha de outra.
 *
 * Linha ausente → `local`. Valor fora do conjunto (impossível com o CHECK da migration, mas é
 * dado vindo do banco) → lança: quem chama decide, e o guard de bloqueio falha FECHADO.
 */
export async function readIntegrationMode(
  db: Kysely<Database>,
  organizationId: string,
): Promise<IntegrationMode> {
  const row = await withTenant(db, { organizationId }, (trx) =>
    trx
      .selectFrom("iam_integration")
      .select("integration_mode")
      .where("organization_id", "=", organizationId)
      .executeTakeFirst(),
  );
  if (!row) return "local";
  if (!isIntegrationMode(row.integration_mode)) {
    throw new Error(`iam_integration.integration_mode inválido: ${String(row.integration_mode)}`);
  }
  return row.integration_mode;
}

/** O modo DENTRO da transação de quem vai agir sobre ele. */
export async function emPreparacao(
  trx: Transaction<Database>,
  organizationId: string,
): Promise<boolean> {
  const row = await trx
    .selectFrom("iam_integration")
    .select("integration_mode")
    .where("organization_id", "=", organizationId)
    .executeTakeFirst();
  return row?.integration_mode === "preparing";
}
