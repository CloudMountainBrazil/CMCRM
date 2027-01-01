import { createHash, randomBytes, randomUUID } from "node:crypto";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { createServer, type Server } from "node:http";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { aplicarChaveDaLicenca, createPool, withTenant } from "db";
import { config } from "dotenv";
import { sql } from "kysely";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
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
import { entregarPendentes } from "../src/presales/entregador.js";

const liberados = new Set<string>();

// O contêiner de teste é root: a falta de permissão só se produz assim.
vi.mock("../src/storage/filesystem-storage.js", async (original) => {
  const real = await original<typeof import("../src/storage/filesystem-storage.js")>();
  return {
    ...real,
    readStoredObject: async (raiz: string, org: string, chave: string) => {
      const codigo = /^(EACCES|EPERM)/.exec(chave)?.[1];
      if (codigo && !liberados.has(chave)) {
        throw Object.assign(new Error(codigo), { code: codigo });
      }
      return real.readStoredObject(raiz, org, chave);
    },
  };
});

/** LOTE20: teto de leituras, pasta fora do ar e falha que atinge só uma organização. */
const here = path.dirname(fileURLToPath(import.meta.url));
config({ path: path.resolve(here, "../../../packages/db/.env.test"), quiet: true });
process.env.INTEGRATIONS_TOKEN_ENCRYPTION_KEY ??= randomBytes(32).toString("base64");

let servidor: Server;

