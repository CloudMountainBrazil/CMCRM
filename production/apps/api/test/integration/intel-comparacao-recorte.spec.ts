import { ConfigModule } from "@nestjs/config";
import { EventEmitterModule } from "@nestjs/event-emitter";
import { FastifyAdapter, type NestFastifyApplication } from "@nestjs/platform-fastify";
import { Test } from "@nestjs/testing";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { DbModule } from "../../src/db/db.module.js";
import { AccountFactsService } from "../../src/modules/account-intelligence/account-facts.service.js";
import { CompaniesModule } from "../../src/modules/companies/companies.module.js";
import {
  assignProfileBySlug,
  assignUserToTeam,
  closeTestDbConnections,
  createSyntheticCompany,
  createSyntheticOpportunity,
  createSyntheticOrg,
  createSyntheticPipelineStage,
  createSyntheticProposal,
  createSyntheticTeam,
  createSyntheticUser,
  deleteSyntheticOrg,
  getMigratorDb,
  tenantOf,
  type SyntheticOrg,
  type SyntheticPipelineStage,
  type SyntheticUser,
} from "../helpers/test-db.js";

/**
 * Comparação com contas parecidas para quem tem recorte: o divisor é o mesmo conjunto de contas
 * do numerador. Valores calculados à mão.
 */
describe("Inteligência da conta: comparação só com contas que a pessoa vê", () => {
  let org: SyntheticOrg;
  let app: NestFastifyApplication;
  let stage: SyntheticPipelineStage;
  let vendedor: SyntheticUser;
  let gestor: SyntheticUser;
  let admin: SyntheticUser;
  let poucas: SyntheticUser;
  let conta: string;
  let produto: string;

  async function empresa(name: string, owner: SyntheticUser): Promise<string> {
    const id = await createSyntheticCompany(org, name, { sector: "Varejo" });
    await getMigratorDb()
      .updateTable("companies")
      .set({ owner_user_id: owner.id })
      .where("id", "=", id)
      .execute();
    return id;
  }

  async function negocio(
    companyId: string,
    owner: SyntheticUser,
    value: number,
    ganhoComProduto = false,
  ): Promise<void> {
    const id = await createSyntheticOpportunity(org, companyId, stage, `Negocio ${value}`);
    await getMigratorDb()
      .updateTable("opportunities")
      .set({
        owner_user_id: owner.id,
        value: String(value),
        ...(ganhoComProduto ? { status: "ganha" as const } : {}),
      })
      .where("id", "=", id)
      .execute();
    if (!ganhoComProduto) return;
    const proposta = await createSyntheticProposal(org, id, [
      { description: "item", unitPrice: value, discountPercent: 0 },
    ]);
    await getMigratorDb()
      .updateTable("proposal_items")
      .set({ product_id: produto })
      .where("id", "=", proposta.itemIds[0]!)
      .execute();
  }

  beforeAll(async () => {
    org = await createSyntheticOrg("intel-comparacao");
    stage = await createSyntheticPipelineStage(org);
    const tag = org.id.slice(0, 8);
    const usuario = async (nome: string, perfil?: string) => {
      const u = await createSyntheticUser(
        org,
        `${nome}-${tag}@c.test`,
        perfil ? "member" : "org_admin",
      );
      if (perfil) await assignProfileBySlug(org, u.id, perfil);
      return u;
    };
    vendedor = await usuario("vendedor", "executivo-comercial");
    poucas = await usuario("poucas", "executivo-comercial");
    gestor = await usuario("gestor", "gestor-comercial");
    admin = await usuario("admin");
    const outro = await usuario("outro", "executivo-comercial");
    await assignUserToTeam(vendedor.id, await createSyntheticTeam(org, "Equipe", gestor.id));
    await getMigratorDb()
      .insertInto("integration_settings")
      .values({ organization_id: org.id, integration_key: "presales", enabled: true })
      .execute();
    produto = (
      await getMigratorDb()
        .insertInto("products")
        .values({ organization_id: org.id, code: "X-1", name: "Produto X", status: "ativo" })
        .returning("id")
        .executeTakeFirstOrThrow()
    ).id;

    conta = await empresa("Conta analisada", vendedor);
    for (const valor of [1000, 2000, 3000]) {
      const id = await empresa(`Do vendedor ${valor}`, vendedor);
      await negocio(id, vendedor, valor);
      if (valor === 1000) await negocio(id, vendedor, 10, true);
    }
    const mista = await empresa("Mista", vendedor);
    await negocio(mista, vendedor, 20, true);
    await negocio(mista, outro, 9000);
    for (const n of [1, 2, 3]) {
      const id = await empresa(`Alheia ${n}`, outro);
      await negocio(id, outro, 100000);
      if (n === 1) await negocio(id, outro, 30, true);
    }
    await empresa("Alheia sem negocio", outro);
    for (const n of [1, 2]) await negocio(await empresa(`Poucas ${n}`, poucas), poucas, 500);

    const moduleRef = await Test.createTestingModule({
      imports: [
        ConfigModule.forRoot({ isGlobal: true }),
        EventEmitterModule.forRoot(),
        DbModule,
        CompaniesModule,
      ],
    }).compile();
    app = moduleRef.createNestApplication<NestFastifyApplication>(new FastifyAdapter());
    await app.init();
  }, 90000);

  afterAll(async () => {
    await app?.close();
    if (org) await deleteSyntheticOrg(org.id);
    await closeTestDbConnections();
  });

  const fatos = (quem: SyntheticUser) =>
    app
      .get(AccountFactsService, { strict: false })
      .collect(tenantOf(org), conta, quem.id, new Date(), quem.email);
  const pipeline = async (quem: SyntheticUser) => {
    const { benchmark, whitespace } = await fatos(quem);
    return {
      contas: benchmark.peerCount,
      mediana: String(
        benchmark.metrics.find((m) => m.key === "pipeline_aberto")?.peerMedian,
      ).replace(/\s/g, " "),
      adocao: whitespace.whitespace.find((p) => p.id === produto)?.adoptedByAccounts,
    };
  };

  it("vendedor: 1.000, 2.000 e 3.000 dão mediana 2.000", async () => {
    expect(await pipeline(vendedor)).toEqual({ contas: 3, mediana: "R$ 2.000,00", adocao: 1 });
  });

  it("gestor: a conta alheia sem negócio entra como zero; mediana 1.500", async () => {
    expect(await pipeline(gestor)).toEqual({ contas: 4, mediana: "R$ 1.500,00", adocao: 1 });
  });

  it("administradora: todas as contas do setor", async () => {
    // 0, 500, 500, 1000, 2000, 3000, 9000, 100000 x3: (2000 + 3000) / 2.
    expect(await pipeline(admin)).toEqual({ contas: 10, mediana: "R$ 2.500,00", adocao: 3 });
  });

  it("com menos de 3 contas visíveis não há comparação", async () => {
    const { benchmark } = await fatos(poucas);
    expect([benchmark.peerCount, benchmark.metrics]).toEqual([2, []]);
  });
});
