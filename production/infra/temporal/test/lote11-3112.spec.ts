import { randomBytes, randomUUID, generateKeyPairSync, sign } from "node:crypto";
import { fileURLToPath } from "node:url";
import path from "node:path";
import { config } from "dotenv";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { createDb, createPool, type Database } from "db";
import { encryptSecret } from "integrations-security";
import type { Kysely } from "kysely";

/**
 * LOTE11 (REVISAO-10): bloqueio que só cai com licença assinada mais nova, licença da própria
 * instalação, resposta repetida, faturamento assinado, comando que não executa e notas da versão.
 * Postgres de TESTE; só a rede com o CMSaaS e a conferência das assinaturas são substituídas.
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

const conferencia = vi.hoisted(() => ({ faturamento: true }));
const submitMock = vi.fn();
const ackMock = vi.fn(async (..._a: unknown[]) => ({ status: 200, ok: true }));
const notasMock = vi.fn(
  async (..._a: unknown[]): Promise<{ ok: boolean; notes?: string; version?: string }> => ({
    ok: true,
    notes: "notas",
    version: "v-1",
  }),
);
vi.mock("../src/platform/cmsaas-client.js", async (importOriginal) => {
  const original = await importOriginal<typeof import("../src/platform/cmsaas-client.js")>();
  return {
    ...original,
    submitHeartbeat: (...a: unknown[]) => submitMock(...a),
    ackCommand: (...a: unknown[]) => ackMock(...a),
    fetchReleaseNotes: (...a: unknown[]) => notasMock(...a),
    verificarLicencaComLog: () => true,
    verifyCommandsSignature: () => true,
    verifyMessagesSignature: () => true,
    verifyIaKbBillingSignature: () => conferencia.faturamento,
  };
});
// O scan real chama o registro de pacotes a cada sinal; aqui ele não é o assunto.
vi.mock("../src/platform/vulnerability-scan.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../src/platform/vulnerability-scan.js")>()),
  rodarScanDeVulnerabilidade: async () => null,
}));
vi.mock("../src/platform/services-check.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../src/platform/services-check.js")>()),
  coletarStatusDosServicos: async () => [],
}));
const cliente = await vi.importActual<typeof import("../src/platform/cmsaas-client.js")>(
  "../src/platform/cmsaas-client.js",
);
const { runCmsaasHeartbeat } = await import("../src/activities.js");

let db: Kysely<Database>;
let admin: Kysely<Database>;
const LOCK_INSTALACAO = 7144001;
let conexaoDoLock: Awaited<ReturnType<ReturnType<typeof createPool>["connect"]>> | undefined;

async function limpar() {
  await admin.deleteFrom("platform_installation_status").where("id", "=", "singleton").execute();
  await admin.deleteFrom("platform_update_state").where("id", "=", "singleton").execute();
  await admin.deleteFrom("platform_commands").where("cmsaas_command_id", "like", "l11-%").execute();
  await admin.deleteFrom("platform_cmsaas_credential").where("id", "=", "singleton").execute();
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
  ackMock.mockClear();
  notasMock.mockClear();
  conferencia.faturamento = true;
  await limpar();
});
afterAll(async () => {
  await conexaoDoLock?.query("select pg_advisory_unlock($1)", [LOCK_INSTALACAO]);
  conexaoDoLock?.release();
  await db.destroy();
  await admin.destroy();
});

interface Opcoes {
  instalacao?: string;
  bloqueio?: "read_only" | "full_lockout" | null;
  comandos?: { id: string; type: string; payload?: unknown }[];
  release?: string;
}
function resposta(emitida: string, o: Opcoes = {}) {
  const release = o.release ?? "1";
  return {
    status: 200,
    data: {
      success: true,
      license: {
        installation_id: o.instalacao ?? "inst-minha",
        customer_name: "Cliente",
        customer_city: null,
        customer_state: null,
        customer_logo_base64: null,
        status: "active",
        block_mode: o.bloqueio ?? null,
        modules: ["crm"],
        plan_name: "Plano",
        contract_start_date: null,
        contract_end_date: null,
        issued_at: emitida,
        valid_until: "2026-01-02T00:00:00.000Z",
      },
      signature: "AAAA",
      commands: o.comandos ?? [],
      commands_signature_v2: "AAAA",
      latest_release: {
        id: `rel-${release}`,
        version: `v-${release}`,
        channel: "stable",
        code_ref: `ref-${release}`,
        published_at: null,
      },
      ia_kb_billing: { marca: emitida, cycle_billed_cost_usd: 1 },
      ia_kb_billing_signature: "AAAA",
    },
  };
}
const T1 = "2026-12-01T00:00:00.000Z";
const T2 = "2026-12-02T00:00:00.000Z";
const T3 = "2026-12-03T00:00:00.000Z";

async function sinal(r: unknown) {
  submitMock.mockResolvedValueOnce(r);
  return runCmsaasHeartbeat();
}
const estado = () =>
  db
    .selectFrom("platform_installation_status")
    .selectAll()
    .where("id", "=", "singleton")
    .executeTakeFirstOrThrow();
const oferta = () =>
  db
    .selectFrom("platform_update_state")
    .selectAll()
    .where("id", "=", "singleton")
    .executeTakeFirst();
const comando = (id: string) =>
  db
    .selectFrom("platform_commands")
    .selectAll()
    .where("cmsaas_command_id", "=", id)
    .executeTakeFirst();
const ackDe = (id: string) =>
  ackMock.mock.calls.filter((c) => c[1] === id).map((c) => (c[2] as { status: string }).status);

describe("M1: o bloqueio só cai com licença assinada mais nova que o solte", () => {
  it("erro, resposta sem licença e resposta antiga mantêm; a mais nova solta", async () => {
    await sinal(resposta(T2, { bloqueio: "full_lockout" }));
    await sinal({ status: 500, data: { success: false } });
    await sinal({ status: 200, data: { success: true } });
    await sinal(resposta(T1));
    await sinal(resposta(T2));
    expect((await estado()).block_mode).toBe("full_lockout");
    await sinal(resposta(T3));
    expect((await estado()).block_mode).toBeNull();
  });
});

describe("LOTE13: a chave gravada durante o bloqueio não solta nada sozinha", () => {
  // Como a tela grava: o `updated_at` avança a cada gravação.
  const gravar = (chave: string) => {
    const valores = {
      api_key_encrypted: encryptSecret(chave),
      updated_at: new Date().toISOString(),
    };
    return admin
      .insertInto("platform_cmsaas_credential")
      .values({ id: "singleton", ...valores })
      .onConflict((c) => c.column("id").doUpdateSet(valores))
      .execute();
  };

  it("chave errada e chave alheia que bloqueia mantêm; só licença mais nova que libere solta", async () => {
    await sinal(resposta(T1, { bloqueio: "full_lockout" }));
    const porChave: Record<string, unknown> = {
      "chave-errada-1234": { status: 401, data: { success: false } },
      // LOTE14 (A2): a licença assinada da chave nova vale; esta também bloqueia.
      "chave-alheia-1234": resposta(T2, { instalacao: "inst-alheia", bloqueio: "full_lockout" }),
      "chave-certa-12345": resposta(T3),
    };
    const usadas: string[] = [];
    submitMock.mockImplementation(async (opts: { apiKey: string }) => {
      usadas.push(opts.apiKey);
      return porChave[opts.apiKey];
    });
    for (const chave of ["chave-errada-1234", "chave-alheia-1234"]) {
      await gravar(chave);
      expect((await runCmsaasHeartbeat()).ok).toBe(chave === "chave-alheia-1234");
      expect((await estado()).block_mode).toBe("full_lockout");
    }
    await gravar("chave-certa-12345");
    expect((await runCmsaasHeartbeat()).ok).toBe(true);
    expect((await estado()).block_mode).toBeNull();
    // O worker usou a chave gravada na tela, não a do ambiente.
    expect(usadas).toEqual(Object.keys(porChave));
  });
});

describe("M2: licença da própria instalação e resposta atual", () => {
  it("licença de outra instalação, mesmo mais nova, não entra nem traz versão ou comando", async () => {
    await sinal(resposta(T1, { bloqueio: "read_only" }));
    const id = `l11-${randomUUID()}`;
    const r = await sinal(
      resposta(T2, {
        instalacao: "inst-alheia",
        release: "9",
        comandos: [{ id, type: "force_log_collection" }],
      }),
    );
    expect(r.ok).toBe(false);
    const e = await estado();
    expect(e.installation_id).toBe("inst-minha");
    expect(e.block_mode).toBe("read_only");
    expect(e.last_heartbeat_error).toContain("outra instalação");
    expect((await oferta())?.latest_release_id).toBe("rel-1");
    expect((await comando(id))?.outcome).toBe("recusado_assinatura");
    expect(ackDe(id)).toEqual([]);
  });

  it("resposta antiga ou repetida não reoferece versão nem repete comando", async () => {
    await sinal(resposta(T2, { release: "2" }));
    for (const emitida of [T1, T2]) {
      const id = `l11-${randomUUID()}`;
      await sinal(
        resposta(emitida, { release: "1", comandos: [{ id, type: "force_log_collection" }] }),
      );
      expect((await oferta())?.latest_release_id).toBe("rel-2");
      expect((await comando(id))?.outcome).toBe("recusado_assinatura");
      expect(ackDe(id)).toEqual([]);
    }
    expect(submitMock).toHaveBeenCalledTimes(3);
  });

  it("duas respostas ao mesmo tempo: fica a mais nova", async () => {
    await sinal(resposta(T1));
    submitMock
      .mockResolvedValueOnce(resposta(T3, { bloqueio: "full_lockout" }))
      .mockResolvedValueOnce(resposta(T2));
    await Promise.all([runCmsaasHeartbeat(), runCmsaasHeartbeat()]);
    expect((await estado()).block_mode).toBe("full_lockout");
  });
});

describe("B2: sem licença aceita é falha", () => {
  it("200 sem licença e resposta repetida contam falha e não zeram a contagem", async () => {
    await sinal(resposta(T1));
    const sem = await sinal({ status: 200, data: { success: true } });
    expect(sem.ok).toBe(false);
    const repetida = await sinal(resposta(T1));
    expect(repetida.ok).toBe(false);
    const e = await estado();
    expect(Number(e.heartbeat_failures)).toBe(2);
    expect(e.last_heartbeat_ok).toBe(false);
    expect(e.last_heartbeat_error).toContain("repetida");
  });
});

describe("M3: faturamento sem assinatura não entra", () => {
  it("sem assinatura que confira, a coluna do faturamento fica como estava", async () => {
    await sinal(resposta(T1));
    conferencia.faturamento = false;
    await sinal(resposta(T2));
    expect((await estado()).ia_kb_billing).toMatchObject({ marca: T1 });
  });

  it("o verificador real amarra instalação, instante e valor", () => {
    const par = generateKeyPairSync("ed25519");
    const ctx = {
      estado: { tipo: "nenhum" } as const,
      legada: par.publicKey.export({ type: "spki", format: "der" }).toString("base64"),
    };
    const licenca = { installation_id: "inst-minha", issued_at: T1 };
    const valor = { cycle_billed_cost_usd: 3 };
    const assinatura = sign(
      null,
      Buffer.from(
        cliente.canonicalJsonDeep({
          type: "cmsaas.ia_kb_billing",
          installation_id: "inst-minha",
          issued_at: T1,
          ia_kb_billing: valor,
        }),
      ),
      par.privateKey,
    ).toString("base64");
    const confere = (l: typeof licenca, v: unknown, s: string | undefined) =>
      cliente.verifyIaKbBillingSignature(v, l, s, undefined, ctx);
    expect(confere(licenca, valor, assinatura)).toBe(true);
    expect(confere(licenca, valor, undefined)).toBe(false);
    expect(confere({ ...licenca, issued_at: T2 }, valor, assinatura)).toBe(false);
    expect(confere({ ...licenca, installation_id: "outra" }, valor, assinatura)).toBe(false);
    expect(confere(licenca, { cycle_billed_cost_usd: 0 }, assinatura)).toBe(false);
  });
});

describe("B1: comando que não executa não é confirmado como concluído", () => {
  it.each(["force_kb_sync", "tipo_novo", "apply_update"])("%s", async (type) => {
    const id = `l11-${randomUUID()}`;
    await sinal(resposta(T1, { comandos: [{ id, type, payload: {} }] }));
    expect(ackDe(id)).toEqual(["failed"]);
    expect((await comando(id))?.outcome).not.toBe("executado");
  });

  it("registro antigo de apply_update 'executado' sem confirmação sai como failed", async () => {
    const id = `l11-${randomUUID()}`;
    await db
      .insertInto("platform_commands")
      .values({
        id: randomUUID(),
        cmsaas_command_id: id,
        type: "apply_update",
        payload: null,
        outcome: "executado",
        outcome_detail: "NÃO aplicado",
      })
      .execute();
    await sinal(resposta(T1, { comandos: [{ id, type: "apply_update" }] }));
    expect(ackDe(id)).toEqual(["failed"]);
  });

  it("comando de forçar que chega no reenvio executa antes de ser confirmado", async () => {
    const [a, b] = [`l11-${randomUUID()}`, `l11-${randomUUID()}`];
    submitMock
      .mockResolvedValueOnce(resposta(T1, { comandos: [{ id: a, type: "force_log_collection" }] }))
      .mockResolvedValueOnce(resposta(T2, { comandos: [{ id: b, type: "force_log_collection" }] }));
    await runCmsaasHeartbeat();
    expect((await comando(b))?.outcome).toBe("executado");
    expect(ackDe(b)).toEqual(["completed"]);
    expect(submitMock).toHaveBeenCalledTimes(2);
  });

  it("reenvio com resposta repetida não executa o que veio nela", async () => {
    const [a, b] = [`l11-${randomUUID()}`, `l11-${randomUUID()}`];
    submitMock
      .mockResolvedValueOnce(resposta(T1, { comandos: [{ id: a, type: "force_log_collection" }] }))
      .mockResolvedValueOnce(resposta(T1, { comandos: [{ id: b, type: "force_log_collection" }] }));
    await runCmsaasHeartbeat();
    expect((await comando(b))?.outcome).toBe("recusado_assinatura");
    expect(ackDe(b)).toEqual([]);
  });
});

describe("B3: notas só da versão conferida", () => {
  it("notas que dizem ser de outra versão não são gravadas; versão nova limpa as antigas", async () => {
    await sinal(resposta(T1, { release: "1" }));
    expect((await oferta())?.latest_release_notes_md).toBe("notas");
    await sinal(resposta(T2, { release: "2" }));
    expect((await oferta())?.latest_release_notes_md).toBeNull();
  });
});
