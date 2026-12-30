import { randomUUID } from "node:crypto";
import { encryptSecret } from "integrations-security";
import { getMigratorDb } from "./test-db.js";

/** O par com o CMPCP como o worker o deixa no banco (CMPCP substituído: nada é chamado). */
export async function ligarParComCmpcp(mensagensSuportadas = true): Promise<void> {
  process.env.INTEGRATIONS_TOKEN_ENCRYPTION_KEY ??= Buffer.alloc(32, 7).toString("base64");
  process.env.PRESALES_BASE_URL = "https://cmpcp.teste.invalid";
  await desligarParComCmpcp();
  await getMigratorDb()
    .insertInto("platform_presales_pair")
    .values({
      id: "singleton",
      pair_key_encrypted: encryptSecret("chave-de-teste-r10"),
      queue_enabled: true,
      demand_messages_supported: mensagensSuportadas,
    } as never)
    .execute();
}

export async function desligarParComCmpcp(): Promise<void> {
  await getMigratorDb().deleteFrom("platform_presales_pair").execute();
}

/** Uma demanda já entregue ao CMPCP, aberta, nesta oportunidade. */
export async function criarDemandaEntregue(
  organizationId: string,
  opportunityId: string,
  extra: Record<string, unknown> = {},
): Promise<{ id: string; demandRef: string }> {
  const db = getMigratorDb();
  const { companyId } = await db
    .selectFrom("opportunities")
    .select("company_id as companyId")
    .where("id", "=", opportunityId)
    .executeTakeFirstOrThrow();
  const demandRef = `dem-${randomUUID()}`;
  const { id } = await db
    .insertInto("presales_demands")
    .values({
      organization_id: organizationId,
      opportunity_id: opportunityId,
      company_id: companyId,
      demand_ref: demandRef,
      sequence: 1,
      idempotency_key: `idem-${demandRef}`,
      sent_at: new Date().toISOString(),
      delivery_status: "entregue",
      envelope: JSON.stringify({ opportunity: { name: "demanda de teste" } }),
      sheet: JSON.stringify({}),
      ...extra,
    } as never)
    .returning("id")
    .executeTakeFirstOrThrow();
  return { id, demandRef };
}
