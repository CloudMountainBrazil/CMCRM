import { randomUUID } from "node:crypto";
import { ConfigModule } from "@nestjs/config";
import { EventEmitterModule } from "@nestjs/event-emitter";
import { Test } from "@nestjs/testing";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { DbModule } from "../../src/db/db.module.js";
import { PresalesInboundModule } from "../../src/modules/presales-inbound/presales-inbound.module.js";
import { PresalesModule } from "../../src/modules/presales/presales.module.js";
import { PresalesInboundService } from "../../src/modules/presales-inbound/presales-inbound.service.js";
import type { VerifiedPair } from "../../src/modules/presales-inbound/pair-key-verifier.service.js";
import { OpportunitiesService } from "../../src/modules/opportunities/opportunities.service.js";
import { UsersTeamsService } from "../../src/modules/users-teams/users-teams.service.js";
import { ValueTrailService } from "../../src/modules/value-trail/value-trail.service.js";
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

/**
 * A8 / AUD-CMCRM-004 (dono, 28/11/2026): dono NÃO ativo (inativo, removido, convite pendente) não
 * recebe oportunidade. (a) `GET /users?assignable=true` lista só ativos e o GET genérico segue
 * listando convites; (c) a entrada do PreSales faz a oportunidade nascer SEM DONO (fila) quando o
 * dono da empresa não está ativo — sem recusar, sem mexer na empresa, replay com a mesma
 * Idempotency-Key cria UMA oportunidade só.
 */
const NAO_ATIVOS = ["inativo", "removido", "convite-pendente"] as const;

