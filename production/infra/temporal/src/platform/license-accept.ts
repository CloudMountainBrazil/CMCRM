import type { Kysely } from "kysely";
import { decidirLicenca, type Database, type RecusaDaLicenca } from "db";
import type { LicenseStatusPayload } from "./cmsaas-client.js";

export type { RecusaDaLicenca };

/**
 * Ponto ÚNICO que grava a licença (inclusive `block_mode`). A assinatura e o formato já foram
 * conferidos por quem chama; a decisão é de `decidirLicenca` (pacote `db`), tomada com a linha
 * travada, para que duas rodadas ao mesmo tempo não deixem a antiga por cima.
 */
export async function gravarLicencaAceita(
  db: Kysely<Database>,
  licenca: LicenseStatusPayload,
  pedidoEnviadoEm: Date = new Date(),
): Promise<RecusaDaLicenca | null> {
  return db.transaction().execute(async (trx) => {
    await trx
      .insertInto("platform_installation_status")
      .values({ id: "singleton" })
      .onConflict((oc) => oc.column("id").doNothing())
      .execute();
    const gravada = await trx
      .selectFrom("platform_installation_status")
      .select(["installation_id", "license_issued_at", "license_verified_at"])
      .where("id", "=", "singleton")
      .forUpdate()
      .executeTakeFirstOrThrow();
    const credencial = await trx
      .selectFrom("platform_cmsaas_credential")
      .select("updated_at")
      .where("id", "=", "singleton")
      .executeTakeFirst();

    const recusa = decidirLicenca({
      emitidaEm: licenca.issued_at,
      instalacao: licenca.installation_id,
      gravada,
      chaveGravadaEm: credencial?.updated_at ?? null,
      pedidoEnviadoEm,
      agora: new Date(),
    });
    if (recusa) return recusa;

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
        // A licença aceita é a ordem atual: encerra a espera do bloqueio herdado.
        block_awaiting_confirmation_since: null,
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
