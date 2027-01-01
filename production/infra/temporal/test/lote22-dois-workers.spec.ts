import { spawn, type ChildProcess } from "node:child_process";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { createServer, type Server } from "node:http";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { aplicarChaveDaLicenca, createPool, withTenant } from "db";
import { config } from "dotenv";
import { sql } from "kysely";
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
import { conferirListasDeVerticais } from "../src/presales/entregador.js";
import { reabrirEnvios } from "../../../apps/api/src/modules/presales/envios.js";

/**
 * LOTE22: dois processos worker de verdade sobre o mesmo banco, o clique durante a tentativa e o
 * aviso da organização.
 */
const here = path.dirname(fileURLToPath(import.meta.url));
config({ path: path.resolve(here, "../../../packages/db/.env.test"), quiet: true });
process.env.INTEGRATIONS_TOKEN_ENCRYPTION_KEY ??= randomBytes(32).toString("base64");

/** Duração da prova da trilha; `LOTE22_SEGUNDOS=600` faz a de 10 minutos. */
const SEGUNDOS = Number(process.env.LOTE22_SEGUNDOS ?? 45);

type Pedido = { url: string; metodo: string; em: number; mensagem?: string };
type Resposta = { status: number; corpo?: Record<string, unknown> };
const pedidos: Pedido[] = [];
/** O que o CMPCP substituto (e a leitura de disco) faz no enésimo pedido do cenário. */
type Roteiro = (p: Pedido, n: number) => Promise<Resposta>;
const tudoCerto: Roteiro = async (p, n) => (n > 0 ? ok(p) : { status: 500 });
let roteiro = tudoCerto;

function ok(p: Pedido): Resposta {
  if (p.url.endsWith("/content")) return { status: 201 };
  if (p.url.endsWith("/messages")) {
    return { status: 201, corpo: { message_id: p.mensagem, receipt_id: "r" } };
  }
  if (p.metodo === "PATCH") return { status: 202 };
  return { status: 201, corpo: { demand_ref: "x", status: "queued" } };
}

let servidor: Server;
const workers: ChildProcess[] = [];
const espera = (ms: number) => new Promise((r) => setTimeout(r, ms));
async function ate(cond: () => Promise<boolean> | boolean, ms = 25_000) {
  const fim = Date.now() + ms;
  while (!(await cond())) {
    if (Date.now() > fim) throw new Error("não aconteceu a tempo");
    await espera(100);
  }
}

