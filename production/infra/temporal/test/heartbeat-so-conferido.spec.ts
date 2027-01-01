import { randomBytes, randomUUID } from "node:crypto";
import { fileURLToPath } from "node:url";
import path from "node:path";
import { config } from "dotenv";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { createDb, createPool, type Database } from "db";
import type { Kysely } from "kysely";

/**
 * LOTE9: nada vindo do CMSaaS é gravado antes de a assinatura conferir. O banco é o Postgres de
 * TESTE; só a rede com o CMSaaS é substituída. Sem a privada do CMSaaS, a assinatura "boa" é
 * simulada trocando o verificador; a recusa usa o verificador REAL.
 */
const here = path.dirname(fileURLToPath(import.meta.url));
config({ path: path.resolve(here, "../../../packages/db/.env.test"), quiet: true });
config({ path: path.resolve(here, "../.env"), quiet: true });
if (!process.env.APP_DATABASE_URL?.includes(`:${process.env.CMCRM_TEST_PG_PORT ?? "5546"}/`)) {
  throw new Error("APP_DATABASE_URL não aponta para o banco de TESTE — abortando.");
}
process.env.INTEGRATIONS_TOKEN_ENCRYPTION_KEY ??= randomBytes(32).toString("base64");
process.env.PRESALES_BASE_URL ??= "https://presales-dev-01.fake-tailnet.ts.net";
process.env.CMSAAS_INSTALLATION_API_KEY ??= "chave-cmsaas-de-teste";

const conferencia = vi.hoisted(() => ({ licenca: false, comandos: false }));
const submitMock = vi.fn();
const notasMock = vi.fn(async () => ({ ok: true, notes: "notas da versão conferida", version: "v-boa" }));
vi.mock("../src/platform/cmsaas-client.js", async (importOriginal) => {
  const original = await importOriginal<typeof import("../src/platform/cmsaas-client.js")>();
  return {
    ...original,
    submitHeartbeat: (...a: unknown[]) => submitMock(...a),
    fetchReleaseNotes: (...a: unknown[]) => notasMock(...(a as [])),
    verificarLicencaComLog: (...a: Parameters<typeof original.verificarLicencaComLog>) =>
      conferencia.licenca || original.verificarLicencaComLog(...a),
    verifyIaKbBillingSignature: () => conferencia.licenca,
    verifyCommandsSignature: (...a: Parameters<typeof original.verifyCommandsSignature>) =>
      conferencia.comandos || original.verifyCommandsSignature(...a),
  };
});
const { runCmsaasHeartbeat } = await import("../src/activities.js");

let db: Kysely<Database>;
let admin: Kysely<Database>;
// Mesma chave dos outros specs que escrevem a linha singleton: não se atropelam.
const LOCK_INSTALACAO = 7144001;
let conexaoDoLock: Awaited<ReturnType<ReturnType<typeof createPool>["connect"]>> | undefined;

async function limpar() {
  await admin.deleteFrom("platform_installation_status").where("id", "=", "singleton").execute();
  await admin.deleteFrom("platform_update_state").where("id", "=", "singleton").execute();
}
beforeAll(async () => {
  conexaoDoLock = await createPool(process.env.MIGRATOR_DATABASE_URL!, 1).connect();
  await conexaoDoLock.query("select pg_advisory_lock($1)", [LOCK_INSTALACAO]);
  db = createDb(createPool(process.env.APP_DATABASE_URL!, 2));
  admin = createDb(createPool(process.env.MIGRATOR_DATABASE_URL!, 2));
  await limpar();
});
afterEach(async () => {
  submitMock.mockReset();
  notasMock.mockClear();
  conferencia.licenca = false;
  conferencia.comandos = false;
  await limpar();
});
afterAll(async () => {
  await conexaoDoLock?.query("select pg_advisory_unlock($1)", [LOCK_INSTALACAO]);
  conexaoDoLock?.release();
  await db.destroy();
  await admin.destroy();
});

function resposta(marca: string, emitida: string) {
  return {
    status: 200,
    data: {
      success: true,
      license: {
        installation_id: "inst-da-casa",
        customer_name: `Cliente ${marca}`,
        customer_city: `Cidade ${marca}`,
        customer_state: "SP",
        customer_logo_base64: null,
        status: "active",
        block_mode: marca === "boa" ? "read_only" : null,
        modules: [`modulo-${marca}`],
        plan_name: `Plano ${marca}`,
        contract_start_date: "2026-01-01",
        contract_end_date: "2027-01-01",
        issued_at: emitida,
        valid_until: "2099-01-01T00:00:00.000Z",
      },
      signature: "AAAA",
      commands: [],
      commands_signature_v2: "AAAA",
      latest_release: {
        id: `rel-${marca}`,
        version: `v-${marca}`,
        channel: "stable",
        code_ref: `ref-${marca}`,
        published_at: null,
      },
      ia_kb_billing: { marca, cycle_billed_cost_usd: 1 },
    },
  };
}

