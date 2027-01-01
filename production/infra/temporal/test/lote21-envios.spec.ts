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
import {
  conferirListasDeVerticais,
  entregarPendentes,
  esperaDaRotina,
  type Agenda,
} from "../src/presales/entregador.js";
import { reabrirEnvios } from "../../../apps/api/src/modules/presales/envios.js";

/** O que a leitura do disco e o CMPCP substituto fazem em cada caso. */
const prova = { antesDeLer: async () => {}, recusaConteudo: false };

vi.mock("../src/storage/filesystem-storage.js", async (original) => {
  const real = await original<typeof import("../src/storage/filesystem-storage.js")>();
  return {
    ...real,
    readStoredObject: async (raiz: string, org: string, chave: string) => {
      const codigo = /^(EIO|ESTALE)/.exec(chave)?.[1];
      if (codigo) {
        await prova.antesDeLer();
        throw Object.assign(new Error(codigo), { code: codigo });
      }
      return real.readStoredObject(raiz, org, chave);
    },
  };
});

/** LOTE21: contagem de leituras, ritmo por organização e aviso com mais de um worker. */
const here = path.dirname(fileURLToPath(import.meta.url));
config({ path: path.resolve(here, "../../../packages/db/.env.test"), quiet: true });
process.env.INTEGRATIONS_TOKEN_ENCRYPTION_KEY ??= randomBytes(32).toString("base64");

let servidor: Server;

