import { randomBytes, randomUUID } from "node:crypto";
import { fileURLToPath } from "node:url";
import path from "node:path";
import { config } from "dotenv";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { createDb, createPool, aplicarChaveDaLicenca, lerEstadoDoPar, type Database } from "db";
import type { Kysely } from "kysely";

/**
 * U-INT-17 (QA F2, 08/11/2026, INT-006): `runCmsaasHeartbeat` só reverificava o par com o
 * PreSales (`verificarParDoPresales`) quando `aplicarChaveDaLicenca` devolvia estado "recebida"
 * (chave nova/repareamento) -- e como a licença nunca verifica neste ambiente de teste (CMCRM
 * nunca tem a privada do CMSaaS, mesma guarda de `cmsaas-license-public-key.spec.ts`), esse
 * ramo também nunca roda em produção sem repareamento manual: o retrato do par (`verified_at`,
 * `queue_enabled`) ficava congelado desde o último pareamento, mesmo com o par ativo e
 * saudável -- é exatamente o "última verificação é de 23/09/2026" do achado. O conserto chama
 * `verificarParDoPresales` em TODO heartbeat, fora do `if (license)`. Este teste prova que ela
 * roda duas vezes em dois heartbeats consecutivos sem nenhuma chave nova chegar no meio --
 * antes do conserto, a segunda chamada não acontecia.
 *
 * `submitHeartbeat` (CMSaaS) e `verificarPar` (PreSales) são mockados -- são as duas chamadas de
 * rede reais; o resto (banco, `platform_presales_pair`) é o Postgres de TESTE de verdade, mesmo
 * padrão de `finalize-digest-idempotency.spec.ts`.
 */
const here = path.dirname(fileURLToPath(import.meta.url));
config({ path: path.resolve(here, "../../../packages/db/.env.test"), quiet: true });
config({ path: path.resolve(here, "../.env"), quiet: true });

if (!process.env.APP_DATABASE_URL?.includes(`:${process.env.CMCRM_TEST_PG_PORT ?? "5546"}/`)) {
  throw new Error(
    "APP_DATABASE_URL não aponta para o banco de TESTE (porta 5546) — abortando (mesma guarda dos demais specs de infra/temporal).",
  );
}

process.env.INTEGRATIONS_TOKEN_ENCRYPTION_KEY ??= randomBytes(32).toString("base64");
process.env.PRESALES_BASE_URL ??= "https://presales-dev-01.fake-tailnet.ts.net";
process.env.CMSAAS_INSTALLATION_API_KEY ??= "chave-cmsaas-de-teste";

const submitHeartbeatMock = vi.fn(async () => ({
  status: 200,
  data: { success: true as const },
}));
vi.mock("../src/platform/cmsaas-client.js", async (importOriginal) => {
  const original = await importOriginal<typeof import("../src/platform/cmsaas-client.js")>();
  return {
    ...original,
    submitHeartbeat: (...args: unknown[]) => submitHeartbeatMock(...(args as [])),
    verificarLicencaComLog: () => true,
  };
});

const verificarParMock = vi.fn(async () => ({
  status: 200,
  corpo: {
    installation_id: "inst-presales-teste",
    customer_id: "cust-teste",
    environment: "development",
    product: "presales",
    queue_enabled: true,
  },
  bruto: "",
}));
vi.mock("../src/presales/port-client.js", async (importOriginal) => {
  const original = await importOriginal<typeof import("../src/presales/port-client.js")>();
  return { ...original, verificarPar: (...args: unknown[]) => verificarParMock(...(args as [])) };
});

const { runCmsaasHeartbeat } = await import("../src/activities.js");

const CHAVE = "fleet_pair_TESTE_cccccccccccccccccccccccccccccccccccccccc";
let db: Kysely<Database>;
// `platform_installation_status` não concede DELETE a `cmcrm_app` (só INSERT/UPDATE da própria
// linha singleton, mesmo motivo do `getMigratorDb()` em `platform-operations.spec.ts`) -- a
// limpeza dessa tabela precisa do papel do migrator.
let migratorDb: Kysely<Database>;

// Os specs que apagam/escrevem a linha singleton de `platform_installation_status` rodam em
// paralelo entre arquivos e se atropelam; este lock de sessão (mesma chave nos dois) os serializa.
const LOCK_INSTALACAO = 7144001;
let conexaoDoLock: Awaited<ReturnType<ReturnType<typeof createPool>["connect"]>> | undefined;
async function travarInstalacao(url: string) {
  conexaoDoLock = await createPool(url, 1).connect();
  await conexaoDoLock.query("select pg_advisory_lock($1)", [LOCK_INSTALACAO]);
}
async function soltarInstalacao() {
  await conexaoDoLock?.query("select pg_advisory_unlock($1)", [LOCK_INSTALACAO]);
  conexaoDoLock?.release();
}

