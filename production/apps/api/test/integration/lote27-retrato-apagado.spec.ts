import "reflect-metadata";
import { randomUUID } from "node:crypto";
import { ConfigModule } from "@nestjs/config";
import { EventEmitterModule } from "@nestjs/event-emitter";
import { Test } from "@nestjs/testing";
import { sql } from "kysely";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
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

/** LOTE27: salvar sem mudar nada não reenvia o retrato que a retenção apagou. */
process.env.INTEGRATIONS_TOKEN_ENCRYPTION_KEY ??= Buffer.alloc(32, 7).toString("base64");

let moduleRef: Awaited<ReturnType<ReturnType<typeof Test.createTestingModule>["compile"]>>;
let oportunidades: {
  update(...a: unknown[]): Promise<unknown>;
};
let org: SyntheticOrg;
let admin: SyntheticUser;
let oportunidade: string;

const ctx = (o: SyntheticOrg, u: SyntheticUser) => ({ organizationId: o.id, actorUserId: u.id });
const fila = () =>
  getMigratorDb()
    .selectFrom("presales_update_sends")
    .select(["id", "kind", "attempts", "stopped_at", "body"])
    .where("organization_id", "=", org.id)
    .where("done_at", "is", null)
    .orderBy("ordem")
    .execute();

beforeAll(async () => {
  const { DbModule } = await import("../../src/db/db.module.js");
  const { OpportunitiesModule } =
    await import("../../src/modules/opportunities/opportunities.module.js");
  const { OpportunitiesService } =
    await import("../../src/modules/opportunities/opportunities.service.js");
  moduleRef = await Test.createTestingModule({
    imports: [
      ConfigModule.forRoot({ isGlobal: true }),
      EventEmitterModule.forRoot(),
      DbModule,
      OpportunitiesModule,
    ],
  }).compile();
  oportunidades = moduleRef.get(OpportunitiesService, { strict: false }) as never;

  org = await createSyntheticOrg("l27-apagado");
  admin = await createSyntheticUser(org, `a-${org.slug}@teste.invalid`, "org_admin");
  const etapa = await createSyntheticPipelineStage(org);
  const empresa = await createSyntheticCompany(org, "Empresa Tela");
  oportunidade = await createSyntheticOpportunity(org, empresa, etapa, "Oportunidade Tela");
  const ref = `T-${randomUUID()}`;
  await getMigratorDb()
    .insertInto("presales_demands")
    .values({
      organization_id: org.id,
      opportunity_id: oportunidade,
      demand_ref: ref,
      sequence: 1,
      idempotency_key: `tela-${ref}`,
      envelope: JSON.stringify({ demand_ref: ref }),
      sheet: "{}",
      delivery_status: "entregue",
      sent_at: new Date().toISOString(),
      sent_by_user_id: admin.id,
    } as never)
    .execute();
  // A criação da demanda já chegou: sai da fila como o entregador faria.
  await sql`update presales_update_sends set done_at = now() where organization_id = ${org.id}`.execute(
    getMigratorDb(),
  );
}, 120_000);

afterAll(async () => {
  await moduleRef?.close();
  if (org) await deleteSyntheticOrg(org.id);
  await closeTestDbConnections();
});

const editar = (dto: object) =>
  oportunidades.update(ctx(org, admin), admin.email, oportunidade, dto);

describe("LOTE27: retrato apagado", () => {
  /** Como a retenção deixa: parado, sem o conteúdo guardado. */
  const apagado = async () => {
    await editar({ name: "Oportunidade Tela", value: 1234, origin: "indicacao" });
    await editar({ nextAction: "Ligar", nextActionDate: "2027-03-01" });
    await sql`update presales_update_sends set body = null, stopped_at = now(),
        send_error = 'O CMPCP recusou o pedido (código 422).'
      where organization_id = ${org.id} and done_at is null`.execute(getMigratorDb());
    return fila();
  };

  it("salvar igual, pelo diálogo de edição ou pela próxima ação, não mexe na fila", async () => {
    const antes = await apagado();
    await editar({ name: "Oportunidade Tela", value: 1234, origin: "indicacao" });
    await editar({ name: "Oportunidade Tela" });
    await editar({ nextAction: "Ligar", nextActionDate: "2027-03-01" });
    await editar({});
    expect(await fila()).toEqual(antes);
  });

  it("mudar um dado manda o retrato atual", async () => {
    await editar({ name: "Oportunidade Tela 2" });
    const itens = await fila();
    expect(itens.at(-1)).toMatchObject({
      stopped_at: null,
      body: { opportunity: { name: "Oportunidade Tela 2", value: 1234 } },
    });
  });
});
