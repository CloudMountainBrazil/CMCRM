import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  countHandoverItems,
  countHandoverItemsByTypeForUsers,
  listHandoverItems,
  moveHandoverItems,
} from "../../src/modules/users-teams/handover-items.js";
import {
  closeTestDbConnections,
  createSyntheticCompany,
  createSyntheticOpportunity,
  createSyntheticOrg,
  createSyntheticPipelineStage,
  createSyntheticUser,
  deleteSyntheticOrg,
  getMigratorDb,
  type SyntheticOrg,
  type SyntheticUser,
} from "../helpers/test-db.js";

/**
 * Lote CMPCP→CMCRM, item 1: o CMPCP manda como `crm_user_id` o `external_id` do vínculo CMIaM
 * (`iam_account_link`), não o `users.id`. `presales_demand_project_state.owner_crm_user_id` (texto sem
 * FK) guarda o que chegou; o repasse do desligamento (`crm_owner`) resolve na LEITURA, então enxerga
 * o item pelos dois ids, inclusive o que já estava gravado. Id que não resolve a ninguém não quebra.
 */
describe("repasse crm_owner: owner_crm_user_id por external_id ou users.id", () => {
  let org: SyntheticOrg;
  let mariana: SyntheticUser;
  let helena: SyntheticUser;
  let destino: SyntheticUser;
  const externalMariana = randomUUID();
  const estados: Record<"externo" | "direto" | "desconhecido", string> = {
    externo: "",
    direto: "",
    desconhecido: "",
  };
  const migrator = getMigratorDb();

  async function estado(owner: string, rotulo: string): Promise<string> {
    const stage = await createSyntheticPipelineStage(org);
    const empresa = await createSyntheticCompany(org, `Empresa ${rotulo}`);
    const oppId = await createSyntheticOpportunity(org, empresa, stage, `Opp ${rotulo}`);
    const demanda = await migrator
      .insertInto("presales_demands")
      .values({
        organization_id: org.id,
        opportunity_id: oppId,
        demand_ref: `DEM-${randomUUID().slice(0, 8)}`,
        sequence: 1,
        idempotency_key: randomUUID(),
        envelope: "{}",
        sheet: "{}",
        sent_at: new Date().toISOString(),
      })
      .returning("id")
      .executeTakeFirstOrThrow();
    const linha = await migrator
      .insertInto("presales_demand_project_state")
      .values({
        organization_id: org.id,
        demand_id: demanda.id,
        presales_project_id: `prj-${randomUUID().slice(0, 6)}`,
        status: "em_andamento",
        owner_crm_user_id: owner,
      })
      .returning("id")
      .executeTakeFirstOrThrow();
    return linha.id;
  }

  const donoGravado = async (id: string) =>
    (
      await migrator
        .selectFrom("presales_demand_project_state")
        .select("owner_crm_user_id")
        .where("id", "=", id)
        .executeTakeFirstOrThrow()
    ).owner_crm_user_id;

  beforeAll(async () => {
    org = await createSyntheticOrg("crm-identidade-cmpcp");
    mariana = await createSyntheticUser(org, "mariana@identidade.test", "member");
    helena = await createSyntheticUser(org, "helena@identidade.test", "member");
    destino = await createSyntheticUser(org, "destino@identidade.test", "member");
    await migrator
      .insertInto("iam_account_link")
      .values({
        organization_id: org.id,
        account_link_id: randomUUID(),
        local_user_id: mariana.id,
        external_id: externalMariana,
        status: "active",
      })
      .execute();
    estados.externo = await estado(externalMariana, "externo");
    estados.direto = await estado(helena.id, "direto");
    estados.desconhecido = await estado(randomUUID(), "desconhecido");
  }, 60000);

  afterAll(async () => {
    await deleteSyntheticOrg(org.id);
    await closeTestDbConnections();
  });

  it("conta o item gravado com external_id para quem tem o vínculo, e o gravado com users.id para o dono direto", async () => {
    await migrator.transaction().execute(async (trx) => {
      expect((await countHandoverItems(trx, mariana.id)).get("crm_owner")).toBe(1);
      expect((await countHandoverItems(trx, helena.id)).get("crm_owner")).toBe(1);
      expect((await countHandoverItems(trx, destino.id)).get("crm_owner")).toBeUndefined();
      const porConta = await countHandoverItemsByTypeForUsers(trx, [
        mariana.id,
        helena.id,
        destino.id,
      ]);
      expect(porConta.get(mariana.id)?.get("crm_owner")).toBe(1);
      expect(porConta.get(helena.id)?.get("crm_owner")).toBe(1);
      expect(porConta.has(destino.id)).toBe(false);
      const lista = await listHandoverItems(trx, mariana.id, 50, null);
      expect(lista.items).toEqual([{ itemType: "crm_owner", itemId: estados.externo }]);
    });
  });

  it("move só o que é da conta, para users.id; direto e id desconhecido não são tocados", async () => {
    const res = await migrator.transaction().execute((trx) =>
      moveHandoverItems(trx, {
        organizationId: org.id,
        fromUserId: mariana.id,
        toUserId: destino.id,
        destinationValid: true,
      }),
    );
    expect(res.find((r) => r.itemType === "crm_owner")).toMatchObject({
      outcome: "moved",
      movedCount: 1,
    });
    expect(await donoGravado(estados.externo)).toBe(destino.id);
    expect(await donoGravado(estados.direto)).toBe(helena.id);
    expect(await donoGravado(estados.desconhecido)).not.toBe(destino.id);
    await migrator.transaction().execute(async (trx) => {
      expect((await countHandoverItems(trx, mariana.id)).get("crm_owner")).toBeUndefined();
    });
  });
});
