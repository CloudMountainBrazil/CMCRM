import { randomBytes, randomUUID } from "node:crypto";
import { fileURLToPath } from "node:url";
import path from "node:path";
import { config } from "dotenv";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { createDb, createPool, type Database } from "db";
import { suspenderBloqueiosVencidos } from "../../../packages/db/migrations/0299_estados_da_licenca.js";
import { encryptSecret } from "integrations-security";
import type { Kysely } from "kysely";

/**
 * LOTE14 (REVISAO-11): um caso por linha de `LICENCA-ESTADOS.md` (E01…E42), mais os vetores
 * assinados do CMSaaS. Postgres de TESTE; só a rede e a conferência das assinaturas são substituídas.
 * Datas relativas ao relógio: adiantar ou atrasar "aqui" é mandar datas atrasadas ou adiantadas.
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
const { bloqueioEmVigor, formatoDeLicenca } = await import("db");
const { default: vetores } = await import("./fixtures/vetores-assinatura.json", {
  with: { type: "json" },
});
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
  await admin.deleteFrom("platform_commands").where("cmsaas_command_id", "like", "l14-%").execute();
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

const HORA = 3_600_000;
const MIN = 60_000;
/** Instante relativo ao relógio daqui, em milissegundos. */
const em = (ms: number) => new Date(Date.now() + ms).toISOString();

type Modo = "read_only" | "full_lockout" | null;
interface Opcoes {
  instalacao?: string;
  bloqueio?: Modo;
  comandos?: { id: string; type: string; payload?: unknown }[];
  validade?: string;
  licenca?: Record<string, unknown>;
}
function resposta(emitida: string, o: Opcoes = {}) {
  return {
    status: 200,
    data: {
      success: true,
      license: o.licenca ?? {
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
        valid_until: o.validade ?? new Date(Date.parse(emitida) + 24 * HORA).toISOString(),
      },
      signature: "AAAA",
      commands: o.comandos ?? [],
      commands_signature_v2: "AAAA",
      latest_release: null,
    },
  };
}
const SEM_CONTATO = [500, 401, 403].map((status) => ({ status, data: { success: false } }));

async function sinal(r: unknown) {
  submitMock.mockResolvedValueOnce(r);
  return runCmsaasHeartbeat();
}
async function semContato() {
  for (const r of SEM_CONTATO) await sinal(r);
  submitMock.mockRejectedValueOnce(new Error("rede fora"));
  await expect(runCmsaasHeartbeat()).rejects.toThrow("rede fora");
}
const estado = () =>
  db
    .selectFrom("platform_installation_status")
    .selectAll()
    .where("id", "=", "singleton")
    .executeTakeFirstOrThrow();
const bloqueio = async () => bloqueioEmVigor(await estado());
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
/** Linha gravada direto, como a base estaria (antiga, restaurada ou envenenada). */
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
const recusada = async (r: unknown, trecho: string) => {
  const res = await sinal(r);
  expect(res.ok).toBe(false);
  expect(res.error).toContain(trecho);
};

describe("em dia e vencida sem bloqueio", () => {
  it("E01 licença nova sem bloqueio: livre", async () => {
    expect((await sinal(resposta(em(-MIN)))).ok).toBe(true);
    expect(await bloqueio()).toBeNull();
  });
  it("E02 licença nova com bloqueio: bloqueia", async () => {
    await sinal(resposta(em(-2 * MIN)));
    await sinal(resposta(em(-MIN), { bloqueio: "full_lockout" }));
    expect(await bloqueio()).toBe("full_lockout");
  });
  it("E03 sem contato: livre, com a falha registrada", async () => {
    await sinal(resposta(em(-MIN)));
    await semContato();
    expect(await bloqueio()).toBeNull();
    expect((await estado()).last_heartbeat_ok).toBe(false);
  });
  it("E04 resposta repetida: recusada, livre", async () => {
    const r = resposta(em(-MIN));
    await sinal(r);
    await recusada(r, "repetida");
    expect(await bloqueio()).toBeNull();
  });
  it("E05 licença de outra instalação: recusada, livre", async () => {
    await sinal(resposta(em(-2 * MIN)));
    await recusada(
      resposta(em(-MIN), { instalacao: "inst-alheia", bloqueio: "full_lockout" }),
      "outra instalação",
    );
    expect(await bloqueio()).toBeNull();
  });
  it("E06 envelope de comandos ou de faturamento no lugar da licença: recusado", async () => {
    for (const licenca of [
      { commands: [], latest_release: null },
      { type: "cmsaas.ia_kb_billing", installation_id: "inst-minha", issued_at: em(0) },
      { ...resposta(em(0)).data.license, type: "cmsaas.commands" },
    ]) {
      await recusada(resposta(em(0), { licenca }), "formato esperado");
    }
    expect((await estado()).license_issued_at).toBeNull();
  });
  it("E07 e E08 vencida não bloqueia; a licença nova entra", async () => {
    await sinal(resposta(em(-72 * HORA)));
    await semContato();
    expect(await bloqueio()).toBeNull();
    expect((await sinal(resposta(em(-MIN)))).ok).toBe(true);
  });
});

