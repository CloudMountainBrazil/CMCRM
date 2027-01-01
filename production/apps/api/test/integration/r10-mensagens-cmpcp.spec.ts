import { randomBytes, randomUUID } from "node:crypto";
import { ConfigModule } from "@nestjs/config";
import { EventEmitterModule } from "@nestjs/event-emitter";
import { Test, type TestingModule } from "@nestjs/testing";
import { decifrarTexto } from "db";
import { desligarParComCmpcp, ligarParComCmpcp } from "../helpers/r10-cmpcp.js";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { DbModule } from "../../src/db/db.module.js";
import { OpportunityMessagingService } from "../../src/modules/opportunity-messaging/opportunity-messaging.service.js";
import { PresalesInboundModule } from "../../src/modules/presales-inbound/presales-inbound.module.js";
import { PresalesInboundService } from "../../src/modules/presales-inbound/presales-inbound.service.js";
import type { VerifiedPair } from "../../src/modules/presales-inbound/pair-key-verifier.service.js";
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
 * R10: mensagens CMCRM↔CMPCP, lado do CMCRM. A entrega em si (worker contra um CMPCP substituto)
 * está em infra/temporal/test/r10-mensagens.spec.ts.
 */
const PAR = { pairId: randomUUID() } as VerifiedPair;
const OUTRO_PAR = { pairId: randomUUID() } as VerifiedPair;

