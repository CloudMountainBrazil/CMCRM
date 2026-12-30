import { randomUUID } from "node:crypto";
import { ConfigModule } from "@nestjs/config";
import { EventEmitterModule } from "@nestjs/event-emitter";
import { FastifyAdapter, type NestFastifyApplication } from "@nestjs/platform-fastify";
import { Test } from "@nestjs/testing";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { DbModule } from "../../src/db/db.module.js";
import { CompaniesModule } from "../../src/modules/companies/companies.module.js";
import { CompaniesService } from "../../src/modules/companies/companies.service.js";
import { EnrichmentService } from "../../src/modules/enrichment/enrichment.service.js";
import { PeopleModule } from "../../src/modules/people/people.module.js";
import { PeopleService } from "../../src/modules/people/people.service.js";
import { StakeholdersModule } from "../../src/modules/stakeholders/stakeholders.module.js";
import { StakeholdersService } from "../../src/modules/stakeholders/stakeholders.service.js";
import {
  assignProfileBySlug,
  closeTestDbConnections,
  createSyntheticCompany,
  createSyntheticOpportunity,
  createSyntheticOrg,
  createSyntheticPipelineStage,
  createSyntheticUser,
  deleteSyntheticOrg,
  getMigratorDb,
  tenantOf,
  type SyntheticOrg,
  type SyntheticUser,
} from "../helpers/test-db.js";

