import { randomUUID } from "node:crypto";
import { ConfigModule } from "@nestjs/config";
import { EventEmitterModule } from "@nestjs/event-emitter";
import { Test, type TestingModule } from "@nestjs/testing";
import { decifrarTexto, withTenant } from "db";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { DbModule } from "../../src/db/db.module.js";
import { PresalesInboundModule } from "../../src/modules/presales-inbound/presales-inbound.module.js";
import { PresalesInboundService } from "../../src/modules/presales-inbound/presales-inbound.service.js";
import type { VerifiedPair } from "../../src/modules/presales-inbound/pair-key-verifier.service.js";
import { PairErasureService } from "../../src/modules/privacy/pair-erasure.service.js";
import { eraseUserAccount } from "../../src/modules/users-teams/erase-user.js";
import { desligarParComCmpcp, ligarParComCmpcp } from "../helpers/r10-cmpcp.js";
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

/** R10, seção 13: aviso de esquecimento entre as pontas, lado do CMCRM. */
const PAR = { pairId: randomUUID() } as VerifiedPair;
const PESSOA = "usr_esquecida";

describe("R10 §13: aviso de esquecimento", () => {
  let org: SyntheticOrg;
  let admin: SyntheticUser;
  let comum: SyntheticUser;
  let oportunidade: string;
  let demandRef: string;
  let moduleRef: TestingModule;
  let inbound: PresalesInboundService;
  let avisos: PairErasureService;
  const db = () => getMigratorDb();
  const tenant = () => tenantOf(org, admin);

  const doCmpcp = (messageId: string, body: string, author = PESSOA) => ({
    schema_version: 1,
    message_id: messageId,
    demand_ref: demandRef,
    body,
    actor: { presales_user_id: author, name: author === PESSOA ? "Nome Antigo" : "Outra Pessoa" },
    sent_at: new Date().toISOString(),
  });
  const receber = (corpo: ReturnType<typeof doCmpcp>) =>
    inbound.registrarMensagem(PAR, demandRef, corpo.message_id, corpo);
  const aviso = (userId = PESSOA, erasedAt = "2026-12-30T16:00:00.000Z") => ({
    schema_version: 1,
    user_id: userId,
    erased_at: erasedAt,
  });
  const avisar = (corpo: unknown, chave = `erasure:${PESSOA}`) =>
    inbound.registrarEsquecimento(PAR, chave, corpo);
  const notificacoes = () =>
    db()
      .selectFrom("notifications")
      .selectAll()
      .where("organization_id", "=", org.id)
      .where("kind", "=", "privacy_request")
      .execute();
  const linhas = (origin: "cmcrm" | "presales") =>
    db()
      .selectFrom("pair_erasure_notices")
      .selectAll()
      .where("organization_id", "=", org.id)
      .where("origin", "=", origin)
      .execute();
  const mensagens = async () =>
    (
      await db()
        .selectFrom("opportunity_messages")
        .selectAll()
        .where("organization_id", "=", org.id)
        .orderBy("created_at")
        .execute()
    ).map((m) => ({
      nome: m.sender_display_name,
      autor: m.remote_author_id,
      texto: decifrarTexto(org.id, "opportunity_messages.body", m.id, m.body, m.cifra_chave),
    }));
  const trilha = (action: string) =>
    db()
      .selectFrom("audit_log")
      .selectAll()
      .where("organization_id", "=", org.id)
      .where("action", "=", action)
      .execute();

  const primeira = randomUUID();
  const texto = "Falar com Nome Antigo amanhã.";

  beforeAll(async () => {
    org = await createSyntheticOrg("aviso");
    admin = await createSyntheticUser(org, "adm@aviso.test", "org_admin");
    comum = await createSyntheticUser(org, "bdm@aviso.test", "member");
    const stage = await createSyntheticPipelineStage(org);
    const empresa = await createSyntheticCompany(org, "Empresa Aviso");
    oportunidade = await createSyntheticOpportunity(org, empresa, stage, "Negócio do aviso");
    demandRef = `dem-${randomUUID()}`;
    await db()
      .insertInto("presales_demands")
      .values({
        organization_id: org.id,
        opportunity_id: oportunidade,
        company_id: empresa,
        demand_ref: demandRef,
        sequence: 1,
        idempotency_key: `idem-${demandRef}`,
        sent_by_user_id: admin.id,
        sent_at: new Date().toISOString(),
        delivery_status: "entregue",
        pair_id: PAR.pairId,
        envelope: JSON.stringify({ opportunity: { name: "x" } }),
        sheet: JSON.stringify({}),
      } as never)
      .execute();
    moduleRef = await Test.createTestingModule({
      imports: [
        ConfigModule.forRoot({ isGlobal: true }),
        EventEmitterModule.forRoot(),
        DbModule,
        PresalesInboundModule,
      ],
      providers: [PairErasureService],
    }).compile();
    inbound = moduleRef.get(PresalesInboundService);
    avisos = moduleRef.get(PairErasureService);
    await receber(doCmpcp(primeira, texto));
    await receber(doCmpcp(randomUUID(), "Sigo com a proposta.", "usr_outra"));
    await receber(doCmpcp(randomUUID(), "Última da pessoa: Nome Antigo."));
  });

  afterAll(async () => {
    await desligarParComCmpcp();
    await moduleRef.close();
    await deleteSyntheticOrg(org.id);
    await closeTestDbConnections();
  });

  it("recusa o que não é só identificador e instante", async () => {
    for (const corpo of [
      { ...aviso(), name: "Nome Antigo" },
      aviso("pessoa@exemplo.test"),
      aviso("Nome Antigo"),
      { ...aviso(), erased_at: "ontem" },
    ]) {
      expect((await avisar(corpo)).status).toBe(422);
    }
    expect((await avisar({ ...aviso(), schema_version: 2 })).corpo).toMatchObject({
      error: "unsupported_version",
    });
    expect((await inbound.registrarEsquecimento(PAR, undefined, aviso())).status).toBe(400);
    expect(await linhas("presales")).toEqual([]);
  });

  it("registra, avisa quem cuida de privacidade e não muda nada; repetir não repete", async () => {
    const antes = await mensagens();
    const [a, b] = await Promise.all([avisar(aviso()), avisar(aviso())]);
    const depois = await avisar(aviso(PESSOA, "2027-01-02T00:00:00.000Z"));
    expect([a.status, b.status, depois.status]).toEqual([201, 201, 201]);
    expect(b.corpo).toEqual(a.corpo);
    expect(depois.corpo).toEqual(a.corpo);
    expect(await linhas("presales")).toHaveLength(1);
    expect((await notificacoes()).map((n) => n.user_id)).toEqual([admin.id]);
    expect(await trilha("privacy.pair_erasure_received")).toHaveLength(1);
    expect(await mensagens()).toEqual(antes);

    const lista = await avisos.listar(tenant());
    expect(lista.requests[0]).toMatchObject({
      userId: PESSOA,
      messageCount: 2,
      opportunities: [{ id: oportunidade, name: "Negócio do aviso", messages: 2 }],
      decision: null,
    });
    expect(lista.undelivered).toEqual([]);
  });

  it("manter exige motivo; trocar nome e texto vale uma vez e a repetição não restaura", async () => {
    const [pedido] = (await avisos.listar(tenant())).requests;
    await expect(avisos.decidir(tenant(), pedido!.id, "keep", "  ")).rejects.toThrow(/motivo/);
    await expect(
      avisos.decidir(tenant(), pedido!.id, "swap_name_remove_text", undefined),
    ).resolves.toEqual({ messages: 2 });
    await expect(avisos.decidir(tenant(), pedido!.id, "swap_name", undefined)).rejects.toThrow(
      /já foi decidido/,
    );
    expect(await mensagens()).toEqual([
      { nome: "Usuário removido", autor: PESSOA, texto: "[removido]" },
      { nome: "Outra Pessoa", autor: "usr_outra", texto: "Sigo com a proposta." },
      { nome: "Usuário removido", autor: PESSOA, texto: "[removido]" },
    ]);
    const conversa = await db()
      .selectFrom("opportunity_message_threads")
      .selectAll()
      .where("organization_id", "=", org.id)
      .executeTakeFirstOrThrow();
    expect(
      decifrarTexto(
        org.id,
        "opportunity_message_threads.preview",
        conversa.id,
        conversa.last_message_preview,
        conversa.cifra_chave,
      ),
    ).toBe("[removido]");
    expect((await receber(doCmpcp(primeira, texto))).status).toBe(201);
    expect((await receber(doCmpcp(primeira, texto, "usr_outra"))).status).toBe(409);
    expect((await mensagens())[0]!.texto).toBe("[removido]");
    expect(await trilha("privacy.pair_erasure_decided")).toHaveLength(1);
    // Sem laço: receber e decidir não geram aviso de volta.
    expect(await linhas("cmcrm")).toEqual([]);
    expect((await avisar(aviso())).status).toBe(201);
    expect((await avisos.listar(tenant())).requests[0]!.decision).toBe("swap_name_remove_text");
  });

  it("trocar só o nome conserva o texto; manter guarda o motivo", async () => {
    await receber(doCmpcp(randomUUID(), "Texto que fica.", "usr_dois"));
    await avisar(aviso("usr_dois"), "erasure:usr_dois");
    await avisar(aviso("usr_outra"), "erasure:usr_outra");
    const pedidos = (await avisos.listar(tenant())).requests;
    const id = (u: string) => pedidos.find((p) => p.userId === u)!.id;
    await avisos.decidir(tenant(), id("usr_dois"), "swap_name", undefined);
    await avisos.decidir(tenant(), id("usr_outra"), "keep", "Contrato em vigor.");
    const agora = await mensagens();
    expect(agora.find((m) => m.autor === "usr_dois")).toMatchObject({
      nome: "Usuário removido",
      texto: "Texto que fica.",
    });
    expect(agora.find((m) => m.autor === "usr_outra")!.nome).toBe("Outra Pessoa");
    const mantido = (await avisos.listar(tenant())).requests.find((p) => p.userId === "usr_outra");
    expect(mantido).toMatchObject({
      decision: "keep",
      decisionReason: "Contrato em vigor.",
      decidedByName: expect.any(String),
    });
  });

  it("eliminar uma conta daqui grava o aviso na mesma transação, uma vez, só com par", async () => {
    const eliminar = (userId: string) =>
      withTenant(getAppDb(), tenant(), (trx) =>
        eraseUserAccount(trx, {
          organizationId: org.id,
          userId,
          actorUserId: admin.id,
          replacementManagerId: null,
          textosNaHora: true,
        }),
      );
    await desligarParComCmpcp();
    const semPar = await createSyntheticUser(org, "sempar@aviso.test", "member");
    await eliminar(semPar.id);
    expect(await linhas("cmcrm")).toEqual([]);

    await ligarParComCmpcp();
    await expect(
      withTenant(getAppDb(), tenant(), async (trx) => {
        await eraseUserAccount(trx, {
          organizationId: org.id,
          userId: comum.id,
          actorUserId: admin.id,
          replacementManagerId: null,
          textosNaHora: true,
        });
        throw new Error("desfaz");
      }),
    ).rejects.toThrow("desfaz");
    expect(await linhas("cmcrm")).toEqual([]);
    await eliminar(comum.id);
    await eliminar(comum.id);
    const saida = await linhas("cmcrm");
    expect(saida).toHaveLength(1);
    expect(saida[0]).toMatchObject({ user_id: comum.id, delivered_at: null });
    expect((await avisos.listar(tenant())).undelivered).toHaveLength(1);
  });
});
