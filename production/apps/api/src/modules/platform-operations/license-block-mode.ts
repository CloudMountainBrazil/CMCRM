import type { Kysely } from "kysely";
import type { Database } from "db";

export type BlockMode = "read_only" | "full_lockout";

/**
 * Único cálculo de "a licença está bloqueando" do produto. `LicenseEnforcementGuard` (HTTP) e
 * `AiAutomaticActionService.resolveExecutionMode` (decisão automático×aprovação) precisam da
 * MESMA resposta — duas noções diferentes de bloqueio em dois pontos do código é exatamente o
 * defeito que o docblock de `autonomy-api-client.ts` já descreve como o mais caro que este
 * produto poderia introduzir, só que para "bloqueio" em vez de "automático".
 *
 * `block_mode` só é EM VIGOR quando a licença que o acompanha está verificada e dentro da
 * validade — um `block_mode` escrito num heartbeat velho, com a licença já vencida ou sem
 * verificar desde então, é dado stale demais para confiar no valor de bloqueio que carrega
 * (mesmo critério de `deriveLicenseStatus`, D-LICENCA-FONTE).
 */
export async function getEffectiveBlockMode(db: Kysely<Database>): Promise<BlockMode | null> {
  const row = await db
    .selectFrom("platform_installation_status")
    .select(["block_mode", "license_verified", "license_valid_until"])
    .where("id", "=", "singleton")
    .executeTakeFirst();

  const emVigor =
    row?.license_verified === true &&
    (!row.license_valid_until || new Date(row.license_valid_until).getTime() >= Date.now());

  if (emVigor && (row?.block_mode === "read_only" || row?.block_mode === "full_lockout")) {
    return row.block_mode;
  }
  return null;
}
