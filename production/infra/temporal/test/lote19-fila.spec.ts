import { createHash, randomBytes, randomUUID } from "node:crypto";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { createServer, type Server } from "node:http";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { aplicarChaveDaLicenca, createPool, withTenant } from "db";
import { config } from "dotenv";
import { sql } from "kysely";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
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
import { TETO_DE_LEITURAS, verificarParDoPresales } from "../src/presales/delivery.js";
import {
  apagarEnviosAntigos,
  conferirListasDeVerticais,
  entregarPendentes,
} from "../src/presales/entregador.js";
import { organizacoesAgendadas } from "../src/shared/scheduled-organizations.js";

// O contêiner de teste é root: a falta de permissão só se produz assim.
vi.mock("../src/storage/filesystem-storage.js", async (original) => {
  const real = await original<typeof import("../src/storage/filesystem-storage.js")>();
  return {
    ...real,
    readStoredObject: async (raiz: string, org: string, chave: string) => {
      if (chave.startsWith("sem-permissao")) {
        throw Object.assign(new Error("EACCES"), { code: "EACCES" });
      }
      if (chave.startsWith("disco-instavel")) {
        throw Object.assign(new Error("EIO"), { code: "EIO" });
      }
      return real.readStoredObject(raiz, org, chave);
    },
  };
});

/** LOTE19 — REV18: arquivo sem leitura, lista por organização, retenção da fila. */
const here = path.dirname(fileURLToPath(import.meta.url));
config({ path: path.resolve(here, "../../../packages/db/.env.test"), quiet: true });
process.env.INTEGRATIONS_TOKEN_ENCRYPTION_KEY ??= randomBytes(32).toString("base64");

let servidor: Server;
const recebidos: { metodo: string; url: string; corpo: string }[] = [];

