import { generateKeyPairSync, randomBytes, randomUUID, sign } from "node:crypto";
import { fileURLToPath } from "node:url";
import path from "node:path";
import { config } from "dotenv";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { createDb, createPool, type Database } from "db";
import { encryptSecret } from "integrations-security";
import type { Kysely } from "kysely";

/**
 * LOTE15 (REVISAO-14): um caso por linha E43…E54 de `LICENCA-ESTADOS.md`, mais os vetores do
 * CMSaaS (positivos e recusas). Postgres de TESTE; a rede é substituída. As assinaturas de
 * comandos, mensagens e notas são conferidas de verdade, com um par de chaves gerado aqui.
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

const par = generateKeyPairSync("ed25519");
const ctx = {
  estado: { tipo: "nenhum" } as const,
  legada: par.publicKey.export({ type: "spki", format: "der" }).toString("base64"),
};

const submitMock = vi.fn();
const ackMock = vi.fn(async (..._a: unknown[]) => ({ status: 200, ok: true }));
/** O que acontece entre a leitura da chave e o envio (a montagem do corpo fica no meio). */
const antesDeEnviar: (() => Promise<void>)[] = [];

vi.mock("../src/platform/cmsaas-client.js", async (importOriginal) => {
  const o = await importOriginal<typeof import("../src/platform/cmsaas-client.js")>();
  return {
    ...o,
    submitHeartbeat: (...a: unknown[]) => submitMock(...a),
    ackCommand: (...a: unknown[]) => ackMock(...a),
    verificarLicencaComLog: () => true,
    verifyCommandsSignature: (d: Parameters<typeof o.verifyCommandsSignature>[0]) =>
      o.verifyCommandsSignature(d, ctx),
    verifyMessagesSignature: (d: Parameters<typeof o.verifyMessagesSignature>[0]) =>
      o.verifyMessagesSignature(d, ctx),
    fetchReleaseNotes: (opts: Parameters<typeof o.fetchReleaseNotes>[0], id: string) =>
      o.fetchReleaseNotes(opts, id, ctx),
  };
});
vi.mock("../src/platform/heartbeat-payload.js", async (importOriginal) => {
  const o = await importOriginal<typeof import("../src/platform/heartbeat-payload.js")>();
  return {
    ...o,
    montarPayloadDoHeartbeat: async (...a: Parameters<typeof o.montarPayloadDoHeartbeat>) => {
      await antesDeEnviar.shift()?.();
      return o.montarPayloadDoHeartbeat(...a);
    },
  };
});
vi.mock("../src/platform/vulnerability-scan.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../src/platform/vulnerability-scan.js")>()),
  rodarScanDeVulnerabilidade: async () => null,
}));
vi.mock("../src/platform/services-check.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../src/platform/services-check.js")>()),
  coletarStatusDosServicos: async () => [],
}));

const { bloqueioEmVigor } = await import("db");
const cliente = await vi.importActual<typeof import("../src/platform/cmsaas-client.js")>(
  "../src/platform/cmsaas-client.js",
);
const { runCmsaasHeartbeat } = await import("../src/activities.js");
const { default: vetores } = await import("./fixtures/vetores-assinatura.json", {
  with: { type: "json" },
});

let db: Kysely<Database>;
let admin: Kysely<Database>;
const LOCK_INSTALACAO = 7144001;
let conexaoDoLock: Awaited<ReturnType<ReturnType<typeof createPool>["connect"]>> | undefined;

