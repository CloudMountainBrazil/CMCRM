import { randomBytes, randomUUID } from "node:crypto";
import { ConfigModule } from "@nestjs/config";
import { FastifyAdapter, type NestFastifyApplication } from "@nestjs/platform-fastify";
import { Test } from "@nestjs/testing";
import {
  codeH,
  deriveVerifierH,
  newContingencyCode,
  sha256b64u,
  signJws,
  testing,
} from "@cmiam/product-sdk";
import { createDb, createPool, type Database } from "db";
import type { Kysely } from "kysely";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { AllExceptionsFilter } from "../../src/common/filters/all-exceptions.filter.js";
import { DbModule } from "../../src/db/db.module.js";
import { AuthModule } from "../../src/modules/auth/auth.module.js";
import { AuthService } from "../../src/modules/auth/auth.service.js";
import { CmiamContingencyModule } from "../../src/modules/cmiam-contingency/cmiam-contingency.module.js";
import { CmiamSecurityFeedService } from "../../src/modules/cmiam-contingency/cmiam-security-feed.service.js";
import {
  relatorioDaVirada,
  setMode,
} from "../../src/modules/cmiam-integration/cmiam-integration.commands.js";
import { CmiamIntegrationModule } from "../../src/modules/cmiam-integration/cmiam-integration.module.js";
import { CMIAM_JWKS_INVALIDATION } from "../../src/modules/cmiam-integration/cmiam-jwks-invalidation.js";
import {
  closeTestDbConnections,
  createSyntheticOrg,
  createSyntheticUser,
  deleteSyntheticOrg,
  getMigratorDb,
  type SyntheticOrg,
  type SyntheticUser,
} from "../helpers/test-db.js";
import {
  ambienteDeContingencia,
  marcarFeedLido,
  materialDosAdministradores,
  prepararVirada,
} from "../helpers/virada.js";

/**
 * Emergência por pessoa ANTES da virada: R17 vale em `preparing`, a recusa que chega pelo feed tira o
 * material sem tocar na conta nem na sessão local, e a virada exige material de cada administrador.
 */
const migrator = getMigratorDb();
const OPERADOR = "teste-emergencia";
const BASE = "/api/external/cmiam";
const FRASE_SINTETICA = `frase-sintetica-${randomUUID()}`;

let app: NestFastifyApplication;
let iamAdmin: Kysely<Database>;
let org: SyntheticOrg;
let admin: SyntheticUser;
let membro: SyntheticUser;
const env = ambienteDeContingencia();
const externos = new Map<string, string>();
const chaves = new Map<string, ReturnType<typeof testing.generateEd25519>>();
const revogar = vi.fn();
let ip = 0;

async function maquina(
  classe: string,
  scope: string,
  method: "GET" | "POST" | "PATCH",
  target: string,
  payload: Record<string, unknown> = {},
) {
  const body =
    method === "GET" ? "" : JSON.stringify({ idempotency_key: `emg-${randomUUID()}`, ...payload });
  const kp = chaves.get(classe)!;
  const iat = Math.floor(Date.now() / 1000);
  const token = signJws(
    { alg: "EdDSA", typ: "cmiam-machine+jwt", kid: kp.kid },
    {
      iss: "https://iam.teste.invalid",
      aud: "cmcrm",
      organization_id: org.id,
      iat,
      exp: iat + 60,
      jti: randomUUID(),
      contract_version: "1",
      scope,
      license_state: "active",
      htm: method,
      htp: target,
      body_sha256: sha256b64u(Buffer.from(body)),
      actor_machine: { system: "cmiam", component: "teste", trigger: "admin_action" },
      actor_human: { external_id: externos.get(admin.id) },
    },
    kp.privateKey,
  );
  const res = await app.inject({
    method,
    url: target,
    remoteAddress: `10.77.0.${(++ip % 250) + 1}`,
    headers: {
      authorization: `Bearer ${token}`,
      ...(body ? { "content-type": "application/json" } : {}),
    },
    ...(body ? { payload: body } : {}),
  });
  return { status: res.statusCode, json: res.json() };
}

async function r17(user: SyntheticUser) {
  const externalId = externos.get(user.id)!;
  const salt = randomBytes(16);
  const h = await deriveVerifierH({
    password: FRASE_SINTETICA,
    product: "cmcrm",
    externalId,
    salt: new Uint8Array(salt),
  });
  const codigo = newContingencyCode("cmcrm");
  const emitido = new Date();
  return maquina("contingency", "contingency.write", "POST", `${BASE}/contingency/material`, {
    items: [
      {
        item_ref: "i1",
        external_id: externalId,
        local_user_id: user.id,
        identity_epoch: 3,
        mfa_required: false,
        verifier: {
          alg: "scrypt-n17-r8-p1-v1",
          salt: salt.toString("base64url"),
          h: Buffer.from(h).toString("base64url"),
          issued_at: emitido.toISOString(),
          expires_at: new Date(emitido.getTime() + 80 * 86_400_000).toISOString(),
        },
        contingency_codes: [
          {
            code_id: codigo.codeId,
            h: Buffer.from(
              codeH({
                product: "cmcrm",
                externalId,
                codeId: codigo.codeId,
                normalizedCode: codigo.normalized,
              }),
            ).toString("base64url"),
          },
        ],
      },
    ],
  });
}