beforeAll(async () => {
  await travarInstalacao(process.env.MIGRATOR_DATABASE_URL!);
  db = createDb(createPool(process.env.APP_DATABASE_URL!, 2));
  migratorDb = createDb(createPool(process.env.MIGRATOR_DATABASE_URL!, 2));
});

afterEach(async () => {
  submitHeartbeatMock.mockClear();
  verificarParMock.mockClear();
  await db.deleteFrom("platform_presales_pair").where("id", "=", "singleton").execute();
  await migratorDb
    .deleteFrom("platform_installation_status")
    .where("id", "=", "singleton")
    .execute();
});

afterAll(async () => {
  await soltarInstalacao();
  await db.destroy();
  await migratorDb.destroy();
});

describe("runCmsaasHeartbeat reverifica o par com o PreSales a cada rodada (U-INT-17/INT-006)", () => {
  it("chama verificarPar em DOIS heartbeats seguidos sem chave nova no meio, e atualiza verified_at nos dois", async () => {
    await aplicarChaveDaLicenca(db, { pair_key: CHAVE, environment: "development" });

    await runCmsaasHeartbeat();
    expect(verificarParMock).toHaveBeenCalledTimes(1);
    const primeiro = await lerEstadoDoPar(db);
    expect(primeiro.verifiedAt).toBeTruthy();
    expect(primeiro.queueEnabled).toBe(true);

    // Nenhuma chave nova chega aqui (a licença não verifica neste ambiente de teste, então
    // `aplicarChaveDaLicenca` nem é chamada pelo próprio heartbeat) -- é exatamente o cenário do
    // achado: par parado, sem repareamento, só o tempo passando entre heartbeats.
    await new Promise((resolve) => setTimeout(resolve, 5));
    await runCmsaasHeartbeat();

    // Antes do conserto, esta segunda chamada não acontecia -- só a primeira, disparada pelo
    // "recebida" do pareamento inicial.
    expect(verificarParMock).toHaveBeenCalledTimes(2);
    const segundo = await lerEstadoDoPar(db);
    expect(new Date(segundo.verifiedAt!).getTime()).toBeGreaterThan(
      new Date(primeiro.verifiedAt!).getTime(),
    );
  });
});

describe("falha de rede no sinal de vida não fica muda", () => {
  const estado = () =>
    db
      .selectFrom("platform_installation_status")
      .select([
        "last_heartbeat_ok",
        "last_heartbeat_error",
        "last_heartbeat_at",
        "heartbeat_failures",
        "heartbeat_failing_since",
      ])
      .where("id", "=", "singleton")
      .executeTakeFirstOrThrow();

  it("grava a falha com a hora, conta as seguidas e zera no sucesso", async () => {
    const semRede = Object.assign(new TypeError("fetch failed"), { cause: { code: "ENOTFOUND" } });
    const orgId = randomUUID();
    const slug = `sinal-${orgId.slice(0, 8)}`;
    await migratorDb
      .insertInto("organizations")
      .values({ id: orgId, name: "Sinal de vida (teste)", slug })
      .execute();
    await migratorDb
      .insertInto("users")
      .values({
        organization_id: orgId,
        email: `admin@${slug}.test`,
        name: "Admin",
        role: "org_admin",
        is_master_email: false,
      })
      .execute();
    for (let i = 0; i < 3; i += 1) {
      submitHeartbeatMock.mockRejectedValueOnce(semRede);
      await expect(runCmsaasHeartbeat()).rejects.toThrow("fetch failed");
    }
    const falhando = await estado();
    expect(falhando.last_heartbeat_ok).toBe(false);
    expect(falhando.last_heartbeat_error).toContain("ENOTFOUND");
    expect(falhando.last_heartbeat_at).toBeTruthy();
    expect(Number(falhando.heartbeat_failures)).toBe(3);
    expect(falhando.heartbeat_failing_since).toBeTruthy();
    const avisos = await migratorDb
      .selectFrom("notifications")
      .select("title")
      .where("organization_id", "=", orgId)
      .execute();
    expect(avisos).toEqual([{ title: "A verificação da licença está falhando" }]);

    // LOTE11: sucesso é licença aceita; um 200 sem licença segue contando como falha.
    submitHeartbeatMock.mockResolvedValueOnce({
      status: 200,
      data: {
        success: true as const,
        license: {
          installation_id: (falhando.installation_id as string | null) ?? "inst-sinal",
          status: "active",
          block_mode: null,
          modules: [],
          issued_at: new Date().toISOString(),
          valid_until: new Date(Date.now() + 86_400_000).toISOString(),
        },
        signature: "AAAA",
      },
    } as never);
    await runCmsaasHeartbeat();
    const depois = await estado();
    expect(depois.last_heartbeat_ok).toBe(true);
    expect(Number(depois.heartbeat_failures)).toBe(0);
    expect(depois.heartbeat_failing_since).toBeNull();
  });
});