async function limpar() {
  await admin.deleteFrom("platform_installation_status").where("id", "=", "singleton").execute();
  await admin.deleteFrom("platform_update_state").where("id", "=", "singleton").execute();
  await admin.deleteFrom("platform_commands").where("cmsaas_command_id", "like", "l15-%").execute();
  await admin.deleteFrom("platform_messages").where("cmsaas_message_id", "like", "l15-%").execute();
  await admin.deleteFrom("platform_cmsaas_credential").where("id", "=", "singleton").execute();
}
beforeAll(async () => {
  conexaoDoLock = await createPool(process.env.MIGRATOR_DATABASE_URL!, 1).connect();
  await conexaoDoLock.query("select pg_advisory_lock($1)", [LOCK_INSTALACAO]);
  db = createDb(createPool(process.env.APP_DATABASE_URL!, 2));
  admin = createDb(createPool(process.env.MIGRATOR_DATABASE_URL!, 2));
  await limpar();
  const id = randomUUID();
  await admin
    .insertInto("organizations")
    .values({ id, name: "Org l15", slug: `org-l15-${id}` })
    .execute();
});
afterEach(async () => {
  submitMock.mockReset();
  ackMock.mockClear();
  antesDeEnviar.length = 0;
  vi.unstubAllGlobals();
  await limpar();
});
afterAll(async () => {
  await conexaoDoLock?.query("select pg_advisory_unlock($1)", [LOCK_INSTALACAO]);
  conexaoDoLock?.release();
  await db.destroy();
  await admin.destroy();
});

const HORA = 3_600_000;
const MIN = 60_000;
const em = (ms: number) => new Date(Date.now() + ms).toISOString();
const assinar = (v: unknown) =>
  sign(null, Buffer.from(cliente.canonicalJsonDeep(v)), par.privateKey).toString("base64");

const RELEASE = {
  id: "rel-l15",
  version: "9.9.0",
  channel: "stable",
  code_ref: "0".repeat(40),
  published_at: "2026-12-31T23:59:59.000Z",
};
interface Opcoes {
  instalacao?: string;
  bloqueio?: "read_only" | "full_lockout" | null;
  comandos?: { id: string; type: string; payload?: unknown }[];
  mensagens?: { id: string; audience: string; body: string; created_at: string }[];
  release?: typeof RELEASE | null;
  /** `antigo`: sem os campos novos. `outra`: assinados para outra instalação. */
  assinatura?: "novo" | "antigo" | "outra";
}
function resposta(emitida: string, o: Opcoes = {}) {
  const instalacao = o.instalacao ?? "inst-minha";
  const commands = o.comandos ?? [];
  const messages = o.mensagens ?? [];
  const latest_release = o.release ?? null;
  const modo = o.assinatura ?? "novo";
  const amarra = {
    installation_id: modo === "outra" ? "inst-alheia" : instalacao,
    issued_at: emitida,
  };
  return {
    status: 200,
    data: {
      success: true,
      license: {
        installation_id: instalacao,
        customer_name: "Cliente",
        status: "active",
        block_mode: o.bloqueio ?? null,
        modules: ["crm"],
        issued_at: emitida,
        valid_until: new Date(Date.parse(emitida) + 24 * HORA).toISOString(),
      },
      signature: "AAAA",
      commands,
      commands_signature_v2: assinar({ commands, latest_release }),
      latest_release,
      messages,
      messages_signature: assinar({ messages }),
      ...(modo === "antigo"
        ? {}
        : {
            commands_signature_v3: assinar({
              type: "cmsaas.commands",
              ...amarra,
              commands,
              latest_release,
            }),
            messages_signature_v2: assinar({ type: "cmsaas.messages", ...amarra, messages }),
          }),
    },
  };
}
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
const bloqueio = async () => bloqueioEmVigor(await estado());
const marcas = async () =>
  ((await estado()).cmsaas_unsigned ?? {}) as Record<string, { motivo: string }>;
async function gravarChave(quando = new Date()) {
  const valores = {
    api_key_encrypted: encryptSecret("chave-nova-de-teste"),
    updated_at: quando.toISOString(),
  };
  await admin
    .insertInto("platform_cmsaas_credential")
    .values({ id: "singleton", ...valores })
    .onConflict((c) => c.column("id").doUpdateSet(valores))
    .execute();
}
const gravarChaveNoMeio = async () => {
  await new Promise((r) => setTimeout(r, 5));
  await gravarChave();
  await new Promise((r) => setTimeout(r, 5));
};
const chaveGravadaEm = async () =>
  new Date(
    (
      await admin
        .selectFrom("platform_cmsaas_credential")
        .select("updated_at")
        .executeTakeFirstOrThrow()
    ).updated_at,
  ).getTime();
