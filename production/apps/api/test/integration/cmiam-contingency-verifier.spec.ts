import { randomBytes, randomUUID } from "node:crypto";
import { chmodSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { ConfigModule } from "@nestjs/config";
import { FastifyAdapter, type NestFastifyApplication } from "@nestjs/platform-fastify";
import { Test } from "@nestjs/testing";
import {
  assertThreadpoolSize,
  deriveVerifierH,
  sha256b64u,
  signJws,
  storedVerifierValue,
  testing,
} from "@cmiam/product-sdk";
import { sql } from "kysely";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { DbModule } from "../../src/db/db.module.js";
import { AllExceptionsFilter } from "../../src/common/filters/all-exceptions.filter.js";
import { AuthModule } from "../../src/modules/auth/auth.module.js";
import { hashPassword } from "../../src/modules/auth/password-hash.js";
import { ContingencyLimits } from "../../src/modules/cmiam-contingency/contingency-limits.js";
import { CmiamContingencyModule } from "../../src/modules/cmiam-contingency/cmiam-contingency.module.js";
import {
  CMIAM_CONTINGENCY_GATE,
  type CmiamContingencyGate,
} from "../../src/modules/cmiam-contingency/contingency-gate.js";
import {
  CMIAM_CONTINGENCY_OPTIONS,
  type ContingencyOptions,
  lerOpcoesDoAmbiente,
} from "../../src/modules/cmiam-contingency/contingency-options.js";
import {
  ContingencyPepperError,
  ContingencyPeppers,
} from "../../src/modules/cmiam-contingency/contingency-peppers.js";
import {
  VerifierBusyError,
  VerifierConcurrency,
} from "../../src/modules/cmiam-contingency/verifier-concurrency.js";
import { CmiamIntegrationModule } from "../../src/modules/cmiam-integration/cmiam-integration.module.js";
import { CMIAM_JWKS_INVALIDATION } from "../../src/modules/cmiam-integration/cmiam-jwks-invalidation.js";
import {
  closeTestDbConnections,
  limparContadoresDeLimite,
  createSyntheticOrg,
  createSyntheticUser,
  deleteSyntheticOrg,
  getMigratorDb,
  type SyntheticOrg,
  type SyntheticUser,
} from "../helpers/test-db.js";

/**
 * F3 do CMIaM, C-2a — R17 (material do verificador) e o login de contingência pelo formulário local.
 *
 * Prova, contra o banco de teste e os controllers reais (R17 pelo HTTP assinado; login por
 * `POST /api/auth/login`):
 *  1. R17 grava e SUBSTITUI o material (HMAC com o pepper, nunca o `h`), `identity_epoch` menor é
 *     `unchanged`, só a classe `contingency` chama, administrador exige `admin_action` + autor
 *     administrador, esquema ruim recusa o lote inteiro, a repetição devolve o mesmo resultado;
 *  2. o verificador: certo entra com sessão limitada (`auth_method`, `contingency_event_id`,
 *     `expires_at` de 2 h), errado recusa com a MESMA frase do login local, conta inativa e recusa
 *     da pessoa não abrem, e os caminhos negativos NÃO calculam scrypt;
 *  3. fila cheia: 429; limites por IP, atraso por identificador e alerta global (Postgres);
 *  4. `refresh()` copia `auth_method`/`contingency_event_id`, não alonga a sessão e, com o
 *     verificador fechado, exige prova nova;
 *  5. `assertThreadpoolSize` no boot, o pepper em arquivo (modo 600) e a concorrência 2/10.
 */
const migrator = getMigratorDb();
const SENHA = "Senha-De-Contingencia-2026#";
const FRASE = { statusCode: 401, message: "e-mail ou senha inválidos" };
const BASE = "/api/external/cmiam";
const MATERIAL = `${BASE}/contingency/material`;

class GateDeTeste implements CmiamContingencyGate {
  open = false;
  readonly refused = new Set<string>();
  readonly logins: string[] = [];
  async verifierOpen(): Promise<boolean> {
    return this.open;
  }
  async refusalActive(_org: string, userId: string): Promise<boolean> {
    return this.refused.has(userId);
  }
  async registerLogin(_org: string, userId: string): Promise<string> {
    this.logins.push(userId);
    return randomUUID();
  }
}

const gate = new GateDeTeste();
const opcoes: ContingencyOptions = {
  ...lerOpcoesDoAmbiente({}),
  ipMax: 6,
  globalFailures: 8,
};

/** Quantas tentativas o contador de IP do Postgres já tem para este IP (0 = nunca contou). */
async function tentativasDoIp(ip: string): Promise<number> {
  const linha = await migrator
    .selectFrom("iam_contingency_limit")
    .select("count")
    .where("scope", "=", "ip")
    .where("key", "=", ip)
    .executeTakeFirst();
  return linha ? Number(linha.count) : 0;
}

/** Linhas de falha do PAR (identificador, IP) — o HMAC não se reconstrói no teste, só se conta. */
async function paresComFalha(): Promise<number> {
  const linhas = await migrator
    .selectFrom("iam_contingency_limit")
    .select("key")
    .where("scope", "=", "identifier_ip")
    .execute();
  return linhas.length;
}

/** Chaves (HMAC) das linhas de falha do PAR, para achar a que uma sequência de tentativas acabou de criar. */
async function chavesDosPares(): Promise<string[]> {
  const linhas = await migrator
    .selectFrom("iam_contingency_limit")
    .select("key")
    .where("scope", "=", "identifier_ip")
    .execute();
  return linhas.map((l) => l.key);
}

let app: NestFastifyApplication;
let pepperDir: string;
let org: SyntheticOrg;
const keyByClass = new Map<string, ReturnType<typeof testing.generateEd25519>>();
let admin: SyntheticUser;
const adminExternal = randomUUID();
let concurrencySpy: ReturnType<typeof vi.spyOn>;
let ipSeq = 0;
const novoIp = (): string => `10.77.${Math.floor(++ipSeq / 250)}.${(ipSeq % 250) + 1}`;

async function setMode(mode: string): Promise<void> {
  await migrator
    .insertInto("iam_integration")
    .values({
      organization_id: org.id,
      integration_mode: mode,
      issuer: "https://iam.teste.invalid",
    })
    .onConflict((oc) => oc.column("organization_id").doUpdateSet({ integration_mode: mode }))
    .execute();
}

async function link(
  userId: string,
  externalId: string,
  epoch: number | null = null,
): Promise<void> {
  await migrator
    .insertInto("iam_account_link")
    .values({
      organization_id: org.id,
      account_link_id: randomUUID(),
      local_user_id: userId,
      external_id: externalId,
      status: "active",
      last_known_epoch: epoch,
    })
    .execute();
}

function mint(
  cls: string,
  call: { target: string; body: string; trigger?: string; human?: string | null },
): string {
  const trigger = call.trigger ?? "system_event";
  const iat = Math.floor(Date.now() / 1000);
  const kp = keyByClass.get(cls)!;
  const claims = {
    iss: "https://iam.teste.invalid",
    aud: "cmcrm",
    organization_id: org.id,
    iat,
    exp: iat + 60,
    jti: randomUUID(),
    contract_version: "1",
    scope: "contingency.write",
    license_state: "active",
    htm: "POST",
    htp: call.target,
    body_sha256: sha256b64u(Buffer.from(call.body)),
    actor_machine: { system: "cmiam", component: "teste", trigger },
    actor_human:
      trigger === "admin_action"
        ? { external_id: call.human === undefined ? adminExternal : call.human }
        : null,
  };
  return `Bearer ${signJws({ alg: "EdDSA", typ: "cmiam-machine+jwt", kid: kp.kid }, claims, kp.privateKey)}`;
}

let ipMaquina = 0;
async function r17(
  items: unknown[],
  opts: { cls?: string; trigger?: string; human?: string | null; key?: string } = {},
) {
  const body = JSON.stringify({
    idempotency_key: opts.key ?? `r17-${randomUUID()}`,
    items,
  });
  const res = await app.inject({
    method: "POST",
    url: MATERIAL,
    remoteAddress: `10.88.0.${(++ipMaquina % 250) + 1}`,
    headers: {
      authorization: mint(opts.cls ?? "contingency", {
        target: MATERIAL,
        body,
        ...(opts.trigger ? { trigger: opts.trigger } : {}),
        ...(opts.human !== undefined ? { human: opts.human } : {}),
      }),
      "content-type": "application/json",
    },
    payload: body,
  });
  return { res, json: res.json(), body };
}

/** Item de R17 com o `h` REAL (scrypt do SDK), como o CMIaM entrega. */
async function item(
  user: SyntheticUser,
  externalId: string,
  password: string,
  epoch: number,
  extra: Record<string, unknown> = {},
  expiresInMs = 80 * 86_400_000,
) {
  const salt = randomBytes(16);
  const h = await deriveVerifierH({
    password,
    product: "cmcrm",
    externalId,
    salt: new Uint8Array(salt),
  });
  const issued = new Date();
  return {
    hBytes: Buffer.from(h),
    salt,
    body: {
      item_ref: randomUUID().slice(0, 8),
      external_id: externalId,
      local_user_id: user.id,
      identity_epoch: epoch,
      mfa_required: false,
      verifier: {
        alg: "scrypt-n17-r8-p1-v1",
        salt: salt.toString("base64url"),
        h: Buffer.from(h).toString("base64url"),
        issued_at: issued.toISOString(),
        expires_at: new Date(issued.getTime() + expiresInMs).toISOString(),
      },
      ...extra,
    },
  };
}

async function contaGerida(
  label: string,
  opts: { epoch?: number; lastKnown?: number | null; role?: "member" | "org_admin" } = {},
) {
  const user = await createSyntheticUser(
    org,
    `${label}-${randomUUID().slice(0, 6)}@c2a.test`,
    opts.role ?? "member",
  );
  const externalId = randomUUID();
  await link(user.id, externalId, opts.lastKnown ?? null);
  const it = await item(user, externalId, SENHA, opts.epoch ?? 3);
  const r =
    opts.role === "org_admin"
      ? await r17([it.body], { trigger: "admin_action" })
      : await r17([it.body]);
  expect(r.res.statusCode).toBe(200);
  expect(r.json.result.item_result[0].outcome).toBe("created");
  return { user, externalId };
}

const login = (email: string, senha: string, ip = novoIp()) =>
  app.inject({
    method: "POST",
    url: "/api/auth/login",
    remoteAddress: ip,
    headers: { "content-type": "application/json" },
    payload: JSON.stringify({ email, senha }),
  });

describe("C-2a: R17 e o login de contingência", () => {
  beforeEach(async () => {
    await limparContadoresDeLimite();
  });

  beforeAll(async () => {
    pepperDir = mkdtempSync(path.join(tmpdir(), "c2a-pepper-"));
    const arquivo = path.join(pepperDir, "contingency-pepper");
    writeFileSync(arquivo, Buffer.alloc(32, 7), { mode: 0o600 });
    chmodSync(arquivo, 0o600);
    process.env.CMIAM_CONTINGENCY_PEPPER_FILE = arquivo;
    process.env.CMIAM_CONTINGENCY_PEPPER_ID = "p1";

    org = await createSyntheticOrg("c2a-verificador");
    await setMode("managed");
    for (const cls of ["read", "write", "admin", "contingency"]) {
      const kp = testing.generateEd25519(`maq-${cls}-${org.id.slice(0, 8)}`);
      keyByClass.set(cls, kp);
      await migrator
        .insertInto("iam_machine_key")
        .values({
          organization_id: org.id,
          kid: kp.kid,
          key_class: cls,
          public_key: kp.publicJwk.x,
          not_before: new Date(Date.now() - 3_600_000).toISOString(),
          not_after: new Date(Date.now() + 3_600_000).toISOString(),
          added_by: "teste",
        })
        .execute();
    }
    admin = await createSyntheticUser(org, `admin-${org.id.slice(0, 6)}@c2a.test`, "org_admin");
    await link(admin.id, adminExternal);

    const moduleRef = await Test.createTestingModule({
      imports: [
        ConfigModule.forRoot({ isGlobal: true }),
        DbModule,
        AuthModule,
        CmiamContingencyModule,
        CmiamIntegrationModule,
      ],
    })
      .overrideProvider(CMIAM_CONTINGENCY_GATE)
      .useValue(gate)
      .overrideProvider(CMIAM_CONTINGENCY_OPTIONS)
      .useValue(opcoes)
      .overrideProvider(CMIAM_JWKS_INVALIDATION)
      .useValue({ invalidate: vi.fn() })
      .compile();
    app = moduleRef.createNestApplication<NestFastifyApplication>(new FastifyAdapter(), {
      rawBody: true,
    });
    app.setGlobalPrefix("api");
    const logger = { setContext: () => undefined, error: () => undefined, warn: () => undefined };
    app.useGlobalFilters(new AllExceptionsFilter(logger as never));
    await app.init();
    await app.getHttpAdapter().getInstance().ready();
    concurrencySpy = vi.spyOn(moduleRef.get(VerifierConcurrency), "run");
  });

  afterAll(async () => {
    await app.close();
    await migrator.deleteFrom("iam_contingency_limit").execute();
    await deleteSyntheticOrg(org.id);
    rmSync(pepperDir, { recursive: true, force: true });
    await closeTestDbConnections();
  });

  beforeEach(async () => {
    gate.open = false;
    gate.refused.clear();
    gate.logins.length = 0;
    concurrencySpy.mockClear();
    await migrator.deleteFrom("iam_contingency_limit").execute();
  });

  // ---------------------------------------------------------------------------------------
  // 1. R17
  // ---------------------------------------------------------------------------------------

  it("R17 grava e SUBSTITUI o material: só o HMAC com o pepper, nunca o h", async () => {
    const user = await createSyntheticUser(org, `r17-${randomUUID().slice(0, 6)}@c2a.test`);
    const externalId = randomUUID();
    await link(user.id, externalId);

    const primeiro = await item(user, externalId, SENHA, 3);
    const r1 = await r17([primeiro.body]);
    expect(r1.res.statusCode).toBe(200);
    expect(r1.json.result.item_result).toEqual([
      { item_ref: primeiro.body.item_ref, outcome: "created" },
    ]);
    expect(r1.json.result.summary).toEqual({ total: 1, succeeded: 1, failed: 0 });

    const linha = await migrator
      .selectFrom("iam_contingency_credential")
      .selectAll()
      .where("local_user_id", "=", user.id)
      .executeTakeFirstOrThrow();
    expect(linha.pepper_id).toBe("p1");
    expect(Number(linha.identity_epoch)).toBe(3);
    expect(Buffer.from(linha.salt).equals(primeiro.salt)).toBe(true);
    // Valor guardado = HMAC(pepper, h) calculado aqui de forma independente; e NÃO é o h.
    const esperado = Buffer.from(
      storedVerifierValue(new Uint8Array(32).fill(7), new Uint8Array(primeiro.hBytes)),
    );
    expect(Buffer.from(linha.verifier_mac).equals(esperado)).toBe(true);
    expect(Buffer.from(linha.verifier_mac).equals(primeiro.hBytes)).toBe(false);
    // O h não aparece em lugar nenhum que o produto devolve ou audita.
    const hB64 = primeiro.body.verifier.h;
    expect(JSON.stringify(r1.json)).not.toContain(hB64);
    const auditoria = await migrator
      .selectFrom("audit_log")
      .select("changes")
      .where("organization_id", "=", org.id)
      .where("entity_id", "=", user.id)
      .execute();
    expect(auditoria.length).toBeGreaterThan(0);
    expect(JSON.stringify(auditoria)).not.toContain(hB64);
    const ttl = new Date(linha.expires_at).getTime() - new Date(linha.issued_at).getTime();
    expect(ttl).toBeLessThanOrEqual(80 * 86_400_000 + 1000);

    // Substitui: novo salt, novo h, epoch 4.
    const segundo = await item(user, externalId, "Outra-Senha-De-Contingencia-2026#", 4);
    const r2 = await r17([segundo.body]);
    expect(r2.json.result.item_result[0].outcome).toBe("updated");
    const depois = await migrator
      .selectFrom("iam_contingency_credential")
      .selectAll()
      .where("local_user_id", "=", user.id)
      .execute();
    expect(depois).toHaveLength(1);
    expect(Number(depois[0]!.identity_epoch)).toBe(4);
    expect(Buffer.from(depois[0]!.salt).equals(segundo.salt)).toBe(true);

    // epoch MENOR que o guardado: unchanged, e o que está gravado não muda.
    const atrasado = await item(user, externalId, SENHA, 2);
    const r3 = await r17([atrasado.body]);
    expect(r3.json.result.item_result[0].outcome).toBe("unchanged");
    const intacto = await migrator
      .selectFrom("iam_contingency_credential")
      .select(["identity_epoch", "salt"])
      .where("local_user_id", "=", user.id)
      .executeTakeFirstOrThrow();
    expect(Number(intacto.identity_epoch)).toBe(4);
    expect(Buffer.from(intacto.salt).equals(segundo.salt)).toBe(true);
  });

  it("R17: validade é o menor entre expires_at e issued_at + verifier_ttl_days", async () => {
    const user = await createSyntheticUser(org, `ttl-${randomUUID().slice(0, 6)}@c2a.test`);
    const externalId = randomUUID();
    await link(user.id, externalId);
    const longo = await item(user, externalId, SENHA, 1, {}, 400 * 86_400_000);
    await r17([longo.body]);
    const linha = await migrator
      .selectFrom("iam_contingency_credential")
      .select(["issued_at", "expires_at"])
      .where("local_user_id", "=", user.id)
      .executeTakeFirstOrThrow();
    const dias =
      (new Date(linha.expires_at).getTime() - new Date(linha.issued_at).getTime()) / 86_400_000;
    expect(Math.round(dias)).toBe(90);
  });

  it("R17: só a classe contingency chama; a chave contingency só chama R17", async () => {
    const user = await createSyntheticUser(org, `cls-${randomUUID().slice(0, 6)}@c2a.test`);
    const externalId = randomUUID();
    await link(user.id, externalId);
    const it1 = await item(user, externalId, SENHA, 1);
    for (const cls of ["write", "admin", "read"]) {
      const r = await r17([it1.body], { cls });
      expect(r.res.statusCode).toBe(403);
      expect(r.json.error.code).toBe("SCOPE_DENIED");
    }
    const sem = await migrator
      .selectFrom("iam_contingency_credential")
      .select("local_user_id")
      .where("local_user_id", "=", user.id)
      .execute();
    expect(sem).toHaveLength(0);
  });

  it("R17: conta sem vínculo, external_id divergente e conta removida falham por item, sem desfazer os demais", async () => {
    const bom = await createSyntheticUser(org, `lote-ok-${randomUUID().slice(0, 6)}@c2a.test`);
    const bomExt = randomUUID();
    await link(bom.id, bomExt);
    const semVinculo = await createSyntheticUser(
      org,
      `lote-sv-${randomUUID().slice(0, 6)}@c2a.test`,
    );
    const divergente = await createSyntheticUser(
      org,
      `lote-dv-${randomUUID().slice(0, 6)}@c2a.test`,
    );
    await link(divergente.id, randomUUID());
    const removido = await createSyntheticUser(org, `lote-rm-${randomUUID().slice(0, 6)}@c2a.test`);
    const rmExt = randomUUID();
    await link(removido.id, rmExt);
    await migrator
      .updateTable("users")
      .set({ status: "removido" })
      .where("id", "=", removido.id)
      .execute();

    const itens = [
      await item(bom, bomExt, SENHA, 1),
      await item(semVinculo, randomUUID(), SENHA, 1),
      await item(divergente, randomUUID(), SENHA, 1),
      await item(removido, rmExt, SENHA, 1),
    ];
    const r = await r17(itens.map((i) => i.body));
    expect(r.res.statusCode).toBe(200);
    const [ok, sv, dv, rm] = r.json.result.item_result;
    expect(ok.outcome).toBe("created");
    expect(sv).toMatchObject({ outcome: "failed", error: { code: "ACCOUNT_LINK_NOT_FOUND" } });
    expect(dv).toMatchObject({ outcome: "failed", error: { code: "ACCOUNT_LINK_NOT_FOUND" } });
    expect(rm).toMatchObject({ outcome: "failed", error: { code: "USER_TERMINAL" } });
    expect(r.json.result.summary).toEqual({ total: 4, succeeded: 1, failed: 3 });
    const gravados = await migrator
      .selectFrom("iam_contingency_credential")
      .select("local_user_id")
      .where("local_user_id", "in", [bom.id, semVinculo.id, divergente.id, removido.id])
      .execute();
    expect(gravados.map((g) => g.local_user_id)).toEqual([bom.id]);
  });

  it("R17: conta administradora exige admin_action e autor administrador; aceita gera alerta, recusa também", async () => {
    const alvo = await createSyntheticUser(
      org,
      `adm-${randomUUID().slice(0, 6)}@c2a.test`,
      "org_admin",
    );
    const alvoExt = randomUUID();
    await link(alvo.id, alvoExt);
    const material = await item(alvo, alvoExt, SENHA, 1);

    const contar = async () =>
      Number(
        (
          await migrator
            .selectFrom("notifications")
            .select((eb) => eb.fn.countAll().as("n"))
            .where("organization_id", "=", org.id)
            .where("user_id", "=", admin.id)
            .executeTakeFirstOrThrow()
        ).n,
      );
    const antes = await contar();

    // system_event: recusado, nada gravado, alerta.
    const semAdmin = await r17([material.body], { trigger: "system_event" });
    expect(semAdmin.json.result.item_result[0]).toMatchObject({
      outcome: "failed",
      error: { code: "ACTOR_NOT_PRODUCT_ADMIN" },
    });
    // admin_action com autor que NÃO é administrador do produto.
    const autorComum = await createSyntheticUser(org, `autor-${randomUUID().slice(0, 6)}@c2a.test`);
    const autorExt = randomUUID();
    await link(autorComum.id, autorExt);
    const semPoder = await r17([material.body], { trigger: "admin_action", human: autorExt });
    expect(semPoder.json.result.item_result[0].error.code).toBe("ACTOR_NOT_PRODUCT_ADMIN");
    expect(
      await migrator
        .selectFrom("iam_contingency_credential")
        .select("local_user_id")
        .where("local_user_id", "=", alvo.id)
        .execute(),
    ).toHaveLength(0);
    const depoisRecusa = await contar();
    expect(depoisRecusa).toBe(antes + 2);

    const ok = await r17([material.body], { trigger: "admin_action" });
    expect(ok.json.result.item_result[0].outcome).toBe("created");
    expect(await contar()).toBe(depoisRecusa + 1);
  });

  it("R17: esquema inválido recusa o LOTE inteiro antes de qualquer efeito; repetição devolve o mesmo resultado", async () => {
    const user = await createSyntheticUser(org, `esq-${randomUUID().slice(0, 6)}@c2a.test`);
    const externalId = randomUUID();
    await link(user.id, externalId);
    const bom = await item(user, externalId, SENHA, 1);
    const ruim = await item(user, externalId, SENHA, 1);
    ruim.body.item_ref = "outro";
    (ruim.body.verifier as { h: string }).h = "AAAA"; // 3 bytes, não 32.
    const recusado = await r17([bom.body, ruim.body]);
    expect(recusado.res.statusCode).toBe(400);
    expect(recusado.json.error.code).toBe("VALIDATION_FAILED");
    expect(
      await migrator
        .selectFrom("iam_contingency_credential")
        .select("local_user_id")
        .where("local_user_id", "=", user.id)
        .execute(),
    ).toHaveLength(0);

    const chave = `r17-replay-${randomUUID()}`;
    const um = await r17([bom.body], { key: chave });
    expect(um.json.result.item_result[0].outcome).toBe("created");
    // Mesmos bytes de corpo, novo JWS: replay.
    const mesmo = await app.inject({
      method: "POST",
      url: MATERIAL,
      remoteAddress: `10.88.${ipMaquina}.250`,
      headers: {
        authorization: mint("contingency", { target: MATERIAL, body: um.body }),
        "content-type": "application/json",
      },
      payload: um.body,
    });
    expect(mesmo.statusCode).toBe(200);
    expect(mesmo.json().idempotent_replay).toBe(true);
    expect(mesmo.json().result).toEqual(um.json.result);
  });

  it("R17: epoch maior SEM verificador apaga o antigo; mfa_required muda sem tocar no verificador", async () => {
    const user = await createSyntheticUser(org, `epo-${randomUUID().slice(0, 6)}@c2a.test`);
    const externalId = randomUUID();
    await link(user.id, externalId);
    const m = await item(user, externalId, SENHA, 2);
    await r17([m.body]);
    const soMfa = await r17([
      {
        item_ref: "a",
        external_id: externalId,
        local_user_id: user.id,
        identity_epoch: 2,
        mfa_required: true,
        verifier: null,
      },
    ]);
    expect(soMfa.json.result.item_result[0].outcome).toBe("updated");
    const linha = await migrator
      .selectFrom("iam_contingency_credential")
      .select(["mfa_required", "salt"])
      .where("local_user_id", "=", user.id)
      .executeTakeFirstOrThrow();
    expect(linha.mfa_required).toBe(true);
    expect(Buffer.from(linha.salt).equals(m.salt)).toBe(true);

    const avancou = await r17([
      {
        item_ref: "b",
        external_id: externalId,
        local_user_id: user.id,
        identity_epoch: 5,
        verifier: null,
      },
    ]);
    expect(avancou.json.result.item_result[0].outcome).toBe("updated");
    expect(
      await migrator
        .selectFrom("iam_contingency_credential")
        .select("local_user_id")
        .where("local_user_id", "=", user.id)
        .execute(),
    ).toHaveLength(0);
  });

  // ---------------------------------------------------------------------------------------
  // 2. O verificador pelo formulário local
  // ---------------------------------------------------------------------------------------

  it("verificador FECHADO (padrão): a conta gerida é recusada com o corpo de uma senha errada", async () => {
    const { user } = await contaGerida("fechado");
    const certa = await login(user.email, SENHA);
    const errada = await login(user.email, "senha-errada-qualquer");
    expect(certa.statusCode).toBe(401);
    expect(certa.json()).toMatchObject(FRASE);
    expect(certa.json()).toEqual(errada.json());
    expect(concurrencySpy).not.toHaveBeenCalled();
    expect(gate.logins).toHaveLength(0);
  });

  it("verificador ABERTO: a senha certa entra com sessão LIMITADA; a errada recusa com a frase genérica", async () => {
    const { user } = await contaGerida("aberto");
    gate.open = true;

    const antes = Date.now();
    const certa = await login(user.email, SENHA);
    expect(certa.statusCode).toBe(200);
    const corpo = certa.json();
    expect(corpo.accessToken).toEqual(expect.any(String));
    expect(corpo.user.id).toBe(user.id);
    expect(gate.logins).toEqual([user.id]);
    expect(concurrencySpy).toHaveBeenCalledTimes(1);

    const sessao = await migrator
      .selectFrom("user_sessions")
      .selectAll()
      .where("user_id", "=", user.id)
      .executeTakeFirstOrThrow();
    expect(sessao.auth_method).toBe("cmiam_contingency");
    expect(sessao.contingency_event_id).toEqual(expect.any(String));
    expect(sessao.cmiam_sid).toBeNull();
    const horas = (new Date(sessao.expires_at).getTime() - antes) / 3_600_000;
    expect(horas).toBeGreaterThan(1.99);
    expect(horas).toBeLessThan(2.01);
    const usada = await migrator
      .selectFrom("iam_contingency_credential")
      .select("last_used_at")
      .where("local_user_id", "=", user.id)
      .executeTakeFirstOrThrow();
    expect(usada.last_used_at).not.toBeNull();
    const auditoria = await migrator
      .selectFrom("audit_log")
      .select("action")
      .where("organization_id", "=", org.id)
      .where("action", "=", "cmiam.contingency.login")
      .where("entity_id", "=", user.id)
      .execute();
    expect(auditoria).toHaveLength(1);

    const errada = await login(user.email, "senha-errada-qualquer");
    expect(errada.statusCode).toBe(401);
    expect(errada.json()).toMatchObject(FRASE);
    expect(concurrencySpy).toHaveBeenCalledTimes(2); // a errada TAMBÉM calculou (há verificador válido).
    expect(gate.logins).toHaveLength(1);
  });

  it("caminho negativo SEM scrypt: conta recusada pelo livro, inativa, vencida, epoch velho, sem material, pepper desconhecido (MFA sem código paga o scrypt real)", async () => {
    gate.open = true;
    const recusada = await contaGerida("recusada");
    gate.refused.add(recusada.user.id);
    const inativa = await contaGerida("inativa");
    await migrator
      .updateTable("users")
      .set({ status: "inativo" })
      .where("id", "=", inativa.user.id)
      .execute();
    const vencida = await contaGerida("vencida");
    await migrator
      .updateTable("iam_contingency_credential")
      .set({
        issued_at: new Date(Date.now() - 2 * 86_400_000).toISOString(),
        expires_at: new Date(Date.now() - 1000).toISOString(),
      })
      .where("local_user_id", "=", vencida.user.id)
      .execute();
    const epochVelho = await contaGerida("epoch", { epoch: 3, lastKnown: 9 });
    const comMfa = await contaGerida("mfa");
    await migrator
      .updateTable("iam_contingency_credential")
      .set({ mfa_required: true })
      .where("local_user_id", "=", comMfa.user.id)
      .execute();
    const semMaterial = await createSyntheticUser(org, `sm-${randomUUID().slice(0, 6)}@c2a.test`);
    await link(semMaterial.id, randomUUID());
    const pepperOutro = await contaGerida("pepper");
    await migrator
      .updateTable("iam_contingency_credential")
      .set({ pepper_id: "p9" })
      .where("local_user_id", "=", pepperOutro.user.id)
      .execute();

    for (const u of [
      recusada.user,
      inativa.user,
      vencida.user,
      epochVelho.user,
      semMaterial,
      pepperOutro.user,
    ]) {
      const ip = novoIp();
      const r = await login(u.email, SENHA, ip);
      expect(r.statusCode, u.email).toBe(401);
      expect(r.json()).toMatchObject(FRASE);
      expect(await tentativasDoIp(ip), u.email).toBe(1); // contou o IP, como as outras saídas
    }
    expect(concurrencySpy).not.toHaveBeenCalled();
    // MFA sem código (F7-C06): NÃO é caminho barato — paga o scrypt real de uma senha errada, para o relógio
    // não dizer que a conta pede segundo fator. Por isso sai da lista acima e conta UMA passagem pelo verificador.
    const ipMfa = novoIp();
    const rMfa = await login(comMfa.user.email, SENHA, ipMfa);
    expect(rMfa.statusCode).toBe(401);
    expect(rMfa.json()).toMatchObject(FRASE);
    expect(await tentativasDoIp(ipMfa)).toBe(1);
    expect(concurrencySpy).toHaveBeenCalledTimes(1);
    expect(gate.logins).toHaveLength(0);
    // Nenhuma sessão foi aberta.
    const sessoes = await migrator
      .selectFrom("user_sessions")
      .select("id")
      .where(
        "user_id",
        "in",
        [
          recusada.user,
          inativa.user,
          vencida.user,
          epochVelho.user,
          comMfa.user,
          semMaterial,
          pepperOutro.user,
        ].map((u) => u.id),
      )
      .execute();
    expect(sessoes).toHaveLength(0);
  });

  it("e-mail inexistente com o verificador aberto conta o IP e a falha como as outras saídas; fechado, nada muda", async () => {
    const prev = process.env.CMIAM_BOUND_ORG;
    process.env.CMIAM_BOUND_ORG = org.id;
    try {
      gate.open = true;
      const ip = novoIp();
      const r = await login(`ninguem-${randomUUID().slice(0, 6)}@c2a.test`, SENHA, ip);
      expect(r.statusCode).toBe(401);
      expect(r.json()).toMatchObject(FRASE);
      expect(await tentativasDoIp(ip)).toBe(1); // o mesmo contador de IP da conta local e da gerida
      expect(await paresComFalha()).toBeGreaterThan(0);
      expect(concurrencySpy).not.toHaveBeenCalled();
      gate.open = false;
      const ipFechado = novoIp();
      await login(`ninguem-${randomUUID().slice(0, 6)}@c2a.test`, SENHA, ipFechado);
      expect(await tentativasDoIp(ipFechado)).toBe(0); // fechado, nada é contado
    } finally {
      if (prev === undefined) delete process.env.CMIAM_BOUND_ORG;
      else process.env.CMIAM_BOUND_ORG = prev;
    }
  });

  it("equaliza os três caminhos de recusa com o verificador aberto: e-mail inexistente, conta local e gerida sem material", async () => {
    const prev = process.env.CMIAM_BOUND_ORG;
    process.env.CMIAM_BOUND_ORG = org.id;
    try {
      gate.open = true;
      await migrator.deleteFrom("iam_contingency_limit").execute();
      const local = await createSyntheticUser(org, `local-${randomUUID().slice(0, 6)}@c2a.test`);
      await migrator
        .updateTable("users")
        .set({ password_hash: await hashPassword(SENHA) })
        .where("id", "=", local.id)
        .execute();
      const semMaterial = await createSyntheticUser(
        org,
        `sm3-${randomUUID().slice(0, 6)}@c2a.test`,
      );
      await link(semMaterial.id, randomUUID());
      const alvos = [
        `ninguem-${randomUUID().slice(0, 6)}@c2a.test`,
        local.email,
        semMaterial.email,
      ];

      // Mesma resposta, mesmo contador de IP, mesma falha de par e do global — nas três.
      for (const email of alvos) {
        const ip = novoIp();
        const r = await login(email, "senha-errada-qualquer", ip);
        expect(r.statusCode, email).toBe(401);
        expect(r.json(), email).toMatchObject(FRASE);
        expect(await tentativasDoIp(ip), email).toBe(1);
      }
      expect(await paresComFalha()).toBe(3);
      const global = await migrator
        .selectFrom("iam_contingency_limit")
        .select("count")
        .where("scope", "=", "global")
        .where("key", "=", org.id)
        .executeTakeFirstOrThrow();
      expect(Number(global.count)).toBe(3);

      // A mesma espera: na 6ª tentativa do mesmo par, as três respondem 429 rápido.
      for (const email of alvos) {
        const ip = novoIp();
        // O global de 8 falhas rebaixaria o limiar para 3: zera, para medir o limiar normal (5).
        await migrator.deleteFrom("iam_contingency_limit").where("scope", "=", "global").execute();
        // CRM-D: o limitador de falhas da conta (5 em 15 min) é outro; zera para medir o do verificador.
        await limparContadoresDeLimite();
        const antes = new Set(await chavesDosPares());
        for (let i = 0; i < 5; i++) expect((await login(email, "errada", ip)).statusCode).toBe(401);
        // F2 (28/11/2026): o bloqueio de 1 s armado no 5º erro pode vencer entre a 5ª e a 6ª requisição
        // (pausa de 1,2 s do runner do quality-pr 3635 → 401 em vez de 429). O degrau de 1 s segue provado
        // em "a espera do par escala"; aqui o que se mede é a atribuição por par e por usuário. Por isso o
        // bloqueio é ESTENDIDO, mas só depois de provar no banco que a APLICAÇÃO o criou, com o contador
        // esperado, e só no registro já bloqueado: o UPDATE nunca fabrica um bloqueio.
        const novas = (await chavesDosPares()).filter((k) => !antes.has(k));
        expect(novas, `${email}: um par novo`).toHaveLength(1);
        const par = await migrator
          .selectFrom("iam_contingency_limit")
          .select(["count", "blocked_until"])
          .where("scope", "=", "identifier_ip")
          .where("key", "=", novas[0]!)
          .executeTakeFirstOrThrow();
        expect(Number(par.count), `${email}: contador do par`).toBe(5);
        expect(par.blocked_until, `${email}: a aplicação criou o bloqueio`).not.toBeNull();
        const estendido = await migrator
          .updateTable("iam_contingency_limit")
          .set({ blocked_until: sql`now() + interval '30 seconds'` })
          .where("scope", "=", "identifier_ip")
          .where("key", "=", novas[0]!)
          .where("count", "=", 5)
          .where("blocked_until", "is not", null)
          .executeTakeFirst();
        expect(Number(estendido.numUpdatedRows), `${email}: UPDATE em exatamente 1 linha`).toBe(1);
        await limparContadoresDeLimite(); // a 6ª deve ser recusada pela espera do VERIFICADOR
        const r = await login(email, "errada", ip);
        expect(r.statusCode, email).toBe(429);
        expect(Number(r.headers["retry-after"]), email).toBeGreaterThanOrEqual(1);
      }
      // Decisão "a" (22/12/2026): em `managed` a conta sem vínculo não entra nem com a senha certa.
      expect((await login(local.email, SENHA)).statusCode).toBe(401);
    } finally {
      if (prev === undefined) delete process.env.CMIAM_BOUND_ORG;
      else process.env.CMIAM_BOUND_ORG = prev;
    }
  });

  it("a espera do par escala 1 s, 2 s, 4 s... com teto de 30 s", async () => {
    const limits = app.get(ContingencyLimits);
    await migrator.deleteFrom("iam_contingency_limit").execute();
    const chave = `par-de-teste-${randomUUID()}`;
    const esperas: number[] = [];
    for (let i = 1; i <= 7; i++) {
      await limits.registrarFalha(chave, [org.id]);
      esperas.push((await limits.esperaDoPar(chave)) ?? 0);
    }
    expect(esperas).toEqual([0, 0, 0, 0, 1, 2, 4]); // limiar 5: abaixo, nada
    expect(limits.esperaMs(15, 5)).toBe(30_000); // teto do doc 02 §6
    await limits.zerarPar(chave);
    expect(await limits.esperaDoPar(chave)).toBeNull();
  });

  it("fila cheia: 429 (a classe VerifierConcurrency e o login)", async () => {
    // A classe: 2 rodando, 10 na fila, a 13ª é recusada e a fila drena em ordem.
    const c = new VerifierConcurrency(2, 10);
    const soltar: Array<() => void> = [];
    const tarefas: Promise<number>[] = [];
    for (let i = 0; i < 12; i++) {
      tarefas.push(c.run(() => new Promise<number>((resolve) => soltar.push(() => resolve(i)))));
    }
    await Promise.resolve();
    expect(c.state).toEqual({ running: 2, queued: 10 });
    await expect(c.run(async () => 0)).rejects.toBeInstanceOf(VerifierBusyError);
    while (soltar.length > 0) {
      soltar.shift()!();
      await new Promise((r) => setImmediate(r));
    }
    expect(await Promise.all(tarefas)).toEqual(Array.from({ length: 12 }, (_, i) => i));
    expect(c.state).toEqual({ running: 0, queued: 0 });

    // O login: fila cheia vira 429 e NÃO conta como falha da pessoa.
    const { user } = await contaGerida("fila");
    gate.open = true;
    concurrencySpy.mockRejectedValueOnce(new VerifierBusyError());
    const r = await login(user.email, SENHA);
    expect(r.statusCode).toBe(429);
    const falhas = await migrator
      .selectFrom("iam_contingency_limit")
      .select("scope")
      .where("scope", "in", ["identifier", "identifier_ip"])
      .execute();
    expect(falhas).toHaveLength(0);
  });

  it("limites no Postgres: IP acima do teto = 429; atraso progressivo por identificador sem bloqueio; alerta global", async () => {
    const { user } = await contaGerida("limites");
    gate.open = true;

    // Par (identificador, IP): 5 falhas do MESMO IP armam a espera; a 6ª tentativa é recusada NA HORA
    // (429 + Retry-After), sem dormir e sem scrypt — e a conta continua entrando por outro IP.
    const atacante = novoIp();
    for (let i = 0; i < 5; i++) {
      expect((await login(user.email, "errada", atacante)).statusCode).toBe(401);
    }
    await limparContadoresDeLimite(); // CRM-D: aqui se mede a espera do verificador, não a da conta
    const t0 = Date.now();
    const recusada = await login(user.email, SENHA, atacante);
    expect(Date.now() - t0).toBeLessThan(1000); // recusa rápida: não prendeu a requisição
    expect(recusada.statusCode).toBe(429);
    expect(Number(recusada.headers["retry-after"])).toBeGreaterThanOrEqual(1);
    expect(recusada.json().message).toMatch(/tente novamente em \d+s/);
    const certa = await login(user.email, SENHA, novoIp());
    expect(certa.statusCode).toBe(200); // a vítima, de outro IP, não ficou travada
    // Acertou: o contador do PAR dela zera (o do atacante segue).
    expect(await paresComFalha()).toBe(1);

    // IP: 6 tentativas passam, a 7ª é 429 com Retry-After no corpo.
    const ip = novoIp();
    await migrator.deleteFrom("iam_contingency_limit").execute();
    const contasDoIp = [await contaGerida("limites-ip-a"), await contaGerida("limites-ip-b")];
    for (let i = 0; i < 6; i++) {
      const r = await login(contasDoIp[i % 2]!.user.email, "errada", ip);
      expect(r.statusCode).toBe(401);
    }
    const bloqueada = await login(contasDoIp[0]!.user.email, SENHA, ip);
    expect(bloqueada.statusCode).toBe(429);
    expect(bloqueada.json().message).toMatch(/tente novamente em \d+s/);
    expect(Number(bloqueada.headers["retry-after"])).toBeGreaterThanOrEqual(1);

    // Global: acima de 8 falhas na organização, alerta crítico (uma vez) e o limiar por conta cai para 3.
    await migrator.deleteFrom("iam_contingency_limit").execute();
    const antes = Number(
      (
        await migrator
          .selectFrom("notifications")
          .select((eb) => eb.fn.countAll().as("n"))
          .where("organization_id", "=", org.id)
          .where("title", "=", "Muitas falhas no login de contingência")
          .where("user_id", "=", admin.id)
          .executeTakeFirstOrThrow()
      ).n,
    );
    for (let i = 0; i < 12; i++) {
      const alvo = await contaGerida(`global${i}`);
      await login(alvo.user.email, "errada", novoIp());
    }
    const depois = Number(
      (
        await migrator
          .selectFrom("notifications")
          .select((eb) => eb.fn.countAll().as("n"))
          .where("organization_id", "=", org.id)
          .where("title", "=", "Muitas falhas no login de contingência")
          .where("user_id", "=", admin.id)
          .executeTakeFirstOrThrow()
      ).n,
    );
    expect(depois - antes).toBe(1);
    const alvo = await contaGerida("global-limiar");
    const ipAlvo = novoIp();
    for (let i = 0; i < 3; i++) {
      // 3 falhas já bastam sob alerta (o padrão é 5): a 3ª arma a espera do par...
      expect((await login(alvo.user.email, "errada", ipAlvo)).statusCode).toBe(401);
    }
    // ...e a 4ª tentativa é recusada na hora.
    expect((await login(alvo.user.email, "errada", ipAlvo)).statusCode).toBe(429);
  }, 120_000);

  // ---------------------------------------------------------------------------------------
  // 3. Sessão limitada e refresh()
  // ---------------------------------------------------------------------------------------

  it("refresh(): copia auth_method e contingency_event_id, NÃO alonga a sessão e, fechado o verificador, exige prova nova", async () => {
    const { user } = await contaGerida("refresh");
    gate.open = true;
    const entrada = (await login(user.email, SENHA)).json();
    const inicial = await migrator
      .selectFrom("user_sessions")
      .selectAll()
      .where("user_id", "=", user.id)
      .executeTakeFirstOrThrow();

    const renovar = (token: string) =>
      app.inject({
        method: "POST",
        url: "/api/auth/refresh",
        remoteAddress: novoIp(),
        headers: { "content-type": "application/json" },
        payload: JSON.stringify({ refreshToken: token }),
      });
    const r1 = await renovar(entrada.refreshToken);
    expect(r1.statusCode).toBe(200);
    const linhas = await migrator
      .selectFrom("user_sessions")
      .selectAll()
      .where("user_id", "=", user.id)
      .orderBy("created_at")
      .execute();
    expect(linhas).toHaveLength(2);
    const nova = linhas[1]!;
    expect(nova.auth_method).toBe("cmiam_contingency");
    expect(nova.contingency_event_id).toBe(inicial.contingency_event_id);
    expect(new Date(nova.expires_at).getTime()).toBeLessThanOrEqual(
      new Date(inicial.expires_at).getTime(),
    );

    // Fecha o verificador (RECOVERING em diante): a primeira renovação exige login normal.
    gate.open = false;
    const r2 = await renovar(r1.json().refreshToken);
    expect(r2.statusCode).toBe(401);
    const revogada = await migrator
      .selectFrom("user_sessions")
      .select(["revoked_at", "revoked_reason"])
      .where("id", "=", nova.id)
      .executeTakeFirstOrThrow();
    expect(revogada.revoked_at).not.toBeNull();
    expect(revogada.revoked_reason).toBe("contingencia-encerrada");

    // Sessão de login local comum (auth_method nulo) continua renovando como sempre.
    await migrator
      .updateTable("iam_integration")
      .set({ integration_mode: "preparing" })
      .where("organization_id", "=", org.id)
      .execute();
    const local = await createSyntheticUser(org, `local-${randomUUID().slice(0, 6)}@c2a.test`);
    await migrator
      .updateTable("users")
      .set({ password_hash: await hashPassword(SENHA) })
      .where("id", "=", local.id)
      .execute();
    const s = (await login(local.email, SENHA)).json();
    expect((await renovar(s.refreshToken)).statusCode).toBe(200);
    await migrator
      .updateTable("iam_integration")
      .set({ integration_mode: "managed" })
      .where("organization_id", "=", org.id)
      .execute();
  }, 120_000);

  // ---------------------------------------------------------------------------------------
  // 4. Pepper em arquivo, threadpool
  // ---------------------------------------------------------------------------------------

  it("pepper em arquivo: modo aberto recusado; hex e base64 aceitos; anterior só confere", async () => {
    const dir = mkdtempSync(path.join(tmpdir(), "c2a-pep-"));
    try {
      const f = (nome: string, conteudo: string | Buffer, modo = 0o600) => {
        const p = path.join(dir, nome);
        writeFileSync(p, conteudo, { mode: modo });
        chmodSync(p, modo);
        return p;
      };
      const aberto = f("aberto", Buffer.alloc(32, 1), 0o644);
      expect(() =>
        new ContingencyPeppers({ CMIAM_CONTINGENCY_PEPPER_FILE: aberto }).current(),
      ).toThrow(ContingencyPepperError);
      const curto = f("curto", Buffer.alloc(16, 1));
      expect(() =>
        new ContingencyPeppers({ CMIAM_CONTINGENCY_PEPPER_FILE: curto }).current(),
      ).toThrow(ContingencyPepperError);
      expect(() => new ContingencyPeppers({}).current()).toThrow(ContingencyPepperError);
      const hex = f("hex", `${Buffer.alloc(32, 5).toString("hex")}\n`);
      const b64 = f("b64", `${Buffer.alloc(32, 6).toString("base64")}\n`);
      const peppers = new ContingencyPeppers({
        CMIAM_CONTINGENCY_PEPPER_FILE: hex,
        CMIAM_CONTINGENCY_PEPPER_ID: "novo",
        CMIAM_CONTINGENCY_PEPPER_FILE_PREVIOUS: b64,
        CMIAM_CONTINGENCY_PEPPER_ID_PREVIOUS: "velho",
      });
      expect(peppers.current().id).toBe("novo");
      expect(Buffer.from(peppers.byId("novo")!).equals(Buffer.alloc(32, 5))).toBe(true);
      expect(Buffer.from(peppers.byId("velho")!).equals(Buffer.alloc(32, 6))).toBe(true);
      expect(peppers.byId("desconhecido")).toBeNull();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("assertThreadpoolSize falha com UV_THREADPOOL_SIZE < 8 ou ausente e o boot (main.ts) o chama", async () => {
    expect(() => assertThreadpoolSize({})).toThrow(/UV_THREADPOOL_SIZE/);
    expect(() => assertThreadpoolSize({ UV_THREADPOOL_SIZE: "4" })).toThrow();
    expect(() => assertThreadpoolSize({ UV_THREADPOOL_SIZE: "8" })).not.toThrow();
    const { readFileSync } = await import("node:fs");
    const main = readFileSync(new URL("../../src/main.ts", import.meta.url), "utf8");
    expect(main).toMatch(/async function bootstrap\(\) \{[\s\S]{0,900}assertThreadpoolSize\(\);/);
  });
});
