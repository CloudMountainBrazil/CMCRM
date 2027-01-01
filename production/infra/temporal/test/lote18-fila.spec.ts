import { randomBytes, randomUUID } from "node:crypto";
import { readdir, readFile } from "node:fs/promises";
import { createServer, type Server } from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { aplicarChaveDaLicenca, createPool } from "db";
import { config } from "dotenv";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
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
  type SyntheticOrg,
} from "../../../apps/api/test/helpers/test-db.js";
import { verificarParDoPresales } from "../src/presales/delivery.js";
import { entregarPendentes } from "../src/presales/entregador.js";
import * as porta from "../src/presales/port-client.js";

/** LOTE18 — a fila única de saída ao CMPCP. Socket de verdade. */
const here = path.dirname(fileURLToPath(import.meta.url));
config({ path: path.resolve(here, "../../../packages/db/.env.test"), quiet: true });
process.env.INTEGRATIONS_TOKEN_ENCRYPTION_KEY ??= randomBytes(32).toString("base64");

let servidor: Server;
let porto = 0;
/** `null`: responde certo. Número: responde esse status a tudo. */
let falha: number | null = null;
const recebidos: { metodo: string; url: string; chave: string | undefined; corpo: string }[] = [];
const de = (metodo: string, fim: RegExp) =>
  recebidos.filter((r) => r.metodo === metodo && fim.test(r.url));

function novoServidor(): Server {
  return createServer((req, res) => {
    const partes: Buffer[] = [];
    req.on("data", (p: Buffer) => partes.push(p));
    req.on("end", () => {
      const url = req.url ?? "";
      const corpo = Buffer.concat(partes).toString("utf8");
      const json = (status: number, c: unknown) => {
        res.writeHead(status, { "content-type": "application/json", connection: "close" });
        res.end(JSON.stringify(c));
      };
      recebidos.push({
        metodo: req.method ?? "",
        url,
        chave: req.headers["idempotency-key"] as string | undefined,
        corpo,
      });
      if (falha !== null) return json(falha, { error: "indisponivel" });
      if (url.endsWith("/pair/verify")) {
        return json(200, {
          installation_id: "i",
          customer_id: "c",
          environment: "development",
          product: "presales",
          queue_enabled: true,
          demand_messages_version: 1,
          erasure_notice_version: 1,
        });
      }
      if (url.endsWith("/cancel")) return json(200, { outcome: "cancelled" });
      if (url.endsWith("/purge")) return json(200, { purged: [] });
      if (url.endsWith("/vertical-catalog")) return json(200, { applied: true });
      if (url.endsWith("/erasures")) {
        return json(201, { user_id: JSON.parse(corpo).user_id, receipt_id: "r" });
      }
      if (url.endsWith("/read")) return json(200, {});
      if (url.endsWith("/messages")) {
        return json(201, { message_id: JSON.parse(corpo).message_id, receipt_id: "r" });
      }
      if (req.method === "PATCH") return json(202, { pending_updates: 1 });
      return json(200, { demand_ref: "x", status: "queued" });
    });
  });
}
async function devolver() {
  falha = null;
  if (servidor?.listening) return;
  servidor = novoServidor();
  await new Promise<void>((ok) => servidor.listen(porto, "127.0.0.1", ok));
  porto = (servidor.address() as { port: number }).port;
}
/** Porta fechada: conexão recusada. */
async function derrubar() {
  servidor.closeAllConnections();
  await new Promise((ok) => servidor.close(ok));
}