describe("LOTE21: a fila", () => {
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
        const conteudo = prova.recusaConteudo ? 500 : 201;
        res.writeHead(url.endsWith("/content") ? conteudo : porMetodo, {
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
    raiz = await mkdtemp(path.join(tmpdir(), "lote21-"));
    process.env.FILESYSTEM_STORAGE_ROOT = raiz;
    org = await createSyntheticOrg("lote21");
    outra = await createSyntheticOrg("lote21-b");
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
        demand_ref: `L21-${seq}`,
        sequence: seq,
        idempotency_key: `lote21-demanda-${seq}`,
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
        idempotency_key: `lote21-${randomUUID()}`,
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
  const limpar = () =>
    getMigratorDb()
      .deleteFrom("presales_update_sends")
      .where("organization_id", "in", [org.id, outra.id])
      .execute();

  const contagem = (demandId: string, falhas: number) =>
    getMigratorDb()
      .updateTable("presales_update_sends")
      .set({ falhas_de_leitura: falhas, attempts: falhas })
      .where("demand_id", "=", demandId)
      .execute();
  const clicar = (demandId: string) =>
    withTenant(getAppDb(), { organizationId: org.id }, (trx) => reabrirEnvios(trx, { demandId }));

  it("1: 'Enviar de novo' zera as duas contagens; clicar na espera não chega ao teto", async () => {
    await limpar();
    const d = await demanda();
    await anexo(d, "EIO-clique", "arquivo");
    await contagem(d, 7);
    await clicar(d);
    expect(await estado(d)).toMatchObject({ attempts: 0, falhas_de_leitura: 0 });
    for (let i = 0; i < TETO_DE_LEITURAS + 2; i += 1) {
      await clicar(d);
      await entregarPendentes(getAppDb());
    }
    expect(await estado(d)).toMatchObject({ stopped_at: null, falhas_de_leitura: 1 });
  });

  it("1: o clique durante a tentativa não é desfeito por ela", async () => {
    await limpar();
    const d = await demanda();
    await anexo(d, "EIO-voo", "arquivo");
    await contagem(d, 7);
    // Um clique só: com um a cada leitura, o envio voltaria para já sem parar.
    prova.antesDeLer = async () => {
      prova.antesDeLer = async () => {};
      await clicar(d);
    };
    try {
      await entregarPendentes(getAppDb());
    } finally {
      prova.antesDeLer = async () => {};
    }
    expect(await estado(d)).toMatchObject({ attempts: 1, falhas_de_leitura: 1 });
  });

  it("1: o ato repetido (gatilho da fila) zera as duas contagens", async () => {
    await limpar();
    const d = await demanda();
    const arquivo = await anexo(d, "gatilho", "arquivo");
    await contagem(d, 7);
    const marcar = (upload_status: "falhou" | "pendente") =>
      getMigratorDb()
        .updateTable("presales_demand_documents")
        .set({ upload_status })
        .where("id", "=", arquivo)
        .execute();
    await marcar("falhou");
    await marcar("pendente");
    expect(await itens(d)).toHaveLength(1);
    expect(await estado(d)).toMatchObject({ attempts: 0, falhas_de_leitura: 0 });
  });

  it("3: leitura que deu certo zera a contagem, mesmo com o envio falhando", async () => {
    await limpar();
    const d = await demanda();
    await anexo(d, "leu", "arquivo");
    await contagem(d, TETO_DE_LEITURAS - 1);
    prova.recusaConteudo = true;
    try {
      await entregarPendentes(getAppDb());
    } finally {
      prova.recusaConteudo = false;
    }
    expect(await estado(d)).toMatchObject({ done_at: null, falhas_de_leitura: 0 });
  });

  it.each(["EIO", "ESTALE"])("5: %s também tem teto", async (codigo) => {
    await limpar();
    const d = await demanda();
    await anexo(d, `${codigo}-teto`, "arquivo");
    await contagem(d, TETO_DE_LEITURAS - 1);
    await entregarPendentes(getAppDb());
    expect(await estado(d)).toMatchObject({
      stopped_at: expect.any(Date),
      send_error: expect.stringMatching(/mesmo depois de 10 tentativas/),
    });
  });

  it("2: só a organização que falhou repete, com espera crescente até 30 min", async () => {
    await limpar();
    const db = getMigratorDb();
    for (const id of [org.id, outra.id]) {
      await db
        .insertInto("vertical_catalog_state")
        .values({ organization_id: id, version: 1 } as never)
        .onConflict((oc) => oc.column("organization_id").doNothing())
        .execute();
      // CMPCP sem suporte a verticais: não é falha.
      await db
        .updateTable("vertical_catalog_state")
        .set({ peer_supports: false })
        .where("organization_id", "=", id)
        .execute();
    }
    await limpar();
    const listas = async (id: string) =>
      (
        await db
          .selectFrom("presales_update_sends")
          .select("id")
          .where("organization_id", "=", id)
          .where("kind", "=", "verticais")
          .execute()
      ).length;
    const concluir = () =>
      db
        .updateTable("presales_update_sends")
        .set({ done_at: new Date().toISOString() })
        .where("organization_id", "in", [org.id, outra.id])
        .execute();
    await sql
      .raw(
        `create function lote21_lista() returns trigger language plpgsql as $f$
         begin if new.organization_id = '${outra.id}' then raise exception 'quebrada'; end if;
         return new; end $f$;
         create trigger lote21_lista before insert on presales_update_sends
           for each row execute function lote21_lista()`,
      )
      .execute(db);
    const agenda: Agenda = new Map();
    const t0 = Date.now();
    const conferir = async (segundos: number) => {
      await conferirListasDeVerticais(getAppDb(), () => {}, agenda, t0 + segundos * 1000);
      await concluir();
    };
    try {
      await conferir(0);
      await conferir(60); // segunda falha: a próxima é 120 s depois
      expect(await listas(org.id)).toBe(1);
    } finally {
      await sql.raw(`drop function if exists lote21_lista() cascade`).execute(db);
    }
    await conferir(150);
    expect(await listas(outra.id)).toBe(0);
    await conferir(180);
    expect(await listas(outra.id)).toBe(1);
    expect(await listas(org.id)).toBe(1);
    await conferir(30 * 60);
    expect(await listas(org.id)).toBe(2);
    expect([1, 2, 5, 6, 40].map(esperaDaRotina)).toEqual(
      [60, 120, 960, 1800, 1800].map((s) => s * 1000),
    );
  });

  /** Outro processo do worker: o mesmo código com a memória dele. */
  async function outroWorker() {
    vi.resetModules();
    return import("../src/presales/entregador.js");
  }
  const falhas = () =>
    withTenant(getAppDb(), { organizationId: org.id }, (trx) =>
      trx.selectFrom("presales_envio_falhas").select("rotina").execute(),
    );

  it("4: com dois workers o aviso some quando o banco volta ao normal", async () => {
    await limpar();
    const db = getMigratorDb();
    const a = await outroWorker();
    const b = await outroWorker();
    await a.apagarEnviosAntigos(getAppDb(), () => {});
    const d = await demanda();
    await atualizacao(d, "velho");
    await db
      .updateTable("presales_update_sends")
      .set({ done_at: new Date(Date.now() - 100 * 86_400_000).toISOString() })
      .where("demand_id", "=", d)
      .execute();
    await sql
      .raw(
        `create function lote21_ret() returns trigger language plpgsql as $f$
         begin raise exception 'quebrada'; end $f$;
         create trigger lote21_ret before delete on presales_update_sends
           for each row when (current_user = 'cmcrm_app') execute function lote21_ret()`,
      )
      .execute(db);
    try {
      await b.apagarEnviosAntigos(getAppDb(), () => {});
      expect(await falhas()).toEqual([{ rotina: "retencao" }]);
    } finally {
      await sql.raw(`drop function if exists lote21_ret() cascade`).execute(db);
    }
    // Quem não viu a falha não apaga o aviso de quem viu (LOTE22); quem viu, e se recupera, sim.
    await a.apagarEnviosAntigos(getAppDb(), () => {});
    expect(await falhas()).toEqual([{ rotina: "retencao" }]);
    await b.apagarEnviosAntigos(getAppDb(), () => {});
    expect(await falhas()).toEqual([]);
  });

  it("4: o item que um worker não conseguiu gravar mantém o aviso visto pelo outro", async () => {
    await limpar();
    const db = getMigratorDb();
    const d = await demanda();
    await atualizacao(d, "não grava");
    const a = await outroWorker();
    const b = await outroWorker();
    await sql
      .raw(
        `create function lote21_grava() returns trigger language plpgsql as $f$
         begin if new.locked_until is null then raise exception 'sem gravar'; end if;
         return new; end $f$;
         create trigger lote21_grava before update on presales_update_sends
           for each row execute function lote21_grava()`,
      )
      .execute(db);
    try {
      await a.entregarPendentes(getAppDb(), () => {});
    } finally {
      await sql.raw(`drop function if exists lote21_grava() cascade`).execute(db);
    }
    expect(await falhas()).toEqual([{ rotina: "envios" }]);
    await b.entregarPendentes(getAppDb(), () => {});
    expect(await falhas()).toEqual([{ rotina: "envios" }]);
    // A posse vence, o item sai por quem nunca viu a falha, e quem viu o desfaz na volta.
    await db
      .updateTable("presales_update_sends")
      .set({ locked_until: null })
      .where("demand_id", "=", d)
      .execute();
    await b.entregarPendentes(getAppDb(), () => {});
    expect((await estado(d)).outcome).toBe("enviado");
    await a.entregarPendentes(getAppDb(), () => {});
    expect(await falhas()).toEqual([]);
  });
});
