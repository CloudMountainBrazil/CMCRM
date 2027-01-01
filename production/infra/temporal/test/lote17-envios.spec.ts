import { randomBytes, randomUUID } from "node:crypto";
import { readdir, readFile } from "node:fs/promises";
import { createServer, type Server } from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { TestWorkflowEnvironment } from "@temporalio/testing";
import { Worker } from "@temporalio/worker";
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
import {
  atualizarDemandaNoPresales,
  cancelarDemandaNoPresales,
  expurgarNoPresales,
  verificarParDoPresales,
} from "../src/presales/delivery.js";
import { entregarAvisoDeEsquecimento } from "../src/presales/erasures.js";
import { entregarMensagem } from "../src/presales/messages.js";
import {
  reenviarAtualizacoesPresas,
  reenviarCancelamentosPresos,
  reenviarExpurgosPresos,
} from "../src/presales/pendentes.js";
import * as porta from "../src/presales/port-client.js";
import { runRetentionSweep } from "../src/privacy/retention-sweep.js";
import { sincronizarCatalogoDeVerticais } from "../src/presales/vertical-catalog.js";

/** LOTE17 — CMPCP fora por mais tempo que as tentativas: nada se perde. Socket de verdade. */
const here = path.dirname(fileURLToPath(import.meta.url));
config({ path: path.resolve(here, "../../../packages/db/.env.test"), quiet: true });
process.env.INTEGRATIONS_TOKEN_ENCRYPTION_KEY ??= randomBytes(32).toString("base64");
const workflowsPath = fileURLToPath(new URL("../src/workflows.ts", import.meta.url));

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

