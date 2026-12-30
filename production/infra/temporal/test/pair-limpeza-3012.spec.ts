import path from "node:path";
import { fileURLToPath } from "node:url";
import { config } from "dotenv";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { createDb, createPool, lerEstadoDoPar } from "db";
import { verificarParDoPresales } from "../src/presales/delivery.js";
import { verificarPar } from "../src/presales/port-client.js";

vi.mock("db", async (original) => ({
  ...(await original<typeof import("db")>()),
  resolvePairKey: vi.fn(async () => "chave-de-teste"),
}));
vi.mock("../src/presales/port-client.js", async (original) => ({
  ...(await original<object>()),
  verificarPar: vi.fn(),
}));

/** R2-03: só o CMPCP que anuncia `demand_clear_supported` passa a receber a limpeza. CMPCP substituído. */
const here = path.dirname(fileURLToPath(import.meta.url));
config({ path: path.resolve(here, "../../../packages/db/.env.test"), quiet: true });
if (!process.env.APP_DATABASE_URL?.includes(`:${process.env.CMCRM_TEST_PG_PORT ?? "5546"}/`)) {
  throw new Error("APP_DATABASE_URL não aponta para o banco de TESTE (porta 5546) — abortando.");
}
const db = createDb(createPool(process.env.APP_DATABASE_URL, 2));
// Mesma trava dos outros specs que escrevem a linha única da instalação (rodam em paralelo).
const LOCK_INSTALACAO = 7144001;
const pool = createPool(process.env.APP_DATABASE_URL, 1);

describe("R2-03: o aviso de suporte vem do pair/verify", () => {
  let conexao: Awaited<ReturnType<typeof pool.connect>>;
  beforeAll(async () => {
    conexao = await pool.connect();
    await conexao.query("select pg_advisory_lock($1)", [LOCK_INSTALACAO]);
  }, 400_000);
  afterAll(async () => {
    await db.deleteFrom("platform_presales_pair").where("id", "=", "singleton").execute();
    await conexao.query("select pg_advisory_unlock($1)", [LOCK_INSTALACAO]);
    conexao.release();
    await pool.end();
    await db.destroy();
  });

  it("anunciado grava verdadeiro; ausente volta a falso", async () => {
    for (const anunciado of [true, undefined]) {
      vi.mocked(verificarPar).mockResolvedValueOnce({
        status: 200,
        corpo: {
          installation_id: "00000000-0000-4000-8000-000000000001",
          customer_id: "c",
          environment: "test",
          product: "presales",
          queue_enabled: true,
          ...(anunciado ? { demand_clear_supported: true } : {}),
        },
        bruto: "",
      } as never);
      await verificarParDoPresales(db);
      expect((await lerEstadoDoPar(db)).demandClearSupported).toBe(anunciado === true);
    }
  });
});
