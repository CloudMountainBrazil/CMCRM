import { randomUUID } from "node:crypto";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { config } from "dotenv";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { createDb, createPool } from "db";
import { entregarPendentes } from "../src/presales/entregador.js";
import { entregarAvisoDeEsquecimento } from "../src/presales/erasures.js";

vi.mock("db", async (original) => ({
  ...(await original<typeof import("db")>()),
  resolvePairKey: vi.fn(async () => "chave-de-teste"),
}));

/** R10 §13: a saída do aviso. O CMPCP aqui é um SUBSTITUTO; a prova com o real é à parte. */
const here = path.dirname(fileURLToPath(import.meta.url));
config({ path: path.resolve(here, "../../../packages/db/.env.test"), quiet: true });
if (!process.env.APP_DATABASE_URL?.includes(`:${process.env.CMCRM_TEST_PG_PORT ?? "5546"}/`)) {
  throw new Error("APP_DATABASE_URL não aponta para o banco de TESTE (porta 5546) — abortando.");
}
const db = createDb(createPool(process.env.APP_DATABASE_URL, 3));
const migrator = createDb(createPool(process.env.MIGRATOR_DATABASE_URL!, 2));

describe("R10 §13: entrega do aviso de esquecimento (substituto)", () => {
  let servidor: Server;
  let url = "";
  let anuncia = true;
  let modo: "normal" | "queda" | "sem_recibo" | number = "normal";
  const recebidos: Array<{ chave: unknown; corpo: unknown }> = [];
  const org = randomUUID();
  const pessoa = randomUUID();
  let recusada = "";
  const linha = () =>
    migrator
      .selectFrom("pair_erasure_notices")
      .selectAll()
      .where("organization_id", "=", org)
      .executeTakeFirstOrThrow();
  const entregar = () => entregarAvisoDeEsquecimento(db, { organizationId: org, userId: pessoa });

  beforeAll(async () => {
    servidor = createServer((req, res) => {
      let texto = "";
      req.on("data", (p) => (texto += p));
      req.on("end", () => {
        const responder = (status: number, json: unknown) => {
          res.writeHead(status, { "content-type": "application/json", connection: "close" });
          res.end(JSON.stringify(json));
        };
        if (req.url?.endsWith("/pair/verify")) {
          return responder(200, anuncia ? { erasure_notice_version: 1 } : {});
        }
        if (modo === "queda") return void req.socket.destroy();
        if (typeof modo === "number") return responder(modo, { error: "x" });
        if (modo === "sem_recibo") return responder(201, {});
        const corpo = JSON.parse(texto) as { user_id: string };
        if (corpo.user_id === recusada) return responder(422, { error: "x" });
        recebidos.push({ chave: req.headers["idempotency-key"], corpo });
        responder(201, { schema_version: 1, user_id: corpo.user_id, receipt_id: "r-1" });
      });
    });
    await new Promise<void>((r) => servidor.listen(0, "127.0.0.1", r));
    url = `http://127.0.0.1:${(servidor.address() as AddressInfo).port}`;
    process.env.PRESALES_BASE_URL = url;
    await migrator
      .insertInto("organizations")
      .values({ id: org, name: "aviso (teste)", slug: `aviso-${org.slice(0, 8)}` })
      .execute();
    await migrator
      .insertInto("pair_erasure_notices")
      .values({
        organization_id: org,
        origin: "cmcrm",
        user_id: pessoa,
        erased_at: "2026-12-30T16:00:00.000Z",
      })
      .execute();
  });

  afterAll(async () => {
    await migrator.deleteFrom("organizations").where("id", "=", org).execute();
    await new Promise((r) => servidor.close(r));
    await db.destroy();
    await migrator.destroy();
  });

  /** A fila, com a hora já chegada: quantos avisos ela entregou. */
  async function filaAgora() {
    const entregues = async () =>
      (
        await migrator
          .selectFrom("pair_erasure_notices")
          .select("id")
          .where("organization_id", "=", org)
          .where("delivered_at", "is not", null)
          .execute()
      ).length;
    const antes = await entregues();
    await migrator
      .updateTable("presales_update_sends")
      .set({ next_attempt_at: new Date().toISOString() })
      .where("organization_id", "=", org)
      .where("done_at", "is", null)
      .execute();
    await entregarPendentes(db);
    return (await entregues()) - antes;
  }

  it("par antigo, queda, recusa e resposta sem recibo: continua pendente com o motivo", async () => {
    anuncia = false;
    await expect(entregar()).rejects.toThrow(/ainda não recebe/);
    anuncia = true;
    for (const m of ["queda", "sem_recibo", 422, 404, 500] as const) {
      modo = m;
      await expect(entregar()).rejects.toThrow();
      const l = await linha();
      expect(l.delivered_at).toBeNull();
      expect(l.delivery_error).toBeTruthy();
    }
    expect(await filaAgora()).toBe(0);
    expect(recebidos).toEqual([]);
  });

  it("um aviso recusado não segura os demais", async () => {
    recusada = randomUUID();
    const seguinte = randomUUID();
    for (const [user_id, erased_at] of [
      [recusada, "2026-01-01T00:00:00.000Z"],
      [seguinte, "2026-02-01T00:00:00.000Z"],
    ] as const)
      await migrator
        .insertInto("pair_erasure_notices")
        .values({
          organization_id: org,
          origin: "cmcrm",
          user_id,
          erased_at,
          created_at: erased_at,
        } as never)
        .execute();
    await migrator
      .updateTable("pair_erasure_notices")
      .set({ delivered_at: new Date().toISOString() })
      .where("organization_id", "=", org)
      .where("user_id", "=", pessoa)
      .execute();
    modo = "normal";
    expect(await filaAgora()).toBe(1);
    expect(recebidos.at(-1)?.chave).toBe(`erasure:${seguinte}`);
    await migrator
      .deleteFrom("pair_erasure_notices")
      .where("organization_id", "=", org)
      .where("user_id", "!=", pessoa)
      .execute();
    await migrator
      .updateTable("pair_erasure_notices")
      .set({ delivered_at: null })
      .where("organization_id", "=", org)
      .execute();
    recebidos.length = 0;
  });

  it("quando o outro lado responde com recibo, sai sozinho, uma vez, só id e instante", async () => {
    modo = "normal";
    expect(await filaAgora()).toBe(1);
    expect(await entregar()).toBe("nada");
    expect(recebidos).toEqual([
      {
        chave: `erasure:${pessoa}`,
        corpo: { schema_version: 1, user_id: pessoa, erased_at: "2026-12-30T16:00:00.000Z" },
      },
    ]);
    const l = await linha();
    expect(l.delivered_at).not.toBeNull();
    expect(l.delivery_error).toBeNull();
  });
});
