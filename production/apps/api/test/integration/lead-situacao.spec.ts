import { ConfigModule } from "@nestjs/config";
import { EventEmitterModule } from "@nestjs/event-emitter";
import { Test } from "@nestjs/testing";
import type { INestApplication } from "@nestjs/common";
import { FastifyAdapter } from "@nestjs/platform-fastify";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { DbModule } from "../../src/db/db.module.js";
import { LeadsModule } from "../../src/modules/leads/leads.module.js";
import { LeadsService } from "../../src/modules/leads/leads.service.js";
import {
  closeTestDbConnections,
  createSyntheticOrg,
  createSyntheticUser,
  deleteSyntheticOrg,
  getMigratorDb,
  tenantOf,
  type SyntheticOrg,
  type SyntheticUser,
} from "../helpers/test-db.js";

/** Dono, 24/12/2026: lead se qualifica e se descarta, com motivo. */
describe("leads: qualificar e descartar com motivo", () => {
  let app: INestApplication;
  let org: SyntheticOrg;
  let admin: SyntheticUser;
  let service: LeadsService;

  beforeAll(async () => {
    org = await createSyntheticOrg("lead-situacao");
    admin = await createSyntheticUser(org, "admin@lead-situacao.test", "org_admin");
    const moduleRef = await Test.createTestingModule({
      imports: [
        ConfigModule.forRoot({ isGlobal: true }),
        EventEmitterModule.forRoot(),
        DbModule,
        LeadsModule,
      ],
    }).compile();
    app = moduleRef.createNestApplication(new FastifyAdapter());
    await app.init();
    service = app.get(LeadsService);
  }, 60000);

  afterAll(async () => {
    await app?.close();
    await deleteSyntheticOrg(org.id);
    await closeTestDbConnections();
  });

  async function novoLead(status = "novo") {
    const row = await getMigratorDb()
      .insertInto("leads")
      .values({
        organization_id: org.id,
        contact_name: "Lead de situação",
        origin: "manual",
        channel_handle: "lead@situacao.test",
        status,
      })
      .returning("id")
      .executeTakeFirstOrThrow();
    return row.id;
  }
  const atualizar = (id: string, dto: Parameters<LeadsService["update"]>[3]) =>
    service.update(tenantOf(org, admin), admin.email, id, dto);

  it("descartar exige motivo", async () => {
    const id = await novoLead();
    await expect(atualizar(id, { status: "descartado" })).rejects.toThrow(/motivo/);
    await expect(atualizar(id, { status: "descartado", statusReason: "  " })).rejects.toThrow(
      /motivo/,
    );
  });

  it("guarda o motivo e troca quando a situação muda", async () => {
    const id = await novoLead();
    const fora = await atualizar(id, { status: "descartado", statusReason: "sem verba" });
    expect([fora.status, fora.statusReason]).toEqual(["descartado", "sem verba"]);
    const volta = await atualizar(id, { status: "qualificado" });
    expect([volta.status, volta.statusReason]).toEqual(["qualificado", null]);
  });

  it("convertido não muda de situação, e não se marca convertido à mão", async () => {
    await expect(
      atualizar(await novoLead("convertido"), { status: "qualificado" }),
    ).rejects.toThrow(/convertido/);
    await expect(atualizar(await novoLead(), { status: "convertido" })).rejects.toThrow(
      /converter/,
    );
  });
});
