import { randomUUID } from "node:crypto";
import { ConfigModule } from "@nestjs/config";
import { EventEmitterModule } from "@nestjs/event-emitter";
import { FastifyAdapter, type NestFastifyApplication } from "@nestjs/platform-fastify";
import { Test } from "@nestjs/testing";
import { sql } from "kysely";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { DbModule } from "../../src/db/db.module.js";
import { measureMetric } from "../../src/modules/analytics/target-measurement.js";
import { CmpexInboundService } from "../../src/modules/cmpex/cmpex-inbound.service.js";
import { OpportunitiesModule } from "../../src/modules/opportunities/opportunities.module.js";
import { OpportunitiesService } from "../../src/modules/opportunities/opportunities.service.js";
import {
  closeTestDbConnections,
  createSyntheticCompany,
  createSyntheticOrg,
  createSyntheticUser,
  deleteSyntheticOrg,
  getAppDb,
  getMigratorDb,
  tenantOf,
  type SyntheticOrg,
  type SyntheticUser,
} from "../helpers/test-db.js";

/**
 * CMPEX F7, K1-CRM-B (C11/C12, L6/L7) — o receptor de aditivo e o que ele NÃO pode fazer com as
 * métricas: o delta assinado entra só na receita líquida, com moeda e sinal; fica fora de negócios
 * ganhos e ticket médio. A reversão é um evento compensatório que SOMA no livro append-only.
 */
let seq = 0;
function evento(origem: string, mudanca: Record<string, unknown> = {}) {
  const id = randomUUID();
  const corpo = {
    contract_version: "cmpex-commercial-change.v1",
    event_id: id,
    event_type: "addendum.client_accepted",
    occurred_at: "2026-12-12T14:00:00Z",
    tenant_ref: "tenant_demo",
    addendum_ref: `adt-${++seq}-${id.slice(0, 6)}`,
    origin_crm_opportunity_ref: origem,
    contract_ref: "cmpex-contract-demo-01",
    revision: 1,
    currency: "BRL",
    signed_amount_delta: "80000.00",
    customer_acceptance_evidence_sha256: "b".repeat(64),
    ...mudanca,
  };
  return { corpo, id: corpo.event_id as string };
}