const licenca = () =>
  db
    .selectFrom("platform_installation_status")
    .selectAll()
    .where("id", "=", "singleton")
    .executeTakeFirst();
const versao = () =>
  db
    .selectFrom("platform_update_state")
    .selectAll()
    .where("id", "=", "singleton")
    .executeTakeFirst();

async function conferidaPrimeiro() {
  conferencia.licenca = true;
  conferencia.comandos = true;
  submitMock.mockResolvedValueOnce(resposta("boa", "2026-12-01T00:00:00.000Z"));
  await runCmsaasHeartbeat();
  conferencia.licenca = false;
  conferencia.comandos = false;
  notasMock.mockClear();
}

describe("sinal de vida: só o conferido é gravado", () => {
  it("assinatura que não confere (CMSaaS só com a chave nova) não grava nada e mantém a licença", async () => {
    await conferidaPrimeiro();
    const antes = (await licenca())!;
    const versaoAntes = (await versao())!;

    submitMock.mockResolvedValueOnce(resposta("forjada", "2026-12-02T00:00:00.000Z"));
    const r = await runCmsaasHeartbeat();

    expect(r.licenseVerified).toBe(false);
    const depois = (await licenca())!;
    for (const campo of [
      "installation_id",
      "customer_name",
      "customer_city",
      "customer_state",
      "license_status",
      "block_mode",
      "modules",
      "plan_name",
      "contract_start_date",
      "contract_end_date",
      "license_issued_at",
      "license_valid_until",
      "license_verified",
      "license_verified_at",
      "ia_kb_billing",
    ] as const) {
      expect(depois[campo], campo).toEqual(antes[campo]);
    }
    expect(depois.last_heartbeat_error).toContain("Não deu para confirmar que a resposta veio do CMSaaS");
    expect(Number(depois.heartbeat_failures)).toBe(1);
    const versaoDepois = (await versao())!;
    expect(versaoDepois.latest_release_id).toBe("rel-boa");
    expect(versaoDepois.latest_release_code_ref).toBe("ref-boa");
    expect(versaoDepois.latest_release_seen_at).toEqual(versaoAntes.latest_release_seen_at);
    expect(notasMock).not.toHaveBeenCalled();
  });

  it("primeiro sinal de vida sem conferir: nenhuma oferta, nenhuma nota, nenhum dado", async () => {
    submitMock.mockResolvedValueOnce(resposta("forjada", "2026-12-02T00:00:00.000Z"));
    await runCmsaasHeartbeat();
    expect((await licenca())!.installation_id).toBeNull();
    expect((await licenca())!.ia_kb_billing).toBeNull();
    expect((await versao())?.latest_release_id ?? null).toBeNull();
    expect(notasMock).not.toHaveBeenCalled();
  });

  it("licença conferida e versão sem conferir: aplica a licença e não a versão", async () => {
    await conferidaPrimeiro();
    conferencia.licenca = true;
    submitMock.mockResolvedValueOnce(resposta("forjada", "2026-12-02T00:00:00.000Z"));
    await runCmsaasHeartbeat();
    expect((await licenca())!.plan_name).toBe("Plano forjada");
    expect((await versao())!.latest_release_id).toBe("rel-boa");
  });

  it("resposta antiga reapresentada não troca versão nem faturamento", async () => {
    await conferidaPrimeiro();
    conferencia.licenca = true;
    conferencia.comandos = true;
    submitMock.mockResolvedValueOnce(resposta("velha", "2026-11-01T00:00:00.000Z"));
    await runCmsaasHeartbeat();
    expect((await licenca())!.ia_kb_billing).toMatchObject({ marca: "boa" });
    expect((await versao())!.latest_release_id).toBe("rel-boa");
  });

  it("o texto de erro da resposta (sem assinatura) não é gravado nem devolvido", async () => {
    submitMock.mockResolvedValueOnce({
      status: 401,
      data: { success: false, message: `ligue para 0800-golpe ${randomUUID()}` },
    });
    const r = await runCmsaasHeartbeat();
    expect((await licenca())!.last_heartbeat_error).toContain("401");
    expect((await licenca())!.last_heartbeat_error).not.toContain("golpe");
    expect(r.error).not.toContain("golpe");
  });
});
