import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { Test } from "@nestjs/testing";
import { ConfigModule } from "@nestjs/config";
import { EventEmitterModule } from "@nestjs/event-emitter";
import { DbModule } from "../../src/db/db.module.js";
import { PresalesModule } from "../../src/modules/presales/presales.module.js";
import { PresalesService } from "../../src/modules/presales/presales.service.js";
import { OpportunitiesModule } from "../../src/modules/opportunities/opportunities.module.js";
import { OpportunitiesService } from "../../src/modules/opportunities/opportunities.service.js";
import { withTenant } from "db";
import { resolverLiderDireto } from "../../src/modules/presales/presales-lifecycle.js";
import {
  closeTestDbConnections,
  createSyntheticCompany,
  createSyntheticOpportunity,
  createSyntheticOrg,
  createSyntheticPipelineStage,
  createSyntheticUser,
  deleteSyntheticOrg,
  getAppDb,
  getMigratorDb,
  tenantOf,
  type SyntheticOrg,
  type SyntheticUser,
} from "../helpers/test-db.js";

/** LOTE12: quem é o único habilitado a decidir o cancelamento decide, e fica registrado. */
describe("LOTE12: único habilitado a decidir o cancelamento (D18)", () => {
  let org: SyntheticOrg;
  let admin: SyntheticUser;

  const lider = (quem: SyntheticUser) =>
    withTenant(getAppDb(), tenantOf(org, quem), (trx) => resolverLiderDireto(trx, quem.id));

  beforeAll(async () => {
    org = await createSyntheticOrg("lote12-unico");
    admin = await createSyntheticUser(org, `admin-${org.slug}@teste.invalid`, "org_admin");
  }, 60_000);

  afterAll(async () => {
    await deleteSyntheticOrg(org.id);
  });

  it("o único administrador é o próprio aprovador", async () => {
    expect(await lider(admin)).toMatchObject({ userId: admin.id, kind: "org_admin" });
  });

  it("administrador inativo não conta; ativo conta e o solicitante deixa de decidir", async () => {
    const outro = await createSyntheticUser(org, `outro-${org.slug}@teste.invalid`, "org_admin");
    await getMigratorDb()
      .updateTable("users")
      .set({ status: "inativo" })
      .where("id", "=", outro.id)
      .execute();
    expect((await lider(admin)).userId).toBe(admin.id);

    await getMigratorDb()
      .updateTable("users")
      .set({ status: "ativo" })
      .where("id", "=", outro.id)
      .execute();
    expect((await lider(admin)).userId).toBe(outro.id);
  });

  it("quem não é administrador nunca vira o próprio aprovador", async () => {
    const sozinho = await createSyntheticOrg("lote12-sem-admin");
    try {
      const vendedor = await createSyntheticUser(sozinho, `v-${sozinho.slug}@teste.invalid`);
      const r = await withTenant(getAppDb(), tenantOf(sozinho, vendedor), (trx) =>
        resolverLiderDireto(trx, vendedor.id),
      );
      expect(r.userId).toBeNull();
    } finally {
      await deleteSyntheticOrg(sozinho.id);
    }
  });
});