describe("R10: mensagens com o CMPCP", () => {
  let org: SyntheticOrg;
  let outra: SyntheticOrg;
  let bdm: SyntheticUser;
  let alheio: SyntheticUser;
  let oportunidade: string;
  let demandaA: { id: string; ref: string };
  let demandaB: { id: string; ref: string };
  let moduleRef: TestingModule;
  let mensagens: OpportunityMessagingService;
  let inbound: PresalesInboundService;
  /** O que está na fila de saída desta organização: mensagens e avisos de leitura. */
  const entregas = async () =>
    (
      await getMigratorDb()
        .selectFrom("presales_update_sends")
        .select("ref_id")
        .where("organization_id", "=", org.id)
        .where("kind", "in", ["mensagem", "leitura"])
        .where("done_at", "is", null)
        .execute()
    ).map((e) => e.ref_id);
  const db = () => getMigratorDb();
  const tenant = () => tenantOf(org, bdm);
  const linhas = () =>
    db()
      .selectFrom("opportunity_messages")
      .selectAll()
      .where("organization_id", "=", org.id)
      .execute();

  async function demanda(ref: string, sequence: number, empresa: string) {
    const { id } = await db()
      .insertInto("presales_demands")
      .values({
        organization_id: org.id,
        opportunity_id: oportunidade,
        company_id: empresa,
        demand_ref: ref,
        sequence,
        idempotency_key: `idem-${ref}`,
        sent_by_user_id: bdm.id,
        sent_at: new Date().toISOString(),
        delivery_status: "entregue",
        pair_id: PAR.pairId,
        envelope: JSON.stringify({ opportunity: { name: "Opp R10" } }),
        sheet: JSON.stringify({ title: ref }),
      } as never)
      .returning("id")
      .executeTakeFirstOrThrow();
    return { id, ref };
  }

  const enviar = (body: string, demandId: string, messageId: string = randomUUID()) =>
    mensagens.sendComercialMessage(tenant(), bdm.email, oportunidade, {
      body,
      demandId,
      messageId,
    });

  const doCmpcp = (ref: string, extra: Record<string, unknown> = {}) => ({
    schema_version: 1,
    message_id: randomUUID(),
    demand_ref: ref,
    body: "Resposta do pré-vendas",
    actor: { presales_user_id: "usr_1", name: "Bruno Lima" },
    sent_at: new Date().toISOString(),
    ...extra,
  });
  const receber = (ref: string, corpo: { message_id: string }, par = PAR) =>
    inbound.registrarMensagem(par, ref, corpo.message_id, corpo);

  beforeAll(async () => {
    org = await createSyntheticOrg("r10");
    outra = await createSyntheticOrg("r10-outra");
    bdm = await createSyntheticUser(org, "bdm@r10.test", "org_admin");
    alheio = await createSyntheticUser(outra, "adm@r10-outra.test", "org_admin");
    const stage = await createSyntheticPipelineStage(org);
    const empresa = await createSyntheticCompany(org, "Empresa R10");
    oportunidade = await createSyntheticOpportunity(org, empresa, stage, "Opp R10");
    demandaA = await demanda("dem-r10-a", 1, empresa);
    demandaB = await demanda("dem-r10-b", 2, empresa);
    moduleRef = await Test.createTestingModule({
      imports: [
        ConfigModule.forRoot({ isGlobal: true }),
        EventEmitterModule.forRoot(),
        DbModule,
        PresalesInboundModule,
      ],
    }).compile();
    mensagens = moduleRef.get(OpportunityMessagingService, { strict: false });
    inbound = moduleRef.get(PresalesInboundService);
  });

  afterAll(async () => {
    await desligarParComCmpcp();
    await moduleRef.close();
    await deleteSyntheticOrg(org.id);
    await deleteSyntheticOrg(outra.id);
    await closeTestDbConnections();
  });

  it("sem par: a tela recebe o motivo, a API recusa e nada é gravado", async () => {
    await desligarParComCmpcp();
    const thread = await mensagens.getMessages(tenant(), bdm.email, oportunidade);
    expect(thread.envio.disponivel).toBe(false);
    expect(thread.envio.motivo).toMatch(/ligação com o CMPCP/);
    await expect(enviar("oi", demandaA.id)).rejects.toMatchObject({ status: 409 });
    expect(await linhas()).toHaveLength(0);
  });

  it("CMPCP que não anuncia mensagens: recusa com o motivo", async () => {
    await ligarParComCmpcp(false);
    await expect(enviar("oi", demandaA.id)).rejects.toThrow(/ainda não recebe mensagens/);
  });

  it("a pessoa escolhe a demanda; fica pendente, cifrada, e repetir não duplica", async () => {
    await ligarParComCmpcp(true);
    const { envio } = await mensagens.getMessages(tenant(), bdm.email, oportunidade);
    expect(envio.demandas.map((d) => d.demandRef)).toEqual(["dem-r10-a", "dem-r10-b"]);
    await expect(enviar("sem demanda", "")).rejects.toThrow(/Escolha a demanda/);

    const id = randomUUID();
    const primeira = await enviar("Segue a dúvida do lote 2", demandaB.id, id);
    expect(primeira).toMatchObject({ deliveryStatus: "pendente", demandRef: "dem-r10-b" });
    const repetida = await enviar("Segue a dúvida do lote 2", demandaB.id, id);
    expect(repetida.id).toBe(id);
    await expect(enviar("Outro texto", demandaB.id, id)).rejects.toMatchObject({ status: 409 });
    await expect(enviar("Segue a dúvida do lote 2", demandaA.id, id)).rejects.toMatchObject({
      status: 409,
    });
    const gravadas = await linhas();
    expect(gravadas).toHaveLength(1);
    expect(gravadas[0]!.demand_id).toBe(demandaB.id);
    expect(gravadas[0]!.body).not.toContain("lote 2");
    expect((await entregas()).filter((e) => e === id)).toHaveLength(1);
  });

  it("demanda encerrada ou de fora da oportunidade não recebe; outra organização não vê", async () => {
    await db()
      .updateTable("presales_demands")
      .set({ remote_status: "cancelled" } as never)
      .where("id", "=", demandaA.id)
      .execute();
    await expect(enviar("oi", demandaA.id)).rejects.toMatchObject({ status: 404 });
    await expect(enviar("oi", randomUUID())).rejects.toMatchObject({ status: 404 });
    await expect(
      mensagens.sendComercialMessage(tenantOf(outra, alheio), alheio.email, oportunidade, {
        body: "oi",
        demandId: demandaB.id,
        messageId: randomUUID(),
      }),
    ).rejects.toMatchObject({ status: 404 });
  });

  it("histórico antigo aparece como não enviado, sem disparo retroativo", async () => {
    const thread = await db()
      .selectFrom("opportunity_message_threads")
      .select("id")
      .where("opportunity_id", "=", oportunidade)
      .executeTakeFirstOrThrow();
    const id = randomUUID();
    await db()
      .insertInto("opportunity_messages")
      .values({
        id,
        organization_id: org.id,
        thread_id: thread.id,
        opportunity_id: oportunidade,
        sender_side: "comercial",
        sender_user_id: bdm.id,
        sender_display_name: "BDM",
        body: "antiga",
      })
      .execute();
    const lida = await mensagens.getMessages(tenant(), bdm.email, oportunidade);
    expect(lida.messages.find((m) => m.id === id)?.deliveryStatus).toBe("nao_enviada");
    await expect(mensagens.reenviar(tenant(), bdm.email, oportunidade, id)).rejects.toMatchObject({
      status: 409,
    });
  });

  it("recebida: recibo original na repetição, um aviso sem o texto, conflito se mudar", async () => {
    const corpo = doCmpcp("dem-r10-b");
    const primeira = await receber("dem-r10-b", corpo);
    expect(primeira.status).toBe(201);
    expect(primeira.corpo).toMatchObject({ schema_version: 1, message_id: corpo.message_id });
    const [r1, r2] = await Promise.all([receber("dem-r10-b", corpo), receber("dem-r10-b", corpo)]);
    expect(r1).toEqual(primeira);
    expect(r2).toEqual(primeira);
    expect((await receber("dem-r10-b", { ...corpo, body: "outra" })).status).toBe(409);
    const mudouAutor = { ...corpo, actor: { presales_user_id: "usr_2", name: "Bruno Lima" } };
    expect((await receber("dem-r10-b", mudouAutor)).corpo).toMatchObject({
      error: "message_conflict",
    });

    const recebidas = (await linhas()).filter((l) => l.sender_side === "presales");
    expect(recebidas).toHaveLength(1);
    expect(recebidas[0]!.demand_id).toBe(demandaB.id);
    expect(
      decifrarTexto(
        org.id,
        "opportunity_messages.body",
        recebidas[0]!.id,
        recebidas[0]!.body,
        recebidas[0]!.cifra_chave,
      ),
    ).toBe("Resposta do pré-vendas");
    const avisos = await db()
      .selectFrom("notifications")
      .select(["title", "body"])
      .where("source_table", "=", "opportunity_messages")
      .where("source_id", "=", recebidas[0]!.id)
      .execute();
    expect(avisos).toEqual([{ title: "Nova mensagem do pré-vendas em Opp R10", body: null }]);
  });

  it("versão, demanda e par errados não gravam", async () => {
    const antes = (await linhas()).length;
    const antigo = { body: "x", actor: { name: "n" }, message_id: randomUUID() };
    expect((await receber("dem-r10-b", antigo)).corpo).toMatchObject({
      error: "unsupported_version",
    });
    const casos = [
      doCmpcp("dem-r10-a"),
      doCmpcp("dem-r10-b", { actor: { name: "sem id" } }),
      doCmpcp("dem-r10-b", { crm_opportunity_id: randomUUID() }),
      doCmpcp("dem-r10-b", { body: "x".repeat(4001) }),
    ];
    for (const c of casos) expect((await receber("dem-r10-b", c)).status).toBe(422);
    expect((await receber("dem-r10-b", doCmpcp("dem-r10-b"), OUTRO_PAR)).status).toBe(404);
    expect(await linhas()).toHaveLength(antes);
  });

  it("leitura: a do CMPCP marca lida; abrir aqui marca a recebida e manda o aviso", async () => {
    const [minha] = (await linhas()).filter((l) => l.delivery_status === "pendente");
    const corpo = { schema_version: 1, read_at: "2026-12-30T15:00:00.000Z" };
    const r = await inbound.registrarLeitura(PAR, "dem-r10-b", minha!.id, corpo);
    expect(r).toMatchObject({ status: 200, corpo: { read_at: corpo.read_at } });
    const depois = await inbound.registrarLeitura(PAR, "dem-r10-b", minha!.id, {
      schema_version: 1,
      read_at: "2026-12-30T18:00:00.000Z",
    });
    expect(depois.corpo).toMatchObject({ read_at: corpo.read_at });
    expect((await inbound.registrarLeitura(PAR, "dem-r10-a", minha!.id, corpo)).status).toBe(404);

    const antes = (await entregas()).length;
    expect(await mensagens.marcarLidas(tenant(), bdm.email, oportunidade)).toEqual({ lidas: 1 });
    expect(await entregas()).toHaveLength(antes + 1);
    expect(await mensagens.marcarLidas(tenant(), bdm.email, oportunidade)).toEqual({ lidas: 0 });
  });

  it("recebida que não abre: reenvio não é conflito, é 503 até a chave voltar", async () => {
    const corpo = doCmpcp("dem-r10-b");
    expect((await receber("dem-r10-b", corpo)).status).toBe(201);
    const [linha] = (await linhas()).filter((l) => l.remote_message_id === corpo.message_id);
    const trocar = (body: string | null) =>
      db().updateTable("opportunity_messages").set({ body: body! }).where("id", "=", linha!.id);
    await trocar(randomBytes(60).toString("base64")).execute();
    await expect(receber("dem-r10-b", corpo)).rejects.toMatchObject({ status: 503 });
    await trocar(linha!.body).execute();
    expect((await receber("dem-r10-b", corpo)).status).toBe(201);
    expect((await receber("dem-r10-b", { ...corpo, body: "outra" })).status).toBe(409);
  });
});
