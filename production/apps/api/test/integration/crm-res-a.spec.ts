import { ConfigModule } from "@nestjs/config";
import { EventEmitterModule } from "@nestjs/event-emitter";
import { Test } from "@nestjs/testing";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { sql } from "kysely";
import { DbModule } from "../../src/db/db.module.js";
import { PresalesModule } from "../../src/modules/presales/presales.module.js";
import { PresalesService } from "../../src/modules/presales/presales.service.js";
import { PeopleService } from "../../src/modules/people/people.service.js";
import { PrivacyService } from "../../src/modules/privacy/privacy.service.js";
import { SearchService } from "../../src/modules/search/search.service.js";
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
  linkSyntheticCompanyPerson,
  tenantOf,
  type SyntheticOrg,
  type SyntheticUser,
} from "../helpers/test-db.js";

/**
 * CRM-RES-A (11/12/2026) — R1: titular anonimizado fora das listas e sem cargo; R4: cancelar
 * demanda "espelho" fecha localmente.
 */
const temporalFalso = {
  purgeSubjectAudit: async () => ({ auditEntriesDeleted: 0 }),
  recordErasure: async () => undefined,
};

describe("CRM-RES-A", () => {
  let org: SyntheticOrg;
  let user: SyntheticUser;
  let vendedor: SyntheticUser;
  let companyId: string;
  let opportunityId: string;
  let presales: PresalesService;
  let seq = 0;

  beforeAll(async () => {
    org = await createSyntheticOrg("crm-res-a");
    user = await createSyntheticUser(org, "admin@crm-res-a.test", "org_admin");
    vendedor = await createSyntheticUser(org, "vendedor@crm-res-a.test", "member");
    const stage = await createSyntheticPipelineStage(org);
    companyId = await createSyntheticCompany(org, "Empresa RES-A");
    opportunityId = await createSyntheticOpportunity(org, companyId, stage, "Oportunidade RES-A");
    const moduleRef = await Test.createTestingModule({
      imports: [
        ConfigModule.forRoot({ isGlobal: true }),
        EventEmitterModule.forRoot(),
        DbModule,
        PresalesModule,
      ],
    }).compile();
    presales = moduleRef.get(PresalesService, { strict: false });
  });

  afterAll(async () => {
    await deleteSyntheticOrg(org.id);
    await closeTestDbConnections();
  });

  it("R1: anonimizar tira a pessoa da lista e da busca, limpa o cargo e mantém a trilha", async () => {
    const db = getMigratorDb();
    const pessoa = await db
      .insertInto("people")
      .values({
        organization_id: org.id,
        name: "Fulana Resa",
        title: "Diretor [HML68]",
        department: "Setor [HML68]",
        emails: ["fulana.resa@exemplo.invalid"],
      })
      .returning("id")
      .executeTakeFirstOrThrow();
    await linkSyntheticCompanyPerson(org, companyId, pessoa.id);
    await db
      .updateTable("company_people")
      .set({ title: "Diretor [HML68]", department: "Setor [HML68]" })
      .where("person_id", "=", pessoa.id)
      .execute();

    const people = new PeopleService(getAppDb(), {} as never);
    const search = new SearchService(getAppDb());
    const ctx = tenantOf(org, user);
    const nomesNaLista = async () =>
      ((await people.list(ctx)) as Array<{ id: string }>).map((p) => p.id);
    expect(await nomesNaLista()).toContain(pessoa.id);

    await new PrivacyService(getAppDb(), temporalFalso as never).anonymizeContact(
      ctx,
      "pessoa",
      pessoa.id,
    );

    expect(await nomesNaLista()).not.toContain(pessoa.id);
    const achados = await search.search(ctx, user.email, "Titular anonimizado");
    expect(achados.map((r) => r.id)).not.toContain(pessoa.id);

    // a linha NÃO foi apagada; cargo e departamento (pessoa e vínculo) saíram
    const linha = await db
      .selectFrom("people")
      .select(["title", "department", "anonymized_at"])
      .where("id", "=", pessoa.id)
      .executeTakeFirstOrThrow();
    expect(linha.anonymized_at).not.toBeNull();
    expect(linha.title).toBeNull();
    expect(linha.department).toBeNull();
    const vinculo = await db
      .selectFrom("company_people")
      .select(["title", "department"])
      .where("person_id", "=", pessoa.id)
      .executeTakeFirstOrThrow();
    expect(vinculo.title).toBeNull();
    expect(vinculo.department).toBeNull();

    // a trilha do pedido de titular continua
    const pedidos = await sql<{ n: string }>`
      select count(*)::text n from data_subject_requests
      where organization_id = ${org.id} and subject_id = ${pessoa.id}`.execute(db);
    expect(Number(pedidos.rows[0]!.n)).toBeGreaterThanOrEqual(1);
  });

  async function novaDemanda(extra: Record<string, unknown>) {
    const ref = `demanda-resa-${Date.now()}-${++seq}`;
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
        envelope: JSON.stringify({}),
        sheet: JSON.stringify({}),
        ...extra,
      } as never)
      .returning("id")
      .executeTakeFirstOrThrow();
    return linha.id;
  }

  const estado = async (id: string) =>
    getMigratorDb()
      .selectFrom("presales_demands")
      .select(["delivery_status", "remote_status"])
      .where("id", "=", id)
      .executeTakeFirstOrThrow();

  it("R4: cancelar demanda espelho fecha local, com aprovação, sem chamar o PreSales", async () => {
    const enviar = vi
      .spyOn(
        (presales as unknown as { temporal: { cancelarDemanda: () => unknown } }).temporal,
        "cancelarDemanda",
      )
      .mockResolvedValue(undefined as never);
    const id = await novaDemanda({
      delivery_status: "espelho",
      source: "presales",
      remote_status: "in_analysis",
    });
    const ctx = tenantOf(org, user);
    const pedido = await presales.pedirCancelamento(
      tenantOf(org, vendedor),
      vendedor.email,
      id,
      "justificativa com mais de dez",
    );
    expect(pedido.status).toBe("pendente");
    // ainda pendente: nada mudou
    expect((await estado(id)).remote_status).toBe("in_analysis");

    await presales.decidirCancelamento(ctx, user.email, pedido.id, { aprovado: true });
    expect(await estado(id)).toMatchObject({
      delivery_status: "espelho",
      remote_status: "cancelled",
    });
    expect(enviar).not.toHaveBeenCalled();
    const c = await getMigratorDb()
      .selectFrom("presales_demand_cancellations")
      .select(["status", "outcome", "acknowledged_at"])
      .where("id", "=", pedido.id)
      .executeTakeFirstOrThrow();
    expect(c).toMatchObject({ status: "aprovado", outcome: "cancelled" });
    expect(c.acknowledged_at).not.toBeNull();
  });

  it("R4: demanda já enviada ao PreSales segue o fluxo atual (vai ao worker)", async () => {
    const enviar = vi
      .spyOn(
        (presales as unknown as { temporal: { cancelarDemanda: () => unknown } }).temporal,
        "cancelarDemanda",
      )
      .mockResolvedValue(undefined as never);
    enviar.mockClear();
    const id = await novaDemanda({ delivery_status: "entregue", remote_status: "queued" });
    const ctx = tenantOf(org, user);
    const pedido = await presales.pedirCancelamento(
      tenantOf(org, vendedor),
      vendedor.email,
      id,
      "justificativa com mais de dez",
    );
    await presales.decidirCancelamento(ctx, user.email, pedido.id, { aprovado: true });
    expect(enviar).toHaveBeenCalledTimes(1);
    expect((await estado(id)).remote_status).toBe("queued");
  });
});
