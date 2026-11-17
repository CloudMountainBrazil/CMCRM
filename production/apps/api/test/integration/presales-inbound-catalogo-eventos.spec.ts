import { ConfigModule } from "@nestjs/config";
import { EventEmitterModule } from "@nestjs/event-emitter";
import { Test } from "@nestjs/testing";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { DbModule } from "../../src/db/db.module.js";
import { PresalesInboundModule } from "../../src/modules/presales-inbound/presales-inbound.module.js";
import { PresalesModule } from "../../src/modules/presales/presales.module.js";
import { PresalesService } from "../../src/modules/presales/presales.service.js";
import { PresalesInboundService } from "../../src/modules/presales-inbound/presales-inbound.service.js";
import type { VerifiedPair } from "../../src/modules/presales-inbound/pair-key-verifier.service.js";
import { EVENTOS, type NomeDeEvento } from "../../src/modules/presales-inbound/inbound-contract.js";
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
import { detailsMinimo } from "../helpers/presales-catalogo.js";

/**
 * Obra 2 / 1A + I2C — o caminho com banco do catálogo de 29 eventos: `PresalesInboundService.registrarEvento`
 * real, gravando em `presales_demand_events` (coluna `details`, migration 0121), com a reserva de
 * idempotência, o sino (`notifications`) e a leitura que o front faz (`PresalesService.listarDemandas`).
 *
 * Chama o serviço direto, como `presales-inbound-create-opportunity.spec.ts`: `VerifiedPair` só é
 * exigido na assinatura. O 409/202 da porta é o `status` da resposta do serviço.
 */
const par = {} as VerifiedPair;
const ANTIGOS_SEM_TRANSICAO_TERMINAL: NomeDeEvento[] = [
  "poc_started",
  "poc_accepted",
  "pricing_ready",
  "proposal_ready",
  "proposal_sent",
  "proposal_accepted",
  "proposal_rejected",
  "proposal_declined",
  "sla_breached",
];

let contador = 0;
const chave = () => `idem-1a-${Date.now()}-${++contador}-abcdef`;
const ev = (event: string, extra: Record<string, unknown> = {}) => ({
  event,
  occurred_at: new Date().toISOString(),
  ...extra,
});

