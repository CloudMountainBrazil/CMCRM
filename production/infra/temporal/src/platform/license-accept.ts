import type { Kysely } from "kysely";
import type { Database } from "db";
import type { LicenseStatusPayload } from "./cmsaas-client.js";
import { licencaEhReplay } from "./license-replay.js";

export type RecusaDaLicenca = "repetida" | "outra_instalacao";

/**
 * Ponto ÚNICO que grava a licença (inclusive `block_mode`). A assinatura já foi conferida por quem
 * chama; aqui se decide, com a linha travada, se ela é DESTA instalação e mais nova que a última
 * aceita. Assim o bloqueio só cai com licença mais nova que o solte, e duas rodadas ao mesmo tempo
 * não deixam a antiga por cima.
 *
 * A instalação é a da primeira licença aceita. Gravar a chave da API de novo, sem bloqueio em
 * vigor, desfaz a amarração (`SubscriptionService.updateApiKey`).
 */
export async function gravarLicencaAceita(
  db: Kysely<Database>,
  licenca: LicenseStatusPayload,
): Promise<RecusaDaLicenca | null> {
  return db.transaction().execute(async (trx) => {
    await trx
      .insertInto("platform_installation_status")
      .values({ id: "singleton" })
      .onConflict((oc) => oc.column("id").doNothing())
      .execute();
    const gravada = await trx
      .selectFrom("platform_installation_status")
      .select(["installation_id", "license_issued_at"])
      .where("id", "=", "singleton")
      .forUpdate()
      .executeTakeFirstOrThrow();

    if (!licenca.installation_id) return "outra_instalacao";
    if (gravada.installation_id && gravada.installation_id !== licenca.installation_id) {
      return "outra_instalacao";
    }
    if (licencaEhReplay(licenca.issued_at, gravada.license_issued_at)) return "repetida";

    const agora = new Date().toISOString();
    await trx
      .updateTable("platform_installation_status")
      .set({
        installation_id: licenca.installation_id,
        customer_name: licenca.customer_name,
        customer_city: licenca.customer_city ?? null,
        customer_state: licenca.customer_state ?? null,
        customer_logo_base64: licenca.customer_logo_base64 ?? null,
        license_status: licenca.status,
        block_mode: licenca.block_mode ?? null,
        modules: JSON.stringify(licenca.modules),
        plan_name: licenca.plan_name ?? null,
        contract_start_date: licenca.contract_start_date ?? null,
        contract_end_date: licenca.contract_end_date ?? null,
        license_issued_at: licenca.issued_at,
        license_valid_until: licenca.valid_until,
        license_verified: true,
        license_verified_at: agora,
        updated_at: agora,
      })
      .where("id", "=", "singleton")
      .execute();
    return null;
  });
}