describe("bloqueada", () => {
  const emitidaDoBloqueio = () => em(-30 * HORA);
  let bloqueou: ReturnType<typeof resposta>;
  const bloquear = async () => {
    bloqueou = resposta(emitidaDoBloqueio(), { bloqueio: "full_lockout" });
    await sinal(bloqueou);
  };
  it("E09 vencida e sem contato: bloqueada", async () => {
    await bloquear();
    await semContato();
    expect(await bloqueio()).toBe("full_lockout");
  });
  it("E10 resposta antiga que libera: recusada", async () => {
    await bloquear();
    await sinal(resposta(em(-48 * HORA)));
    expect(await bloqueio()).toBe("full_lockout");
  });
  it("E11 assinatura ruim, sem licença ou formato errado: bloqueada", async () => {
    await bloquear();
    await sinal({ status: 200, data: { success: true } });
    await sinal({ status: 200, data: { success: true, license: resposta(em(0)).data.license } });
    const semModo: Record<string, unknown> = { ...resposta(em(0)).data.license };
    delete semModo.block_mode;
    await sinal(resposta(em(0), { licenca: semModo }));
    await sinal(resposta(em(0), { licenca: { ...semModo, block_mode: "liberado" } }));
    expect(await bloqueio()).toBe("full_lockout");
  });
  it("E12 e E13 a nova que libera solta; a antiga que bloqueava não volta", async () => {
    await bloquear();
    await sinal(resposta(em(-MIN)));
    expect(await bloqueio()).toBeNull();
    await recusada(bloqueou, "repetida");
    expect(await bloqueio()).toBeNull();
  });
  it("E14 só gravar a chave não solta", async () => {
    await bloquear();
    await gravarChave();
    await semContato();
    expect(await bloqueio()).toBe("full_lockout");
    expect((await estado()).installation_id).toBe("inst-minha");
  });
  it("E15 chave nova, outra instalação sem bloqueio: desbloqueada", async () => {
    await bloquear();
    await gravarChave();
    expect((await sinal(resposta(em(0), { instalacao: "inst-nova" }))).ok).toBe(true);
    expect(await bloqueio()).toBeNull();
    expect((await estado()).installation_id).toBe("inst-nova");
  });
  it("E16 chave nova, outra instalação com bloqueio: bloqueada", async () => {
    await bloquear();
    await gravarChave();
    await sinal(resposta(em(0), { instalacao: "inst-nova", bloqueio: "read_only" }));
    expect(await bloqueio()).toBe("read_only");
  });
  it("E17 resposta pedida antes de a chave ser gravada: ignorada, sem contar falha", async () => {
    await bloquear();
    submitMock.mockImplementationOnce(async () => {
      await gravarChave(new Date(Date.now() + 10));
      return resposta(em(0));
    });
    const r = await runCmsaasHeartbeat();
    expect(r.ok).toBe(false);
    expect(await bloqueio()).toBe("full_lockout");
    expect(Number((await estado()).heartbeat_failures)).toBe(0);
  });
  it("E18 e E19 installation_id novo: recusado até gravar a chave", async () => {
    await bloquear();
    await recusada(resposta(em(-MIN), { instalacao: "inst-nova" }), "outra instalação");
    expect(await bloqueio()).toBe("full_lockout");
    await gravarChave();
    expect((await sinal(resposta(em(0), { instalacao: "inst-nova" }))).ok).toBe(true);
  });
});

