import { randomUUID } from "node:crypto";
import { ConfigModule } from "@nestjs/config";
import { EventEmitterModule } from "@nestjs/event-emitter";
import { Test } from "@nestjs/testing";
import { sql } from "kysely";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { DbModule } from "../../src/db/db.module.js";
import { PresalesModule } from "../../src/modules/presales/presales.module.js";
import { PresalesService } from "../../src/modules/presales/presales.service.js";
import { PresalesTemporalClientService } from "../../src/modules/presales/presales-temporal-client.service.js";
import {
  closeTestDbConnections,
  createSyntheticCompany,
  createSyntheticOpportunity,
  createSyntheticOrg,
  createSyntheticPipelineStage,
  createSyntheticUser,
  deleteSyntheticOrg,
  getMigratorDb,
  type SyntheticOrg,
  type SyntheticUser,
} from "../helpers/test-db.js";

/** LOTE17: "Enviar de novo" leva o MESMO pedido, uma vez só, e só de quem enxerga a demanda. */
describe("LOTE17: reenvio do mesmo pedido", () => {
  let org: SyntheticOrg;
  let outra: SyntheticOrg;
  let admin: SyntheticUser;
  let deFora: SyntheticUser;
  let opportunityId: string;
  let presales: PresalesService;
  let temporal: PresalesTemporalClientService;
  let seq = 0;
  const ctx = (o: SyntheticOrg, u: SyntheticUser) => ({
    organizationId: o.id,
    actorUserId: u.id,
  });

  beforeAll(async () => {
    org = await createSyntheticOrg("lote17-api");
    outra = await createSyntheticOrg("lote17-outra");
    admin = await createSyntheticUser(org, `a-${org.slug}@teste.invalid`, "org_admin");
    deFora = await createSyntheticUser(outra, `a-${outra.slug}@teste.invalid`, "org_admin");
    const stage = await createSyntheticPipelineStage(org);
    const empresa = await createSyntheticCompany(org, "Empresa LOTE17");
    opportunityId = await createSyntheticOpportunity(org, empresa, stage, "Negócio LOTE17");
    const moduleRef = await Test.createTestingModule({
      imports: [
        ConfigModule.forRoot({ isGlobal: true }),
        EventEmitterModule.forRoot(),
        DbModule,
        PresalesModule,
      ],
    }).compile();
    presales = moduleRef.get(PresalesService, { strict: false });
    temporal = moduleRef.get(PresalesTemporalClientService, { strict: false });
  }, 60_000);

  beforeEach(() => {
    vi.restoreAllMocks();
  });

  afterAll(async () => {
    await deleteSyntheticOrg(org.id);
    await deleteSyntheticOrg(outra.id);
    await closeTestDbConnections();
  });

  async function demanda() {
    seq += 1;
    return (
      await getMigratorDb()
        .insertInto("presales_demands")
        .values({
          organization_id: org.id,
          opportunity_id: opportunityId,
          demand_ref: `L17A-${seq}`,
          sequence: seq,
          idempotency_key: `lote17-api-${seq}`,
          envelope: "{}",
          sheet: "{}",
          delivery_status: "entregue",
          sent_at: new Date().toISOString(),
          sent_by_user_id: admin.id,
        } as never)
        .returning("id")
        .executeTakeFirstOrThrow()
    ).id;
  }

  async function cancelamento(demandId: string, extra: Record<string, unknown> = {}) {
    return (
      await getMigratorDb()
        .insertInto("presales_demand_cancellations")
        .values({
          organization_id: org.id,
          demand_id: demandId,
          opportunity_id: opportunityId,
          requested_by_user_id: admin.id,
          decided_by_user_id: admin.id,
          decided_at: new Date().toISOString(),
          justification: "cliente desistiu mesmo",
          status: "aprovado",
          approver_user_id: admin.id,
          approver_kind: "org_admin",
          send_error: "O cancelamento não chegou ao CMPCP.",
          ...extra,
        } as never)
        .returning("id")
        .executeTakeFirstOrThrow()
    ).id;
  }

  const doCartao = async (demandId: string) =>
    (await presales.listarDemandas(ctx(org, admin), opportunityId, admin.email)).find(
      (d) => d.id === demandId,
    )!;

  it("cancelamento: duplo clique dispara uma vez, com o mesmo pedido", async () => {
    const d = await demanda();
    const id = await cancelamento(d);
    expect((await doCartao(d)).cancelamentos[0]!.podeReenviar).toBe(true);
    const disparo = vi.spyOn(temporal, "cancelarDemanda").mockResolvedValue(undefined);
    const r = await Promise.allSettled([
      presales.reenviarCancelamento(ctx(org, admin), admin.email, id),
      presales.reenviarCancelamento(ctx(org, admin), admin.email, id),
    ]);
    expect(r.filter((x) => x.status === "fulfilled")).toHaveLength(1);
    expect(disparo.mock.calls).toEqual([[{ organizationId: org.id, cancellationId: id }]]);
    expect((await doCartao(d)).cancelamentos[0]!.podeReenviar).toBe(false);
  });

  it("cancelamento: outra organização não acha; pedido superado ou executado não repete", async () => {
    const d = await demanda();
    const velho = await cancelamento(d, {
      decided_at: new Date(Date.now() - 60_000).toISOString(),
    });
    await cancelamento(d, { send_error: null });
    const disparo = vi.spyOn(temporal, "cancelarDemanda").mockResolvedValue(undefined);
    await expect(
      presales.reenviarCancelamento(ctx(outra, deFora), deFora.email, velho),
    ).rejects.toMatchObject({ status: 404 });
    await expect(
      presales.reenviarCancelamento(ctx(org, admin), admin.email, velho),
    ).rejects.toMatchObject({ status: 409 });
    expect(disparo).not.toHaveBeenCalled();
  });

  it("cancelamento: se o disparo falha, a tela volta a oferecer", async () => {
    const d = await demanda();
    const id = await cancelamento(d);
    vi.spyOn(temporal, "cancelarDemanda").mockRejectedValue(new Error("temporal fora"));
    await expect(presales.reenviarCancelamento(ctx(org, admin), admin.email, id)).rejects.toThrow();
    expect((await doCartao(d)).cancelamentos[0]!.podeReenviar).toBe(true);
  });

  it("atualização: aparece no cartão e vai de novo com a mesma chave e corpo, na ordem", async () => {
    const d = await demanda();
    const chaves = [`upd-${randomUUID()}`, `upd-${randomUUID()}`];
    for (const [i, idempotency_key] of chaves.entries()) {
      await getMigratorDb()
        .insertInto("presales_update_sends")
        .values({
          organization_id: org.id,
          demand_id: d,
          idempotency_key,
          body: JSON.stringify({ note: `n${i}` }),
          send_error: "A atualização não chegou ao CMPCP.",
          created_at: new Date(Date.now() - (2 - i) * 60_000),
        })
        .execute();
    }
    expect((await doCartao(d)).atualizacaoNaoEnviada).toMatch(/não chegou/);
    const disparo = vi.spyOn(temporal, "atualizarDemanda").mockResolvedValue(undefined);
    await presales.reenviarAtualizacoes(ctx(org, admin), d);
    expect(disparo.mock.calls.map(([x]) => [x.idempotencyKey, x.corpo])).toEqual([
      [chaves[0], { note: "n0" }],
      [chaves[1], { note: "n1" }],
    ]);
    await expect(presales.reenviarAtualizacoes(ctx(org, admin), d)).rejects.toMatchObject({
      status: 409,
    });
    expect((await doCartao(d)).atualizacaoNaoEnviada).toBeNull();
    // A fila é do inquilino: a outra organização não vê nem mexe.
    await expect(presales.reenviarAtualizacoes(ctx(outra, deFora), d)).rejects.toMatchObject({
      status: 409,
    });
  });

  it("o corpo da fila não vai para a trilha", async () => {
    const r = await sql<{ n: number }>`select count(*)::int as n from audit_log
      where organization_id = ${org.id} and entity_table = 'presales_update_sends'
        and (coalesce(nullif(changes->'new', 'null'), '{}') || coalesce(nullif(changes->'old', 'null'), '{}'))
          ?| array['body', 'send_error', 'idempotency_key']`.execute(getMigratorDb());
    expect(r.rows[0]!.n).toBe(0);
  });
});