async function material(user: SyntheticUser): Promise<number> {
  const linhas = await Promise.all(
    (["iam_contingency_credential", "iam_contingency_code"] as const).map((t) =>
      migrator.selectFrom(t).select("local_user_id").where("local_user_id", "=", user.id).execute(),
    ),
  );
  return linhas[0]!.length + linhas[1]!.length;
}

const conta = (user: SyntheticUser) =>
  migrator
    .selectFrom("users")
    .select(["status", "email", "password_hash"])
    .where("id", "=", user.id)
    .executeTakeFirstOrThrow();

const relatorio = (ambiente = env) => relatorioDaVirada(iamAdmin, org.id, OPERADOR, ambiente);

beforeAll(async () => {
  const url = process.env.IAM_ADMIN_DATABASE_URL;
  if (!url) throw new Error("IAM_ADMIN_DATABASE_URL ausente");
  iamAdmin = createDb(createPool(url, 3));
  process.env.CMIAM_CONTINGENCY_PEPPER_FILE = env.CMIAM_CONTINGENCY_PEPPER_FILE;
  org = await createSyntheticOrg("emergencia");
  admin = await createSyntheticUser(org, `admin-${org.id}@emg.test`, "org_admin");
  membro = await createSyntheticUser(org, `membro-${org.id}@emg.test`);
  await setMode(iamAdmin, org.id, "preparing", OPERADOR, { issuer: "https://iam.teste.invalid" });
  for (const user of [admin, membro]) {
    externos.set(user.id, randomUUID());
    await migrator
      .insertInto("iam_account_link")
      .values({
        organization_id: org.id,
        account_link_id: randomUUID(),
        local_user_id: user.id,
        external_id: externos.get(user.id)!,
        status: "active",
      })
      .execute();
  }
  for (const cls of ["read", "write", "admin", "contingency"]) {
    const kp = testing.generateEd25519(`emg-${cls}-${org.id.slice(0, 8)}`);
    chaves.set(cls, kp);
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
  await prepararVirada(iamAdmin, org, OPERADOR);
  const moduleRef = await Test.createTestingModule({
    imports: [
      ConfigModule.forRoot({ isGlobal: true }),
      DbModule,
      AuthModule,
      CmiamContingencyModule,
      CmiamIntegrationModule,
    ],
  })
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
  vi.spyOn(app.get(AuthService, { strict: false }), "revogarSessoesDoUsuario").mockImplementation(
    revogar,
  );
});

afterAll(async () => {
  await app.close();
  await deleteSyntheticOrg(org.id);
  await iamAdmin.destroy();
  await closeTestDbConnections();
});

describe("emergência por pessoa antes da virada", () => {
  it("o relatório diz quem está sem material, e a virada exige o do administrador vinculado", async () => {
    await marcarFeedLido(org);
    const r = await relatorio();
    expect(r.semEmergencia.map((c) => c.id)).toEqual(expect.arrayContaining([admin.id, membro.id]));
    expect(r.pendencias.join(" ")).toContain(admin.email);
    expect(r.pendencias.join(" ")).not.toContain(membro.email);
    await expect(
      setMode(iamAdmin, org.id, "managed", OPERADOR, { confirmacao: r.confirmacao, env }),
    ).rejects.toThrow(/material de emergência/);
  });

  it("R17 é aceito em preparing, para pessoa comum e para administrador", async () => {
    for (const user of [admin, membro]) {
      const r = await r17(user);
      expect(r.status).toBe(200);
      expect(r.json.result.item_result[0].outcome).toBe("created");
    }
    const r = await relatorio();
    expect(r.semEmergencia.map((c) => c.id)).not.toContain(admin.id);
    expect(r.semEmergencia.map((c) => c.id)).not.toContain(membro.id);
  });

  it("R01 anuncia identity e contingency_preparing: sem o anúncio o CMIaM não entrega o material", async () => {
    const r = await maquina("read", "state.read", "GET", `${BASE}/meta`);
    expect(r.json.result.accepted_features).toEqual(["identity", "contingency_preparing"]);
    expect(r.json.result.available_routes).toContain("R17");
  });

  it("alteração de conta (R03) segue recusada em preparing", async () => {
    const r = await maquina(
      "write",
      "users.update",
      "PATCH",
      `${BASE}/users/${externos.get(membro.id)}`,
      { changes: { name: "Outro" } },
    );
    expect(r.json.error.code).toBe("INTEGRATION_NOT_MANAGED");
  });

  it("desligamento (R06) e eliminação (R19) seguem só em managed, como no contrato", async () => {
    const alvo = `${BASE}/users/${externos.get(membro.id)}`;
    for (const [classe, scope, rota] of [
      ["write", "users.offboard", "offboard"],
      ["admin", "users.erase", "erase"],
    ] as const) {
      const corpo =
        rota === "offboard"
          ? { reason_code: "termination", handover: { target_local_user_id: null } }
          : {};
      const r = await maquina(classe, scope, "POST", `${alvo}/${rota}`, corpo);
      expect(r.json.error.code).toBe("INTEGRATION_NOT_MANAGED");
    }
  });

  it.each(["person_suspended", "person_disabled"])(
    "%s pelo feed em preparing apaga o material na hora, sem mexer na conta nem na sessão",
    async (codigo) => {
      await migrator
        .updateTable("iam_refusal_ledger")
        .set({ cleared_at: new Date().toISOString() })
        .where("organization_id", "=", org.id)
        .execute();
      expect((await r17(membro)).json.result.item_result[0].outcome).toMatch(/^(created|updated)$/);
      const antes = await conta(membro);
      await app.get(CmiamSecurityFeedService, { strict: false }).aplicarEvento(org.id, {
        event_id: randomUUID(),
        seq: "1",
        product: "cmcrm",
        type: "refusal_set",
        refusal_code: codigo,
        external_id: externos.get(membro.id)!,
        local_user_id: membro.id,
        identity_epoch: 3,
        revoke_sessions: false,
      } as never);
      expect(await material(membro)).toBe(0);
      // R17 atrasada não recria o material de quem está recusado.
      expect((await r17(membro)).json.result.item_result[0].outcome).toBe("unchanged");
      expect(await material(membro)).toBe(0);
      expect(await conta(membro)).toEqual(antes);
      expect(revogar).not.toHaveBeenCalled();
      const r = await relatorio();
      expect(r.semEmergencia.map((c) => c.id)).toContain(membro.id);
      // A conferência diz que foi desligada no CMIaM e ainda entra: a conta segue ativa e com senha.
      expect(r.desligadasNoCmiam.map((c) => c.id)).toEqual([membro.id]);
      expect(r.semAcesso.map((c) => c.id)).toContain(membro.id);
    },
  );

  it("administrador desligado no CMIaM não conta como administrador pronto para a virada", async () => {
    const mestre = await migrator
      .selectFrom("users as u")
      .innerJoin("iam_account_link as l", "l.local_user_id", "u.id")
      .select(["u.id", "l.external_id"])
      .where("u.organization_id", "=", org.id)
      .where("u.is_master_email", "=", true)
      .executeTakeFirstOrThrow();
    const desligar = (id: string, externalId: string, seq: string, epoca: number) =>
      app.get(CmiamSecurityFeedService, { strict: false }).aplicarEvento(org.id, {
        event_id: randomUUID(),
        seq,
        product: "cmcrm",
        type: "refusal_set",
        refusal_code: "person_disabled",
        external_id: externalId,
        local_user_id: id,
        identity_epoch: epoca,
        revoke_sessions: false,
      } as never);
    const limpar = () =>
      migrator
        .updateTable("iam_refusal_ledger")
        .set({ cleared_at: new Date().toISOString() })
        .where("organization_id", "=", org.id)
        .execute();
    await limpar();
    await desligar(admin.id, externos.get(admin.id)!, "2", 3);
    expect((await relatorio()).pendencias.join(" ")).not.toContain("nenhum administrador ativo");
    await desligar(mestre.id, mestre.external_id, "3", 1);
    const r = await relatorio();
    expect(r.pendencias.join(" ")).toContain("nenhum administrador ativo está vinculado");
    expect(r.desligadasNoCmiam.map((c) => c.id).sort()).toEqual([admin.id, mestre.id].sort());
    await limpar();
    expect((await relatorio()).desligadasNoCmiam).toEqual([]);
    // O material apagado pela recusa volta por R17, para os testes seguintes.
    await r17(admin);
  });

  it("sem chave de limite ou sem o feed lido há pouco, a virada recusa com texto claro", async () => {
    const semChave = { ...env, CMIAM_CONTINGENCY_LIMIT_KEY_FILE: undefined };
    expect((await relatorio(semChave)).pendencias.join(" ")).toContain(
      "CMIAM_CONTINGENCY_LIMIT_KEY_FILE",
    );
    await migrator.deleteFrom("iam_link_state").where("organization_id", "=", org.id).execute();
    expect((await relatorio()).pendencias.join(" ")).toContain("feed de segurança");
  });

  it("com o material do administrador e tudo lido, a virada liga", async () => {
    await marcarFeedLido(org);
    // A conta mestre também é administradora vinculada: sem o material dela a virada não liga.
    expect((await relatorio()).pendencias.join(" ")).toContain("sem material de emergência");
    await materialDosAdministradores(org);
    const r = await relatorio();
    expect(r.pendencias).toEqual([]);
    await setMode(iamAdmin, org.id, "managed", OPERADOR, { confirmacao: r.confirmacao, env });
  });
});
