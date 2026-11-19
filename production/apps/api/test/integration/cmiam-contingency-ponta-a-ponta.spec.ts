import { randomBytes, randomUUID } from "node:crypto";
import { chmodSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import {
  deriveVerifierH,
  storedVerifierValue,
  LINK_STATES,
  type LinkState,
} from "@cmiam/product-sdk";
import { ConfigModule } from "@nestjs/config";
import { FastifyAdapter, type NestFastifyApplication } from "@nestjs/platform-fastify";
import { Test } from "@nestjs/testing";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { DbModule } from "../../src/db/db.module.js";
import { AuthModule } from "../../src/modules/auth/auth.module.js";
import { CmiamIntegrationModule } from "../../src/modules/cmiam-integration/cmiam-integration.module.js";
import { CMIAM_CONTINGENCY_GATE } from "../../src/modules/cmiam-contingency/contingency-gate.js";
import { ContingenciaPelaLigacao } from "../../src/modules/cmiam-contingency/contingency-gate-ligacao.js";
import { CMIAM_LOGIN_CONFIG } from "../../src/modules/cmiam-login/cmiam-login.config.js";
import { IdentityModule } from "../../src/modules/identity/identity.module.js";
import { UsersTeamsModule } from "../../src/modules/users-teams/users-teams.module.js";
import {
  closeTestDbConnections,
  createSyntheticOrg,
  createSyntheticUser,
  deleteSyntheticOrg,
  getMigratorDb,
  type SyntheticOrg,
  type SyntheticUser,
} from "../helpers/test-db.js";

/**
 * F3 do CMIaM, C-1 + C-2a, PONTA A PONTA: o login de contingência pelo formulário local com o
 * gate REAL (`ContingenciaPelaLigacao`, sem o gate falso do spec da C-2a), lendo `iam_link_state`
 * e `iam_refusal_ledger`. Prova a tabela do doc 02 §3.3 pelo caminho que a pessoa percorre
 * (`POST /auth/login`), e não só pelo leitor:
 *  - o verificador (senha certa) só abre em CONTINGENCY, DECLARED e SERVICE_REFUSED;
 *  - ANOMALY NUNCA abre, e nem NORMAL, DEGRADING ou RECOVERING;
 *  - recusa durável vigente fecha, mesmo com o estado aberto; `refusal_cleared` ou prova válida
 *    posterior (`last_known_epoch` maior) reabre;
 *  - o login de contingência deixa evidência (`iam_availability_evidence`).
 */
const SENHA = "Senha-De-Contingencia-2026#";

describe("C-1 + C-2a: login de contingência com o gate real", () => {
  let app: NestFastifyApplication;
  let org: SyntheticOrg;
  let pepperDir: string;
  let pepper: Uint8Array;
  let ipSeq = 0;
  const m = getMigratorDb();

  const login = (email: string, senha: string) =>
    app.inject({
      method: "POST",
      url: "/auth/login",
      remoteAddress: `10.66.${Math.floor(++ipSeq / 250)}.${(ipSeq % 250) + 1}`,
      headers: { "content-type": "application/json" },
      payload: JSON.stringify({ email, senha }),
    });

  async function estado(state: LinkState) {
    await m.deleteFrom("iam_link_state").where("organization_id", "=", org.id).execute();
    await m
      .insertInto("iam_link_state")
      .values({ organization_id: org.id, state, ever_available: true })
      .execute();
  }

  async function contaGerida(
    label: string,
    epoch = 3,
  ): Promise<{ user: SyntheticUser; externalId: string }> {
    const user = await createSyntheticUser(org, `${label}-${randomUUID().slice(0, 6)}@c1e2e.test`);
    const externalId = randomUUID();
    await m
      .insertInto("iam_account_link")
      .values({
        organization_id: org.id,
        account_link_id: randomUUID(),
        local_user_id: user.id,
        external_id: externalId,
        status: "active",
        last_known_epoch: epoch,
      })
      .execute();
    const salt = randomBytes(16);
    const h = await deriveVerifierH({
      password: SENHA,
      product: "cmcrm",
      externalId,
      salt: new Uint8Array(salt),
    });
    await m
      .insertInto("iam_contingency_credential")
      .values({
        organization_id: org.id,
        local_user_id: user.id,
        alg: "scrypt-n17-r8-p1-v1",
        salt,
        verifier_mac: Buffer.from(storedVerifierValue(pepper, h)),
        pepper_id: "p1",
        identity_epoch: epoch,
        issued_at: new Date().toISOString(),
        expires_at: new Date(Date.now() + 80 * 86_400_000).toISOString(),
      })
      .execute();
    return { user, externalId };
  }

  beforeAll(async () => {
    process.env.CMIAM_PROBE_INTERVAL_MS = "0";
    process.env.CMIAM_FEED_INTERVAL_MS = "0";
    process.env.CMIAM_OUTBOX_DRAIN_INTERVAL_MS = "0";
    pepperDir = mkdtempSync(path.join(tmpdir(), "c1e2e-pepper-"));
    const arquivo = path.join(pepperDir, "contingency-pepper");
    pepper = new Uint8Array(Buffer.alloc(32, 9));
    writeFileSync(arquivo, pepper, { mode: 0o600 });
    chmodSync(arquivo, 0o600);
    process.env.CMIAM_CONTINGENCY_PEPPER_FILE = arquivo;
    process.env.CMIAM_CONTINGENCY_PEPPER_ID = "p1";

    org = await createSyntheticOrg("c1-ponta-a-ponta");
    await m
      .insertInto("iam_integration")
      .values({ organization_id: org.id, integration_mode: "managed" })
      .execute();

    const moduleRef = await Test.createTestingModule({
      imports: [
        ConfigModule.forRoot({ isGlobal: true }),
        DbModule,
        AuthModule,
        IdentityModule,
        UsersTeamsModule,
        CmiamIntegrationModule,
      ],
    })
      // Sem configuração do login único: o que se prova aqui é o gate, não o OIDC.
      .overrideProvider(CMIAM_LOGIN_CONFIG)
      .useValue(() => null)
      .compile();
    app = moduleRef.createNestApplication<NestFastifyApplication>(new FastifyAdapter());
    await app.init();
    await app.getHttpAdapter().getInstance().ready();
    expect(app.get(CMIAM_CONTINGENCY_GATE)).toBeInstanceOf(ContingenciaPelaLigacao);
  });

  afterAll(async () => {
    await app.close();
    await m.deleteFrom("iam_contingency_limit").execute();
    await deleteSyntheticOrg(org.id);
    rmSync(pepperDir, { recursive: true, force: true });
    await closeTestDbConnections();
  });

  beforeEach(async () => {
    await m.deleteFrom("iam_contingency_limit").execute();
    await m.deleteFrom("iam_refusal_ledger").where("organization_id", "=", org.id).execute();
    await m.deleteFrom("iam_availability_evidence").where("organization_id", "=", org.id).execute();
  });

  const ABRE: Record<LinkState, boolean> = {
    NORMAL: false,
    DEGRADING: false,
    RECOVERING: false,
    CONTINGENCY: true,
    DECLARED: true,
    SERVICE_REFUSED: true,
    ANOMALY: false,
  };

  it("cobre os sete estados do SDK", () => {
    expect(Object.keys(ABRE).sort()).toEqual([...LINK_STATES].sort());
  });

  it.each(Object.entries(ABRE))(
    "%s: a senha certa de conta gerida (abre = %s)",
    async (state, abre) => {
      const { user } = await contaGerida(state.toLowerCase());
      await estado(state as LinkState);
      const r = await login(user.email, SENHA);
      expect(r.statusCode).toBe(abre ? 200 : 401);
      if (abre) {
        const sessao = await m
          .selectFrom("user_sessions")
          .select(["auth_method", "contingency_event_id"])
          .where("user_id", "=", user.id)
          .executeTakeFirstOrThrow();
        expect(sessao.auth_method).toBe("cmiam_contingency");
        expect(sessao.contingency_event_id).not.toBeNull();
        const evidencia = await m
          .selectFrom("iam_availability_evidence")
          .select(["reason", "state_from", "state_to"])
          .where("organization_id", "=", org.id)
          .execute();
        expect(evidencia).toEqual([
          { reason: "contingency_login", state_from: state, state_to: state },
        ]);
      }
    },
  );

  it("ANOMALY nunca abre, nem com a senha certa e a conta sem recusa", async () => {
    const { user } = await contaGerida("anomalia");
    await estado("ANOMALY");
    for (let i = 0; i < 3; i++) expect((await login(user.email, SENHA)).statusCode).toBe(401);
    const sessoes = await m
      .selectFrom("user_sessions")
      .select("id")
      .where("user_id", "=", user.id)
      .execute();
    expect(sessoes).toHaveLength(0);
  });

  it("recusa durável vigente fecha mesmo com o estado aberto; refusal_cleared reabre", async () => {
    const { user, externalId } = await contaGerida("recusada");
    await estado("CONTINGENCY");
    await m
      .insertInto("iam_refusal_ledger")
      .values({
        organization_id: org.id,
        local_user_id: user.id,
        external_id: externalId,
        refusal_code: "person_suspended",
        identity_epoch: 3,
        event_id: `evt_${randomUUID().slice(0, 8)}`,
      })
      .execute();
    expect((await login(user.email, SENHA)).statusCode).toBe(401);
    await m
      .updateTable("iam_refusal_ledger")
      .set({ cleared_at: new Date().toISOString() })
      .where("organization_id", "=", org.id)
      .execute();
    expect((await login(user.email, SENHA)).statusCode).toBe(200);
  });

  it("prova válida posterior (last_known_epoch maior que o da recusa) supera a recusa", async () => {
    const { user, externalId } = await contaGerida("superada", 3);
    await estado("CONTINGENCY");
    await m
      .insertInto("iam_refusal_ledger")
      .values({
        organization_id: org.id,
        local_user_id: user.id,
        external_id: externalId,
        refusal_code: "credential_compromised",
        identity_epoch: 3,
        event_id: `evt_${randomUUID().slice(0, 8)}`,
      })
      .execute();
    expect((await login(user.email, SENHA)).statusCode).toBe(401);
    await m
      .updateTable("iam_account_link")
      .set({ last_known_epoch: 4 })
      .where("local_user_id", "=", user.id)
      .execute();
    // O verificador gravado é da época 3: com a conta já na época 4 ele também deixa de valer
    // (doc 02 §7), então a sessão não abre; o que se prova aqui é que o LIVRO deixou de bloquear.
    const gate = app.get(CMIAM_CONTINGENCY_GATE) as ContingenciaPelaLigacao;
    expect(await gate.refusalActive(org.id, user.id)).toBe(false);
  });

  it("a recusa de uma conta não fecha a de outra", async () => {
    const a = await contaGerida("alvo");
    const b = await contaGerida("outra");
    await estado("SERVICE_REFUSED");
    await m
      .insertInto("iam_refusal_ledger")
      .values({
        organization_id: org.id,
        local_user_id: a.user.id,
        external_id: a.externalId,
        refusal_code: "link_revoked",
        identity_epoch: 3,
        event_id: `evt_${randomUUID().slice(0, 8)}`,
      })
      .execute();
    expect((await login(a.user.email, SENHA)).statusCode).toBe(401);
    expect((await login(b.user.email, SENHA)).statusCode).toBe(200);
  });
});
