import { randomBytes, createHash } from "node:crypto";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { createServer, type Server } from "node:http";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { aplicarChaveDaLicenca, createPool } from "db";
import { config } from "dotenv";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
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
import { cancelarDemandaNoPresales } from "../src/presales/delivery.js";
import { entregarPendentes } from "../src/presales/entregador.js";

/** 25/12/2026 — nenhuma demanda e nenhum arquivo ficam parados em silêncio. */
const here = path.dirname(fileURLToPath(import.meta.url));
config({ path: path.resolve(here, "../../../packages/db/.env.test"), quiet: true });
process.env.INTEGRATIONS_TOKEN_ENCRYPTION_KEY ??= randomBytes(32).toString("base64");

/** CMPCP de imitação, idempotente como o contrato: por Idempotency-Key e por documento. */
type Modo =
  | "ok"
  | "cancel-antigo"
  | "fora"
  | "resposta-perdida"
  | "arquivo-fora"
  | "arquivo-recusado"
  | "arquivo-resposta-perdida";
let modo: Modo = "ok";
const demandas = new Set<string>();
const arquivos = new Set<string>();
const cancelamentos: Record<string, unknown>[] = [];
let servidor: Server;

// A linha única de `platform_presales_pair` é disputada com outros specs que rodam em paralelo no
// mesmo banco: mesma trava de sessão (e mesma chave) de u-int-17-heartbeat.spec.ts. Ela dura um
// teste de cada vez, para o outro spec não esperar o arquivo inteiro.
const LOCK_INSTALACAO = 7144001;
let conexaoDoLock: Awaited<ReturnType<ReturnType<typeof createPool>["connect"]>> | undefined;
let travado = false;
async function travarInstalacao() {
  await conexaoDoLock!.query("select pg_advisory_lock($1)", [LOCK_INSTALACAO]);
  travado = true; // só depois de obtida: sem a trava, não se apaga a linha
}
async function apagarParESoltarInstalacao() {
  if (!travado) return;
  travado = false;
  try {
    await getAppDb().deleteFrom("platform_presales_pair").where("id", "=", "singleton").execute();
  } finally {
    await conexaoDoLock!.query("select pg_advisory_unlock($1)", [LOCK_INSTALACAO]);
  }
}