async function base(campos: Record<string, unknown>) {
  await admin.deleteFrom("platform_installation_status").execute();
  await admin
    .insertInto("platform_installation_status")
    .values({
      id: "singleton",
      installation_id: "inst-minha",
      license_status: "active",
      license_verified: true,
      ...campos,
    })
    .execute();
}
const registrosDeRelogio = async () =>
  Number(
    (
      await admin
        .selectFrom("audit_log")
        .select((eb) => eb.fn.countAll<string>().as("n"))
        .where("action", "=", "platform.license.clock_corrected")
        .executeTakeFirstOrThrow()
    ).n,
  );

describe("M1: a chave é gravada depois de lida", () => {
  const bloqueada = () => sinal(resposta(em(-HORA), { bloqueio: "full_lockout" }));

  it("E43 gravada entre a leitura e o envio: a resposta da antiga é ignorada", async () => {
    await bloqueada();
    antesDeEnviar.push(gravarChaveNoMeio);
    const r = await sinal(resposta(em(0), { instalacao: "inst-antiga" }));
    expect(r.ok).toBe(false);
    expect(await bloqueio()).toBe("full_lockout");
    expect((await estado()).installation_id).toBe("inst-minha");
    // Quem pagou entra no sinal seguinte, já com a chave nova.
    expect((await sinal(resposta(em(0), { instalacao: "inst-nova" }))).ok).toBe(true);
    expect(await bloqueio()).toBeNull();
  });
  it("E44 gravada entre o primeiro pedido e o reenvio: o reenvio é ignorado", async () => {
    await bloqueada();
    antesDeEnviar.push(async () => {}, gravarChaveNoMeio);
    submitMock.mockResolvedValueOnce(
      resposta(em(-MIN), {
        bloqueio: "full_lockout",
        comandos: [{ id: `l15-${randomUUID()}`, type: "force_log_collection" }],
      }),
    );
    submitMock.mockResolvedValueOnce(resposta(em(0), { instalacao: "inst-minha" }));
    await runCmsaasHeartbeat();
    expect(submitMock).toHaveBeenCalledTimes(3);
    expect(await bloqueio()).toBe("full_lockout");
  });
});

describe("B1: relógio daqui adiantado e depois corrigido", () => {
  it("E45 chave com data adiantada: a licença entra, a data volta e fica o registro", async () => {
    await base({
      block_mode: "full_lockout",
      license_issued_at: em(-HORA),
      license_verified_at: em(-HORA),
    });
    await gravarChave(new Date(Date.now() + 3 * HORA));
    const antes = await registrosDeRelogio();
    expect((await sinal(resposta(em(0)))).ok).toBe(true);
    expect(await bloqueio()).toBeNull();
    expect(await chaveGravadaEm()).toBeLessThanOrEqual(Date.now());
    expect(await registrosDeRelogio()).toBeGreaterThan(antes);
  });
  const aceiteAdiantado = () =>
    base({
      block_mode: "full_lockout",
      license_issued_at: em(-HORA),
      license_verified_at: em(240 * HORA),
    });
  it("E46 aceite adiantado, grava a chave: a chave nova conta", async () => {
    await aceiteAdiantado();
    await gravarChave();
    const antes = await registrosDeRelogio();
    expect((await sinal(resposta(em(0), { instalacao: "inst-nova" }))).ok).toBe(true);
    expect(await bloqueio()).toBeNull();
    expect(await registrosDeRelogio()).toBeGreaterThan(antes);
  });
  it("E47 aceite adiantado, sem gravar a chave: outra instalação continua recusada", async () => {
    await aceiteAdiantado();
    const r = await sinal(resposta(em(0), { instalacao: "inst-nova" }));
    expect(r.error).toContain("outra instalação");
    expect(await bloqueio()).toBe("full_lockout");
  });
  it("E48 aceite adiantado, resposta repetida: erro na tela, não 'atrasada'", async () => {
    await aceiteAdiantado();
    const r = await sinal(resposta(em(-2 * HORA)));
    expect(r.ok).toBe(false);
    expect(r.error).toContain("repetida");
  });
});