describe("obra 2 / 1A — registrarEvento com o catálogo de 29 eventos", () => {
  let org: SyntheticOrg;
  let user: SyntheticUser;
  let opportunityId: string;
  let service: PresalesInboundService;
  let presales: PresalesService;
  let sequencia = 0;

  async function novaDemanda(): Promise<string> {
    const ref = `demanda-1a-${Date.now()}-${++sequencia}`;
    await getMigratorDb()
      .insertInto("presales_demands")
      .values({
        organization_id: org.id,
        opportunity_id: opportunityId,
        company_id: (
          await getMigratorDb()
            .selectFrom("opportunities")
            .select("company_id")
            .where("id", "=", opportunityId)
            .executeTakeFirstOrThrow()
        ).company_id!,
        demand_ref: ref,
        sequence: sequencia,
        idempotency_key: `idem-demanda-${ref}`,
        sent_by_user_id: user.id,
        sent_at: new Date().toISOString(),
        envelope: JSON.stringify({ opportunity: { name: "Oportunidade 1A" } }),
        sheet: JSON.stringify({}),
      } as never)
      .execute();
    return ref;
  }

  const eventosGravados = (ref: string) =>
    getMigratorDb()
      .selectFrom("presales_demand_events as e")
      .innerJoin("presales_demands as d", "d.id", "e.demand_id")
      .select(["e.event", "e.details", "e.is_milestone"])
      .where("d.demand_ref", "=", ref)
      .orderBy("e.received_at", "asc")
      .execute();

  const notificacoes = async (ref: string) =>
    (
      await getMigratorDb()
        .selectFrom("notifications as n")
        .innerJoin("presales_demands as d", "d.id", "n.source_id")
        .select(["n.title"])
        .orderBy("n.created_at", "asc")
        .where("d.demand_ref", "=", ref)
        .where("n.kind", "=", "presales_demand")
        .execute()
    ).map((n) => n.title);

  beforeAll(async () => {
    org = await createSyntheticOrg("obra2-1a-catalogo");
    user = await createSyntheticUser(org, "vendedor@obra2-1a.test", "org_admin");
    const stage = await createSyntheticPipelineStage(org);
    const companyId = await createSyntheticCompany(org, "Empresa Obra2 1A");
    opportunityId = await createSyntheticOpportunity(org, companyId, stage, "Oportunidade 1A");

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
    presales = moduleRef.get(PresalesService, { strict: false });
  });

  afterAll(async () => {
    await deleteSyntheticOrg(org.id);
    await closeTestDbConnections();
  });

  it("os 15 antigos, SEM details, continuam 202 (PreSales antigo não quebra)", async () => {
    const principal = await novaDemanda();
    const devolvida = await novaDemanda();
    const cancelada = await novaDemanda();

    const enviar = async (ref: string, nome: string, extra: Record<string, unknown> = {}) => {
      const r = await service.registrarEvento(par, ref, chave(), ev(nome, extra));
      expect(r.status, `${nome}: ${JSON.stringify(r.corpo)}`).toBe(202);
    };

    await enviar(principal, "assigned");
    await enviar(principal, "reassigned");
    await enviar(principal, "in_analysis");
    for (const e of ANTIGOS_SEM_TRANSICAO_TERMINAL) await enviar(principal, e);
    await enviar(principal, "completed");
    await enviar(devolvida, "assigned");
    await enviar(devolvida, "returned", { reason: "faltou o quantitativo" });
    await enviar(cancelada, "cancellation_ack");

    const gravados = [
      ...(await eventosGravados(principal)),
      ...(await eventosGravados(devolvida)),
      ...(await eventosGravados(cancelada)),
    ];
    expect(new Set(gravados.map((g) => g.event)).size).toBe(15);
    expect(gravados.every((g) => g.details === null)).toBe(true);
  });

  it("cada um dos 29 aceita details válido (202) e o grava em presales_demand_events.details", async () => {
    const ref = await novaDemanda();
    for (const e of EVENTOS) {
      if (["returned", "completed", "cancellation_ack"].includes(e)) continue; // terminais: provados acima
      const details = detailsMinimo(e);
      const r = await service.registrarEvento(par, ref, chave(), ev(e, { details }));
      expect(r.status, `${e}: ${JSON.stringify(r.corpo)}`).toBe(202);
      const gravado = (await eventosGravados(ref)).filter((g) => g.event === e).at(-1)!;
      expect(gravado.details).toEqual(Object.keys(details).length > 0 ? details : null);
    }
  });

  it("nome desconhecido → 422 unknown_event (corpo do contrato), sem gravar e sem gastar a Idempotency-Key", async () => {
    const ref = await novaDemanda();
    const k = chave();
    const r = await service.registrarEvento(par, ref, k, ev("evento_que_nao_existe"));
    expect(r.status).toBe(422);
    expect(r.corpo).toEqual({
      error: "unknown_event",
      event: "evento_que_nao_existe",
      message: expect.any(String),
    });
    expect(await eventosGravados(ref)).toHaveLength(0);
    // a mesma chave, agora com um evento conhecido, é aceita: a reserva não foi consumida
    const ok = await service.registrarEvento(par, ref, k, ev("assigned"));
    expect(ok.status).toBe(202);
  });

  it("details inválido → 422 com field/reason, ANTES da reserva (a chave segue livre)", async () => {
    const ref = await novaDemanda();
    const k = chave();
    const casos: [Record<string, unknown>, string, string][] = [
      [{ banana: 1 }, "details.banana", "unknown_key"],
      [{ documents_count: "3" }, "details.documents_count", "type"],
      [{ documents_count: 9999 }, "details.documents_count", "range"],
      [{ assignment_mode: "x".repeat(3000) }, "details", "too_large"],
      [{ documents_count: { a: 1 } }, "details.documents_count", "not_flat"],
    ];
    for (const [details, field, reason] of casos) {
      const r = await service.registrarEvento(par, ref, k, ev("assigned", { details }));
      expect(r.status).toBe(422);
      expect(r.corpo).toMatchObject({ error: "invalid_payload", field, reason });
    }
    const faltando = await service.registrarEvento(
      par,
      ref,
      k,
      ev("analysis_completed", { details: { first: true } }),
    );
    expect(faltando.corpo).toMatchObject({ field: "details.analysis_version", reason: "required" });
    expect(await eventosGravados(ref)).toHaveLength(0);
    const ok = await service.registrarEvento(
      par,
      ref,
      k,
      ev("assigned", { details: { documents_count: 3 } }),
    );
    expect(ok.status).toBe(202);
  });

  it("atividade depois da demanda encerrada → 202, nunca 409 (e não mexe no estado)", async () => {
    for (const encerrar of [
      ["assigned", "completed"],
      ["assigned", "returned"],
      ["cancellation_ack"],
    ]) {
      const ref = await novaDemanda();
      for (const e of encerrar) {
        const r = await service.registrarEvento(
          par,
          ref,
          chave(),
          ev(e, e === "returned" ? { reason: "motivo" } : {}),
        );
        expect(r.status).toBe(202);
      }
      const estado = (r: { corpo: unknown }) =>
        (r.corpo as { remote_status: string }).remote_status;
      const depois = await service.registrarEvento(
        par,
        ref,
        chave(),
        ev("proposal_sent", { details: { proposal_version: 1 } }),
      );
      expect(depois.status).toBe(202);
      const nova = await service.registrarEvento(
        par,
        ref,
        chave(),
        ev("analysis_completed", { details: detailsMinimo("analysis_completed") }),
      );
      expect(nova.status).toBe(202);
      expect(estado(nova)).toBe(estado(depois));
      expect((nova.corpo as { applied: boolean }).applied).toBe(false);
      // já uma TRANSIÇÃO fora de ordem continua 409
      const fora = await service.registrarEvento(par, ref, chave(), ev("in_analysis"));
      expect(fora.status).toBe(409);
    }
  });

  it("2ª analysis_completed NÃO cria notificação; a 1ª (is_milestone true) cria", async () => {
    const ref = await novaDemanda();
    const primeira = await service.registrarEvento(
      par,
      ref,
      chave(),
      ev("analysis_completed", {
        is_milestone: true,
        details: { ...detailsMinimo("analysis_completed"), first: true },
      }),
    );
    expect(primeira.status).toBe(202);
    expect(await notificacoes(ref)).toEqual(["A análise por IA de Oportunidade 1A foi concluída"]);

    const segunda = await service.registrarEvento(
      par,
      ref,
      chave(),
      ev("analysis_completed", {
        details: { ...detailsMinimo("analysis_completed"), first: false, analysis_version: 2 },
      }),
    );
    expect(segunda.status).toBe(202);
    expect(await notificacoes(ref)).toHaveLength(1);
    const gravados = (await eventosGravados(ref)).filter((g) => g.event === "analysis_completed");
    expect(gravados.map((g) => g.is_milestone)).toEqual([true, false]);
  });

  it("sino: `sempre` avisa sem is_milestone; `nunca` não avisa nem com is_milestone true; os dez seguem is_milestone", async () => {
    const ref = await novaDemanda();
    const antes = (await notificacoes(ref)).length;
    expect(antes).toBe(0);
    await service.registrarEvento(
      par,
      ref,
      chave(),
      ev("requirements_review_reopened", {
        is_milestone: true,
        details: { origin: "edit" },
      }),
    );
    await service.registrarEvento(
      par,
      ref,
      chave(),
      ev("documents_added", { is_milestone: true, details: { documents_count: 2 } }),
    );
    expect(await notificacoes(ref)).toHaveLength(0);
    await service.registrarEvento(
      par,
      ref,
      chave(),
      ev("proposal_declined", { details: { proposal_version: 1 } }),
    );
    await service.registrarEvento(par, ref, chave(), ev("poc_lost", { details: { poc_id: "p1" } }));
    expect(await notificacoes(ref)).toEqual([
      "O cliente recusou a proposta de Oportunidade 1A",
      "A POC de Oportunidade 1A terminou com resultado perdido",
    ]);
    await service.registrarEvento(par, ref, chave(), ev("assigned", { is_milestone: false }));
    expect(await notificacoes(ref)).toHaveLength(2);
    await service.registrarEvento(par, ref, chave(), ev("in_analysis"));
    expect(await notificacoes(ref)).toHaveLength(3);
  });

  it("A8: proposal_sent e proposal_rejected avisam com is_milestone=true e NÃO avisam sem ele", async () => {
    const ref = await novaDemanda();
    await service.registrarEvento(par, ref, chave(), ev("proposal_sent"));
    await service.registrarEvento(par, ref, chave(), ev("proposal_rejected"));
    expect(await notificacoes(ref)).toHaveLength(0);
    await service.registrarEvento(par, ref, chave(), ev("proposal_sent", { is_milestone: true }));
    await service.registrarEvento(
      par,
      ref,
      chave(),
      ev("proposal_rejected", { is_milestone: true }),
    );
    expect(await notificacoes(ref)).toEqual([
      "A proposta de Oportunidade 1A foi enviada ao cliente",
      "A proposta de Oportunidade 1A foi recusada",
    ]);
  });

  it("A6: requirements_review_reopened é atividade — 202 depois de demanda encerrada, sem aviso", async () => {
    const ref = await novaDemanda();
    for (const e of ["assigned", "completed"]) {
      expect((await service.registrarEvento(par, ref, chave(), ev(e))).status).toBe(202);
    }
    const avisosAntes = (await notificacoes(ref)).length; // assigned e completed são marcos
    const r = await service.registrarEvento(
      par,
      ref,
      chave(),
      ev("requirements_review_reopened", {
        details: { origin: "section_reanalysis", conformity_pct: 87.5, review_points: 12 },
      }),
    );
    expect(r.status).toBe(202);
    expect(await notificacoes(ref)).toHaveLength(avisosAntes);
    const sem = await service.registrarEvento(
      par,
      ref,
      chave(),
      ev("requirements_review_reopened", { details: { review_points: 1 } }),
    );
    expect(sem.status).toBe(422);
    expect(sem.corpo).toMatchObject({ field: "details.origin", reason: "required" });
  });

  it("a timeline que o front lê (listarDemandas) devolve details nos eventos que têm e omite nos que não têm", async () => {
    const ref = await novaDemanda();
    await service.registrarEvento(par, ref, chave(), ev("assigned"));
    await service.registrarEvento(
      par,
      ref,
      chave(),
      ev("documents_added", { details: { documents_count: 4, total_documents: 9 } }),
    );
    const demandas = await presales.listarDemandas(tenantOf(org, user), opportunityId);
    const d = demandas.find((x) => x.demandRef === ref)!;
    const porNome = Object.fromEntries(d.eventos.map((e) => [e.event, e]));
    expect(porNome.documents_added).toMatchObject({
      details: { documents_count: 4, total_documents: 9 },
    });
    expect("details" in porNome.assigned).toBe(false);
  });

  it("R1C: `reassigned` em análise → 202, o status segue in_analysis e só o responsável muda; em estado terminal → 409", async () => {
    const lerDemanda = (ref: string) =>
      getMigratorDb()
        .selectFrom("presales_demands")
        .select(["remote_status", "remote_state_at", "remote_assigned_to", "remote_assigned_at"])
        .where("demand_ref", "=", ref)
        .executeTakeFirstOrThrow();
    const ref = await novaDemanda();
    const t0 = new Date(Date.now() - 60_000).toISOString();
    const t1 = new Date(Date.now() - 30_000).toISOString();
    const ator = (name: string) => ({ actor: { name } });
    const a = await service.registrarEvento(
      par,
      ref,
      chave(),
      ev("assigned", { occurred_at: t0, ...ator("Ana") }),
    );
    expect(a.status).toBe(202);
    const b = await service.registrarEvento(
      par,
      ref,
      chave(),
      ev("in_analysis", { occurred_at: t1 }),
    );
    expect(b.status).toBe(202);
    const antes = await lerDemanda(ref);
    expect(antes.remote_status).toBe("in_analysis");

    const r = await service.registrarEvento(par, ref, chave(), ev("reassigned", ator("Beto")));
    expect(r.status, JSON.stringify(r.corpo)).toBe(202);
    expect((r.corpo as { remote_status: string }).remote_status).toBe("in_analysis");
    const depois = await lerDemanda(ref);
    expect(depois.remote_status).toBe("in_analysis");
    expect(depois.remote_assigned_to).toBe("Beto");
    expect(depois.remote_state_at).toEqual(antes.remote_state_at);
    expect(depois.remote_assigned_at).toEqual(antes.remote_assigned_at);
    expect((await eventosGravados(ref)).map((g) => g.event)).toContain("reassigned");

    await service.registrarEvento(par, ref, chave(), ev("completed"));
    const tarde = await service.registrarEvento(par, ref, chave(), ev("reassigned", ator("Caio")));
    expect(tarde.status).toBe(409);
    expect((await lerDemanda(ref)).remote_assigned_to).toBe("Beto");
  });
});