describe("LOTE17: a regra única", () => {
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
      .filter(([nome, v]) => typeof v === "function" && !/Error$|^respostaTemporaria$/.test(nome))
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

describe("LOTE17: cada envio, CMPCP derrubado e devolvido", () => {
  let env: TestWorkflowEnvironment;
  let org: SyntheticOrg;
  let opportunityId: string;
  let userId: string;
  let conexaoDoLock: Awaited<ReturnType<ReturnType<typeof createPool>["connect"]>>;
  let seq = 0;

  beforeAll(async () => {
    await devolver();
    process.env.PRESALES_BASE_URL = `http://127.0.0.1:${porto}`;
    org = await createSyntheticOrg("lote17");
    userId = (await createSyntheticUser(org, "v@lote17.test", "org_admin")).id;
    const stage = await createSyntheticPipelineStage(org);
    const companyId = await createSyntheticCompany(org, "Empresa 17");
    opportunityId = await createSyntheticOpportunity(org, companyId, stage, "Envio 17");
    env = await TestWorkflowEnvironment.createTimeSkipping();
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
    await env?.teardown();
    await derrubar();
    await deleteSyntheticOrg(org.id);
    await closeTestDbConnections();
  });

  async function demanda() {
    seq += 1;
    return getMigratorDb()
      .insertInto("presales_demands")
      .values({
        organization_id: org.id,
        opportunity_id: opportunityId,
        demand_ref: `L17-${seq}`,
        sequence: seq,
        idempotency_key: `lote17-demanda-${seq}`,
        envelope: JSON.stringify({ sheet: {} }),
        sheet: JSON.stringify({ title: "Prova" }),
        delivery_status: "entregue",
        sent_at: new Date().toISOString(),
        sent_by_user_id: userId,
      } as never)
      .returning("id")
      .executeTakeFirstOrThrow();
  }

  async function executar(tipo: string, id: string, args: unknown) {
    const activities = await import("../src/activities.js");
    const fila = `l17-${randomUUID()}`;
    const worker = await Worker.create({
      connection: env.nativeConnection,
      taskQueue: fila,
      workflowsPath,
      activities,
    });
    await worker.runUntil(
      env.client.workflow
        .execute(tipo, { workflowId: id, taskQueue: fila, args: [args] })
        .catch(() => undefined),
    );
  }

  async function pedido(demandId: string, envio: Record<string, unknown> = {}) {
    const antiga = new Date(Date.now() - 3_600_000).toISOString();
    return (
      await getMigratorDb()
        .insertInto("presales_demand_cancellations")
        .values({
          organization_id: org.id,
          demand_id: demandId,
          opportunity_id: opportunityId,
          requested_by_user_id: userId,
          decided_by_user_id: userId,
          decided_at: antiga,
          justification: "cliente desistiu mesmo",
          status: "aprovado",
          approver_user_id: userId,
          approver_kind: "org_admin",
          ...envio,
        } as never)
        .returning("id")
        .executeTakeFirstOrThrow()
    ).id;
  }
  const cancelamento = (id: string) =>
    getMigratorDb()
      .selectFrom("presales_demand_cancellations")
      .select(["sent_at", "send_error", "outcome"])
      .where("id", "=", id)
      .executeTakeFirstOrThrow();

  it("cancelamento: 5xx na tentativa não marca (M1); só o fim das tentativas marca (A1); volta e sai uma vez", async () => {
    const id = await pedido((await demanda()).id);
    const alvo = { organizationId: org.id, cancellationId: id };
    falha = 503;
    await expect(cancelarDemandaNoPresales(getAppDb(), alvo)).rejects.toThrow(/respondeu 503/);
    expect((await cancelamento(id)).send_error).toBeNull();

    await derrubar();
    await executar("presalesDemandCancelWorkflow", `presales-cancel-${id}`, alvo);
    let c = await cancelamento(id);
    expect(c.sent_at).toBeNull();
    expect(c.send_error).toMatch(/não chegou ao CMPCP.*fora do ar/);

    await devolver();
    recebidos.length = 0;
    // O botão: o mesmo pedido, o mesmo workflowId.
    await executar("presalesDemandCancelWorkflow", `presales-cancel-${id}`, alvo);
    c = await cancelamento(id);
    expect([c.outcome, c.send_error]).toEqual(["cancelled", null]);
    await reenviarCancelamentosPresos(getAppDb());
    expect(de("POST", /\/cancel$/)).toHaveLength(1);
  }, 180_000);

  it("cancelamento preso antes do conserto (sem erro, sem envio): a rotina recupera e é idempotente", async () => {
    const id = await pedido((await demanda()).id);
    await derrubar();
    await reenviarCancelamentosPresos(getAppDb());
    expect((await cancelamento(id)).send_error).toMatch(/não chegou ao CMPCP/);
    await devolver();
    await reenviarCancelamentosPresos(getAppDb());
    await reenviarCancelamentosPresos(getAppDb());
    expect((await cancelamento(id)).sent_at).not.toBeNull();
    expect(de("POST", /\/cancel$/)).toHaveLength(1);
  });

  const fila = (chave: string) =>
    getMigratorDb()
      .selectFrom("presales_update_sends")
      .select(["body", "send_error", "sent_at", "refused"])
      .where("idempotency_key", "=", chave)
      .executeTakeFirstOrThrow();

  async function enfileirar(demandId: string, corpo: unknown, criada?: Date) {
    const idempotencyKey = `lote17-upd-${randomUUID()}`;
    await getMigratorDb()
      .insertInto("presales_update_sends")
      .values({
        organization_id: org.id,
        demand_id: demandId,
        idempotency_key: idempotencyKey,
        body: JSON.stringify(corpo),
        ...(criada ? { created_at: criada } : {}),
      })
      .execute();
    return { organizationId: org.id, demandId, idempotencyKey, corpo };
  }

  it("atualização: queda até o fim fica na fila; o reenvio leva a mesma chave e os mesmos bytes", async () => {
    const a = await enfileirar((await demanda()).id, { note: "mudou", changed_at: "x", zz: 1 });
    falha = 503;
    await executar("presalesDemandUpdateWorkflow", `presales-update-${a.idempotencyKey}`, a);
    const tentadas = de("PATCH", /demands/);
    expect(tentadas).toHaveLength(6);
    let f = await fila(a.idempotencyKey);
    expect(f.send_error).toMatch(/não chegou ao CMPCP.*503/);
    expect([f.sent_at, f.body === null]).toEqual([null, false]);

    falha = null;
    recebidos.length = 0;
    await executar("presalesDemandUpdateWorkflow", `presales-update-${a.idempotencyKey}`, a);
    const [enviada] = de("PATCH", /demands/);
    expect([enviada!.chave, enviada!.corpo]).toEqual([tentadas[0]!.chave, tentadas[0]!.corpo]);
    f = await fila(a.idempotencyKey);
    expect([f.body, f.send_error, f.sent_at === null]).toEqual([null, null, false]);
  }, 180_000);

  it("atualização: a rotina envia o que ficou, e a velha não passa por cima da nova", async () => {
    const d = (await demanda()).id;
    const antes = (min: number) => new Date(Date.now() - min * 60_000);
    const velha = await enfileirar(d, { note: "velha" }, antes(30));
    const nova = await enfileirar(d, { note: "nova" }, antes(20));
    expect((await atualizarDemandaNoPresales(getAppDb(), nova)).desfecho).toBe("aceita");
    expect((await atualizarDemandaNoPresales(getAppDb(), velha)).desfecho).toBe("encerrada");
    expect(de("PATCH", /demands/)).toHaveLength(1);

    const presa = await enfileirar(d, { note: "presa" }, antes(15));
    await derrubar();
    await reenviarAtualizacoesPresas(getAppDb());
    expect((await fila(presa.idempotencyKey)).sent_at).toBeNull();
    await devolver();
    await reenviarAtualizacoesPresas(getAppDb());
    await reenviarAtualizacoesPresas(getAppDb());
    expect(de("PATCH", /demands/)).toHaveLength(2);
  });

  it("atualização recusada (422) não é reenviada sozinha; sem linha, o fim das tentativas a cria", async () => {
    const d = (await demanda()).id;
    const a = await enfileirar(d, { note: "ruim" }, new Date(Date.now() - 3_600_000));
    falha = 422;
    await atualizarDemandaNoPresales(getAppDb(), a);
    falha = null;
    recebidos.length = 0;
    await reenviarAtualizacoesPresas(getAppDb());
    expect(de("PATCH", /demands/)).toHaveLength(0);
    expect((await fila(a.idempotencyKey)).refused).toBe(true);

    const semLinha = { ...a, idempotencyKey: `lote17-upd-${randomUUID()}` };
    await derrubar();
    await executar("presalesDemandUpdateWorkflow", `presales-update-${randomUUID()}`, semLinha);
    expect((await fila(semLinha.idempotencyKey)).send_error).toMatch(/não chegou/);
  }, 180_000);

  it("criar demanda: recusada a conexão até o fim vira 'falhou'; volta e o reenvio cria uma só", async () => {
    const d = (await demanda()).id;
    await getMigratorDb()
      .updateTable("presales_demands")
      .set({ delivery_status: "pendente" })
      .where("id", "=", d)
      .execute();
    const args = { organizationId: org.id, demandId: d, demandDocumentIds: [] };
    const linha = () =>
      getMigratorDb()
        .selectFrom("presales_demands")
        .select(["delivery_status", "delivery_error"])
        .where("id", "=", d)
        .executeTakeFirstOrThrow();
    await derrubar();
    await executar("presalesDemandDeliveryWorkflow", `presales-demand-${d}`, args);
    expect(await linha()).toMatchObject({ delivery_status: "falhou" });
    await devolver();
    await executar("presalesDemandDeliveryWorkflow", `presales-demand-${d}`, args);
    expect(await linha()).toEqual({ delivery_status: "entregue", delivery_error: null });
    expect(de("POST", /\/demands$/)).toHaveLength(1);
  }, 180_000);

  it("mensagem e aviso de leitura: ficam pendentes na queda e saem quando volta", async () => {
    const d = (await demanda()).id;
    const db = getMigratorDb();
    const conversa = randomUUID();
    await db
      .insertInto("opportunity_message_threads")
      .values({ id: conversa, organization_id: org.id, opportunity_id: opportunityId })
      .execute();
    const inserir = async (extra: Record<string, unknown>) => {
      const id = randomUUID();
      await db
        .insertInto("opportunity_messages")
        .values({
          id,
          organization_id: org.id,
          thread_id: conversa,
          opportunity_id: opportunityId,
          demand_id: d,
          sender_side: "comercial",
          sender_display_name: "V",
          body: "oi",
          ...extra,
        } as never)
        .execute();
      return { organizationId: org.id, messageId: id };
    };
    const envio = await inserir({ delivery_status: "pendente" });
    const leitura = await inserir({
      sender_side: "presales",
      remote_message_id: "rem-1",
      read_at: new Date().toISOString(),
    });
    await derrubar();
    await expect(entregarMensagem(getAppDb(), envio)).rejects.toThrow(porta.PortaIndisponivelError);
    await expect(entregarMensagem(getAppDb(), leitura)).rejects.toThrow(
      porta.PortaIndisponivelError,
    );
    await devolver();
    expect(await entregarMensagem(getAppDb(), envio)).toBe("entregue");
    expect(await entregarMensagem(getAppDb(), leitura)).toBe("lida_avisada");
    expect(await entregarMensagem(getAppDb(), envio)).toBe("nada");
    expect(de("POST", /\/messages$/)).toHaveLength(1);
  });

  it("aviso de esquecimento: fica na fila com o motivo e sai quando volta", async () => {
    await getMigratorDb()
      .insertInto("pair_erasure_notices")
      .values({
        organization_id: org.id,
        origin: "cmcrm",
        user_id: "usuario-17",
        erased_at: new Date().toISOString(),
      } as never)
      .execute();
    const alvo = { organizationId: org.id, userId: "usuario-17" };
    falha = 503;
    await expect(entregarAvisoDeEsquecimento(getAppDb(), alvo)).rejects.toThrow(/503/);
    await derrubar();
    await expect(entregarAvisoDeEsquecimento(getAppDb(), alvo)).rejects.toThrow(/fora do ar/);
    await devolver();
    expect(await entregarAvisoDeEsquecimento(getAppDb(), alvo)).toBe("entregue");
    expect(await entregarAvisoDeEsquecimento(getAppDb(), alvo)).toBe("nada");
  });

  it("lista de verticais: a queda não vira 'recusada' e o reenvio entrega", async () => {
    await getMigratorDb()
      .insertInto("vertical_catalog_state")
      .values({ organization_id: org.id, version: 1 } as never)
      .onConflict((oc) => oc.column("organization_id").doUpdateSet({ version: 1 } as never))
      .execute();
    await derrubar();
    await expect(sincronizarCatalogoDeVerticais(getAppDb(), org.id)).rejects.toThrow(
      porta.PortaIndisponivelError,
    );
    await devolver();
    falha = 429;
    await expect(sincronizarCatalogoDeVerticais(getAppDb(), org.id)).rejects.toThrow(/429/);
    falha = null;
    expect(await sincronizarCatalogoDeVerticais(getAppDb(), org.id)).toBe("sincronizado");
  });

  it("expurgo: o alvo fica marcado na queda, a rotina entrega uma vez e limpa", async () => {
    const d = (await demanda()).id;
    const alvo = randomUUID();
    await getMigratorDb()
      .insertInto("presales_demand_documents")
      .values({
        organization_id: org.id,
        demand_id: d,
        document_ref: "doc-1",
        filename: "a.pdf",
        mime_type: "application/pdf",
        size_bytes: 1,
        sha256: "0".repeat(64),
        purge_pending_id: alvo,
      } as never)
      .execute();
    await derrubar();
    await expect(
      expurgarNoPresales(getAppDb(), {
        reason: "retention",
        targets: [{ kind: "document", crm_id: alvo }],
      }),
    ).rejects.toThrow(porta.PortaIndisponivelError);
    await devolver();
    expect(await reenviarExpurgosPresos(getAppDb())).toBe(1);
    expect(await reenviarExpurgosPresos(getAppDb())).toBe(0);
    expect(de("POST", /\/purge$/)).toHaveLength(1);
  });

  it("retenção: o alvo do expurgo é marcado junto com o apagamento do documento", async () => {
    const d = (await demanda()).id;
    const db = getMigratorDb();
    const doc = await db
      .insertInto("documents")
      .values({
        organization_id: org.id,
        opportunity_id: opportunityId,
        company_id: (
          await db
            .selectFrom("opportunities")
            .select("company_id")
            .where("id", "=", opportunityId)
            .executeTakeFirstOrThrow()
        ).company_id,
        file_name: "velho.pdf",
        storage_key: "velho.pdf",
        status: "processado",
        scan_verdict: "clean",
        declared_mime_type: "application/pdf",
        size_bytes: 1,
        checksum_sha256: "0".repeat(64),
        uploaded_by_user_id: userId,
        created_at: new Date(Date.now() - 400 * 86_400_000),
      } as never)
      .returning("id")
      .executeTakeFirstOrThrow();
    await db
      .insertInto("presales_demand_documents")
      .values({
        organization_id: org.id,
        demand_id: d,
        document_id: doc.id,
        document_ref: "doc-velho",
        filename: "velho.pdf",
        mime_type: "application/pdf",
        size_bytes: 1,
        sha256: "0".repeat(64),
      } as never)
      .execute();
    await db
      .insertInto("data_retention_policies")
      .values({ organization_id: org.id, data_type: "documents", retention_days: 365, enabled: true } as never)
      .execute();
    const r = await runRetentionSweep({
      db: getAppDb(),
      storageRoot: "/tmp/lote17-sem-arquivo",
      organizationId: org.id,
    });
    expect(r.errors).toEqual([]);
    expect(r.presalesPurgeTargets).toEqual([doc.id]);
    const linha = await db
      .selectFrom("presales_demand_documents")
      .select(["document_id", "purge_pending_id"])
      .where("demand_id", "=", d)
      .executeTakeFirstOrThrow();
    expect(linha).toEqual({ document_id: null, purge_pending_id: doc.id });
    expect(await reenviarExpurgosPresos(getAppDb())).toBe(1);
  });
});