describe("relógios", () => {
  it("E20 e E24 data mais de um dia à frente do relógio daqui: recusada, estado mantido", async () => {
    await sinal(resposta(em(-HORA)));
    await recusada(resposta(em(25 * HORA), { bloqueio: "full_lockout" }), "relógio");
    expect(await bloqueio()).toBeNull();
    expect((await estado()).last_heartbeat_error).toContain("à frente");
  });
  const envenenada = () =>
    base({
      block_mode: "full_lockout",
      license_issued_at: em(240 * HORA),
      license_verified_at: em(-HORA),
    });
  it("E21 data gravada no futuro, sem gravar a chave: recusada e o erro diz o que fazer", async () => {
    await envenenada();
    await recusada(resposta(em(0)), "Grave a chave da API de novo");
    expect(await bloqueio()).toBe("full_lockout");
  });
  it("E22 grava a chave e a licença de agora entra", async () => {
    await envenenada();
    await gravarChave();
    expect((await sinal(resposta(em(0)))).ok).toBe(true);
    expect(await bloqueio()).toBeNull();
  });
  it("E23 chave gravada, resposta velha: recusada", async () => {
    await envenenada();
    await gravarChave();
    await sinal(resposta(em(-2 * HORA)));
    expect(await bloqueio()).toBe("full_lockout");
  });
  it("E25 relógio daqui adiantado, em dia e sem notícia: livre", async () => {
    await base({ license_issued_at: em(-400 * HORA), license_valid_until: em(-376 * HORA) });
    await semContato();
    expect(await bloqueio()).toBeNull();
  });
  it("E26 relógio daqui adiantado, bloqueada e sem notícia: bloqueada", async () => {
    await base({ block_mode: "read_only", license_valid_until: em(-376 * HORA) });
    await semContato();
    expect(await bloqueio()).toBe("read_only");
  });
  it("E27 CMSaaS atrasado, sem outra rodada no meio: repetida", async () => {
    await sinal(resposta(em(-MIN), { bloqueio: "read_only" }));
    await recusada(resposta(em(-2 * HORA)), "repetida");
    expect(await bloqueio()).toBe("read_only");
  });
});

describe("dois sinais ao mesmo tempo", () => {
  it("E28 a mais antiga chega depois: sem falha, comandos valem, a licença dela não", async () => {
    await sinal(resposta(em(-HORA)));
    const id = `l14-${randomUUID()}`;
    const antiga = resposta(em(-2 * MIN), {
      bloqueio: "full_lockout",
      comandos: [{ id, type: "force_kb_sync" }],
    });
    // Enquanto o primeiro pedido está no ar, o segundo é aceito com uma licença mais nova.
    submitMock.mockImplementationOnce(async () => {
      await new Promise((r) => setTimeout(r, 20));
      await sinal(resposta(em(-MIN)));
      return antiga;
    });
    const r = await runCmsaasHeartbeat();
    expect(r.ok).toBe(true);
    const e = await estado();
    expect(bloqueioEmVigor(e)).toBeNull();
    expect(e.last_heartbeat_ok).toBe(true);
    expect(e.last_heartbeat_error).toBeNull();
    expect(Number(e.heartbeat_failures)).toBe(0);
    expect(ackDe(id)).toEqual(["failed"]);
  });
});

const ackDe = (id: string) =>
  ackMock.mock.calls.filter((c) => c[1] === id).map((c) => (c[2] as { status: string }).status);

describe("banco restaurado e primeira instalação", () => {
  const restaurada = (modo: Modo) =>
    base({
      block_mode: modo,
      license_issued_at: em(-100 * HORA),
      license_verified_at: em(-100 * HORA),
    });
  it("E29 restaurado para antes do bloqueio: a próxima bloqueia", async () => {
    await restaurada(null);
    await sinal(resposta(em(0), { bloqueio: "full_lockout" }));
    expect(await bloqueio()).toBe("full_lockout");
  });
  it("E30 restaurado para bloqueada: a próxima que libera solta", async () => {
    await restaurada("full_lockout");
    await sinal(resposta(em(0)));
    expect(await bloqueio()).toBeNull();
  });
  it("E31 LIMITE CONHECIDO: resposta capturada mais nova que a restaurada é aceita", async () => {
    await restaurada("full_lockout");
    await sinal(resposta(em(-50 * HORA)));
    expect(await bloqueio()).toBeNull();
  });
  it("E32 primeira instalação: a primeira licença entra", async () => {
    expect((await sinal(resposta(em(0)))).ok).toBe(true);
  });
});

