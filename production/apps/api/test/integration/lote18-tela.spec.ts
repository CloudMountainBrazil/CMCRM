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

/** LOTE18 — o que a tela recebe da fila: quem vê, quem manda de novo e o que o cartão mostra. */
process.env.INTEGRATIONS_TOKEN_ENCRYPTION_KEY ??= Buffer.alloc(32, 7).toString("base64");

let moduleRef: Awaited<ReturnType<ReturnType<typeof Test.createTestingModule>["compile"]>>;
let presales: import("../../src/modules/presales/presales.service.js").PresalesService;
let oportunidades: {
  update(...a: unknown[]): Promise<unknown>;
};
let org: SyntheticOrg;
let outra: SyntheticOrg;
let admin: SyntheticUser;
let intruso: SyntheticUser;
let oportunidade: string;
let demanda: string;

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
  const { PresalesService } = await import("../../src/modules/presales/presales.service.js");
  moduleRef = await Test.createTestingModule({
    imports: [
      ConfigModule.forRoot({ isGlobal: true }),
      EventEmitterModule.forRoot(),
      DbModule,
      OpportunitiesModule,
    ],
  }).compile();
  presales = moduleRef.get(PresalesService, { strict: false });
  oportunidades = moduleRef.get(OpportunitiesService, { strict: false }) as never;

  org = await createSyntheticOrg("l18-tela");
  outra = await createSyntheticOrg("l18-outra");
  admin = await createSyntheticUser(org, `a-${org.slug}@teste.invalid`, "org_admin");
  intruso = await createSyntheticUser(outra, `a-${outra.slug}@teste.invalid`, "org_admin");
  const etapa = await createSyntheticPipelineStage(org);
  const empresa = await createSyntheticCompany(org, "Empresa Tela");
  oportunidade = await createSyntheticOpportunity(org, empresa, etapa, "Oportunidade Tela");
  const ref = `T-${randomUUID()}`;
  ({ id: demanda } = await getMigratorDb()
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
    .returning("id")
    .executeTakeFirstOrThrow());
  // A criação da demanda já chegou: sai da fila como o entregador faria.
  await sql`update presales_update_sends set done_at = now() where organization_id = ${org.id}`.execute(
    getMigratorDb(),
  );
}, 120_000);

afterAll(async () => {
  await moduleRef?.close();
  for (const o of [org, outra]) if (o) await deleteSyntheticOrg(o.id);
  await closeTestDbConnections();
});

const editar = (dto: object) =>
  oportunidades.update(ctx(org, admin), admin.email, oportunidade, dto);

describe("LOTE18: a fila vista pela tela", () => {
  it("editar só o valor entra na fila, e a mais nova leva o recado da que ainda espera", async () => {
    await editar({ value: 1234 });
    expect((await fila()).map((e) => e.kind)).toEqual(["atualizacao"]);
    await editar({ probability: 40 });
    const itens = await fila();
    // A antiga é superada pelo entregador antes de sair; a nova tem o estado mais recente.
    expect(itens).toHaveLength(2);
    expect(itens[1]!.body).toMatchObject({ opportunity: { value: 1234, probability: 40 } });
    // Recém-criado e sem erro: ainda não é "parado".
    expect(await presales.envios(ctx(org, admin))).toEqual([]);
  });

  it("recusado aparece em português; a outra organização não vê nem manda", async () => {
    const [item] = await fila();
    await sql`update presales_update_sends set stopped_at = now(), attempts = 3,
        send_error = 'O CMPCP recusou o pedido (código 422).' where id = ${item!.id}`.execute(
      getMigratorDb(),
    );
    const [visto] = await presales.envios(ctx(org, admin));
    expect(visto).toMatchObject({
      oQue: "Atualização da oportunidade",
      oportunidade: "Oportunidade Tela",
      motivo: "O CMPCP recusou o pedido (código 422).",
      parado: true,
      podeEnviarDeNovo: true,
      proximaTentativa: null,
    });
    expect(await presales.envios(ctx(outra, intruso))).toEqual([]);
    await expect(
      presales.reenviarEnvio(ctx(outra, intruso), intruso.email, item!.id),
    ).rejects.toThrow("Este envio não está mais na fila.");

    const [cartao] = await presales.listarDemandas(ctx(org, admin), oportunidade, admin.email);
    expect(cartao!.envios.map((e) => e.id)).toEqual([item!.id]);
    expect(cartao!.cancelamentoNaFila).toBe(false);

    await presales.reenviarEnvio(ctx(org, admin), admin.email, item!.id);
    expect((await fila())[0]).toMatchObject({ id: item!.id, attempts: 0, stopped_at: null });
  });

  it("cancelamento aprovado esperando: o cartão sabe e o segundo pedido é recusado", async () => {
    const { id } = await presales.pedirCancelamento(
      ctx(org, admin),
      admin.email,
      demanda,
      "cliente desistiu do projeto",
    );
    await presales.decidirCancelamento(ctx(org, admin), admin.email, id, { aprovado: true });
    const [cartao] = await presales.listarDemandas(ctx(org, admin), oportunidade, admin.email);
    expect(cartao!.cancelamentoNaFila).toBe(true);
    await expect(
      presales.pedirCancelamento(ctx(org, admin), admin.email, demanda, "de novo, por engano"),
    ).rejects.toThrow(/esperando o envio/);
  });

  it("a lista inteira é só do administrador; mandar de novo exige permissão de escrita", async () => {
    const { PresalesController } =
      await import("../../src/modules/presales/presales.controller.js");
    const guardas = (metodo: "envios" | "reenviarEnvio") =>
      (
        Reflect.getMetadata("__guards__", PresalesController.prototype[metodo as never]) as {
          name: string;
        }[]
      ).map((g) => g.name);
    expect(guardas("envios")).toEqual(["JwtAuthGuard", "OrgAdminGuard"]);
    expect(guardas("reenviarEnvio")).toEqual(["JwtAuthGuard", "BusinessWriteGuard"]);
  });
});
