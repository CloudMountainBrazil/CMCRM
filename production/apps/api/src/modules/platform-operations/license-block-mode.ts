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
 * A coluna só é escrita a partir de licença assinada, desta instalação e mais nova que a última
 * (`infra/temporal/src/platform/license-accept.ts`). Por isso o bloqueio gravado vale sempre:
 * perder contato, vencer `valid_until`, mexer no relógio ou girar a chave não o soltam — só a
 * licença mais nova que o solte (LOTE11). Sem bloqueio gravado, nada é bloqueado.
 */
export async function getEffectiveBlockMode(db: Kysely<Database>): Promise<BlockMode | null> {
  const row = await db
    .selectFrom("platform_installation_status")
    .select("block_mode")
    .where("id", "=", "singleton")
    .executeTakeFirst();

  if (row?.block_mode === "read_only" || row?.block_mode === "full_lockout") return row.block_mode;
  return null;
}
