import { ConfigModule } from "@nestjs/config";
import { EventEmitterModule } from "@nestjs/event-emitter";
import { FastifyAdapter, type NestFastifyApplication } from "@nestjs/platform-fastify";
import { Test } from "@nestjs/testing";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { DbModule } from "../../src/db/db.module.js";
import { LeadsModule } from "../../src/modules/leads/leads.module.js";
import { LeadsService } from "../../src/modules/leads/leads.service.js";
import {
  closeTestDbConnections,
  createSyntheticCompany,
  createSyntheticOrg,
  createSyntheticPipelineStage,
  createSyntheticUser,
  deleteSyntheticOrg,
  getMigratorDb,
  tenantOf,
  type SyntheticOrg,
  type SyntheticUser,
} from "../helpers/test-db.js";

/**
 * CMCRM-039 (QA E2E 08/11/2026): `LeadsService.convert()` já repassava `dto.ownerUserId` para
 * `OpportunitiesService.create()` — a causa real era o diálogo de conversão não ter o campo,
 * então chegava `undefined` e a oportunidade nascia sem dono. Conserto: default no SERVIÇO
 * (dono do lead, senão quem converte) quando o campo vem ausente — o diálogo (`ConvertLeadDialog.tsx`)
 * agora também expõe o campo, pré-preenchido com o dono do lead, mas o default real mora aqui,
 * para também cobrir qualquer outro chamador (API direta, outro cliente futuro).
 */
async function criarLead(
  org: SyntheticOrg,
  overrides: { ownerUserId?: string | null } = {},
): Promise<string> {
  const row = await getMigratorDb()
    .insertInto("leads")
    .values({
      organization_id: org.id,
      contact_name: "Lead CMCRM-039 (teste)",
      origin: "manual",
      channel_handle: "teste@cmcrm039.local",
      owner_user_id: overrides.ownerUserId ?? null,
    })
    .returning(["id"])
    .executeTakeFirstOrThrow();
  return row.id;
}

describe("LeadsService.convert() — default de responsável (CMCRM-039, D- sem lacuna, 08/11/2026)", () => {
  let org: SyntheticOrg;
  let companyId: string;
  let admin: SyntheticUser;
  let donoDoLead: SyntheticUser;
  let service: LeadsService;
  let app: NestFastifyApplication;

  beforeAll(async () => {
    org = await createSyntheticOrg("lead-convert-owner-039");
    companyId = await createSyntheticCompany(org, "Empresa CMCRM-039 (teste)", {});
    await createSyntheticPipelineStage(org);
    admin = await createSyntheticUser(org, "admin-cmcrm039@teste.cmcrm", "org_admin");
    donoDoLead = await createSyntheticUser(org, "dono-lead-cmcrm039@teste.cmcrm", "org_admin");

    const moduleRef = await Test.createTestingModule({
      imports: [
        ConfigModule.forRoot({ isGlobal: true }),
        EventEmitterModule.forRoot(),
        DbModule,
        LeadsModule,
      ],
    }).compile();
    app = moduleRef.createNestApplication<NestFastifyApplication>(new FastifyAdapter());
    await app.init();
    service = app.get(LeadsService);
  }, 30000);

  afterAll(async () => {
    await app?.close();
    await deleteSyntheticOrg(org.id);
    await closeTestDbConnections();
  });

  it("sem ownerUserId no DTO e lead COM dono: oportunidade herda o dono do lead", async () => {
    const leadId = await criarLead(org, { ownerUserId: donoDoLead.id });
    const resultado = await service.convert(tenantOf(org, admin), admin.email, leadId, {
      companyId,
      opportunityName: "Oportunidade herdando dono do lead (teste)",
    });
    const opp = await getMigratorDb()
      .selectFrom("opportunities")
      .select(["owner_user_id as ownerUserId"])
      .where("id", "=", resultado.convertedOpportunityId as string)
      .executeTakeFirstOrThrow();
    expect(opp.ownerUserId).toBe(donoDoLead.id);
  });

  it("sem ownerUserId no DTO e lead SEM dono: oportunidade fica com quem converteu", async () => {
    const leadId = await criarLead(org, { ownerUserId: null });
    const resultado = await service.convert(tenantOf(org, admin), admin.email, leadId, {
      companyId,
      opportunityName: "Oportunidade com dono de quem converteu (teste)",
    });
    const opp = await getMigratorDb()
      .selectFrom("opportunities")
      .select(["owner_user_id as ownerUserId"])
      .where("id", "=", resultado.convertedOpportunityId as string)
      .executeTakeFirstOrThrow();
    expect(opp.ownerUserId).toBe(admin.id);
  });

  it("ownerUserId explícito no DTO continua vencendo o default", async () => {
    const leadId = await criarLead(org, { ownerUserId: donoDoLead.id });
    const resultado = await service.convert(tenantOf(org, admin), admin.email, leadId, {
      companyId,
      opportunityName: "Oportunidade com dono explícito (teste)",
      ownerUserId: admin.id,
    });
    const opp = await getMigratorDb()
      .selectFrom("opportunities")
      .select(["owner_user_id as ownerUserId"])
      .where("id", "=", resultado.convertedOpportunityId as string)
      .executeTakeFirstOrThrow();
    expect(opp.ownerUserId).toBe(admin.id);
  });
});
