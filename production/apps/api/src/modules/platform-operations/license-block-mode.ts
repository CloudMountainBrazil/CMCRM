import type { Kysely } from "kysely";
import { bloqueioEmVigor, type BlockMode, type Database } from "db";

export type { BlockMode };

/**
 * Único cálculo de "a licença está bloqueando" do produto. `LicenseEnforcementGuard` (HTTP) e
 * `AiAutomaticActionService.resolveExecutionMode` (decisão automático×aprovação) precisam da
 * MESMA resposta — duas noções diferentes de bloqueio em dois pontos do código é exatamente o
 * defeito que o docblock de `autonomy-api-client.ts` já descreve como o mais caro que este
 * produto poderia introduzir, só que para "bloqueio" em vez de "automático".
 *
 * A regra mora em `bloqueioEmVigor` (pacote `db`, o mesmo que o worker usa; tabela em
 * `LICENCA-ESTADOS.md`): o bloqueio gravado vale até uma licença assinada que o solte.
 */
export async function getEffectiveBlockMode(db: Kysely<Database>): Promise<BlockMode | null> {
  const row = await db
    .selectFrom("platform_installation_status")
    .select(["block_mode", "block_awaiting_confirmation_since"])
    .where("id", "=", "singleton")
    .executeTakeFirst();

  return bloqueioEmVigor(row);
}