/** R4-8.2 (qualificação societária nunca é cargo) e R4-9G (dono do sócio e mesma autorização). */
describe("sócio do quadro societário", () => {
  interface Lado {
    org: SyntheticOrg;
    admin: SyntheticUser;
    bdm: SyntheticUser;
    outro: SyntheticUser;
  }
  let a: Lado;
  let b: Lado;
  let app: NestFastifyApplication;
  let people: PeopleService;
  let companies: CompaniesService;
  let stakeholders: StakeholdersService;

  async function lado(nome: string): Promise<Lado> {
    const org = await createSyntheticOrg(nome);
    const member = async (email: string) => {
      const user = await createSyntheticUser(org, email, "member");
      await assignProfileBySlug(org, user.id, "executivo-comercial");
      return user;
    };
    return {
      org,
      admin: await createSyntheticUser(org, `admin@${nome}.test`, "org_admin"),
      bdm: await member(`bdm@${nome}.test`),
      outro: await member(`outro@${nome}.test`),
    };
  }

  beforeAll(async () => {
    a = await lado("socio-a");
    b = await lado("socio-b");
    const moduleRef = await Test.createTestingModule({
      imports: [
        ConfigModule.forRoot({ isGlobal: true }),
        EventEmitterModule.forRoot(),
        DbModule,
        PeopleModule,
        CompaniesModule,
        StakeholdersModule,
      ],
    }).compile();
    app = moduleRef.createNestApplication<NestFastifyApplication>(new FastifyAdapter());
    await app.init();
    people = app.get(PeopleService);
    companies = app.get(CompaniesService);
    stakeholders = app.get(StakeholdersService);
  }, 30000);

  afterAll(async () => {
    await app?.close();
    await deleteSyntheticOrg(a.org.id);
    await deleteSyntheticOrg(b.org.id);
    await closeTestDbConnections();
  });

  async function conta(l: Lado, dono: SyntheticUser | null) {
    const companyId = await createSyntheticCompany(l.org, `Empresa ${randomUUID()}`);
    await getMigratorDb()
      .updateTable("companies")
      .set({ owner_user_id: dono?.id ?? null })
      .where("id", "=", companyId)
      .execute();
    return companyId;
  }

  /** O mesmo caminho da consulta de CNPJ: `upsertPartners` sobre o `PeopleService` real. */
  const consultar = (l: Lado, companyId: string, name: string) =>
    (
      EnrichmentService.prototype as unknown as {
        upsertPartners: (...args: unknown[]) => Promise<void>;
      }
    ).upsertPartners.call({ people }, tenantOf(l.org, l.admin), companyId, [
      { kind: "pessoa-fisica", name, qualification: "Sócio-Administrador", joinedOn: null },
    ]);

  const pessoa = (l: Lado, name: string) =>
    getMigratorDb()
      .selectFrom("people")
      .innerJoin("company_people as cp", "cp.person_id", "people.id")
      .select([
        "people.id",
        "people.title",
        "people.owner_user_id as dono",
        "cp.partner_qualification as qualificacao",
        "cp.partner_qualification_source as fonte",
        "cp.partner_qualification_at as em",
      ])
      .where("people.organization_id", "=", l.org.id)
      .where("people.name", "=", name)
      .executeTakeFirstOrThrow();

  it("qualificação fica em campo próprio, com fonte e data; cargo vazio continua vazio", async () => {
    const companyId = await conta(a, a.bdm);
    await consultar(a, companyId, "Ana Socia");
    const ana = await pessoa(a, "Ana Socia");
    expect(ana).toMatchObject({
      title: null,
      qualificacao: "Sócio-Administrador",
      fonte: "brasilapi",
    });
    expect(ana.em).toBeInstanceOf(Date);
  });

  it("nova consulta não desfaz o cargo que a pessoa escreveu nem o que apagou", async () => {
    const companyId = await conta(a, a.bdm);
    await consultar(a, companyId, "Bruno Socio");
    const { id } = await pessoa(a, "Bruno Socio");
    const tenant = tenantOf(a.org, a.admin);
    await people.update(tenant, id, { title: "Diretor de Compras" }, a.admin.email);
    await consultar(a, companyId, "Bruno Socio");
    expect((await pessoa(a, "Bruno Socio")).title).toBe("Diretor de Compras");
    await people.update(tenant, id, { title: null as unknown as string }, a.admin.email);
    await people.upsertEnrichedContact(tenant, companyId, {
      name: "Bruno Socio",
      title: "Cargo da fonte",
      emails: [],
      phones: [],
      source: "econodata",
    });
    expect((await pessoa(a, "Bruno Socio")).title).toBeNull();
  });

  it("o BDM dono da conta vê e confirma o sócio; outra carteira e outra organização não", async () => {
    const companyId = await conta(a, a.bdm);
    await consultar(a, companyId, "Carla Socia");
    const carla = await pessoa(a, "Carla Socia");
    expect(carla.dono).toBe(a.bdm.id);
    const stage = await createSyntheticPipelineStage(a.org);
    const oportunidade = async (dono: SyntheticUser) => {
      const id = await createSyntheticOpportunity(a.org, companyId, stage, "Negócio");
      await getMigratorDb()
        .updateTable("opportunities")
        .set({ owner_user_id: dono.id })
        .where("id", "=", id)
        .execute();
      return id;
    };
    const doBdm = await oportunidade(a.bdm);
    const doOutro = await oportunidade(a.outro);
    const listar = (user: SyntheticUser, id: string) =>
      stakeholders.listCandidates(tenantOf(a.org, user), user.email, id);
    const confirmar = (user: SyntheticUser, id: string) =>
      stakeholders.confirm(tenantOf(a.org, user), user.email, id, user.id, {
        personId: carla.id,
      });
    expect((await listar(a.bdm, doBdm)).map((c) => c.personId)).toContain(carla.id);
    expect(await listar(a.outro, doOutro)).toEqual([]);
    await expect(confirmar(a.outro, doOutro)).rejects.toThrow("pessoa inválida");
    await expect(
      stakeholders.listCandidates(tenantOf(b.org, b.admin), b.admin.email, doBdm),
    ).rejects.toThrow("não encontrada");
    await expect(confirmar(a.bdm, doBdm)).resolves.toBeDefined();
  });

  it("sem titular fica na fila; ganhando titular o sócio acompanha; atribuído ou em várias contas não muda", async () => {
    const semDono = await conta(a, null);
    await consultar(a, semDono, "Davi Socio");
    await consultar(a, semDono, "Eva Socia");
    await consultar(a, semDono, "Fabio Socio");
    expect((await pessoa(a, "Davi Socio")).dono).toBeNull();
    const db = getMigratorDb();
    const eva = await pessoa(a, "Eva Socia");
    await db
      .updateTable("people")
      .set({ owner_user_id: a.outro.id })
      .where("id", "=", eva.id)
      .execute();
    const fabio = await pessoa(a, "Fabio Socio");
    await db
      .insertInto("company_people")
      .values({ organization_id: a.org.id, company_id: await conta(a, null), person_id: fabio.id })
      .execute();
    await companies.update(
      tenantOf(a.org, a.admin),
      semDono,
      { ownerUserId: a.bdm.id },
      a.admin.email,
    );
    expect((await pessoa(a, "Davi Socio")).dono).toBe(a.bdm.id);
    expect((await pessoa(a, "Eva Socia")).dono).toBe(a.outro.id);
    const donoDoFabio = await db
      .selectFrom("people")
      .select("owner_user_id")
      .where("id", "=", fabio.id)
      .executeTakeFirstOrThrow();
    expect(donoDoFabio.owner_user_id).toBeNull();
  });
});