describe("envio ao CMPCP que não se perde", () => {
  let org: SyntheticOrg;
  let raiz: string;
  let opportunityId: string;
  let userId: string;
  let companyId: string;
  let sequencia = 0;
  const conteudo = Buffer.from("edital de prova");
  const sha = createHash("sha256").update(conteudo).digest("hex");

  beforeAll(async () => {
    servidor = createServer((req, res) => {
      const partes: Buffer[] = [];
      req.on("data", (p: Buffer) => partes.push(p));
      req.on("end", () => {
        const url = req.url ?? "";
        const json = (status: number, corpo: unknown) => {
          res.writeHead(status, { "content-type": "application/json" });
          res.end(JSON.stringify(corpo));
        };
        if (modo === "fora") return void req.socket.destroy();
        if (req.method === "PUT" && url.includes("/documents/")) {
          if (modo === "arquivo-fora") return json(503, { error: "unavailable" });
          if (modo === "arquivo-recusado") return json(422, { error: "hash_mismatch" });
          const novo = !arquivos.has(url);
          arquivos.add(url);
          if (modo === "arquivo-resposta-perdida") return void req.socket.destroy();
          return json(novo ? 201 : 200, {});
        }
        if (req.method === "POST" && url.endsWith("/demands")) {
          const chave = String(req.headers["idempotency-key"]);
          const nova = !demandas.has(chave);
          demandas.add(chave);
          if (modo === "resposta-perdida") return void req.socket.destroy();
          return json(nova ? 201 : 200, { demand_ref: chave, status: "queued" });
        }
        if (url.endsWith("/cancel")) {
          const corpo = JSON.parse(Buffer.concat(partes).toString()) as Record<string, unknown>;
          cancelamentos.push(corpo);
          if (modo === "cancel-antigo" && "requested_by" in corpo) return json(422, {});
          return json(200, { outcome: "cancelled" });
        }
        return json(200, { demand_ref: "x", status: "queued" });
      });
    });
    await new Promise<void>((ok) => servidor.listen(0, "127.0.0.1", ok));
    process.env.PRESALES_BASE_URL = `http://127.0.0.1:${(servidor.address() as { port: number }).port}`;
    raiz = await mkdtemp(path.join(tmpdir(), "envio-"));
    process.env.FILESYSTEM_STORAGE_ROOT = raiz;

    org = await createSyntheticOrg("envio-perdas");
    userId = (await createSyntheticUser(org, "v@envio-perdas.test", "org_admin")).id;
    const stage = await createSyntheticPipelineStage(org);
    companyId = await createSyntheticCompany(org, "Empresa Envio");
    opportunityId = await createSyntheticOpportunity(org, companyId, stage, "Envio");
    await mkdir(path.join(raiz, org.id), { recursive: true });
    await writeFile(path.join(raiz, org.id, "edital.pdf"), conteudo);
    conexaoDoLock = await createPool(process.env.MIGRATOR_DATABASE_URL!, 1).connect();
  }, 300_000);

  beforeEach(async () => {
    await travarInstalacao();
    await aplicarChaveDaLicenca(getAppDb(), {
      pair_key: "fleet_pair_TESTE_dddddddddddddddddddddddddddddddddddddddd",
      environment: "development",
    });
    modo = "ok";
    demandas.clear();
    arquivos.clear();
    cancelamentos.length = 0;
    // A fila é da instalação: o que um caso deixou não sai no seguinte.
    await getMigratorDb()
      .updateTable("presales_update_sends")
      .set({ done_at: new Date().toISOString() })
      .where("organization_id", "=", org.id)
      .where("done_at", "is", null)
      .execute();
  });

  afterEach(apagarParESoltarInstalacao);

  afterAll(async () => {
    conexaoDoLock?.release();
    await new Promise((ok) => servidor.close(ok));
    await deleteSyntheticOrg(org.id);
    await closeTestDbConnections();
    await rm(raiz, { recursive: true, force: true });
  });

  async function novaDemanda() {
    sequencia += 1;
    const db = getMigratorDb();
    const demanda = await db
      .insertInto("presales_demands")
      .values({
        organization_id: org.id,
        opportunity_id: opportunityId,
        demand_ref: `DEM-${sequencia}`,
        sequence: sequencia,
        idempotency_key: `chave-de-prova-${sequencia}`,
        envelope: JSON.stringify({ sheet: {} }),
        sheet: JSON.stringify({ title: "Prova" }),
        sent_at: new Date().toISOString(),
        sent_by_user_id: userId,
      } as never)
      .returning("id")
      .executeTakeFirstOrThrow();
    const documento = await db
      .insertInto("documents")
      .values({
        organization_id: org.id,
        company_id: companyId,
        opportunity_id: opportunityId,
        file_name: "edital.pdf",
        storage_key: "edital.pdf",
        // Só sai o que o antivírus aprovou.
        status: "processado",
        scan_verdict: "clean",
        declared_mime_type: "application/pdf",
        size_bytes: conteudo.length,
        checksum_sha256: sha,
        uploaded_by_user_id: userId,
      } as never)
      .returning("id")
      .executeTakeFirstOrThrow();
    const anexo = await db
      .insertInto("presales_demand_documents")
      .values({
        organization_id: org.id,
        demand_id: demanda.id,
        document_id: documento.id,
        document_ref: "doc-1",
        filename: "edital.pdf",
        mime_type: "application/pdf",
        size_bytes: conteudo.length,
        sha256: sha,
      } as never)
      .returning("id")
      .executeTakeFirstOrThrow();
    return { demandId: demanda.id, anexoId: anexo.id };
  }

  /** Uma volta do entregador, com o "Enviar de novo" no que parou e a hora já chegada. */
  async function entregar(d: { demandId: string; anexoId: string }) {
    await getMigratorDb()
      .updateTable("presales_update_sends")
      .set({ stopped_at: null, next_attempt_at: new Date().toISOString() })
      .where("demand_id", "=", d.demandId)
      .where("done_at", "is", null)
      .execute();
    await entregarPendentes(getAppDb());
  }

  const naFila = (d: { demandId: string }) =>
    getMigratorDb()
      .selectFrom("presales_update_sends")
      .select(["kind", "send_error", "stopped_at", "done_at"])
      .where("demand_id", "=", d.demandId)
      .orderBy("ordem", "asc")
      .execute();

  const estado = async (d: { demandId: string; anexoId: string }) => ({
    ...(await getMigratorDb()
      .selectFrom("presales_demands")
      .select(["delivery_status", "delivery_error"])
      .where("id", "=", d.demandId)
      .executeTakeFirstOrThrow()),
    ...(await getMigratorDb()
      .selectFrom("presales_demand_documents")
      .select(["upload_status", "upload_error"])
      .where("id", "=", d.anexoId)
      .executeTakeFirstOrThrow()),
  });

  it("R4-3-008: arquivo trocado depois da conferência não deixa a demanda sair", async () => {
    const d = await novaDemanda();
    await getMigratorDb()
      .updateTable("documents")
      .set({ checksum_sha256: "0".repeat(64) })
      .where("organization_id", "=", org.id)
      .where("checksum_sha256", "=", sha)
      .execute();
    await entregar(d);
    const s = await estado(d);
    expect(s.delivery_status).toBe("falhou");
    expect(s.delivery_error).toMatch(/edital\.pdf mudou/);
    expect(demandas.size).toBe(0);
    await getMigratorDb()
      .updateTable("documents")
      .set({ checksum_sha256: sha })
      .where("organization_id", "=", org.id)
      .execute();
  }, 120_000);

  it("A: CMPCP fora do ar não esgota: espera com o motivo e sai uma vez quando volta", async () => {
    const d = await novaDemanda();
    modo = "fora";
    await entregar(d);
    await entregar(d);
    expect((await estado(d)).delivery_status).toBe("entregando");
    const [criacao] = await naFila(d);
    expect(criacao).toMatchObject({ kind: "demanda", stopped_at: null, done_at: null });
    expect(criacao!.send_error).toBe("O CMPCP está fora do ar ou sem rede.");
    expect(demandas.size).toBe(0);
    modo = "ok";
    await entregar(d);
    expect(await estado(d)).toMatchObject({
      delivery_status: "entregue",
      upload_status: "enviado",
    });
    expect([demandas.size, arquivos.size]).toEqual([1, 1]);
  }, 120_000);

  it.each([
    ["arquivo-fora", /erro 503/, "pendente", false],
    ["arquivo-recusado", /código 422/, "falhou", true],
  ] as const)(
    "B: %s deixa o motivo na fila e, depois, sobe só o arquivo",
    async (falha, motivo, upload, parado) => {
      const d = await novaDemanda();
      modo = falha;
      await entregar(d);
      expect(await estado(d)).toMatchObject({
        delivery_status: "entregue",
        upload_status: upload,
      });
      const item = (await naFila(d)).find((i) => i.kind === "arquivo")!;
      expect(item.send_error).toMatch(motivo);
      expect(item.stopped_at !== null).toBe(parado);
      modo = "ok";
      await entregar(d);
      expect(await estado(d)).toMatchObject({ upload_status: "enviado", upload_error: null });
      expect([demandas.size, arquivos.size]).toEqual([1, 1]);
    },
    120_000,
  );

  it.each([
    ["ok", 1],
    ["cancel-antigo", 2],
  ] as const)(
    "LOTE16: o cancelamento leva quem pediu (%s)",
    async (comportamento, chamadas) => {
      const d = await novaDemanda();
      const db = getMigratorDb();
      await db
        .updateTable("presales_demands")
        .set({ delivery_status: "entregue" })
        .where("id", "=", d.demandId)
        .execute();
      const pedido = await db
        .insertInto("presales_demand_cancellations")
        .values({
          organization_id: org.id,
          demand_id: d.demandId,
          opportunity_id: opportunityId,
          requested_by_user_id: userId,
          decided_by_user_id: userId,
          justification: "cliente desistiu mesmo",
          status: "aprovado",
          approver_user_id: userId,
          approver_kind: "org_admin",
        } as never)
        .returning("id")
        .executeTakeFirstOrThrow();
      modo = comportamento;
      const r = await cancelarDemandaNoPresales(getAppDb(), {
        organizationId: org.id,
        cancellationId: pedido.id,
      });
      expect(r).toBe("enviado");
      expect(cancelamentos).toHaveLength(chamadas);
      expect(cancelamentos[0]!.requested_by).toMatchObject({ crm_user_id: userId });
      if (chamadas === 2) expect(cancelamentos[1]).not.toHaveProperty("requested_by");
    },
    60_000,
  );

  it("C: o CMPCP recebeu e a resposta se perdeu — repetir não duplica", async () => {
    const d = await novaDemanda();
    modo = "resposta-perdida";
    await entregar(d);
    expect((await estado(d)).delivery_status).toBe("entregando");
    expect(demandas.size).toBe(1);
    modo = "ok";
    await entregar(d);
    expect(await estado(d)).toMatchObject({
      delivery_status: "entregue",
      upload_status: "enviado",
    });
    expect([demandas.size, arquivos.size]).toEqual([1, 1]);
  }, 120_000);

  it("D: o CMPCP gravou o arquivo e a resposta se perdeu — repetir não duplica", async () => {
    const d = await novaDemanda();
    modo = "arquivo-resposta-perdida";
    await entregar(d);
    expect(await estado(d)).toMatchObject({
      delivery_status: "entregue",
      upload_status: "pendente",
    });
    expect([demandas.size, arquivos.size]).toEqual([1, 1]);
    modo = "ok";
    await entregar(d);
    expect(await estado(d)).toMatchObject({ upload_status: "ja_existia", upload_error: null });
    expect([demandas.size, arquivos.size]).toEqual([1, 1]);
  }, 120_000);
});