describe("LOTE20: a fila", () => {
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
      req.resume();
      req.on("end", () => {
        const url = req.url ?? "";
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
    raiz = await mkdtemp(path.join(tmpdir(), "lote20-"));
    process.env.FILESYSTEM_STORAGE_ROOT = raiz;
    org = await createSyntheticOrg("lote20");
    outra = await createSyntheticOrg("lote20-b");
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
        demand_ref: `L20-${seq}`,
        sequence: seq,
        idempotency_key: `lote20-demanda-${seq}`,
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
        idempotency_key: `lote20-${randomUUID()}`,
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

  const estado = async (demandId: string) => (await itens(demandId))[0]!;
  const naHora = () =>
    getMigratorDb()
      .updateTable("presales_update_sends")
      .set({ next_attempt_at: new Date().toISOString() })
      .where("done_at", "is", null)
      .execute();
  const limpar = () =>
    getMigratorDb()
      .deleteFrom("presales_update_sends")
      .where("organization_id", "in", [org.id, outra.id])
      .execute();

  it.each([
    ["ENOENT", "nada", /não está mais no disco.*tentativa 1 de 10/],
    ["EACCES", "arquivo", /não conseguiu ler.*tentativa 1 de 10/],
    ["EPERM", "arquivo", /não conseguiu ler.*tentativa 1 de 10/],
  ] as const)(
    "%s na primeira leitura espera; a outra demanda sai",
    async (chave, gravar, motivo) => {
      await limpar();
      const presa = await demanda();
      const arquivo = await anexo(presa, chave, gravar);
      const livre = await demanda();
      await anexo(livre, `livre-${chave}`, "arquivo");
      await entregarPendentes(getAppDb());
      expect(await estado(presa)).toMatchObject({
        stopped_at: null,
        done_at: null,
        falhas_de_leitura: 1,
        send_error: expect.stringMatching(motivo),
      });
      expect((await estado(livre)).outcome).toBe("enviado");

      // O arquivo volta: a demanda entrega sozinha.
      liberados.add(chave);
      if (gravar === "nada") await writeFile(path.join(raiz, org.id, chave), `conteudo ${chave}`);
      await naHora();
      await entregarPendentes(getAppDb());
      expect((await estado(presa)).outcome).toBe("enviado");
      const doc = await getMigratorDb()
        .selectFrom("presales_demand_documents")
        .select("upload_status")
        .where("id", "=", arquivo)
        .executeTakeFirstOrThrow();
      expect(doc.upload_status).toBe("enviado");
      liberados.delete(chave);
    },
  );

  it("no teto para, com o motivo na tela", async () => {
    await limpar();
    const d = await demanda();
    await anexo(d, "EACCES-teto", "arquivo");
    for (let i = 0; i < TETO_DE_LEITURAS; i += 1) {
      expect((await itens(d))[0]!.stopped_at).toBeNull();
      await naHora();
      await entregarPendentes(getAppDb());
    }
    expect(await estado(d)).toMatchObject({
      stopped_at: expect.any(Date),
      falhas_de_leitura: 0,
      send_error: expect.stringMatching(/mesmo depois de 10 tentativas/),
    });
  });

  it.each(["inexistente", "vazia"])("pasta %s: nada para nem conta para o teto", async (caso) => {
    await limpar();
    const d = await demanda();
    await anexo(d, `pasta-${caso}`, "arquivo");
    await getMigratorDb()
      .updateTable("presales_update_sends")
      .set({ falhas_de_leitura: TETO_DE_LEITURAS - 1 })
      .where("demand_id", "=", d)
      .execute();
    const fora = await mkdtemp(path.join(tmpdir(), "lote20-vazia-"));
    process.env.FILESYSTEM_STORAGE_ROOT = caso === "vazia" ? fora : path.join(fora, "sumiu");
    try {
      await entregarPendentes(getAppDb());
      expect(await estado(d)).toMatchObject({
        stopped_at: null,
        falhas_de_leitura: TETO_DE_LEITURAS - 1,
        send_error: expect.stringMatching(/não está alcançando a pasta/),
      });
    } finally {
      process.env.FILESYSTEM_STORAGE_ROOT = raiz;
      await rm(fora, { recursive: true, force: true });
    }
    await naHora();
    await entregarPendentes(getAppDb());
    expect((await estado(d)).outcome).toBe("enviado");
  });

  it("a fila ilegível de uma organização não para as outras, avisa uma vez e some ao voltar", async () => {
    await limpar();
    const db = getMigratorDb();
    const d = await demanda();
    await atualizacao(d, "sai apesar da vizinha");
    const falhas = (organizationId: string) =>
      withTenant(getAppDb(), { organizationId }, (trx) =>
        trx.selectFrom("presales_envio_falhas").select(["organization_id", "rotina"]).execute(),
      );
    // A linha precisa existir para a política ser avaliada na organização quebrada.
    await db
      .insertInto("presales_update_sends")
      .values({
        organization_id: outra.id,
        kind: "verticais",
        grupo: "verticais",
        idempotency_key: `lote20-${randomUUID()}`,
        next_attempt_at: new Date(Date.now() + 86_400_000).toISOString(),
      })
      .execute();
    await sql
      .raw(
        `create function lote20_quebra(o uuid) returns boolean language plpgsql as $f$
         begin if current_org_id() = '${outra.id}' then raise exception 'quebrada'; end if;
         return true; end $f$;
         create policy lote20_quebra on presales_update_sends as restrictive for select
           to cmcrm_app using (lote20_quebra(organization_id))`,
      )
      .execute(db);
    const avisos: string[] = [];
    const avisar = (erro: string) => avisos.push(erro);
    try {
      await entregarPendentes(getAppDb(), avisar);
      await entregarPendentes(getAppDb(), avisar);
      expect((await estado(d)).outcome).toBe("enviado");
      expect(avisos.filter((a) => a.includes(outra.id))).toHaveLength(1);
      expect(await falhas(outra.id)).toEqual([{ organization_id: outra.id, rotina: "envios" }]);
      expect(await falhas(org.id)).toEqual([]);
    } finally {
      await sql.raw(`drop function if exists lote20_quebra(uuid) cascade`).execute(db);
    }
    await entregarPendentes(getAppDb(), avisar);
    expect(await falhas(outra.id)).toEqual([]);
  });
});