const comando = () => ({ id: `l15-${randomUUID()}`, type: "force_kb_sync" });
const mensagem = () => ({
  id: `l15-${randomUUID()}`,
  audience: "all_users",
  body: "aviso",
  created_at: em(0),
});
const guardada = (id: string) =>
  admin
    .selectFrom("platform_messages")
    .select("signature_ok")
    .where("cmsaas_message_id", "=", id)
    .executeTakeFirstOrThrow();
const registrado = (id: string) =>
  admin
    .selectFrom("platform_commands")
    .select(["outcome", "outcome_detail"])
    .where("cmsaas_command_id", "=", id)
    .executeTakeFirstOrThrow();
const oferta = () =>
  admin
    .selectFrom("platform_update_state")
    .select(["latest_release_version", "latest_release_notes_md"])
    .executeTakeFirst();
const NOTAS = { release_notes_md: "## 9.9.0", version: "9.9.0" };
const notasDoCmsaas = (assinadas: boolean) =>
  vi.stubGlobal("fetch", async () => ({
    status: 200,
    json: async () => ({
      ...NOTAS,
      ...(assinadas
        ? {
            release_notes_signature: assinar({
              type: "cmsaas.release_notes",
              release_id: RELEASE.id,
              ...NOTAS,
            }),
          }
        : {}),
    }),
  }));

describe("S1, S2, S3: só o que vem com a assinatura nova", () => {
  it("E49 CMSaaS antigo: comando e versão não entram; o sinal continua bom", async () => {
    const c = comando();
    const r = await sinal(
      resposta(em(0), { comandos: [c], release: RELEASE, assinatura: "antigo" }),
    );
    expect(r.ok).toBe(true);
    expect((await estado()).last_heartbeat_ok).toBe(true);
    expect((await registrado(c.id)).outcome).toBe("recusado_assinatura");
    expect(ackMock).not.toHaveBeenCalled();
    expect((await oferta())?.latest_release_version ?? null).toBeNull();
    expect((await marcas()).comandos?.motivo).toBe("ausente");
  });
  it("E50 CMSaaS antigo: a mensagem é guardada sem poder ser exibida", async () => {
    const m = mensagem();
    await sinal(resposta(em(0), { mensagens: [m], assinatura: "antigo" }));
    expect((await guardada(m.id)).signature_ok).toBe(false);
    expect((await marcas()).mensagens?.motivo).toBe("ausente");
  });
  it("E51 notas sem assinatura: não gravadas, com a marca", async () => {
    notasDoCmsaas(false);
    await sinal(resposta(em(0), { release: RELEASE }));
    expect((await oferta())?.latest_release_version).toBe("9.9.0");
    expect((await oferta())?.latest_release_notes_md).toBeNull();
    expect((await marcas()).notas?.motivo).toBe("ausente");
  });
  it("E52 CMSaaS novo: tudo entra e a marca some", async () => {
    await sinal(
      resposta(em(-MIN), {
        comandos: [comando()],
        mensagens: [mensagem()],
        release: RELEASE,
        assinatura: "antigo",
      }),
    );
    notasDoCmsaas(true);
    const m = mensagem();
    const c = comando();
    await sinal(resposta(em(0), { comandos: [c], mensagens: [m], release: RELEASE }));
    expect((await registrado(c.id)).outcome).toBe("registrado_sem_executor");
    expect((await guardada(m.id)).signature_ok).toBe(true);
    expect((await oferta())?.latest_release_notes_md).toBe("## 9.9.0");
    expect(await marcas()).toEqual({});
  });
  it("E52c CMSaaS atualizado, sem mensagem nem versão para trazer: as marcas somem", async () => {
    notasDoCmsaas(false);
    await sinal(resposta(em(-2 * MIN), { release: RELEASE }));
    await sinal(resposta(em(-MIN), { mensagens: [mensagem()], assinatura: "antigo" }));
    const nova = resposta(em(0));
    delete (nova.data as Record<string, unknown>).messages_signature_v2;
    await sinal(nova);
    expect(await marcas()).toEqual({});
  });
  it("E52b lista vazia de um CMSaaS antigo não inventa marca", async () => {
    await sinal(resposta(em(0), { assinatura: "antigo" }));
    expect(await marcas()).toEqual({});
  });
  it("E53 assinado para outra instalação: como sem assinatura", async () => {
    const m = mensagem();
    const c = comando();
    await sinal(resposta(em(0), { comandos: [c], mensagens: [m], assinatura: "outra" }));
    expect((await registrado(c.id)).outcome).toBe("recusado_assinatura");
    expect((await guardada(m.id)).signature_ok).toBe(false);
    expect((await marcas()).comandos?.motivo).toBe("invalida");
    expect((await marcas()).mensagens?.motivo).toBe("invalida");
  });
  it("E54 resposta sem licença em formato de licença: a mensagem não é exibida", async () => {
    const m = mensagem();
    const r = resposta(em(0), { mensagens: [m] });
    delete (r.data.license as Record<string, unknown>).modules;
    await sinal(r);
    expect((await guardada(m.id)).signature_ok).toBe(false);
  });
});