describe("LOTE19: a fila", () => {
  let org: SyntheticOrg;
  let outra: SyntheticOrg;
  let opportunityId: string;
  let companyId: string;
  let userId: string;
  let raiz: string;
  let conexaoDoLock: Awaited<ReturnType<ReturnType<typeof createPool>["connect"]>>;
  let seq = 0;

  beforeAll(async () => {
    servidor = createServer((req, res) => {
      const partes: Buffer[] = [];
      req.on("data", (p: Buffer) => partes.push(p));
      req.on("end", () => {
        const url = req.url ?? "";
        recebidos.push({
          metodo: req.method ?? "",
          url,
          corpo: Buffer.concat(partes).toString("utf8"),
        });
        const porMetodo = req.method === "PATCH" ? 202 : 200;
        res.writeHead(url.endsWith("/content") ? 201 : porMetodo, {
          "content-type": "application/json",
          connection: "close",
        });
        res.end(
          JSON.stringify(
            url.endsWith("/pair/verify")
              ? {
                  installation_id: "i",
                  customer_id: "c",
                  environment: "development",
                  product: "presales",
                  queue_enabled: true,
                }
              : { demand_ref: "x", status: "queued" },
          ),
        );
      });
    });
    await new Promise<void>((ok) => servidor.listen(0, "127.0.0.1", ok));
    process.env.PRESALES_BASE_URL = `http://127.0.0.1:${(servidor.address() as { port: number }).port}`;
    raiz = await mkdtemp(path.join(tmpdir(), "lote19-"));
    process.env.FILESYSTEM_STORAGE_ROOT = raiz;
    org = await createSyntheticOrg("lote19");
    outra = await createSyntheticOrg("lote19-b");
    userId = (await createSyntheticUser(org, `v@${org.slug}.test`, "org_admin")).id;
    const stage = await createSyntheticPipelineStage(org);
    companyId = await createSyntheticCompany(org, "Empresa 19");
    opportunityId = await createSyntheticOpportunity(org, companyId, stage, "Envio 19");
    await mkdir(path.join(raiz, org.id), { recursive: true });
    conexaoDoLock = await createPool(process.env.MIGRATOR_DATABASE_URL!, 1).connect();
    await conexaoDoLock.query("select pg_advisory_lock($1)", [7144001]);
    await aplicarChaveDaLicenca(getAppDb(), {
      pair_key: "fleet_pair_TESTE_dddddddddddddddddddddddddddddddddddddddd",
      environment: "development",
    });
    expect((await verificarParDoPresales(getAppDb())).ok).toBe(true);
  }, 300_000);

  beforeEach(() => {
    recebidos.length = 0;
  });

  afterAll(async () => {
    await getAppDb().deleteFrom("platform_presales_pair").where("id", "=", "singleton").execute();
    await conexaoDoLock.query("select pg_advisory_unlock($1)", [7144001]);
    conexaoDoLock.release();
    servidor.closeAllConnections();
    await new Promise((ok) => servidor.close(ok));
    await deleteSyntheticOrg(org.id);
    await deleteSyntheticOrg(outra.id);
    await rm(raiz, { recursive: true, force: true });
    await closeTestDbConnections();
  });

  async function demanda() {
    seq += 1;
    const { id } = await getMigratorDb()
      .insertInto("presales_demands")
      .values({
        organization_id: org.id,
        opportunity_id: opportunityId,
        demand_ref: `L19-${seq}`,
        sequence: seq,
        idempotency_key: `lote19-demanda-${seq}`,
        envelope: JSON.stringify({ sheet: {} }),
        sheet: JSON.stringify({ title: "Prova" }),
        delivery_status: "entregue",
        sent_at: new Date().toISOString(),
        sent_by_user_id: userId,
      } as never)
      .returning("id")
      .executeTakeFirstOrThrow();
    return id;
  }
  async function anexo(demandId: string, chave: string, gravar: "arquivo" | "nada" | "pasta") {
    const conteudo = Buffer.from(`conteudo ${chave}`);
    const sha = createHash("sha256").update(conteudo).digest("hex");
    const destino = path.join(raiz, org.id, chave);
    if (gravar === "arquivo") await writeFile(destino, conteudo);
    if (gravar === "pasta") await mkdir(destino);
    const db = getMigratorDb();
    const doc = await db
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
    const a = await db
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
      .returning("id")
      .executeTakeFirstOrThrow();
    return a.id;
  }
  const atualizacao = (demandId: string, note: string) =>
    getMigratorDb()
      .insertInto("presales_update_sends")
      .values({
        organization_id: org.id,
        demand_id: demandId,
        grupo: `demanda:${demandId}`,
        idempotency_key: `lote19-${randomUUID()}`,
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

  it.each([
    ["ausente", "nada", /não está mais no disco/],
    ["sem-permissao", "arquivo", /não conseguiu ler/],
    ["e-pasta", "pasta", /não conseguiu ler/],
  ] as const)("M1: arquivo %s para, aparece e o resto segue", async (chave, gravar, motivo) => {
    const d = await demanda();
    const ruim = await anexo(d, chave, gravar);
    const bom = await anexo(d, `bom-${chave}`, "arquivo");
    await atualizacao(d, "depois dos arquivos");
    // LOTE20: só para no teto de leituras; aqui é a última.
    await getMigratorDb()
      .updateTable("presales_update_sends")
      .set({ falhas_de_leitura: TETO_DE_LEITURAS - 1 })
      .where("ref_id", "=", ruim)
      .execute();
    await entregarPendentes(getAppDb());
    const [primeiro, ...resto] = await itens(d);
    expect(primeiro!.stopped_at).not.toBeNull();
    expect(primeiro!.send_error).toMatch(motivo);
    expect(resto.map((i) => i.outcome)).toEqual(["enviado", "enviado"]);
    const estados = await getMigratorDb()
      .selectFrom("presales_demand_documents")
      .select(["id", "upload_status", "upload_error"])
      .where("id", "in", [ruim, bom])
      .execute();
    expect(estados.find((e) => e.id === ruim)!.upload_status).toBe("falhou");
    expect(estados.find((e) => e.id === ruim)!.upload_error).toMatch(motivo);
    expect(estados.find((e) => e.id === bom)!.upload_status).toBe("enviado");
  });

  it("M1: erro de leitura que pode passar continua esperando", async () => {
    const d = await demanda();
    await anexo(d, "disco-instavel", "arquivo");
    await entregarPendentes(getAppDb());
    const [item] = await itens(d);
    expect(item).toMatchObject({ stopped_at: null, done_at: null, attempts: 1 });
  });

  it("B1: a falha em uma organização não para as outras", async () => {
    const minhas = new Set([org.id, outra.id]);
    const ordem = (await organizacoesAgendadas(getAppDb()))
      .map((o) => o.id)
      .filter((id) => minhas.has(id));
    expect(ordem).toHaveLength(2);
    const [quebrada, sa] = ordem as [string, string];
    const db = getMigratorDb();
    for (const id of ordem) {
      await db
        .insertInto("vertical_catalog_state")
        .values({ organization_id: id, version: 3 } as never)
        .execute();
    }
    await db.deleteFrom("presales_update_sends").where("organization_id", "in", ordem).execute();
    await sql
      .raw(
        `create function lote19_quebra() returns trigger language plpgsql as $f$
         begin if new.organization_id = '${quebrada}' then raise exception 'quebrada'; end if;
         return new; end $f$;
         create trigger lote19_quebra before insert on presales_update_sends
           for each row execute function lote19_quebra()`,
      )
      .execute(db);
    try {
      const avisos: string[] = [];
      await conferirListasDeVerticais(getAppDb(), (erro) => avisos.push(erro));
      const fila = await db
        .selectFrom("presales_update_sends")
        .select("organization_id")
        .where("organization_id", "in", ordem)
        .execute();
      expect(fila.map((f) => f.organization_id)).toEqual([sa]);
      expect(avisos.filter((a) => a.includes(quebrada))).toHaveLength(1);
    } finally {
      await sql.raw(`drop function lote19_quebra() cascade`).execute(db);
      await db.deleteFrom("presales_update_sends").where("organization_id", "in", ordem).execute();
    }
  });

  it("B4: sai só o concluído há mais de 90 dias; não entregue nunca; a trilha só cresce", async () => {
    const d = await demanda();
    const db = getMigratorDb();
    const ha = (dias: number) => new Date(Date.now() - dias * 86_400_000).toISOString();
    const linha = async (nome: string, dias: number, extra: Record<string, unknown>) => {
      await atualizacao(d, nome);
      await db
        .updateTable("presales_update_sends")
        .set({ created_at: ha(dias), ...extra } as never)
        .where("demand_id", "=", d)
        .where(sql<boolean>`body->>'note' = ${nome}`)
        .execute();
    };
    await linha("concluido-velho", 200, { done_at: ha(91) });
    await linha("concluido-novo", 200, { done_at: ha(89) });
    await linha("esperando-velho", 400, {});
    await linha("parado-velho", 400, { stopped_at: ha(400) });
    const trilha = async () =>
      (
        await sql<{
          id: string;
        }>`select id from audit_log where organization_id = ${org.id}`.execute(db)
      ).rows.map((r) => r.id);
    const antes = await trilha();

    // O banco recusa à aplicação apagar o que não foi entregue, mesmo pedindo tudo.
    await withTenant(getAppDb(), { organizationId: org.id }, (trx) =>
      trx.deleteFrom("presales_update_sends").where("done_at", "is", null).execute(),
    );
    await apagarEnviosAntigos(getAppDb());
    await apagarEnviosAntigos(getAppDb());

    // LOTE25 (Be): o parado há mais de 90 dias fica na fila, só sem o retrato.
    expect(
      (await itens(d)).map((i) => [(i.body as { note: string } | null)?.note, !!i.stopped_at]),
    ).toEqual([
      ["concluido-novo", false],
      ["esperando-velho", false],
      [undefined, true],
    ]);
    const depois = new Set(await trilha());
    expect(antes.filter((id) => !depois.has(id))).toEqual([]);
  });

  it("o retrato trocado entre a leitura da fila e a posse é o que sai", async () => {
    const d = await demanda();
    await atualizacao(d, "velho");
    const trava = await createPool(process.env.MIGRATOR_DATABASE_URL!, 1).connect();
    try {
      await trava.query("select pg_advisory_lock(hashtext($1))", [`demanda:${d}`]);
      const entrega = entregarPendentes(getAppDb());
      await vi.waitFor(async () => {
        const r = await trava.query(
          "select 1 from pg_locks where locktype = 'advisory' and not granted",
        );
        expect(r.rowCount).toBeGreaterThan(0);
      });
      await getMigratorDb()
        .updateTable("presales_update_sends")
        .set({ body: JSON.stringify({ note: "novo" }) })
        .where("demand_id", "=", d)
        .execute();
      await trava.query("select pg_advisory_unlock(hashtext($1))", [`demanda:${d}`]);
      await entrega;
    } finally {
      trava.release();
    }
    const notas = recebidos
      .filter((r) => r.metodo === "PATCH")
      .map((r) => JSON.parse(r.corpo).note);
    expect(notas).toEqual(["novo"]);
  });

  it("B3: corpo, motivo e chave da fila não vão para a trilha", async () => {
    const d = await demanda();
    await atualizacao(d, "segredo comercial");
    await entregarPendentes(getAppDb());
    await getMigratorDb()
      .updateTable("presales_update_sends")
      .set({ body: JSON.stringify({ note: "outro" }), send_error: "motivo", refused: true })
      .where("demand_id", "=", d)
      .execute();
    const r = await sql<{ n: number; vazou: number }>`
      select count(*)::int as n,
             count(*) filter (where
               (coalesce(nullif(changes->'new', 'null'), '{}') || coalesce(nullif(changes->'old', 'null'), '{}'))
                 ?| array['body', 'send_error', 'idempotency_key'])::int as vazou
        from audit_log
       where organization_id = ${org.id} and entity_table = 'presales_update_sends'`.execute(
      getMigratorDb(),
    );
    expect(r.rows[0]!.n).toBeGreaterThan(0);
    expect(r.rows[0]!.vazou).toBe(0);
  });
});
