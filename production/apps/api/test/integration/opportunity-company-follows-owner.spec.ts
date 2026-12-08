import { ConfigModule } from "@nestjs/config";
import { EventEmitterModule } from "@nestjs/event-emitter";
import { Test } from "@nestjs/testing";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { DbModule } from "../../src/db/db.module.js";
import { OpportunitiesModule } from "../../src/modules/opportunities/opportunities.module.js";
import { OpportunitiesService } from "../../src/modules/opportunities/opportunities.service.js";
import { USER_AUDIT_PURGER } from "../../src/modules/users-teams/user-audit-purger.js";
import { moveHandoverItems } from "../../src/modules/users-teams/handover-items.js";
import { UsersTeamsModule } from "../../src/modules/users-teams/users-teams.module.js";
import { UsersTeamsService } from "../../src/modules/users-teams/users-teams.service.js";
import {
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

/**
 * CRM-VIDEO3 (decisão do dono, 08/12/2026): "Empresa acompanha" — ao atribuir uma oportunidade
 * cuja empresa está SEM responsável, a empresa recebe o mesmo responsável; empresa que já tem dono
 * não muda; nunca tira dono. Um teste por caminho que grava `opportunities.owner_user_id`.
 */
describe("CRM-VIDEO3: empresa sem responsável acompanha o dono da oportunidade", () => {
  let org: SyntheticOrg;
  let admin: SyntheticUser;
  let camila: SyntheticUser;
  let outra: SyntheticUser;
  let stage: Awaited<ReturnType<typeof createSyntheticPipelineStage>>;
  let opportunities: OpportunitiesService;
  let users: UsersTeamsService;

  beforeAll(async () => {
    org = await createSyntheticOrg("video3-empresa-acompanha");
    admin = await createSyntheticUser(org, "admin@video3.test", "org_admin");
    camila = await createSyntheticUser(org, "camila@video3.test", "member");
    outra = await createSyntheticUser(org, "outra@video3.test", "member");
    stage = await createSyntheticPipelineStage(org);
    const moduleRef = await Test.createTestingModule({
      imports: [
        ConfigModule.forRoot({ isGlobal: true }),
        EventEmitterModule.forRoot(),
        DbModule,
        OpportunitiesModule,
        UsersTeamsModule,
      ],
    })
      .overrideProvider(USER_AUDIT_PURGER)
      .useValue({ purge: async () => ({ auditEntriesDeleted: 0 }) })
      .compile();
    opportunities = moduleRef.get(OpportunitiesService);
    users = moduleRef.get(UsersTeamsService);
  }, 60000);

  afterAll(async () => {
    await deleteSyntheticOrg(org.id);
    await closeTestDbConnections();
  });

  const ctx = () => tenantOf(org, admin);

  async function empresa(nome: string, dono: string | null) {
    const id = await createSyntheticCompany(org, nome);
    if (dono) {
      await getMigratorDb()
        .updateTable("companies")
        .set({ owner_user_id: dono })
        .where("id", "=", id)
        .execute();
    }
    return id;
  }
  async function oportunidade(companyId: string, nome: string, dono: string | null) {
    const id = await createSyntheticOpportunity(org, companyId, stage, nome);
    if (dono) {
      await getMigratorDb()
        .updateTable("opportunities")
        .set({ owner_user_id: dono })
        .where("id", "=", id)
        .execute();
    }
    return id;
  }
  async function donoDaEmpresa(id: string) {
    const r = await getMigratorDb()
      .selectFrom("companies")
      .select("owner_user_id")
      .where("id", "=", id)
      .executeTakeFirstOrThrow();
    return r.owner_user_id;
  }
  async function auditoriaDaEmpresa(id: string) {
    return getMigratorDb()
      .selectFrom("audit_log")
      .select(["action", "changes"])
      .where("entity_table", "=", "companies")
      .where("entity_id", "=", id)
      .where("action", "=", "update")
      .execute();
  }

  it("fila Sem dono (assignUnassigned): empresa sem dono recebe o mesmo dono e a mudança fica na auditoria", async () => {
    const c = await empresa("Embraer (fila)", null);
    const o = await oportunidade(c, "Op fila", null);
    expect(await auditoriaDaEmpresa(c)).toHaveLength(0);
    await opportunities.assignUnassigned(ctx(), admin.email, o, camila.id);
    expect(await donoDaEmpresa(c)).toBe(camila.id);
    const audit = await auditoriaDaEmpresa(c);
    expect(audit).toHaveLength(1);
    expect(JSON.stringify(audit[0]!.changes)).toContain(camila.id);
  });

  it("fila Sem dono: empresa que já tem dono mantém o dono", async () => {
    const c = await empresa("Empresa com dono (fila)", outra.id);
    const o = await oportunidade(c, "Op fila 2", null);
    const antes = (await auditoriaDaEmpresa(c)).length;
    await opportunities.assignUnassigned(ctx(), admin.email, o, camila.id);
    expect(await donoDaEmpresa(c)).toBe(outra.id);
    expect(await auditoriaDaEmpresa(c)).toHaveLength(antes);
  });

  it("editar o responsável (update, também o lote): empresa sem dono acompanha; com dono, mantém", async () => {
    const semDono = await empresa("Empresa sem dono (update)", null);
    const o1 = await oportunidade(semDono, "Op update 1", admin.id);
    expect(await auditoriaDaEmpresa(semDono)).toHaveLength(0);
    await opportunities.update(ctx(), admin.email, o1, { ownerUserId: camila.id } as never);
    expect(await donoDaEmpresa(semDono)).toBe(camila.id);
    expect(await auditoriaDaEmpresa(semDono)).toHaveLength(1);

    const comDono = await empresa("Empresa com dono (update)", outra.id);
    const o2 = await oportunidade(comDono, "Op update 2", admin.id);
    const antes = (await auditoriaDaEmpresa(comDono)).length;
    await opportunities.update(ctx(), admin.email, o2, { ownerUserId: camila.id } as never);
    expect(await donoDaEmpresa(comDono)).toBe(outra.id);
    expect(await auditoriaDaEmpresa(comDono)).toHaveLength(antes);
  });

  it("editar sem mexer no dono não dá dono à empresa", async () => {
    const c = await empresa("Empresa sem dono (renomear)", null);
    const o = await oportunidade(c, "Op renomear", admin.id);
    await opportunities.update(ctx(), admin.email, o, { name: "Renomeada" } as never);
    expect(await donoDaEmpresa(c)).toBeNull();
  });

  it("criar oportunidade com responsável: empresa sem dono acompanha; com dono, mantém", async () => {
    const semDono = await empresa("Empresa sem dono (criar)", null);
    await opportunities.create(ctx(), admin.email, {
      name: "Nova 1",
      companyId: semDono,
      pipelineId: stage.pipelineId,
      stageId: stage.stageId,
      ownerUserId: camila.id,
    } as never);
    expect(await donoDaEmpresa(semDono)).toBe(camila.id);

    const comDono = await empresa("Empresa com dono (criar)", outra.id);
    await opportunities.create(ctx(), admin.email, {
      name: "Nova 2",
      companyId: comDono,
      pipelineId: stage.pipelineId,
      stageId: stage.stageId,
      ownerUserId: camila.id,
    } as never);
    expect(await donoDaEmpresa(comDono)).toBe(outra.id);
  });

  it("repasse local da carteira (desativar com destino): empresa sem dono acompanha; com dono, mantém", async () => {
    const origem = await createSyntheticUser(org, "origem-local@video3.test", "member");
    const semDono = await empresa("Empresa sem dono (repasse local)", null);
    const comDono = await empresa("Empresa com dono (repasse local)", outra.id);
    await oportunidade(semDono, "Op repasse 1", origem.id);
    await oportunidade(comDono, "Op repasse 2", origem.id);
    await users.deactivateUser(ctx(), origem.id, { reassignToUserId: camila.id }, admin.email);
    expect(await donoDaEmpresa(semDono)).toBe(camila.id);
    expect(await donoDaEmpresa(comDono)).toBe(outra.id);
  });

  it("repasse por tipo (desligamento por máquina, R06): empresa sem dono acompanha; com dono, mantém", async () => {
    const origem = await createSyntheticUser(org, "origem-tipo@video3.test", "member");
    const semDono = await empresa("Empresa sem dono (repasse tipo)", null);
    const comDono = await empresa("Empresa com dono (repasse tipo)", outra.id);
    await oportunidade(semDono, "Op tipo 1", origem.id);
    await oportunidade(comDono, "Op tipo 2", origem.id);
    await getMigratorDb()
      .transaction()
      .execute((trx) =>
        moveHandoverItems(trx, {
          organizationId: org.id,
          fromUserId: origem.id,
          toUserId: camila.id,
          destinationValid: true,
        }),
      );
    expect(await donoDaEmpresa(semDono)).toBe(camila.id);
    expect(await donoDaEmpresa(comDono)).toBe(outra.id);
  });
});