describe("vetores do CMSaaS: v3, v2 e notas", () => {
  const chaves = vetores.chaves_diarias_de_teste;
  const contexto = (kid: string) => ({
    estado: { tipo: "nenhum" } as const,
    legada: chaves.find((c) => c.kid === kid)!.public_spki_b64,
  });
  const NOVOS = ["commands_signature_v3", "messages_signature_v2", "release_notes_signature"];
  type V = { nome: string; campo_assinatura: string; verifica_com_kid: string };
  const conferir = (campo: string, data: never, kid: string) => {
    if (campo === "commands_signature_v3")
      return cliente.verifyCommandsSignature(data, contexto(kid));
    if (campo === "messages_signature_v2")
      return cliente.verifyMessagesSignature(data, contexto(kid));
    return cliente.verifyReleaseNotesSignature("rel_vetor", data, contexto(kid));
  };

  it.each(vetores.casos.map((c) => [c.nome, c] as const))("%s", (_nome, caso) => {
    const r = JSON.parse(caso.resposta_texto) as never;
    const novas = (caso.verificacoes as V[]).filter((v) => NOVOS.includes(v.campo_assinatura));
    expect(novas.length).toBeGreaterThan(0);
    for (const v of novas) {
      expect(conferir(v.campo_assinatura, r, v.verifica_com_kid), v.nome).toBe(true);
    }
  });

  it.each(
    (
      vetores.recusas_esperadas as unknown as (V & {
        envelope: Record<string, unknown>;
        assinatura: string;
      })[]
    )
      .filter((v) => NOVOS.includes(v.campo_assinatura))
      .map((v) => [v.nome, v] as const),
  )("recusa: %s", (_nome, v) => {
    const { installation_id, issued_at, kid, ...resto } = v.envelope;
    // O `type` não vem na resposta: quem confere é que o põe.
    delete resto.type;
    const data = {
      ...resto,
      license: { installation_id, issued_at },
      [v.campo_assinatura]: v.assinatura,
      commands_signing_kid: kid,
      messages_signing_kid: kid,
      release_notes_signing_kid: kid,
    };
    expect(conferir(v.campo_assinatura, data as never, v.verifica_com_kid)).toBe(false);
  });
});