/** Fluxo inteiro pela regra: pedir, decidir o próprio, histórico do negócio e decisão dupla. */
describe("LOTE12: pedido do único administrador, ponta a ponta", () => {
  let org: SyntheticOrg;
  let admin: SyntheticUser;
  let opportunityId: string;
  let companyId: string;
  let presales: PresalesService;
  let oportunidades: OpportunitiesService;
  let seq = 0;

  beforeAll(async () => {
    org = await createSyntheticOrg("lote12-fluxo");
    admin = await createSyntheticUser(org, `a-${org.slug}@teste.invalid`, "org_admin");
    const stage = await createSyntheticPipelineStage(org);
    companyId = await createSyntheticCompany(org, "Empresa LOTE12");
    opportunityId = await createSyntheticOpportunity(org, companyId, stage, "Negócio LOTE12");
    const moduleRef = await Test.createTestingModule({
      imports: [
        ConfigModule.forRoot({ isGlobal: true }),
        EventEmitterModule.forRoot(),
        DbModule,
        PresalesModule,
        OpportunitiesModule,
      ],
    }).compile();
    presales = moduleRef.get(PresalesService, { strict: false });
    oportunidades = moduleRef.get(OpportunitiesService, { strict: false });
  }, 60_000);

  afterAll(async () => {
    await deleteSyntheticOrg(org.id);
    await closeTestDbConnections();
  });

  async function demanda(): Promise<string> {
    const ref = `lote12-${Date.now()}-${++seq}`;
    const linha = await getMigratorDb()
      .insertInto("presales_demands")
      .values({
        organization_id: org.id,
        opportunity_id: opportunityId,
        company_id: companyId,
        demand_ref: ref,
        sequence: seq,
        idempotency_key: `idem-${ref}`,
        sent_at: new Date().toISOString(),
        envelope: "{}",
        sheet: "{}",
        delivery_status: "espelho",
        source: "presales",
      } as never)
      .returning("id")
      .executeTakeFirstOrThrow();
    return linha.id;
  }

  it("pede, decide o próprio e o histórico do negócio conta o motivo", async () => {
    const ctx = tenantOf(org, admin);
    const id = await demanda();
    const pedido = await presales.pedirCancelamento(ctx, admin.email, id, "cliente desistiu mesmo");
    expect(pedido.approver.id).toBe(admin.id);
    await presales.decidirCancelamento(ctx, admin.email, pedido.id, { aprovado: true });

    const [item] = (await presales.listarDemandas(ctx, opportunityId, admin.email))
      .flatMap((d) => d.cancelamentos)
      .filter((c) => c.id === pedido.id);
    expect(item).toMatchObject({ status: "aprovado", selfDecided: true });

    const historico = await oportunidades.listTimeline(ctx, admin.email, opportunityId);
    const marcos = historico.items.filter((m) => /^(cancelamento_|demanda_)/.test(m.kind));
    expect(marcos.map((m) => m.kind).sort()).toEqual(
      ["cancelamento_aprovado", "cancelamento_pedido", "demanda_encerrada"].sort(),
    );
    expect(marcos.find((m) => m.kind === "demanda_encerrada")?.detail).toBe(
      "Motivo: cliente desistiu mesmo",
    );
  });

  it("duas decisões ao mesmo tempo: só uma vale", async () => {
    const ctx = tenantOf(org, admin);
    const id = await demanda();
    const pedido = await presales.pedirCancelamento(ctx, admin.email, id, "pedido repetido junto");
    const r = await Promise.allSettled([
      presales.decidirCancelamento(ctx, admin.email, pedido.id, { aprovado: true }),
      presales.decidirCancelamento(ctx, admin.email, pedido.id, { aprovado: false }),
    ]);
    expect(r.filter((x) => x.status === "fulfilled")).toHaveLength(1);
  });

  it("com outro administrador ativo, quem pediu não decide o próprio pedido", async () => {
    const ctx = tenantOf(org, admin);
    const id = await demanda();
    const pedido = await presales.pedirCancelamento(ctx, admin.email, id, "antes do segundo admin");
    const outro = await createSyntheticUser(org, `b-${org.slug}@teste.invalid`, "org_admin");
    await expect(
      presales.decidirCancelamento(ctx, admin.email, pedido.id, { aprovado: true }),
    ).rejects.toThrow(/que não o pediu/);
    await presales.decidirCancelamento(tenantOf(org, outro), outro.email, pedido.id, {
      aprovado: true,
    });
  });

  it("LOTE18: aprovado e esperando o envio não aceita outro pedido, nem com o envio falho", async () => {
    const ctx = tenantOf(org, admin);
    const id = await demanda();
    // Só a demanda que saiu daqui vai à fila; a espelho se encerra no CMCRM.
    await getMigratorDb()
      .updateTable("presales_demands")
      .set({ delivery_status: "entregue" })
      .where("id", "=", id)
      .execute();
    const pedir = () => presales.pedirCancelamento(ctx, admin.email, id, "cliente desistiu mesmo");
    const primeiro = await pedir();
    const marcar = (valores: Record<string, unknown>) =>
      getMigratorDb()
        .updateTable("presales_demand_cancellations")
        .set(valores as never)
        .where("id", "=", primeiro.id)
        .execute();
    await marcar({ status: "aprovado" });
    await expect(pedir()).rejects.toMatchObject({
      response: { error: "cancellation_approved" },
    });
    await marcar({ send_error: "o CMPCP não respondeu" });
    // O item continua na fila: quem resolve é o "Enviar de novo", não um segundo pedido.
    await expect(pedir()).rejects.toMatchObject({
      response: { error: "cancellation_approved" },
    });
  });
});