describe("LOTE22: a fila com dois workers", () => {
  let org: SyntheticOrg;
  let opportunityId: string;
  let companyId: string;
  let userId: string;
  let raiz: string;
  let conexaoDoLock: Awaited<ReturnType<ReturnType<typeof createPool>["connect"]>>;
  let seq = 0;
  const db = () => getMigratorDb();

  function subir(nome: string) {
    const url = new URL(process.env.APP_DATABASE_URL!);
    url.searchParams.set("application_name", nome);
    const filho = spawn(
      process.execPath,
      ["--import", "tsx", path.join(here, "helpers/lote22-worker.ts")],
      {
        cwd: path.resolve(here, ".."),
        env: { ...process.env, APP_DATABASE_URL: url.toString() },
        stdio: "ignore",
      },
    );
    workers.push(filho);
  }
  const parar = async () => {
    await Promise.all(
      workers.splice(0).map(
        (f) =>
          new Promise((r) => {
            f.once("exit", r);
            f.kill("SIGKILL");
          }),
      ),
    );
  };
  const doisWorkers = async () => {
    await parar();
    subir("lote22-a");
    subir("lote22-b");
  };

  beforeAll(async () => {
    servidor = createServer((req, res) => {
      let corpo = "";
      req.on("data", (d) => (corpo += d));
      req.on("end", () => {
        void (async () => {
          const url = req.url ?? "";
          let r: Resposta;
          if (url.endsWith("/pair/verify")) {
            r = {
              status: 200,
              corpo: {
                installation_id: "i",
                customer_id: "c",
                environment: "development",
                product: "presales",
                queue_enabled: true,
                demand_messages_version: 1,
              },
            };
          } else {
            const p: Pedido = { url, metodo: req.method!, em: Date.now() };
            if (url.endsWith("/messages")) p.mensagem = JSON.parse(corpo).message_id;
            pedidos.push(p);
            r = await roteiro(p, pedidos.length);
          }
          res.writeHead(r.status, { "content-type": "application/json", connection: "close" });
          res.end(JSON.stringify(r.corpo ?? {}));
        })();
      });
    });
    await new Promise<void>((pronto) => servidor.listen(0, "127.0.0.1", pronto));
    process.env.PRESALES_BASE_URL = `http://127.0.0.1:${(servidor.address() as { port: number }).port}`;
    raiz = await mkdtemp(path.join(tmpdir(), "lote22-"));
    process.env.FILESYSTEM_STORAGE_ROOT = raiz;
    org = await createSyntheticOrg("lote22");
    userId = (await createSyntheticUser(org, `v@${org.slug}.test`, "org_admin")).id;
    const stage = await createSyntheticPipelineStage(org);
    companyId = await createSyntheticCompany(org, "Empresa 22");
    opportunityId = await createSyntheticOpportunity(org, companyId, stage, "Envio 22");
    await mkdir(path.join(raiz, org.id), { recursive: true });
    conexaoDoLock = await createPool(process.env.MIGRATOR_DATABASE_URL!, 1).connect();
    await conexaoDoLock.query("select pg_advisory_lock($1)", [7144001]);
    await aplicarChaveDaLicenca(getAppDb(), {
      pair_key: "fleet_pair_TESTE_dddddddddddddddddddddddddddddddddddddddd",
      environment: "development",
    });
    expect((await verificarParDoPresales(getAppDb())).ok).toBe(true);
  }, 300_000);
  afterAll(async () => {
    await parar();
    await getAppDb().deleteFrom("platform_presales_pair").where("id", "=", "singleton").execute();
    await conexaoDoLock.query("select pg_advisory_unlock($1)", [7144001]);
    conexaoDoLock.release();
    servidor.closeAllConnections();
    await new Promise((fim) => servidor.close(fim));
    await deleteSyntheticOrg(org.id);
    await rm(raiz, { recursive: true, force: true });
    await closeTestDbConnections();
  });
  beforeEach(async () => {
    await parar();
    roteiro = tudoCerto;
    await sql`drop function if exists lote22_a() cascade`.execute(db());
    await db().deleteFrom("presales_update_sends").where("organization_id", "=", org.id).execute();
    await db().deleteFrom("presales_envio_falhas").where("organization_id", "=", org.id).execute();
    pedidos.length = 0;
  });

  async function demanda(delivery: "entregue" | "pendente" = "entregue") {
    seq += 1;
    const { id } = await db()
      .insertInto("presales_demands")
      .values({
        organization_id: org.id,
        opportunity_id: opportunityId,
        demand_ref: `L22-${seq}`,
        sequence: seq,
        idempotency_key: `lote22-demanda-${seq}`,
        envelope: JSON.stringify({ sheet: {} }),
        sheet: JSON.stringify({ title: "Prova" }),
        delivery_status: delivery,
        sent_at: new Date().toISOString(),
        sent_by_user_id: userId,
      } as never)
      .returning("id")
      .executeTakeFirstOrThrow();
    return id;
  }
  async function anexo(demandId: string, chave: string) {
    const conteudo = Buffer.from(`conteudo ${chave}`);
    const sha = createHash("sha256").update(conteudo).digest("hex");
    await writeFile(path.join(raiz, org.id, chave), conteudo);
    const doc = await db()
      .insertInto("documents")
      .values({
        organization_id: org.id,
        company_id: companyId,
        opportunity_id: opportunityId,
        file_name: `${chave}.pdf`,
        storage_key: chave,
        status: "processado",
        scan_verdict: "clean",
        declared_mime_type: "application/pdf",
        size_bytes: conteudo.length,
        checksum_sha256: sha,
        uploaded_by_user_id: userId,
      } as never)
      .returning("id")
      .executeTakeFirstOrThrow();
    await db()
      .insertInto("presales_demand_documents")
      .values({
        organization_id: org.id,
        demand_id: demandId,
        document_id: doc.id,
        document_ref: `ref-${chave}`,
        filename: `${chave}.pdf`,
        mime_type: "application/pdf",
        size_bytes: conteudo.length,
        sha256: sha,
        upload_status: "pendente",
      } as never)
      .execute();
  }
  const atualizacao = (demandId: string, attempts = 0) =>
    db()
      .insertInto("presales_update_sends")
      .values({
        organization_id: org.id,
        demand_id: demandId,
        grupo: `demanda:${demandId}`,
        idempotency_key: `lote22-${randomUUID()}`,
        body: JSON.stringify({ note: "n" }),
        attempts,
      })
      .execute();
  const itens = (demandId: string) =>
    db()
      .selectFrom("presales_update_sends")
      .selectAll()
      .where("demand_id", "=", demandId)
      .orderBy("ordem", "asc")
      .execute();
  const estado = async (demandId: string) => (await itens(demandId))[0]!;
  const contagem = (demandId: string, falhas: number, attempts = falhas) =>
    db()
      .updateTable("presales_update_sends")
      .set({ falhas_de_leitura: falhas, attempts })
      .where("demand_id", "=", demandId)
      .execute();
  const clicar = (filtro: { demandId: string } | { id: string }) =>
    withTenant(getAppDb(), { organizationId: org.id }, (trx) => reabrirEnvios(trx, filtro));

  /** Clique no 1º pedido, que termina como `primeiro`; o retrato é tirado no 2º, já em voo. */
  function cliqueEmVoo(d: string, clique: () => Promise<unknown>, primeiro: Resposta) {
    const visto: { item?: Awaited<ReturnType<typeof estado>> } = {};
    roteiro = async (p, n) => {
      if (n === 1) {
        await clique();
        return primeiro;
      }
      if (n === 2) visto.item = await estado(d);
      return ok(p);
    };
    return visto;
  }
  async function conferirReaberto(d: string, visto: { item?: Awaited<ReturnType<typeof estado>> }) {
    await ate(() => pedidos.length >= 2, 15_000);
    await ate(async () => (await itens(d)).every((i) => i.done_at !== null), 15_000);
    expect(visto.item).toMatchObject({
      stopped_at: null,
      done_at: null,
      attempts: 0,
      falhas_de_leitura: 0,
      send_error: null,
    });
    expect(visto.item!.next_attempt_at.getTime()).toBeLessThanOrEqual(pedidos[1]!.em);
    await espera(4_000);
    expect(pedidos).toHaveLength(2);
    expect(await itens(d)).toHaveLength(1);
  }

  it("clique em voo, tentativa FALHA: zerado e para já", async () => {
    const d = await demanda();
    await atualizacao(d, 7);
    const visto = cliqueEmVoo(d, () => clicar({ demandId: d }), { status: 500 });
    await doisWorkers();
    await conferirReaberto(d, visto);
  });

  it("clique em voo, RECUSA definitiva: não para", async () => {
    const d = await demanda();
    await atualizacao(d, 7);
    const visto = cliqueEmVoo(d, () => clicar({ demandId: d }), {
      status: 422,
      corpo: { error: "x" },
    });
    await doisWorkers();
    await conferirReaberto(d, visto);
  });

  it("clique em voo, MENSAGEM recusada: sai de novo, não é dada como nada a fazer", async () => {
    const d = await demanda();
    const thread = randomUUID();
    await db()
      .insertInto("opportunity_message_threads")
      .values({ id: thread, organization_id: org.id, opportunity_id: opportunityId })
      .execute();
    const { id: mensagem } = await db()
      .insertInto("opportunity_messages")
      .values({
        thread_id: thread,
        organization_id: org.id,
        opportunity_id: opportunityId,
        demand_id: d,
        sender_side: "comercial",
        sender_user_id: userId,
        sender_display_name: "V",
        body: "oi",
        delivery_status: "pendente",
      } as never)
      .returning("id")
      .executeTakeFirstOrThrow();
    const visto = cliqueEmVoo(d, async () => clicar({ id: (await estado(d)).id }), {
      status: 422,
      corpo: { error: "x" },
    });
    await doisWorkers();
    await conferirReaberto(d, visto);
    const m = await db()
      .selectFrom("opportunity_messages")
      .select(["delivery_status", "delivery_error"])
      .where("id", "=", mensagem)
      .executeTakeFirstOrThrow();
    expect(m).toEqual({ delivery_status: "entregue", delivery_error: null });
  });

  it("clique em voo na 10ª LEITURA: as duas contagens recomeçam", async () => {
    const d = await demanda();
    await anexo(d, "EIO-voo");
    await contagem(d, 9);
    const visto: { item?: Awaited<ReturnType<typeof estado>> } = {};
    roteiro = async (p, n) => {
      if (n === 1) await clicar({ demandId: d });
      if (n === 2) visto.item = await estado(d);
      return ok(p);
    };
    await doisWorkers();
    await ate(() => pedidos.length >= 2, 15_000);
    expect(visto.item).toMatchObject({ stopped_at: null, attempts: 0, falhas_de_leitura: 0 });
    expect(visto.item!.next_attempt_at.getTime()).toBeLessThanOrEqual(pedidos[1]!.em);
    await ate(async () => (await estado(d)).attempts === 1, 5_000);
    expect(await estado(d)).toMatchObject({ stopped_at: null, falhas_de_leitura: 1 });
    // Nenhum byte foi ao CMPCP: só leituras.
    expect(pedidos.every((p) => p.url.endsWith("/leitura"))).toBe(true);
  });

  it("clique em voo, SUCESSO: conclui e não envia de novo", async () => {
    const d = await demanda("pendente");
    roteiro = async (p, n) => {
      if (n === 1) {
        // O "Reenviar" da demanda: o registro volta a pendente e a fila é reaberta.
        await db()
          .updateTable("presales_demands")
          .set({ delivery_status: "pendente", delivery_error: null })
          .where("id", "=", d)
          .execute();
        await clicar({ demandId: d });
      }
      return ok(p);
    };
    await doisWorkers();
    await ate(async () => (await itens(d)).some((i) => i.done_at !== null));
    await espera(7_000);
    expect(pedidos.filter((p) => p.metodo === "POST")).toHaveLength(1);
    const todos = await itens(d);
    expect(todos).toHaveLength(1);
    expect(todos[0]).toMatchObject({ outcome: "enviado", stopped_at: null });
  });

  it.each(["ENOMEM", "EMFILE", "SEMCODIGO"])(
    "%s é passageiro: sem teto, com espera crescente",
    async (codigo) => {
      const d = await demanda();
      await anexo(d, `${codigo}-x`);
      await contagem(d, 9, 0);
      await doisWorkers();
      await ate(() => pedidos.length >= 3, 40_000);
      await ate(async () => (await estado(d)).attempts >= 3, 5_000);
      const item = await estado(d);
      expect(item).toMatchObject({ stopped_at: null, falhas_de_leitura: 9 });
      expect(item.next_attempt_at.getTime()).toBeGreaterThan(Date.now() + 10_000);
      expect(pedidos[2]!.em - pedidos[1]!.em).toBeGreaterThan(pedidos[1]!.em - pedidos[0]!.em);
    },
  );

  const falhas = async () =>
    (
      await db()
        .selectFrom("presales_envio_falhas")
        .select("rotina")
        .where("organization_id", "=", org.id)
        .orderBy("rotina")
        .execute()
    ).map((f) => f.rotina);
  const trilha = async () =>
    Number(
      (
        await sql<{ n: string }>`select count(*) as n from audit_log a
          where a.organization_id = ${org.id}
            and to_jsonb(a)::text like '%presales_envio_falhas%'`.execute(db())
      ).rows[0]!.n,
    );
  /** Quebra só o processo `a`: nenhuma posse (e, se pedido, nenhuma retenção) dele funciona. */
  async function quebrarA(comRetencao = false) {
    await sql
      .raw(
        `create function lote22_a() returns trigger language plpgsql as $f$
         begin if current_setting('application_name') = 'lote22-a' then
           raise exception 'quebrado'; end if; return null; end $f$;
         create trigger lote22_a before update ${comRetencao ? "or delete" : ""}
           on presales_update_sends for each statement execute function lote22_a()`,
      )
      .execute(db());
  }

  it.each([
    ["do outro worker", true],
    ["do próprio worker que tinha falhado", false],
  ])("o aviso some com um envio normal em andamento, %s", async (_quem, comOutro) => {
    await quebrarA();
    const d = await demanda();
    await atualizacao(d);
    let soltar = () => {};
    const preso = new Promise<void>((r) => (soltar = r));
    roteiro = async (p) => {
      await preso;
      return ok(p);
    };
    subir("lote22-a");
    if (comOutro) subir("lote22-b");
    try {
      await ate(
        async () => (await falhas()).includes("envios") && (!comOutro || pedidos.length === 1),
      );
      await sql`drop function lote22_a() cascade`.execute(db());
      await ate(async () => pedidos.length === 1 && (await falhas()).length === 0, 20_000);
      expect((await estado(d)).done_at).toBeNull();
    } finally {
      soltar();
    }
  });

  it("'não suportado' não é falha: sem aviso e sem trilha de aviso", async () => {
    await db()
      .insertInto("vertical_catalog_state")
      .values({ organization_id: org.id, version: 1 } as never)
      .onConflict((oc) => oc.column("organization_id").doNothing())
      .execute();
    roteiro = async (p) => (p.url.endsWith("/vertical-catalog") ? { status: 404 } : ok(p));
    const antes = await trilha();
    await conferirListasDeVerticais(getAppDb());
    await doisWorkers();
    await ate(() => pedidos.some((p) => p.url.endsWith("/vertical-catalog")));
    await espera(8_000);
    expect(await falhas()).toEqual([]);
    expect(await trilha()).toBe(antes);
    await db().deleteFrom("vertical_catalog_state").where("organization_id", "=", org.id).execute();
  });

  it(
    `trilha estável: ${SEGUNDOS} s de dois workers com um falhando`,
    async () => {
      const persistente = await demanda();
      await atualizacao(persistente);
      // O item da demanda persistente nunca sai; os outros saem pelo worker bom.
      const refPersistente = `L22-${seq}`;
      roteiro = async (p) => (p.url.endsWith(`/${refPersistente}`) ? { status: 500 } : ok(p));
      // Há o que a retenção apagar, e só o `a` não consegue.
      await quebrarA(true);
      const antes = await trilha();
      await doisWorkers();
      await ate(async () => (await falhas()).length === 2, 30_000);
      const fim = Date.now() + SEGUNDOS * 1000;
      const amostras: string[] = [];
      let normais = 0;
      while (Date.now() < fim) {
        await espera(Math.min(15_000, SEGUNDOS * 250));
        await atualizacao(await demanda());
        normais += 1;
        expect(await falhas()).toEqual(["envios", "retencao"]);
        amostras.push(`${(await trilha()) - antes}`);
      }
      console.log(
        `trilha do aviso em ${SEGUNDOS} s: ${amostras[0]} → ${amostras.at(-1)} linhas; ` +
          `${amostras.length} amostras, ${pedidos.length} pedidos, ${normais} envios normais`,
      );
      expect(new Set(amostras)).toEqual(new Set(["2"]));
      // Consertado o `a`, o aviso de envios some sozinho quando o item sai.
      roteiro = async (p) => ok(p);
      await sql`drop function lote22_a() cascade`.execute(db());
    },
    (SEGUNDOS + 120) * 1000,
  );
});
