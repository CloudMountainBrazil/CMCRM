import { fileURLToPath } from "node:url";
import path from "node:path";
import { config } from "dotenv";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { sql } from "kysely";
import { createDb, createPool } from "../src/db.js";
import { gravarKeysetGuardado, lerKeysetGuardado } from "../src/license-keyset.js";

/**
 * D18, persistência do keyset (migration 0143) contra o Postgres de TESTE (porta 5546). Quem decide
 * se um keyset vale é `avaliarKeyset` (temporal/test/license-keyset.spec.ts); aqui só se prova que o
 * banco guarda, devolve e NUNCA recua a versão. Termina restaurando a linha única como estava.
 */
const here = path.dirname(fileURLToPath(import.meta.url));
config({ path: path.resolve(here, "../.env.test"), quiet: true });
if (!process.env.MIGRATOR_DATABASE_URL?.includes(`:${process.env.CMCRM_TEST_PG_PORT ?? "5546"}/`)) {
  throw new Error(
    "MIGRATOR_DATABASE_URL não aponta para o banco de TESTE (porta 5546) — abortando.",
  );
}
const pool = createPool(process.env.APP_DATABASE_URL!, 2);
const db = createDb(pool);
const adminPool = createPool(process.env.MIGRATOR_DATABASE_URL!, 1);
const admin = createDb(adminPool);
let existia = false;

const ks = (version: number) => ({
  type: "cmsaas.license_keyset",
  schema_version: 1,
  version,
  issued_at: "2026-12-10T00:00:00.000Z",
  root_kid: "r",
  license_public_keys: [],
});
const zerar = () =>
  sql`update platform_installation_status set license_keyset = null, license_keyset_signature = null, license_keyset_version = 0, license_keyset_applied_at = null`.execute(
    admin,
  );

beforeAll(async () => {
  existia = !!(await admin
    .selectFrom("platform_installation_status")
    .select("id")
    .where("id", "=", "singleton")
    .executeTakeFirst());
  if (existia) await zerar();
});
afterAll(async () => {
  if (existia) await zerar();
  else await sql`delete from platform_installation_status where id = 'singleton'`.execute(admin);
  await pool.end();
  await adminPool.end();
});

describe("keyset guardado em platform_installation_status", () => {
  it("nada guardado → null; grava e relê o mesmo conteúdo, assinatura e versão (cria a linha única se faltar)", async () => {
    expect(await lerKeysetGuardado(db)).toBeNull();
    expect(
      await gravarKeysetGuardado(db, { keyset: ks(2), signatureB64: "sig2", version: 2 }),
    ).toBe(true);
    expect(await lerKeysetGuardado(db)).toEqual({
      keyset: ks(2),
      signatureB64: "sig2",
      version: 2,
    });
  });
  it("nunca recua nem regrava a mesma versão", async () => {
    expect(
      await gravarKeysetGuardado(db, { keyset: ks(1), signatureB64: "sig1", version: 1 }),
    ).toBe(false);
    await gravarKeysetGuardado(db, { keyset: ks(2), signatureB64: "outra", version: 2 });
    expect((await lerKeysetGuardado(db))?.signatureB64).toBe("sig2");
  });
  it("versão maior substitui; `substituirInvalido` troca com versão igual ou maior, NUNCA menor", async () => {
    expect(
      await gravarKeysetGuardado(db, { keyset: ks(5), signatureB64: "sig5", version: 5 }),
    ).toBe(true);
    expect((await lerKeysetGuardado(db))?.version).toBe(5);
    expect(
      await gravarKeysetGuardado(db, {
        keyset: ks(3),
        signatureB64: "sig3",
        version: 3,
        substituirInvalido: true,
      }),
    ).toBe(false); // rebaixamento: o guardado (v5) segue
    expect((await lerKeysetGuardado(db))?.version).toBe(5);
    expect(
      await gravarKeysetGuardado(db, {
        keyset: ks(5),
        signatureB64: "sig5b",
        version: 5,
        substituirInvalido: true,
      }),
    ).toBe(true); // mesma versão, guardado inválido neste build: substitui
    expect((await lerKeysetGuardado(db))?.signatureB64).toBe("sig5b");
    expect(
      await gravarKeysetGuardado(db, {
        keyset: ks(6),
        signatureB64: "sig6",
        version: 6,
        substituirInvalido: true,
      }),
    ).toBe(true);
  });
  it("keyset NULL com versão > 0 é devolvido (o chamador o trata como inválido); versão 0 e NULL = nada", async () => {
    await sql`update platform_installation_status set license_keyset = null, license_keyset_version = 4`.execute(
      admin,
    );
    expect(await lerKeysetGuardado(db)).toEqual({
      keyset: null,
      signatureB64: expect.anything(),
      version: 4,
    });
    await zerar();
    expect(await lerKeysetGuardado(db)).toBeNull();
  });
});
