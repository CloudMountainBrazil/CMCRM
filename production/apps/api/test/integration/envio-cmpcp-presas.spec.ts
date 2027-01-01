import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { WorkflowExecutionAlreadyStartedError } from "@temporalio/client";
import { PresalesTemporalClientService } from "../../src/modules/presales/presales-temporal-client.service.js";
import { PresalesService } from "../../src/modules/presales/presales.service.js";
import {
  closeTestDbConnections,
  createSyntheticCompany,
  createSyntheticOpportunity,
  createSyntheticOrg,
  createSyntheticPipelineStage,
  deleteSyntheticOrg,
  getAppDb,
  getMigratorDb,
  type SyntheticOrg,
} from "../helpers/test-db.js";

/** 25/12/2026 — as que já estavam presas aparecem como falha, sem reenvio automático. */
describe("demanda presa em 'Entregando' e arquivo preso em 'aguardando'", () => {
  let org: SyntheticOrg;
  let opportunityId: string;
  let presa: string;
  let semArquivo: string;
  let viva: string;

  beforeAll(async () => {
    org = await createSyntheticOrg("envio-presas");
    const stage = await createSyntheticPipelineStage(org);
    const company = await createSyntheticCompany(org, "Empresa Presa");
    opportunityId = await createSyntheticOpportunity(org, company, stage, "Presas");
    const nova = async (sequence: number, delivery_status: string) => {
      const demanda = await getMigratorDb()
        .insertInto("presales_demands")
        .values({
          organization_id: org.id,
          opportunity_id: opportunityId,
          demand_ref: `P-${sequence}`,
          sequence,
          idempotency_key: `chave-presa-${sequence}`,
          envelope: JSON.stringify({}),
          sheet: JSON.stringify({ title: "Presa" }),
          sent_at: new Date().toISOString(),
          delivery_status,
          delivery_attempts: 6,
        } as never)
        .returning("id")
        .executeTakeFirstOrThrow();
      await getMigratorDb()
        .insertInto("presales_demand_documents")
        .values({
          organization_id: org.id,
          demand_id: demanda.id,
          document_ref: "doc-1",
          filename: "edital.pdf",
          mime_type: "application/pdf",
          size_bytes: 1,
          sha256: "a".repeat(64),
        } as never)
        .execute();
      return demanda.id;
    };
    presa = await nova(1, "entregando");
    semArquivo = await nova(2, "entregue");
    viva = await nova(3, "entregando");
  });

  afterAll(async () => {
    await deleteSyntheticOrg(org.id);
    await closeTestDbConnections();
  });

  const comArquivoFalhado = async () => {
    await getMigratorDb()
      .updateTable("presales_demand_documents")
      .set({ upload_status: "falhou", upload_error: "caiu" })
      .where("demand_id", "=", semArquivo)
      .execute();
  };
  const arquivo = () =>
    getMigratorDb()
      .selectFrom("presales_demand_documents")
      .select(["upload_status as status", "upload_error as erro"])
      .where("demand_id", "=", semArquivo)
      .executeTakeFirstOrThrow();
  const servico = (temporal: object) =>
    new PresalesService(
      getAppDb(),
      temporal as never,
      { emit: () => true } as never,
      {} as never,
      {} as never,
    );

  it("reenviar arquivo: já está 'pendente' e sem erro quando a entrega começa", async () => {
    await comArquivoFalhado();
    let naPartida: unknown;
    const entregarDemanda = vi.fn(async () => {
      naPartida = await arquivo();
    });
    await servico({ entregarDemanda }).reenviar({ organizationId: org.id }, semArquivo, true);
    expect(naPartida).toEqual({ status: "pendente", erro: null });
  });

  it("reenviar arquivo: se a entrega não começa, volta a 'falhou' com o motivo", async () => {
    await comArquivoFalhado();
    const entregarDemanda = vi.fn().mockRejectedValue(new Error("fora"));
    await expect(
      servico({ entregarDemanda }).reenviar({ organizationId: org.id }, semArquivo, true),
    ).rejects.toThrow("fora");
    expect(await arquivo()).toMatchObject({
      status: "falhou",
      erro: expect.stringMatching(/não foi possível iniciar o reenvio/),
    });
  });

  it("o segundo pedido, com a entrega em andamento, continua ignorado", async () => {
    const cliente = new PresalesTemporalClientService();
    const start = vi
      .fn()
      .mockRejectedValue(new WorkflowExecutionAlreadyStartedError("já", "id", "tipo"));
    Object.assign(cliente, { clientPromise: Promise.resolve({ start }) });
    await expect(
      servico(cliente).reenviar({ organizationId: org.id }, semArquivo, true),
    ).resolves.toEqual({ ok: true });
    expect(start).toHaveBeenCalledTimes(1);
  });

  it("marca a falha só de quem não tem execução viva e não reenvia nada", async () => {
    const temporal = {
      entregaEmAndamento: vi.fn(async (id: string) => id === viva),
      tentativaDaEntrega: vi.fn(async () => null),
      entregarDemanda: vi.fn(),
    };
    const service = new PresalesService(
      getAppDb(),
      temporal as never,
      { emit: () => true } as never,
      {} as never,
      {} as never,
    );
    const lista = await service.listarDemandas({ organizationId: org.id }, opportunityId);
    const por = (id: string) => lista.find((d) => d.id === id)!;
    expect(por(presa)).toMatchObject({ deliveryStatus: "falhou", deliveryAttempts: 6 });
    expect(por(presa).deliveryError).toMatch(/Reenviar/);
    expect(por(semArquivo).deliveryStatus).toBe("entregue");
    expect(por(semArquivo).documentos[0]).toMatchObject({ uploadStatus: "falhou" });
    expect(por(viva).deliveryStatus).toBe("entregando");
    expect(temporal.entregarDemanda).not.toHaveBeenCalled();
  });
});