describe("A8 AUD-CMCRM-004: seletor de atribuíveis e entrada do PreSales", () => {
  let org: SyntheticOrg;
  let outra: SyntheticOrg;
  let admin: SyntheticUser;
  let ativo: SyntheticUser;
  const naoAtivo = {} as Record<(typeof NAO_ATIVOS)[number], SyntheticUser>;
  let service: PresalesInboundService;
  let usersTeams: UsersTeamsService;
  let opportunities: OpportunitiesService;
  const par = {} as VerifiedPair;

  beforeAll(async () => {
    org = await createSyntheticOrg("a8-aud004");
    outra = await createSyntheticOrg("a8-aud004-outra");
    admin = await createSyntheticUser(org, "admin@a8.test", "org_admin");
    ativo = await createSyntheticUser(org, "ativo@a8.test", "member");
    for (const status of NAO_ATIVOS) {
      naoAtivo[status] = await createSyntheticUser(org, `${status}@a8.test`, "member");
      await getMigratorDb()
        .updateTable("users")
        .set({ status })
        .where("id", "=", naoAtivo[status].id)
        .execute();
    }
    const stage = await createSyntheticPipelineStage(org);
    const semente = await createSyntheticOpportunity(
      org,
      await createSyntheticCompany(org, "Semente A8"),
      stage,
      "Semente",
    );
    await getMigratorDb()
      .insertInto("presales_demands")
      .values({
        organization_id: org.id,
        opportunity_id: semente,
        company_id: (
          await getMigratorDb()
            .selectFrom("opportunities")
            .select("company_id")
            .where("id", "=", semente)
            .executeTakeFirstOrThrow()
        ).company_id,
        demand_ref: "semente-a8",
        sequence: 1,
        idempotency_key: "idem-semente-a8",
        sent_by_user_id: null,
        sent_at: new Date().toISOString(),
        envelope: JSON.stringify({ opportunity: { name: "semente" } }),
        sheet: JSON.stringify({}),
      } as never)
      .execute();
    const moduleRef = await Test.createTestingModule({
      imports: [
        ConfigModule.forRoot({ isGlobal: true }),
        EventEmitterModule.forRoot(),
        DbModule,
        PresalesInboundModule,
        PresalesModule,
      ],
    }).compile();
    service = moduleRef.get(PresalesInboundService);
    usersTeams = new UsersTeamsService(
      getAppDb(),
      null as never,
      null as never,
      null as never,
      null as never,
    );
    opportunities = new OpportunitiesService(getAppDb(), new ValueTrailService(getAppDb()), {
      avisarMudancaDaOportunidade: async () => undefined,
    } as never);
  }, 30000);

  afterAll(async () => {
    await deleteSyntheticOrg(outra.id);
    await deleteSyntheticOrg(org.id);
    await closeTestDbConnections();
  });

  async function empresaComDono(nome: string, donoId: string | null) {
    const id = await createSyntheticCompany(org, nome);
    await getMigratorDb()
      .updateTable("companies")
      .set({ owner_user_id: donoId })
      .where("id", "=", id)
      .execute();
    return id;
  }
  const corpo = (companyId: string, nome: string) => ({
    crm_company_id: companyId,
    name: nome,
    presales_project_id: `p-${randomUUID()}`,
    origin: "integracao",
  });
  const donoDe = async (id: string) =>
    (
      await getMigratorDb()
        .selectFrom("opportunities")
        .select("owner_user_id")
        .where("id", "=", id)
        .executeTakeFirstOrThrow()
    ).owner_user_id;

  describe("(a) GET /users", () => {
    it("assignable=true lista só ativos; o genérico segue listando convite-pendente; includeInactive lista todos", async () => {
      const ctx = tenantOf(org, admin);
      const atribuiveis = (await usersTeams.listUsers(ctx, { assignable: true })).map((u) => u.id);
      expect(atribuiveis).toContain(ativo.id);
      expect(atribuiveis).toContain(admin.id);
      for (const s of NAO_ATIVOS) expect(atribuiveis).not.toContain(naoAtivo[s].id);

      const generico = (await usersTeams.listUsers(ctx)).map((u) => u.id);
      expect(generico).toContain(naoAtivo["convite-pendente"].id);
      expect(generico).not.toContain(naoAtivo.inativo.id);
      expect(generico).not.toContain(naoAtivo.removido.id);

      const admin_ = (await usersTeams.listUsers(ctx, { includeInactive: true })).map((u) => u.id);
      for (const s of NAO_ATIVOS) expect(admin_).toContain(naoAtivo[s].id);
    });

    it("assignable=true não vaza usuário de outra organização", async () => {
      const alheio = await createSyntheticUser(outra, "alheio@a8.test", "member");
      const ids = (await usersTeams.listUsers(tenantOf(org, admin), { assignable: true })).map(
        (u) => u.id,
      );
      expect(ids).not.toContain(alheio.id);
    });
  });

  describe("(c) entrada do PreSales", () => {
    it("dono da empresa ATIVO: oportunidade herda o dono; 201 com owner e unassigned=false", async () => {
      const empresa = await empresaComDono("Empresa dono ativo", ativo.id);
      const r = await service.criarOportunidade(
        par,
        org.id,
        "idem-a8-ativo-0001",
        corpo(empresa, "Opp ativo"),
      );
      expect(r.status).toBe(201);
      const c = r.corpo as {
        crm_opportunity_id: string;
        owner?: { crm_user_id: string };
        unassigned: boolean;
        demand_ref: string;
      };
      expect(c.unassigned).toBe(false);
      expect(c.owner?.crm_user_id).toBe(ativo.id);
      expect(c.demand_ref).toBeTruthy();
      expect(await donoDe(c.crm_opportunity_id)).toBe(ativo.id);
    });

    for (const status of NAO_ATIVOS) {
      it(`dono da empresa ${status}: 201, oportunidade SEM dono (fila), empresa intocada, visível na fila ao admin`, async () => {
        const empresa = await empresaComDono(`Empresa dono ${status}`, naoAtivo[status].id);
        const r = await service.criarOportunidade(
          par,
          org.id,
          `idem-a8-${status}-0001`,
          corpo(empresa, `Opp ${status}`),
        );
        expect(r.status).toBe(201);
        const c = r.corpo as {
          crm_opportunity_id: string;
          owner?: unknown;
          unassigned: boolean;
          demand_ref: string;
        };
        expect(c.unassigned).toBe(true);
        expect(c.owner).toBeUndefined();
        expect(c.demand_ref).toBeTruthy();
        expect(await donoDe(c.crm_opportunity_id)).toBeNull();
        const emp = await getMigratorDb()
          .selectFrom("companies")
          .select("owner_user_id")
          .where("id", "=", empresa)
          .executeTakeFirstOrThrow();
        expect(emp.owner_user_id).toBe(naoAtivo[status].id);
        const fila = (await opportunities.listUnassigned(
          tenantOf(org, admin),
          admin.email,
        )) as Array<{ id: string }>;
        expect(fila.map((o) => o.id)).toContain(c.crm_opportunity_id);
      });
    }

    it("replay com a mesma Idempotency-Key (dono não ativo) devolve o mesmo 201 e cria UMA oportunidade só", async () => {
      const empresa = await empresaComDono("Empresa replay", naoAtivo.inativo.id);
      const pedido = corpo(empresa, "Opp replay");
      const a = await service.criarOportunidade(par, org.id, "idem-a8-replay-0001", pedido);
      const b = await service.criarOportunidade(par, org.id, "idem-a8-replay-0001", pedido);
      expect(a.status).toBe(201);
      expect(b.status).toBe(201);
      expect(b.corpo).toEqual(a.corpo);
      const n = await getMigratorDb()
        .selectFrom("opportunities")
        .select("id")
        .where("company_id", "=", empresa)
        .execute();
      expect(n).toHaveLength(1);
    });

    it("replay com dono ATIVO também cria UMA só", async () => {
      const empresa = await empresaComDono("Empresa replay ativo", ativo.id);
      const pedido = corpo(empresa, "Opp replay ativo");
      const a = await service.criarOportunidade(par, org.id, "idem-a8-replay-0002", pedido);
      const b = await service.criarOportunidade(par, org.id, "idem-a8-replay-0002", pedido);
      expect(b.corpo).toEqual(a.corpo);
      expect(
        await getMigratorDb()
          .selectFrom("opportunities")
          .select("id")
          .where("company_id", "=", empresa)
          .execute(),
      ).toHaveLength(1);
    });

    it("oportunidades antigas do dono inativado não são reescritas", async () => {
      const empresa = await empresaComDono("Empresa antiga", naoAtivo.inativo.id);
      const stage = await createSyntheticPipelineStage(org);
      const antiga = await createSyntheticOpportunity(org, empresa, stage, "Antiga");
      await getMigratorDb()
        .updateTable("opportunities")
        .set({ owner_user_id: naoAtivo.inativo.id })
        .where("id", "=", antiga)
        .execute();
      await service.criarOportunidade(par, org.id, "idem-a8-antiga-0001", corpo(empresa, "Nova"));
      expect(await donoDe(antiga)).toBe(naoAtivo.inativo.id);
    });
  });
});
