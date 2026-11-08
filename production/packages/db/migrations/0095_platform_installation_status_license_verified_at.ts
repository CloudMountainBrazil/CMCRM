import { type Kysely } from "kysely";

/**
 * Lacuna devolvida pela trilha 1 (U-INT-03-cmcrm, 42b4035) ao dono: `applied_license.verified_at`
 * do heartbeat (`heartbeat-payload.ts`) precisava de uma coluna que grava SÓ o instante da última
 * verificação de assinatura BEM-SUCEDIDA — `last_heartbeat_at` não serve (avança em toda
 * tentativa, verificada ou não, inclusive numa falha de rede entre duas verificações boas; usá-la
 * reportaria uma verificação mais recente do que a real).
 *
 * Nullable: instalação que nunca verificou a licença (ou nunca recebeu heartbeat) não tem valor
 * correto para inventar. `runCmsaasHeartbeat` (activities.ts) só escreve aqui quando
 * `licenseVerified` é `true` — numa falha de rede ou assinatura inválida a coluna fica como
 * estava, nunca é limpa para `null` nem avança por engano.
 */
export async function up(db: Kysely<unknown>): Promise<void> {
  await db.schema
    .alterTable("platform_installation_status")
    .addColumn("license_verified_at", "timestamptz")
    .execute();
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await db.schema
    .alterTable("platform_installation_status")
    .dropColumn("license_verified_at")
    .execute();
}