describe("CMPEX F7 — aditivos (0163): receptor, livro append-only e métricas", () => {
  let org: SyntheticOrg;
  let outra: SyntheticOrg;
  let admin: SyntheticUser;
  let companyId: string;
  let origem: string;
  let aberta: string;
  let porta: CmpexInboundService;
  let service: OpportunitiesService;
  let app: NestFastifyApplication;
  const db = () => getMigratorDb();
  const enviar = (o: SyntheticOrg, e: ReturnType<typeof evento>, chave = e.id) =>
    porta.receberAditivo(o.id, e.corpo, chave);
  const ledger = (ref: string) =>
    db()
      .selectFrom("opportunity_addendum_ledger")
      .selectAll()
      .where("addendum_ref", "=", ref)
      .orderBy("revision")
      .execute();
  const contarOportunidades = async () =>
    Number(
      (
        await db()
          .selectFrom("opportunities")
          .select((eb) => eb.fn.countAll<string>().as("n"))
          .where("organization_id", "=", org.id)
          .executeTakeFirstOrThrow()
      ).n,
    );

  beforeAll(async () => {
    org = await createSyntheticOrg("cmpex-aditivo");
    outra = await createSyntheticOrg("cmpex-aditivo-b");
    admin = await createSyntheticUser(org, "admin@cmpex-aditivo.test", "org_admin");
    companyId = await createSyntheticCompany(org, "Cliente do contrato");
    const p = await db()
      .insertInto("pipelines")
      .values({
        organization_id: org.id,
        name: "F",
        is_default: true,
        deal_type: "nova_venda",
      } as never)
      .returning("id")
      .executeTakeFirstOrThrow();
    const stages: Record<string, string> = {};
    let ordem = 1;
    for (const tipo of ["aberta", "ganha"] as const) {
      const s = await db()
        .insertInto("stages")
        .values({
          organization_id: org.id,
          pipeline_id: p.id,
          key: tipo,
          name: tipo,
          stage_order: ordem++,
          type: tipo,
        })
        .returning("id")
        .executeTakeFirstOrThrow();
      stages[tipo] = s.id;
    }
    const mk = async (nome: string, status: "ganha" | "aberta", valor: string) =>
      (
        await db()
          .insertInto("opportunities")
          .values({
            organization_id: org.id,
            name: nome,
            company_id: companyId,
            pipeline_id: p.id,
            stage_id: stages[status === "ganha" ? "ganha" : "aberta"]!,
            status,
            value: valor,
            owner_user_id: admin.id,
            expected_close_date: "2026-12-01",
          })
          .returning("id")
          .executeTakeFirstOrThrow()
      ).id;
    origem = await mk("Contrato original", "ganha", "1000000");
    aberta = await mk("Ainda aberta", "aberta", "5000");
    // histórico de fechamento da original (listClosed lê o histórico)
    await db()
      .insertInto("opportunity_stage_history")
      .values({
        organization_id: org.id,
        opportunity_id: origem,
        from_stage_id: null,
        to_stage_id: stages.ganha!,
        changed_by_user_id: null,
      })
      .execute();
    await db()
      .insertInto("integration_settings")
      .values({
        organization_id: org.id,
        integration_key: "cmpex",
        enabled: true,
        config: JSON.stringify({ pairId: "p" }),
      })
      .execute();
    porta = new CmpexInboundService(getAppDb());
    const moduleRef = await Test.createTestingModule({
      imports: [
        ConfigModule.forRoot({ isGlobal: true }),
        EventEmitterModule.forRoot(),
        DbModule,
        OpportunitiesModule,
      ],
    }).compile();
    app = moduleRef.createNestApplication<NestFastifyApplication>(new FastifyAdapter());
    await app.init();
    service = app.get(OpportunitiesService);
  }, 60000);

  afterAll(async () => {
    await app?.close();
    await deleteSyntheticOrg(org.id);
    await deleteSyntheticOrg(outra.id);
    await closeTestDbConnections();
  });

  it("aceite com delta positivo cria UMA oportunidade ganha de aditivo ligada à origem e responde cmcrm-addendum-link.v1", async () => {
    const e = evento(origem);
    const antes = await contarOportunidades();
    const r = await enviar(org, e);
    expect(r.status).toBe(201);
    const c = r.corpo as Record<string, unknown>;
    expect(c).toMatchObject({
      contract_version: "cmcrm-addendum-link.v1",
      received_event_id: e.id,
      crm_origin_opportunity_id: origem,
      stage: "ganha",
      registered_as: "opportunity",
      signed_amount_delta: "80000.00",
      net_signed_amount_delta: "80000.00",
      currency: "BRL",
      replayed: false,
    });
    expect(await contarOportunidades()).toBe(antes + 1);
    const ad = await db()
      .selectFrom("opportunities")
      .selectAll()
      .where("id", "=", c.crm_addendum_opportunity_id as string)
      .executeTakeFirstOrThrow();
    expect(ad).toMatchObject({
      kind: "addendum",
      origin_opportunity_id: origem,
      status: "ganha",
      currency: "BRL",
      owner_user_id: admin.id,
    });
    expect(Number(ad.value)).toBe(80000);
    const h = await db()
      .selectFrom("opportunity_stage_history")
      .select("id")
      .where("opportunity_id", "=", ad.id)
      .execute();
    expect(h).toHaveLength(1);
    // o CMPEX não recebe de volta o aditivo que ele mesmo mandou
    const saida = await db()
      .selectFrom("cmpex_outbox")
      .select("id")
      .where("opportunity_id", "=", ad.id)
      .execute();
    expect(saida).toHaveLength(0);
  });

  it("repetição é neutra (mesmo id, replayed=true, sem 2ª oportunidade); conteúdo diferente sob a mesma chave é conflito", async () => {
    const e = evento(origem, { signed_amount_delta: "25000.00" });
    const a = await enviar(org, e);
    const antes = await contarOportunidades();
    const b = await enviar(org, e);
    expect(b.status).toBe(200);
    expect((b.corpo as Record<string, unknown>).replayed).toBe(true);
    expect((b.corpo as Record<string, unknown>).crm_addendum_opportunity_id).toBe(
      (a.corpo as Record<string, unknown>).crm_addendum_opportunity_id,
    );
    expect(await contarOportunidades()).toBe(antes);
    // mesmo event_id, corpo diferente
    const divergente = { ...e.corpo, signed_amount_delta: "26000.00" };
    const c = await porta.receberAditivo(org.id, divergente, e.id);
    expect(c.status).toBe(409);
    expect((c.corpo as { error: string }).error).toBe("event_content_conflict");
    // mesma (aditivo, revisão) sob outro event_id
    const outroId = evento(origem, { addendum_ref: e.corpo.addendum_ref, revision: 1 });
    const d = await enviar(org, outroId);
    expect(d.status).toBe(409);
    expect((d.corpo as { error: string }).error).toBe("revision_content_conflict");
    expect(await contarOportunidades()).toBe(antes);
    // Idempotency-Key diferente do event_id
    expect((await porta.receberAditivo(org.id, e.corpo, "outra-chave")).status).toBe(400);
  });

  it("a reversão é evento compensatório que SOMA: livro append-only, a oportunidade original do aditivo não é reescrita", async () => {
    const e = evento(origem);
    const r = await enviar(org, e);
    const opAd = (r.corpo as Record<string, string>).crm_addendum_opportunity_id as string;
    const comp = evento(origem, {
      event_type: "addendum.adjusted",
      addendum_ref: e.corpo.addendum_ref,
      revision: 2,
      signed_amount_delta: "-30000.00",
      customer_acceptance_evidence_sha256: undefined,
    });
    const r2 = await enviar(org, comp);
    expect(r2.status).toBe(201);
    expect(r2.corpo).toMatchObject({
      signed_amount_delta: "-30000.00",
      net_signed_amount_delta: "50000.00",
      crm_addendum_opportunity_id: opAd,
    });
    const rows = await ledger(e.corpo.addendum_ref);
    expect(rows.map((x) => x.signed_amount_delta)).toEqual(["80000.00", "-30000.00"]);
    expect(
      Number(
        (
          await db()
            .selectFrom("opportunities")
            .select("value")
            .where("id", "=", opAd)
            .executeTakeFirstOrThrow()
        ).value,
      ),
    ).toBe(80000);
    // append-only: nem UPDATE nem DELETE pelo papel da aplicação
    await expect(
      sql`update opportunity_addendum_ledger set signed_amount_delta = 1 where addendum_ref = ${e.corpo.addendum_ref}`.execute(
        db(),
      ),
    ).rejects.toThrow(/append-only/);
    await expect(
      sql`delete from opportunity_addendum_ledger where addendum_ref = ${e.corpo.addendum_ref}`.execute(
        getAppDb(),
      ),
    ).rejects.toThrow();
    // repetição do compensatório: neutra
    expect(((await enviar(org, comp)).corpo as Record<string, unknown>).replayed).toBe(true);
  });

  it("delta negativo ou zero no aceite NÃO vira oportunidade ganha: fica só no livro (registro auxiliar)", async () => {
    for (const delta of ["-20000.00", "0.00"]) {
      const antes = await contarOportunidades();
      const e = evento(origem, { signed_amount_delta: delta });
      const r = await enviar(org, e);
      expect(r.status).toBe(201);
      expect(r.corpo).toMatchObject({
        crm_addendum_opportunity_id: null,
        stage: null,
        registered_as: "auxiliary_record",
        signed_amount_delta: delta,
      });
      expect(await contarOportunidades()).toBe(antes);
      expect((await ledger(e.corpo.addendum_ref))[0]?.addendum_opportunity_id).toBeNull();
    }
  });

  it("ordem, origem e moeda: ajuste antes do aceite, revisão menor, 2º aceite e moeda trocada são 409", async () => {
    const ref = `adt-ordem-${randomUUID().slice(0, 6)}`;
    const adjAntes = evento(origem, {
      event_type: "addendum.adjusted",
      addendum_ref: ref,
      revision: 1,
    });
    expect(((await enviar(org, adjAntes)).corpo as { error: string }).error).toBe("out_of_order");
    expect((await enviar(org, evento(origem, { addendum_ref: ref, revision: 3 }))).status).toBe(
      201,
    );
    const velho = await enviar(
      org,
      evento(origem, {
        event_type: "addendum.adjusted",
        addendum_ref: ref,
        revision: 2,
        signed_amount_delta: "-1.00",
      }),
    );
    expect((velho.corpo as { error: string }).error).toBe("out_of_order");
    const outroAceite = await enviar(org, evento(origem, { addendum_ref: ref, revision: 4 }));
    expect((outroAceite.corpo as { error: string }).error).toBe("already_accepted");
    const moeda = await enviar(
      org,
      evento(origem, {
        event_type: "addendum.adjusted",
        addendum_ref: ref,
        revision: 5,
        currency: "USD",
        signed_amount_delta: "-1.00",
      }),
    );
    expect((moeda.corpo as { error: string }).error).toBe("currency_mismatch");
    const outraVenda = await enviar(
      org,
      evento(aberta, {
        event_type: "addendum.adjusted",
        addendum_ref: ref,
        revision: 6,
        signed_amount_delta: "-1.00",
      }),
    );
    expect(outraVenda.status).toBe(409); // origem aberta não aceita aditivo
  });

  it("origem de outra organização é recusada (404) e nada é gravado; origem aberta é 409", async () => {
    const antes = await contarOportunidades();
    const e = evento(origem);
    const r = await porta.receberAditivo(outra.id, e.corpo, e.id);
    expect(r.status).toBe(404);
    expect((r.corpo as { error: string }).error).toBe("origin_not_found");
    expect(await ledger(e.corpo.addendum_ref)).toHaveLength(0);
    expect(await contarOportunidades()).toBe(antes);
    const e2 = evento(aberta);
    expect(((await enviar(org, e2)).corpo as { error: string }).error).toBe("origin_not_won");
    const e3 = evento("00000000-0000-4000-8000-000000000000");
    expect((await enviar(org, e3)).status).toBe(404);
    const invalido = await porta.receberAditivo(
      org.id,
      { ...evento(origem).corpo, currency: "real" },
      "x",
    );
    expect(invalido.status).toBe(422);
  });

  it("métricas: o aditivo sai de lista, negócios ganhos e ticket médio; entra só na receita líquida, com sinal", async () => {
    const ctx = tenantOf(org, admin);
    const lista = await service.list(ctx, admin.email);
    expect(lista.every((o) => !String(o.name).startsWith("Aditivo "))).toBe(true);
    const fechadas = await service.listClosed(ctx, admin.email);
    expect(fechadas.map((o) => o.id)).toEqual([origem]);
    // com a empresa selecionada (Empresa 360) o aditivo aparece como ganha separada
    const daEmpresa = await service.list(ctx, admin.email, undefined, companyId);
    expect(daEmpresa.some((o) => String(o.name).startsWith("Aditivo "))).toBe(true);

    const deltas = await service.listAddendumDeltas(ctx, admin.email);
    const soma = deltas.reduce((s, d) => s + Number(d.value), 0);
    // 80000 + 25000 + (80000-30000) - 20000 + 0 + 80000(ordem; aceite rev 3)
    expect(deltas.length).toBeGreaterThanOrEqual(6);
    expect(soma).toBe(80000 + 25000 + 80000 - 30000 - 20000 + 0 + 80000);

    const periodo = {
      ownerIds: null,
      periodStart: new Date("2026-01-01"),
      periodEnd: new Date("2026-12-31T23:59:59Z"),
    };
    const base = {
      closed: [
        {
          ownerUserId: admin.id,
          stageType: "ganha",
          value: "1000000",
          currency: "BRL",
          closedAt: "2026-06-01",
          createdAt: "2026-05-01",
        },
      ],
      open: [],
      meetings: [],
      tasksCompleted: [],
      communications: [],
      responseHours: [],
    };
    const semAditivo = { ...base };
    const comAditivo = {
      ...base,
      addendumDeltas: deltas.map((d) => ({
        ownerUserId: d.ownerUserId,
        value: d.value,
        currency: d.currency,
        occurredAt: new Date("2026-12-12"),
      })),
    };
    expect(measureMetric("receita_ganha", periodo, semAditivo)).toBe(1_000_000);
    expect(measureMetric("receita_ganha", periodo, comAditivo)).toBe(1_000_000 + soma);
    // contagem e ticket médio NÃO se movem
    expect(measureMetric("negocios_ganhos", periodo, comAditivo)).toBe(1);
    expect(measureMetric("ticket_medio", periodo, comAditivo)).toBe(
      measureMetric("ticket_medio", periodo, semAditivo),
    );
    // moeda estrangeira não soma na moeda base
    const usd = {
      ...base,
      addendumDeltas: [
        {
          ownerUserId: admin.id,
          value: "5000.00",
          currency: "USD",
          occurredAt: new Date("2026-12-12"),
        },
      ],
    };
    expect(measureMetric("receita_ganha", periodo, usd)).toBe(1_000_000);
  });
});