describe("LOTE18: um só caminho de saída", () => {
  const chave = "k".repeat(40);
  /** Todo envio do `port-client`. Função nova sem linha aqui reprova o teste. */
  const chamadas: Record<string, () => Promise<{ status: number }>> = {
    verificarPar: () => porta.verificarPar(chave),
    criarDemanda: () => porta.criarDemanda(chave, "chave-de-prova", "{}"),
    lerDemanda: () => porta.lerDemanda(chave, "D"),
    atualizarDemanda: () => porta.atualizarDemanda(chave, "D", "chave-de-prova", {}),
    cancelarDemanda: () =>
      porta.cancelarDemanda(chave, "D", {
        justification: "x".repeat(12),
        approved_by: { crm_user_id: "u", name: "n" },
      }),
    expurgar: () => porta.expurgar(chave, { reason: "retention", targets: [] }),
    subirConteudo: () => porta.subirConteudo(chave, "D", "doc", Buffer.from("a")),
    enviarMensagem: () => porta.enviarMensagem(chave, "D", randomUUID(), { message_id: "m" }),
    enviarEsquecimento: () => porta.enviarEsquecimento(chave, "erasure:u", { user_id: "u" }),
    enviarLeitura: () => porta.enviarLeitura(chave, "D", "m", {}),
    enviarCatalogoDeVerticais: () => porta.enviarCatalogoDeVerticais(chave, {}),
  };

  beforeAll(async () => {
    await devolver();
    process.env.PRESALES_BASE_URL = `http://127.0.0.1:${porto}`;
  });
  afterAll(derrubar);

  it("não existe envio fora desta lista nem fora do port-client", async () => {
    const funcoes = Object.entries(porta)
      .filter(
        ([nome, v]) =>
          typeof v === "function" &&
          !/Error$|Definitiva$|^Aguardar$|^respostaTemporaria$|^motivoDaRecusa$/.test(nome),
      )
      .map(([nome]) => nome);
    expect(funcoes.sort()).toEqual(Object.keys(chamadas).sort());
    const raiz = path.resolve(here, "../../..");
    const usam: string[] = [];
    for (const src of ["infra/temporal/src", "apps/api/src"]) {
      for (const f of await readdir(path.join(raiz, src), { recursive: true })) {
        if (!f.endsWith(".ts") || /\.(spec|test)\.ts$/.test(f)) continue;
        const texto = await readFile(path.join(raiz, src, f), "utf8");
        if (/presalesBaseUrl|external\/crm\/v1/.test(texto)) usam.push(`${src}/${f}`);
      }
    }
    // `vertical-catalog` só pergunta se há endereço; quem fala é o port-client.
    expect(usam.sort()).toEqual([
      "infra/temporal/src/presales/port-client.ts",
      "infra/temporal/src/presales/vertical-catalog.ts",
    ]);
  });

  it.each(Object.keys(chamadas))(
    "%s: recusada, 5xx, 429 e 408 são temporários; 422 volta como resposta",
    async (nome) => {
      await derrubar();
      await expect(chamadas[nome]!()).rejects.toThrow(porta.PortaIndisponivelError);
      await devolver();
      for (const status of [500, 503, 429, 408]) {
        falha = status;
        await expect(chamadas[nome]!()).rejects.toMatchObject({ status });
      }
      falha = 422;
      await expect(chamadas[nome]!()).resolves.toMatchObject({ status: 422 });
      falha = null;
    },
  );
});

