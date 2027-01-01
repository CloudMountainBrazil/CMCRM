import { createHash, randomBytes, randomUUID } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ConfigService } from "@nestjs/config";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { aplicarChaveDaLicenca } from "db";
import {
  entregarDemanda,
  subirDocumento,
} from "../../../../infra/temporal/src/presales/delivery.js";
import { DocumentsService } from "../../src/modules/documents/documents.service.js";
import { PresalesService } from "../../src/modules/presales/presales.service.js";
import { MODOS_DE_ORIENTACAO } from "../../src/modules/presales/presales-sheet.js";
import {
  assignProfileBySlug,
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
 * L5 (R2-05, R4-3-008, R2-02). O CMPCP é SUBSTITUÍDO por um servidor local que segue o
 * contrato (um pedido por `Idempotency-Key`); o par real é outro contrato. O Temporal também é
 * substituído: chama as funções reais de entrega no próprio processo.
 */
describe("L5: um pedido por confirmação, e nada sai sem conferir de novo", () => {
  let org: SyntheticOrg;
  let vendedor: SyntheticUser;
  let outro: SyntheticUser;
  let documentos: DocumentsService;
  let envio: PresalesService;
  let storageRoot: string;
  let cmpcp: Server;
  let empresa: string;
  let stage: string;
  const db = () => getMigratorDb();
  const ctx = (u: SyntheticUser) => ({ ...tenantOf(org, u), actorUserId: u.id });

  /** O que o CMPCP substituto recebeu. */
  const pedidos = new Map<string, string>();
  let chamadas = 0;
  const conteudos: string[] = [];
  let perderResposta = false;

  /** O que o "Temporal" faz com cada disparo: entregar, ou cair antes. */
  async function naFila() {
    const itens = await getMigratorDb()
      .selectFrom("presales_update_sends")
      .select(["id", "ref_id as demandId"])
      .where("organization_id", "=", org.id)
      .where("kind", "=", "demanda")
      .where("done_at", "is", null)
      .where("stopped_at", "is", null)
      .orderBy("ordem", "asc")
      .execute();
    return Promise.all(
      itens.map(async (i) => ({
        id: i.id,
        demandId: i.demandId!,
        demandDocumentIds: (
          await getMigratorDb()
            .selectFrom("presales_demand_documents")
            .select("id")
            .where("demand_id", "=", i.demandId!)
            .execute()
        ).map((d) => d.id),
      })),
    );
  }
  const fechar = (id: string, valores: { done_at?: string; stopped_at?: string }) =>
    getMigratorDb()
      .updateTable("presales_update_sends")
      .set(valores)
      .where("id", "=", id)
      .execute();
  async function executarFila() {
    const desfechos: string[] = [];
    for (const item of await naFila()) {
      const r = await entregarDemanda(getAppDb(), {
        organizationId: org.id,
        demandId: item.demandId,
      });
      desfechos.push(r.desfecho);
      if (!r.ok) {
        await fechar(item.id, { stopped_at: new Date().toISOString() });
        continue;
      }
      for (const demandDocumentId of item.demandDocumentIds) {
        await subirDocumento(getAppDb(), { organizationId: org.id, demandDocumentId });
      }
      await fechar(item.id, { done_at: new Date().toISOString() });
    }
    return desfechos;
  }

  const CHAVE = "fleet_pair_TESTE_l5_aaaaaaaaaaaaaaaa";

  beforeAll(async () => {
    process.env.INTEGRATIONS_TOKEN_ENCRYPTION_KEY ??= randomBytes(32).toString("base64");
    cmpcp = createServer((req, res) => {
      const partes: Buffer[] = [];
      req.on("data", (p: Buffer) => partes.push(p));
      req.on("end", () => {
        if (req.method === "PUT") {
          conteudos.push(Buffer.concat(partes).toString());
          res.writeHead(201).end("{}");
          return;
        }
        chamadas += 1;
        const chave = String(req.headers["idempotency-key"]);
        const novo = !pedidos.has(chave);
        if (novo) pedidos.set(chave, Buffer.concat(partes).toString());
        if (perderResposta) {
          perderResposta = false;
          req.socket.destroy();
          return;
        }
        res.writeHead(novo ? 201 : 200, { "content-type": "application/json" });
        res.end(JSON.stringify({ status: "queued" }));
      });
    });
    await new Promise<void>((ok) => cmpcp.listen(0, "127.0.0.1", ok));
    process.env.PRESALES_BASE_URL = `http://127.0.0.1:${(cmpcp.address() as AddressInfo).port}`;

    org = await createSyntheticOrg("l5");
    vendedor = await createSyntheticUser(org, "vendedor@l5.test", "member");
    outro = await createSyntheticUser(org, "outro@l5.test", "member");
    for (const u of [vendedor, outro]) await assignProfileBySlug(org, u.id, "executivo-comercial");
    stage = await createSyntheticPipelineStage(org);
    empresa = await createSyntheticCompany(org, "Empresa L5");
    await db()
      .updateTable("companies")
      .set({ owner_user_id: vendedor.id })
      .where("id", "=", empresa)
      .execute();
    storageRoot = mkdtempSync(join(tmpdir(), "cmcrm-l5-"));
    process.env.FILESYSTEM_STORAGE_ROOT = storageRoot;
    documentos = new DocumentsService(
      getAppDb(),
      { findById: async () => ({}) } as never,
      { findById: async () => ({}) } as never,
      { startProcessing: async () => undefined } as never,
      {} as never,
    );
    envio = new PresalesService(
      getAppDb(),
      {} as never,
      { emit: () => true } as never,
      new ConfigService({}),
      {} as never,
    );
    Object.assign(envio, {
      status: async () => ({ integrado: true, motivo: null }),
      resolverPairId: async () => "par-l5",
    });
  });

  beforeEach(async () => {
    await aplicarChaveDaLicenca(getAppDb(), { pair_key: CHAVE });
    pedidos.clear();
    conteudos.length = 0;
    chamadas = 0;
  });

  afterAll(async () => {
    await aplicarChaveDaLicenca(getAppDb(), {});
    cmpcp.close();
    await deleteSyntheticOrg(org.id);
    await closeTestDbConnections();
    rmSync(storageRoot, { recursive: true, force: true });
  });

  /** Oportunidade do vendedor com um anexo já liberado pelo antivírus. */
  async function cenario() {
    const oportunidade = await createSyntheticOpportunity(org, empresa, stage, randomUUID());
    const vertical = await db()
      .insertInto("verticals")
      .values({ organization_id: org.id, name: oportunidade, name_key: oportunidade })
      .returning("id")
      .executeTakeFirstOrThrow();
    await db()
      .updateTable("opportunities")
      .set({ owner_user_id: vendedor.id, vertical_id: vertical.id })
      .where("id", "=", oportunidade)
      .execute();
    const texto = `edital ${oportunidade}`;
    const doc = await documentos.upload(ctx(vendedor), vendedor.email, {
      fileName: "edital.txt",
      declaredMimeType: "text/plain",
      data: Buffer.from(texto),
      opportunityId: oportunidade,
    });
    await marcar(doc.id, { status: "processado", scan_verdict: "clean" });
    const sha = createHash("sha256").update(texto).digest("hex");
    return { oportunidade, doc: doc.id, sha, texto };
  }
  const marcar = (id: string, set: Record<string, unknown>) =>
    db().updateTable("documents").set(set).where("id", "=", id).execute();

  type Cenario = Awaited<ReturnType<typeof cenario>>;
  const pedido = (c: Cenario, extra: Record<string, unknown> = {}) => ({
    sheet: {
      title: "Projeto",
      vertical: "",
      description: "Escopo",
      deadline: "2030-01-01",
      proposal_validity_date: "2030-02-01",
      ai_orientation_mode: MODOS_DE_ORIENTACAO[0],
    } as never,
    documentIds: [c.doc],
    documentHashes: { [c.doc]: c.sha },
    clientRequestId: randomUUID(),
    baseSequence: 0,
    ...extra,
  });
  const enviar = (c: Cenario, corpo: ReturnType<typeof pedido>, quem = vendedor) =>
    envio.criarDemanda(ctx(quem), quem.email, c.oportunidade, corpo);
  const demandas = (c: Cenario) =>
    db()
      .selectFrom("presales_demands")
      .select(["id", "delivery_status", "delivery_error"])
      .where("opportunity_id", "=", c.oportunidade)
      .execute();

  beforeEach(async () => {
    await getMigratorDb()
      .updateTable("presales_update_sends")
      .set({ done_at: new Date().toISOString() })
      .where("organization_id", "=", org.id)
      .where("done_at", "is", null)
      .execute();
  });

  it("dois cliques: a mesma confirmação devolve a mesma demanda e o CMPCP recebe um pedido", async () => {
    const c = await cenario();
    const corpo = pedido(c);
    const [a, b] = await Promise.all([enviar(c, corpo), enviar(c, corpo)]);
    expect(a.id).toBe(b.id);
    await executarFila();
    expect(await demandas(c)).toHaveLength(1);
    expect(pedidos.size).toBe(1);
    // A mesma chave com outro conteúdo é recusada.
    await expect(enviar(c, { ...corpo, objective: "outro" })).rejects.toThrow("outros dados");
  });

  it("duas abas: mesmo conteúdo devolve a mesma; conteúdo diferente é recusado", async () => {
    const c = await cenario();
    const [a, b] = await Promise.all([enviar(c, pedido(c)), enviar(c, pedido(c))]);
    expect(a.id).toBe(b.id);
    await expect(enviar(c, pedido(c, { objective: "segunda aba" }))).rejects.toThrow(
      "houve outro envio",
    );
    await executarFila();
    expect(await demandas(c)).toHaveLength(1);
    expect(pedidos.size).toBe(1);

    const d = await cenario();
    const r = await Promise.allSettled([
      enviar(d, pedido(d, { objective: "um" })),
      enviar(d, pedido(d, { objective: "dois" })),
    ]);
    expect(r.map((x) => x.status).sort()).toEqual(["fulfilled", "rejected"]);
    expect(await demandas(d)).toHaveLength(1);

    // Envio novo, com prévia aberta depois do anterior, é outro pedido.
    const novo = await enviar(c, pedido(c, { baseSequence: 1 }));
    expect(novo.sequence).toBe(2);
  });

  it("sem disparo nenhum, o pedido já está na fila; repetir não cria outro", async () => {
    const c = await cenario();
    const corpo = pedido(c);
    const a = await enviar(c, corpo);
    const b = await enviar(c, corpo);
    expect(b.id).toBe(a.id);
    expect(await executarFila()).toEqual(["criada"]);
    expect(pedidos.size).toBe(1);
  });

  it("queda depois de o CMPCP gravar: a nova tentativa não abre segundo pedido", async () => {
    const c = await cenario();
    await enviar(c, pedido(c));
    perderResposta = true;
    await expect(executarFila()).rejects.toThrow("não foi possível falar com o CMPCP");
    expect(await executarFila()).toEqual(["ja_existia"]);
    expect(chamadas).toBe(2);
    expect(pedidos.size).toBe(1);
    expect((await demandas(c))[0]!.delivery_status).toBe("entregue");
    expect(conteudos).toEqual([c.texto]);
  });

  it("anexo trocado, ou sem antivírus, depois da confirmação não sai", async () => {
    for (const mudanca of [
      { checksum_sha256: "f".repeat(64) },
      { scan_verdict: "infected" },
      { status: "pendente", scan_verdict: null },
      { archived_at: new Date().toISOString() },
    ]) {
      const c = await cenario();
      const a = await enviar(c, pedido(c));
      await marcar(c.doc, mudanca);
      expect(await executarFila()).toEqual(["recusada"]);
      // Reenviar, mesmo confirmando, confere de novo.
      await envio.reenviar(ctx(vendedor), a.id, true);
      expect(await executarFila()).toEqual(["recusada"]);
    }
    expect(chamadas).toBe(0);
    expect(conteudos).toEqual([]);
  });

  it("arquivo trocado entre a demanda entregue e o upload fica de fora, até nova confirmação", async () => {
    const c = await cenario();
    await enviar(c, pedido(c));
    const item = (await naFila())[0]!;
    await entregarDemanda(getAppDb(), { organizationId: org.id, demandId: item.demandId });
    await marcar(c.doc, { checksum_sha256: "e".repeat(64) });
    const r = await subirDocumento(getAppDb(), {
      organizationId: org.id,
      demandDocumentId: item.demandDocumentIds[0]!,
    });
    expect(r.desfecho).toBe("falhou");
    expect(conteudos).toEqual([]);
    // Envio novo com o hash antigo é recusado: precisa conferir outra vez.
    await expect(enviar(c, pedido(c, { baseSequence: 1 }))).rejects.toThrow("alterado");
  });

  it("antivírus pendente: não é enviável", async () => {
    const c = await cenario();
    await marcar(c.doc, { status: "pendente", scan_verdict: null });
    await expect(enviar(c, pedido(c))).rejects.toThrow("antivírus");
    expect(await demandas(c)).toHaveLength(0);
  });

  it("chave do par trocada: só sai depois de o reenvio ser confirmado, e a trilha diz quem", async () => {
    const c = await cenario();
    const a = await enviar(c, pedido(c));
    await aplicarChaveDaLicenca(getAppDb(), { pair_key: `${CHAVE}_nova` });
    expect(await executarFila()).toEqual(["recusada"]);
    expect((await demandas(c))[0]!.delivery_error).toContain("chave do par");
    expect(chamadas).toBe(0);
    await expect(envio.reenviar(ctx(vendedor), a.id)).rejects.toThrow("confirme o reenvio");
    expect(await naFila()).toEqual([]);
    await envio.reenviar(ctx(vendedor), a.id, true);
    expect(await executarFila()).toEqual(["criada"]);
    const trilha = await db()
      .selectFrom("audit_log")
      .select("actor_user_id")
      .where("entity_id", "=", a.id)
      .execute();
    expect(trilha.map((t) => t.actor_user_id)).toContain(vendedor.id);
  });

  it("par diferente do da demanda: o reenvio é recusado", async () => {
    const c = await cenario();
    const a = await enviar(c, pedido(c));
    await db()
      .updateTable("presales_demands")
      .set({ pair_id: "par-antigo" })
      .where("id", "=", a.id)
      .execute();
    await expect(envio.reenviar(ctx(vendedor), a.id, true)).rejects.toThrow("outro par");
  });

  it("sem acesso à carteira não envia, nem repete a confirmação de outra pessoa", async () => {
    const c = await cenario();
    await expect(enviar(c, pedido(c), outro)).rejects.toThrow("não encontrada");
    const corpo = pedido(c);
    await enviar(c, corpo);
    await expect(enviar(c, corpo, outro)).rejects.toThrow("não encontrada");
    expect(await demandas(c)).toHaveLength(1);
  });

  it("sem a confirmação no pedido, nada é criado", async () => {
    const c = await cenario();
    await expect(enviar(c, pedido(c, { clientRequestId: undefined }))).rejects.toThrow(
      "sem a confirmação",
    );
    await expect(enviar(c, pedido(c, { baseSequence: undefined }))).rejects.toThrow(
      "sem a confirmação",
    );
    expect(await demandas(c)).toHaveLength(0);
  });
});