describe("primeira execução depois de atualizar (0299)", () => {
  /** O que v0.4.0, v0.5.0 e v0.6.0 deixavam gravado: sem `license_verified_at`. */
  const antiga = (modo: Modo, validade: string, verificada = true) =>
    base({
      block_mode: modo,
      license_verified: verificada,
      license_issued_at: new Date(Date.parse(validade) - 24 * HORA).toISOString(),
      license_valid_until: validade,
    });
  const atualizar = () => admin.transaction().execute((trx) => suspenderBloqueiosVencidos(trx));
  const registros = async () =>
    Number(
      (
        await admin
          .selectFrom("audit_log")
          .select((eb) => eb.fn.countAll<string>().as("n"))
          .where("action", "=", "platform.license.block_awaiting_confirmation")
          .executeTakeFirstOrThrow()
      ).n,
    );

  it.each([
    ["E33", "v0.4.0"],
    ["E34", "v0.5.0"],
    ["E35", "v0.6.0"],
  ])("%s base da %s com bloqueio vencido: livre, aguardando, com registro", async () => {
    const id = randomUUID();
    await admin
      .insertInto("organizations")
      .values({ id, name: "Org l14", slug: `org-l14-${id}` })
      .execute();
    await antiga("full_lockout", em(-48 * HORA));
    const antes = await registros();
    await atualizar();
    expect(await bloqueio()).toBeNull();
    expect((await estado()).block_mode).toBe("full_lockout");
    const organizacoes = await admin.selectFrom("organizations").select("id").execute();
    expect((await registros()) - antes).toBe(organizacoes.length);
  });
  it("E36 bloqueio dentro da validade: segue valendo", async () => {
    await antiga("read_only", em(12 * HORA));
    await atualizar();
    expect(await bloqueio()).toBe("read_only");
  });
  it("E37 sem bloqueio gravado: livre, nada aguardando", async () => {
    await antiga(null, em(-48 * HORA));
    await atualizar();
    expect((await estado()).block_awaiting_confirmation_since).toBeNull();
  });
  it("E38 base nunca verificada: aguardando", async () => {
    await antiga("full_lockout", em(12 * HORA), false);
    await atualizar();
    expect(await bloqueio()).toBeNull();
  });
  const aguardando = async () => {
    await antiga("full_lockout", em(-48 * HORA));
    await atualizar();
  };
  it("E39 aguardando, sem contato: livre", async () => {
    await aguardando();
    await semContato();
    expect(await bloqueio()).toBeNull();
  });
  it("E40 aguardando, resposta antiga: livre e ainda aguardando", async () => {
    await aguardando();
    await sinal(resposta(em(-100 * HORA), { bloqueio: "full_lockout" }));
    expect(await bloqueio()).toBeNull();
    expect((await estado()).block_awaiting_confirmation_since).not.toBeNull();
  });
  it("E41 aguardando, a licença nova confirma: bloqueia", async () => {
    await aguardando();
    await sinal(resposta(em(0), { bloqueio: "full_lockout" }));
    expect(await bloqueio()).toBe("full_lockout");
  });
  it("E42 aguardando, a licença nova libera: espera encerrada", async () => {
    await aguardando();
    await sinal(resposta(em(0)));
    expect(await bloqueio()).toBeNull();
    expect((await estado()).block_awaiting_confirmation_since).toBeNull();
  });
});

describe("M1: faturamento sem assinatura deixa registro", () => {
  const com = (emitida: string) => {
    const r = resposta(emitida);
    Object.assign(r.data, {
      ia_kb_billing: { cycle_billed_cost_usd: 1 },
      ia_kb_billing_signature: "AAAA",
    });
    return r;
  };
  it("marca quando descarta e limpa quando volta assinado", async () => {
    conferencia.faturamento = false;
    await sinal(com(em(-2 * MIN)));
    expect((await estado()).ia_kb_billing_refused_at).not.toBeNull();
    conferencia.faturamento = true;
    await sinal(com(em(-MIN)));
    expect((await estado()).ia_kb_billing_refused_at).toBeNull();
  });
});

describe("vetores assinados pelo CMSaaS (FECHA11)", () => {
  type Verificacao = {
    nome: string;
    campo_assinatura: string;
    verifica_com_kid: string;
    envelope: Record<string, unknown>;
  };
  const chaves = vetores.chaves_diarias_de_teste;
  const contexto = (kid: string) => ({
    estado: { tipo: "nenhum" } as const,
    legada: chaves.find((c) => c.kid === kid)!.public_spki_b64,
  });

  it.each(vetores.casos.map((c) => [c.nome, c] as const))("%s", (_nome, caso) => {
    const r = JSON.parse(caso.resposta_texto) as Record<string, never>;
    const licenca = r.license as unknown as Parameters<typeof cliente.verifyLicenseSignature>[0];
    const verificacoes = caso.verificacoes as unknown as Verificacao[];
    const daLicenca = verificacoes.find((v) => v.campo_assinatura === "signature");
    // Nenhum outro envelope assinado passa por licença (a resposta das notas nem licença tem).
    for (const v of verificacoes.filter((x) => x.campo_assinatura !== "signature")) {
      expect(formatoDeLicenca(v.envelope), v.nome).toBe(false);
    }
    if (!daLicenca) return;
    const kid = daLicenca.verifica_com_kid;
    expect(cliente.verifyLicenseSignature(licenca, r.signature, contexto(kid))).toBe(true);
    expect(formatoDeLicenca(licenca)).toBe(true);
    if (r.ia_kb_billing_signature) {
      const doFaturamento = verificacoes.find(
        (v) => v.campo_assinatura === "ia_kb_billing_signature",
      )!;
      expect(
        cliente.verifyIaKbBillingSignature(
          r.ia_kb_billing,
          licenca,
          r.ia_kb_billing_signature,
          r.ia_kb_billing_signing_kid,
          contexto(doFaturamento.verifica_com_kid),
        ),
      ).toBe(true);
    }
  });
});