describe("LOTE18: a fila", () => {
  let org: SyntheticOrg;
  let opportunityId: string;
  let userId: string;
  let conexaoDoLock: Awaited<ReturnType<ReturnType<typeof createPool>["connect"]>>;
  let seq = 0;

  beforeAll(async () => {
    await devolver();
    process.env.PRESALES_BASE_URL = `http://127.0.0.1:${porto}`;
    org = await createSyntheticOrg("lote18");
    userId = (await createSyntheticUser(org, "v@lote18.test", "org_admin")).id;
    const stage = await createSyntheticPipelineStage(org);
    const companyId = await createSyntheticCompany(org, "Empresa 18");
    opportunityId = await createSyntheticOpportunity(org, companyId, stage, "Envio 18");
    conexaoDoLock = await createPool(process.env.MIGRATOR_DATABASE_URL!, 1).connect();
    await conexaoDoLock.query("select pg_advisory_lock($1)", [7144001]);
    await aplicarChaveDaLicenca(getAppDb(), {
      pair_key: "fleet_pair_TESTE_dddddddddddddddddddddddddddddddddddddddd",
      environment: "development",
    });
    expect((await verificarParDoPresales(getAppDb())).ok).toBe(true);
  }, 300_000);

  beforeEach(async () => {
    await devolver();
    recebidos.length = 0;
  });

  afterAll(async () => {
    await getAppDb().deleteFrom("platform_presales_pair").where("id", "=", "singleton").execute();
    await conexaoDoLock.query("select pg_advisory_unlock($1)", [7144001]);
    conexaoDoLock.release();
    await derrubar();
    await deleteSyntheticOrg(org.id);
    await closeTestDbConnections();
  });

  async function demanda(status = "entregue") {
    seq += 1;
    const { id } = await getMigratorDb()
      .insertInto("presales_demands")
      .values({
        organization_id: org.id,
        opportunity_id: opportunityId,
        demand_ref: `L18-${seq}`,
        sequence: seq,
        idempotency_key: `lote18-demanda-${seq}`,
        envelope: JSON.stringify({ sheet: {} }),
        sheet: JSON.stringify({ title: "Prova" }),
        delivery_status: status,
        sent_at: new Date().toISOString(),
        sent_by_user_id: userId,
      } as never)
      .returning("id")
      .executeTakeFirstOrThrow();
    return id;
  }
  const atualizacao = (demandId: string, note: string) =>
    getMigratorDb()
      .insertInto("presales_update_sends")
      .values({
        organization_id: org.id,
        demand_id: demandId,
        grupo: `demanda:${demandId}`,
        idempotency_key: `lote18-${randomUUID()}`,
        body: JSON.stringify({ note }),
      })
      .execute();
  const itens = (demandId: string) =>
    getMigratorDb()
      .selectFrom("presales_update_sends")
      .selectAll()
      .where("demand_id", "=", demandId)
      .orderBy("ordem", "asc")
      .execute();
  const agora = async () => {
    await getMigratorDb()
      .updateTable("presales_update_sends")
      .set({ next_attempt_at: new Date().toISOString() })
      .where("organization_id", "=", org.id)
      .where("done_at", "is", null)
      .execute();
    await entregarPendentes(getAppDb());
  };
  const enviados = (fim: RegExp, metodo = "POST") => de(metodo, fim).length;

  it("atualização: a velha é superada antes de sair; a nova vai uma vez", async () => {
    const d = await demanda();
    await derrubar();
    await atualizacao(d, "velha");
    await atualizacao(d, "nova");
    await agora();
    await devolver();
    await agora();
    await agora();
    expect(de("PATCH", /demands/).map((r) => JSON.parse(r.corpo).note)).toEqual(["nova"]);
    expect((await itens(d)).map((i) => i.outcome)).toEqual(["superado", "enviado"]);
  });

  it("queda: espera crescente com a mesma chave e o mesmo corpo, sem teto", async () => {
    const d = await demanda();
    await atualizacao(d, "mesma");
    falha = 503;
    for (let i = 0; i < 12; i++) await agora();
    const [item] = await itens(d);
    expect(item).toMatchObject({ attempts: 12, stopped_at: null, done_at: null });
    expect(item!.send_error).toBe("O CMPCP respondeu com erro 503.");
    expect(item!.next_attempt_at.getTime()).toBeGreaterThan(Date.now() + 14 * 60_000);
    falha = null;
    await agora();
    const tentadas = de("PATCH", /demands/);
    expect(new Set(tentadas.map((r) => `${r.chave}|${r.corpo}`)).size).toBe(1);
    expect((await itens(d))[0]!.outcome).toBe("enviado");
  });

  it("recusa definitiva para, guarda o motivo e não segura o que vem depois", async () => {
    const d = await demanda();
    await atualizacao(d, "ruim");
    falha = 422;
    await agora();
    falha = null;
    recebidos.length = 0;
    await agora();
    expect(enviados(/demands/, "PATCH")).toBe(0);
    const [parado] = await itens(d);
    expect(parado!.stopped_at).not.toBeNull();
    expect(parado!.send_error).toBe("O CMPCP recusou o conteúdo enviado (código 422).");
  });

  it("a recusada é aposentada quando a mais nova chega: o velho nunca passa por cima", async () => {
    const d = await demanda();
    await atualizacao(d, "recusada");
    falha = 422;
    await agora();
    falha = null;
    recebidos.length = 0;
    await atualizacao(d, "mais nova");
    await agora();
    expect(de("PATCH", /demands/).map((r) => JSON.parse(r.corpo).note)).toEqual(["mais nova"]);
    expect((await itens(d)).map((i) => [i.outcome, i.done_at !== null])).toEqual([
      ["superado", true],
      ["enviado", true],
    ]);
  });

  it("a demanda que não chegou segura a própria fila, e só a dela", async () => {
    const presa = await demanda("pendente");
    const livre = await demanda();
    await atualizacao(presa, "depois da demanda");
    await atualizacao(livre, "de outra");
    falha = 422;
    await getMigratorDb()
      .updateTable("presales_update_sends")
      .set({ next_attempt_at: new Date(Date.now() + 3_600_000).toISOString() })
      .where("demand_id", "=", livre)
      .execute();
    await entregarPendentes(getAppDb());
    falha = null;
    recebidos.length = 0;
    await agora();
    expect(de("PATCH", /demands/).map((r) => JSON.parse(r.corpo).note)).toEqual(["de outra"]);
    expect((await itens(presa)).map((i) => i.done_at)).toEqual([null, null]);
  });

  it("dois entregadores ao mesmo tempo: cada item sai uma vez", async () => {
    const ds = [await demanda("pendente"), await demanda("pendente"), await demanda("pendente")];
    await Promise.all([entregarPendentes(getAppDb()), entregarPendentes(getAppDb())]);
    expect(enviados(/\/demands$/)).toBe(ds.length);
  });

  it("aviso de leitura com 401 não é dado como enviado (REV17 B1)", async () => {
    const d = await demanda();
    const db = getMigratorDb();
    const conversa = randomUUID();
    await db
      .insertInto("opportunity_message_threads")
      .values({ id: conversa, organization_id: org.id, opportunity_id: opportunityId })
      .execute();
    const id = randomUUID();
    await db
      .insertInto("opportunity_messages")
      .values({
        id,
        organization_id: org.id,
        thread_id: conversa,
        opportunity_id: opportunityId,
        demand_id: d,
        sender_side: "presales",
        sender_display_name: "P",
        body: "oi",
        remote_message_id: "rem-18",
        read_at: new Date().toISOString(),
      } as never)
      .execute();
    falha = 401;
    await agora();
    falha = null;
    const linha = await db
      .selectFrom("opportunity_messages")
      .select("read_reported_at")
      .where("id", "=", id)
      .executeTakeFirstOrThrow();
    expect(linha.read_reported_at).toBeNull();
    expect((await itens(d))[0]!.send_error).toMatch(/recusou a ligação/);
  });

  it("expurgo recusado para e aparece; aceito limpa a marca (REV17 M5)", async () => {
    const d = await demanda();
    const db = getMigratorDb();
    const alvo = randomUUID();
    const { id } = await db
      .insertInto("presales_demand_documents")
      .values({
        organization_id: org.id,
        demand_id: d,
        document_ref: "doc-x",
        filename: "x.pdf",
        mime_type: "application/pdf",
        size_bytes: 1,
        sha256: "0".repeat(64),
        upload_status: "enviado",
      } as never)
      .returning("id")
      .executeTakeFirstOrThrow();
    await db
      .updateTable("presales_demand_documents")
      .set({ purge_pending_id: alvo })
      .where("id", "=", id)
      .execute();
    const marca = () =>
      db
        .selectFrom("presales_demand_documents")
        .select("purge_pending_id")
        .where("id", "=", id)
        .executeTakeFirstOrThrow();
    falha = 403;
    await agora();
    const [parado] = await itens(d);
    expect(parado).toMatchObject({ kind: "expurgo" });
    expect(parado!.stopped_at).not.toBeNull();
    expect((await marca()).purge_pending_id).toBe(alvo);
    falha = null;
    await db
      .updateTable("presales_update_sends")
      .set({ stopped_at: null })
      .where("id", "=", parado!.id)
      .execute();
    await agora();
    expect((await marca()).purge_pending_id).toBeNull();
  });
});
