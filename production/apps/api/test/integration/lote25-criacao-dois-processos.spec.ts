import { execFileSync, fork, type ChildProcess } from "node:child_process";
import { randomUUID } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createPool } from "db";
import { sql } from "kysely";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { oQueFoiCriado } from "../../src/modules/shared/criacao-sem-repetir.interceptor.js";
import {
  closeTestDbConnections,
  createSyntheticOrg,
  createSyntheticUser,
  deleteSyntheticOrg,
  getMigratorDb,
  type SyntheticOrg,
  type SyntheticUser,
} from "../helpers/test-db.js";

/**
 * CMCRM-LOTE25 (Ba/Bb): dois processos da API sobre o mesmo banco. Queda no meio não prende a
 * chave, e nada é gravado duas vezes: nem com erro ou queda depois do commit.
 */
const aqui = path.dirname(fileURLToPath(import.meta.url));
const raiz = path.resolve(aqui, "../..");

describe("LOTE25: criação com dois processos da API", () => {
  let org: SyntheticOrg;
  let admin: SyntheticUser;
  let dist: string;
  const processos: ChildProcess[] = [];

  beforeAll(async () => {
    dist = mkdtempSync(path.join(raiz, ".lote25-dist-"));
    execFileSync(
      process.execPath,
      [
        createRequire(import.meta.url).resolve("typescript/bin/tsc"),
        "-p",
        "tsconfig.build.json",
        "--outDir",
        dist,
      ],
      {
        cwd: raiz,
        env: { ...process.env, NODE_OPTIONS: "--max-old-space-size=2560" },
      },
    );
    org = await createSyntheticOrg("lote25-dois");
    admin = await createSyntheticUser(org, `admin@${org.slug}.test`, "org_admin");
  }, 300_000);

  afterEach(async () => {
    await Promise.all(
      processos.splice(0).map(async (p) => {
        if (p.exitCode !== null || p.signalCode !== null) return;
        const fim = new Promise((r) => p.once("exit", r));
        p.kill("SIGKILL");
        await fim;
      }),
    );
  });

  afterAll(async () => {
    rmSync(dist, { recursive: true, force: true });
    await deleteSyntheticOrg(org.id);
    await closeTestDbConnections();
  });

  async function subir(depois?: "travar" | "falhar") {
    const filho = fork(path.join(aqui, "../helpers/api-filho.mjs"), [], {
      cwd: raiz,
      execArgv: [],
      env: {
        ...process.env,
        API_DIST: dist,
        ORG_ID: org.id,
        USER_ID: admin.id,
        USER_EMAIL: admin.email,
        DEPOIS_DE_GRAVAR: depois ?? "",
      },
      stdio: ["ignore", "ignore", "inherit", "ipc"],
    });
    processos.push(filho);
    const recebe = <T>(campo: string) =>
      new Promise<T>((ok, erro) => {
        filho.on("message", (m: Record<string, T>) => m[campo] !== undefined && ok(m[campo]!));
        filho.once("exit", (c) => erro(new Error(`a API saiu (${c})`)));
      });
    const porta = await recebe<number>("porta");
    const gravou = recebe<boolean>("gravou");
    gravou.catch(() => {});
    const criar = async (chave: string, nome: string) => {
      const r = await fetch(`http://127.0.0.1:${porta}/leads`, {
        method: "POST",
        headers: { "content-type": "application/json", "idempotency-key": chave },
        body: JSON.stringify({ origin: "manual", channelHandle: "ficticio", contactName: nome }),
      });
      return { status: r.status, id: ((await r.json()) as { id?: string }).id };
    };
    return { filho, criar, gravou };
  }

  const ids = async (nome: string) =>
    (
      await getMigratorDb()
        .selectFrom("leads")
        .select("id")
        .where("organization_id", "=", org.id)
        .where("contact_name", "=", nome)
        .execute()
    ).map((l) => l.id);

  const esperando = async (quantos: number) => {
    const fim = Date.now() + 20_000;
    for (;;) {
      const { rows } = await sql<{ n: number }>`select count(*)::int as n from pg_stat_activity
        where wait_event_type = 'Lock' and query ilike 'insert into "leads"%'`.execute(
        getMigratorDb(),
      );
      if (rows[0]!.n >= quantos) return;
      if (Date.now() > fim) throw new Error("a gravação não ficou presa a tempo");
      await new Promise((r) => setTimeout(r, 100));
    }
  };

  /** Segura a gravação de leads (a leitura segue) enquanto o teste age. */
  async function comLeadsPresos(agir: (soltar: () => Promise<void>) => Promise<void>) {
    const conexao = await createPool(process.env.MIGRATOR_DATABASE_URL!, 1).connect();
    const soltar = async () => {
      await conexao.query("commit");
    };
    try {
      await conexao.query("begin");
      await conexao.query("lock table leads in exclusive mode");
      await agir(soltar);
    } finally {
      await conexao.query("rollback");
      conexao.release();
    }
  }

  const passaram31s = () =>
    sql`update chaves_de_criacao set visto_em = now() - interval '31 seconds'
         where organization_id = ${org.id}`
      .execute(getMigratorDb())
      .catch(() => {});

  it("a mesma chave nos dois ao mesmo tempo grava um só", async () => {
    const [a, b] = [await subir(), await subir()];
    const chave = randomUUID();
    const r = await Promise.all([a.criar(chave, "Dois 25"), b.criar(chave, "Dois 25")]);
    expect(r.map((x) => x.status)).toEqual([201, 201]);
    expect(await ids("Dois 25")).toEqual([r[0]!.id]);
    expect(r[1]!.id).toBe(r[0]!.id);
  }, 60_000);

  it("processo morto antes do commit: passado o prazo curto, a repetição grava, uma vez", async () => {
    const [a, b] = [await subir(), await subir()];
    const chave = randomUUID();
    await comLeadsPresos(async (soltar) => {
      a.criar(chave, "Queda 25").catch(() => {});
      await esperando(1);
      a.filho.kill("SIGKILL");
      await soltar();
    });
    await passaram31s();
    const r = await b.criar(chave, "Queda 25");
    expect(r.status).toBe(201);
    expect(await ids("Queda 25")).toEqual([r.id]);
  }, 60_000);

  it("processo dado por morto que volta não grava em dobro", async () => {
    const [a, b] = [await subir(), await subir()];
    const chave = randomUUID();
    let pa!: Promise<{ status: number }>;
    let pb!: Promise<{ status: number }>;
    await comLeadsPresos(async (soltar) => {
      pa = a.criar(chave, "Volta 25");
      await esperando(1);
      await passaram31s();
      pb = b.criar(chave, "Volta 25");
      await esperando(2);
      await soltar();
    });
    expect([(await pa).status, (await pb).status]).toEqual([409, 201]);
    expect(await ids("Volta 25")).toHaveLength(1);
  }, 60_000);

  it("queda DEPOIS do commit: a repetição devolve o que foi criado", async () => {
    const [a, b] = [await subir("travar"), await subir()];
    const chave = randomUUID();
    a.criar(chave, "Depois 25").catch(() => {});
    await a.gravou;
    a.filho.kill("SIGKILL");
    await passaram31s();
    const r = await b.criar(chave, "Depois 25");
    expect(r.status).toBe(201);
    expect(await ids("Depois 25")).toEqual([r.id]);
  }, 60_000);

  it("erro DEPOIS do commit não solta a chave: a repetição devolve o que foi criado", async () => {
    const [a, b] = [await subir("falhar"), await subir()];
    const chave = randomUUID();
    expect((await a.criar(chave, "Erro 25")).status).toBe(500);
    const r = await b.criar(chave, "Erro 25");
    expect(r.status).toBe(201);
    expect(await ids("Erro 25")).toEqual([r.id]);
  }, 60_000);

  it("acha, entre o que a transação inseriu, o registro da rota", () => {
    const c = (t: string, id: string) => ({ t, id });
    const muitos = [
      c("companies", "e"),
      c("opportunities", "o"),
      c("economic_group_key_people", "k"),
    ];
    const uuid = "9b2f0c1e-7d43-4a8e-9c61-2f5b8a1d0e77";
    expect(oQueFoiCriado(`/leads/${uuid}/convert`, muitos)).toEqual({ id: "o" });
    expect(oQueFoiCriado(`/economic-groups/${uuid}/key-people`, muitos)).toEqual({ id: "k" });
    expect(oQueFoiCriado("/company-products?companyId=1", [c("company_products", "p")])).toEqual({
      id: "p",
    });
    expect(oQueFoiCriado("/ai-analysis/saved", [c("ai_saved_analyses", "s")])).toEqual({ id: "s" });
    expect(oQueFoiCriado("/outra-coisa", muitos)).toBeNull();
  });
});
