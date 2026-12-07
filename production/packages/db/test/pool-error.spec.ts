import { fileURLToPath } from "node:url";
import path from "node:path";
import { config } from "dotenv";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createPool, registrarErroDoPool } from "../src/db.js";

/**
 * CRM-Cb (07/12/2026): sem `pool.on("error")`, o erro de um cliente OCIOSO (Postgres caindo,
 * `57P01`) vira exceção não tratada e derruba o processo. Roda no Postgres de teste (porta 5546).
 */
const here = path.dirname(fileURLToPath(import.meta.url));
config({ path: path.resolve(here, "../.env.test"), quiet: true });
if (!process.env.APP_DATABASE_URL?.includes(`:${process.env.CMCRM_TEST_PG_PORT ?? "5546"}/`)) {
  throw new Error("APP_DATABASE_URL não aponta para o banco de TESTE (porta 5546) — abortando.");
}

const erroDeCaida = () =>
  Object.assign(new Error("terminating connection due to administrator command"), {
    code: "57P01",
  });

describe("createPool: erro de conexão ociosa não derruba o processo", () => {
  afterEach(() => vi.restoreAllMocks());

  it("o pool nasce com listener de `error`: emitir erro não lança (sem listener, o EventEmitter lança)", async () => {
    const pool = createPool("postgres://usuario:SENHA-SECRETA@127.0.0.1:1/banco", 2);
    const log = vi.spyOn(console, "error").mockImplementation(() => undefined);
    try {
      expect(pool.listenerCount("error")).toBeGreaterThan(0);
      expect(() => pool.emit("error", erroDeCaida())).not.toThrow();
      // registra só o código: nada de mensagem do driver, URL, host ou senha.
      expect(log).toHaveBeenCalledTimes(1);
      const linha = String(log.mock.calls[0]?.[0]);
      expect(linha).toContain("57P01");
      expect(linha).not.toMatch(/SENHA-SECRETA|postgres:\/\/|127\.0\.0\.1|administrator/);
    } finally {
      await pool.end();
    }
  });

  it("limita o registro (rajada de erros = uma linha por intervalo)", async () => {
    const pool = createPool("postgres://u:p@127.0.0.1:1/b", 1);
    const linhas: string[] = [];
    registrarErroDoPool(pool, (l) => linhas.push(l));
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    try {
      for (let i = 0; i < 5; i++) pool.emit("error", erroDeCaida());
      expect(linhas).toHaveLength(1);
    } finally {
      await pool.end();
    }
  });

  it("de verdade: o Postgres derruba as conexões ociosas, o processo segue e o pool reconecta sozinho", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    const pool = createPool(process.env.APP_DATABASE_URL!, 3);
    const admin = createPool(process.env.MIGRATOR_DATABASE_URL!, 1);
    try {
      await Promise.all([pool.query("select 1"), pool.query("select 1"), pool.query("select 1")]);
      await admin.query(
        "select pg_terminate_backend(pid) from pg_stat_activity where usename = 'cmcrm_app' and pid <> pg_backend_pid()",
      );
      // sem listener próprio de propósito: na base o erro estoura como exceção não tratada e o
      // Vitest reprova a execução ("Unhandled error"); com o conserto, o pool o absorve.
      await new Promise((r) => setTimeout(r, 500));
      const r = await pool.query("select 1 as ok");
      expect(r.rows[0]).toEqual({ ok: 1 });
    } finally {
      await pool.end();
      await admin.end();
    }
  });
});
