import { createHash, randomBytes, randomUUID } from "node:crypto";
import { ConfigModule } from "@nestjs/config";
import { FastifyAdapter, type NestFastifyApplication } from "@nestjs/platform-fastify";
import { Test } from "@nestjs/testing";
import request from "supertest";
import { sql } from "kysely";
import {
  parseJws,
  signJws,
  testing,
  vectors,
  verifyEd25519,
  type Jwk,
  type TestKeyPair,
} from "@cmiam/product-sdk";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { DbModule, KYSELY_DB } from "../../src/db/db.module.js";
import { AuthModule } from "../../src/modules/auth/auth.module.js";
import { AuthService } from "../../src/modules/auth/auth.service.js";
import { hashPassword } from "../../src/modules/auth/password-hash.js";
import { ContingencyLimits } from "../../src/modules/cmiam-contingency/contingency-limits.js";
import {
  CMIAM_CONTINGENCY_OPTIONS,
  type ContingencyOptions,
} from "../../src/modules/cmiam-contingency/contingency-options.js";
import { CmiamIntegrationModule } from "../../src/modules/cmiam-integration/cmiam-integration.module.js";
import { CMIAM_JWKS_INVALIDATION } from "../../src/modules/cmiam-integration/cmiam-jwks-invalidation.js";
import { CmiamAuditoria } from "../../src/modules/cmiam-login/cmiam-auditoria.js";
import { CMIAM_LINK_STATE } from "../../src/modules/cmiam-login/cmiam-link-state.js";
import {
  CMIAM_LOGIN_CONFIG,
  type CmiamLoginConfig,
} from "../../src/modules/cmiam-login/cmiam-login.config.js";
import { CmiamLoginService } from "../../src/modules/cmiam-login/cmiam-login.service.js";
import { CmiamOidcService } from "../../src/modules/cmiam-login/cmiam-oidc.service.js";
import { IdentityModule } from "../../src/modules/identity/identity.module.js";
import { UsersTeamsModule } from "../../src/modules/users-teams/users-teams.module.js";
import {
  closeTestDbConnections,
  createSyntheticOrg,
  getMigratorDb,
  getAppDb,
} from "../helpers/test-db.js";

/**
 * F3 do CMIaM, M3-1 — `GET /auth/cmiam/start` e `POST /auth/cmiam/callback` (doc 01 §4, §5, §9).
 *
 * O CMIaM é substituído por respostas prontas no `fetchImpl` da configuração (a prova do canal
 * fixado, CA e pino, é do SDK). Tudo o mais é real: controllers, `OidcClient` e `validateProof` do
 * SDK, `AuthService.abrirSessaoCmiam`, o Postgres de teste com RLS.
 *
 * Os tokens vêm de duas fontes:
 *  - os VETORES do SDK (`vectors.jws`, `id.*`), pré-assinados, que cobrem as recusas de JWS (V1 a V9);
 *  - tokens assinados aqui por uma chave gerada em execução (nunca gravada), uma mutação por regra,
 *    para V10 a V19 e o vínculo.
 *
 * V18 (MFA) não se aplica ao CMCRM: não há MFA local, o SDK não recebe `localMfaActive` e a regra
 * é neutra. O teste "V18" prova a neutralidade (amr sem `mfa` passa).
 */

const migrator = getMigratorDb();

// Constantes dos vetores do SDK (`id.valid`): o token real só passa com estes valores.
const ISSUER = "https://iam.cliente.example";
const ZERO_ORG = "00000000-0000-0000-0000-000000000000";
const LOCAL_USER = "00000000-0000-0000-0000-000000000001";
const EXTERNAL_ID = "00000000-0000-4000-8000-000000100001";
const VECTOR_NONCE = "VALOR-FICTICIO-43-CARACTERES-0123456789abAA";
const VECTOR_NOW_S = 1_795_000_030;
const AUTHORIZE = `${ISSUER}/oidc/authorize`;
const BASE_PRIVADA = "https://cmiam-privado.teste";
const REDIRECT = "https://cmcrm.dev.cloudmountain.lan/auth/cmiam/retorno";

const sha256hex = (v: string) => createHash("sha256").update(v).digest("hex");
const b64u = (n = 32) => randomBytes(n).toString("base64url");

const idValid = vectors.jws.cases.find((c) => c.id === "id.valid")!;
const baseClaims = parseJws(idValid.token).payload;
const vectorLoginJwk = vectors.jws.keys.login as Jwk;

// --- o CMIaM de mentira ------------------------------------------------------------------
const idp: TestKeyPair = testing.generateEd25519("idp-teste-m31");
const outraChave: TestKeyPair = testing.generateEd25519("idp-teste-m31");
const clientKey: TestKeyPair = testing.generateEd25519("cmcrm-client-teste");

const cmiam = {
  idToken: "",
  tokenStatus: 200,
  tokenBody: undefined as unknown,
  tokenError: undefined as Error | undefined,
  tokenCalls: 0,
  lastForm: undefined as URLSearchParams | undefined,
  jwks: [vectorLoginJwk, idp.publicJwk] as Jwk[],
  jwksBody: undefined as unknown,
  jwksCalls: 0,
  jwksDown: false,
};

function urlDe(input: Parameters<typeof fetch>[0]): string {
  if (typeof input === "string") return input;
  return input instanceof URL ? input.href : input.url;
}

const fetchImpl: typeof fetch = async (input, init) => {
  const url = urlDe(input);
  if (url === `${BASE_PRIVADA}/oidc/token`) {
    cmiam.tokenCalls += 1;
    cmiam.lastForm = new URLSearchParams(String(init?.body));
    if (cmiam.tokenError) throw cmiam.tokenError;
    const body = cmiam.tokenBody ?? {
      id_token: cmiam.idToken,
      access_token: "opaco",
      token_type: "Bearer",
      expires_in: 120,
    };
    return new Response(JSON.stringify(body), {
      status: cmiam.tokenStatus,
      headers: { "content-type": "application/json" },
    });
  }
  if (url === `${BASE_PRIVADA}/oidc/jwks.json`) {
    cmiam.jwksCalls += 1;
    if (cmiam.jwksDown) throw new Error("CMIaM fora do ar");
    return new Response(JSON.stringify(cmiam.jwksBody ?? { keys: cmiam.jwks }), {
      status: 200,
      headers: { "content-type": "application/json" },
    });
  }
  throw new Error(`URL inesperada no CMIaM de teste: ${url}`);
};

const config: CmiamLoginConfig = {
  issuer: ISSUER,
  authorizationEndpoint: AUTHORIZE,
  baseUrl: BASE_PRIVADA,
  caPem: "",
  pins: [],
  clientId: "cmcrm",
  redirectUri: REDIRECT,
  clientKey: { kid: clientKey.kid, privateKey: clientKey.privateKey },
  boundOrg: ZERO_ORG,
  fetchImpl,
  now: () => VECTOR_NOW_S * 1000,
};

let estadoDaLigacao: "available" | "contingency" | "anomaly" = "available";

describe("M3-1: login único (start + callback)", () => {
  let app: NestFastifyApplication;
  let auth: AuthService;
  let oidc: CmiamOidcService;
  let criouEndedSid = false;

  const server = () => app.getHttpServer();

  async function modo(integration_mode: string) {
    await migrator.deleteFrom("iam_integration").where("organization_id", "=", ZERO_ORG).execute();
    await migrator
      .insertInto("iam_integration")
      .values({ organization_id: ZERO_ORG, integration_mode })
      .execute();
  }

  async function vincular(
    opcoes: { status?: string; epoch?: number | null; external?: string } = {},
  ) {
    await migrator.deleteFrom("iam_account_link").where("organization_id", "=", ZERO_ORG).execute();
    await migrator
      .insertInto("iam_account_link")
      .values({
        organization_id: ZERO_ORG,
        account_link_id: randomUUID(),
        local_user_id: LOCAL_USER,
        external_id: opcoes.external ?? EXTERNAL_ID,
        status: opcoes.status ?? "active",
        last_known_epoch: opcoes.epoch ?? null,
      })
      .execute();
  }

  async function existeEndedSid(): Promise<boolean> {
    const r = await sql<{
      t: string | null;
    }>`select to_regclass('iam_ended_sid')::text as t`.execute(migrator);
    return r.rows[0]?.t !== null;
  }

  /** Estado padrão de cada caso: `managed`, vínculo ativo, sem `sid` encerrado, sem transação em voo. */
  async function preparar(opcoes: Parameters<typeof vincular>[0] = {}) {
    await modo("managed");
    await vincular(opcoes);
    await migrator.deleteFrom("iam_login_tx").where("organization_id", "=", ZERO_ORG).execute();
    if (await existeEndedSid()) {
      await sql`delete from iam_ended_sid where organization_id = ${ZERO_ORG}`.execute(migrator);
    }
    estadoDaLigacao = "available";
    cmiam.tokenStatus = 200;
    cmiam.tokenBody = undefined;
    cmiam.tokenError = undefined;
    cmiam.tokenCalls = 0;
    cmiam.jwks = [vectorLoginJwk, idp.publicJwk];
    cmiam.jwksBody = undefined;
  }

  /** Grava a transação direto no banco (o que `start` faria), com o `nonce` e o tempo que o caso quer. */
  async function novaTransacao(
    o: {
      nonce?: string;
      prompt?: "login";
      criadaEmS?: number;
      expiraEmS?: number;
      binding?: string;
    } = {},
  ) {
    const state = b64u();
    const binding = o.binding ?? b64u();
    const agoraS = Math.floor(Date.now() / 1000);
    await migrator
      .insertInto("iam_login_tx")
      .values({
        organization_id: ZERO_ORG,
        state_sha256: sha256hex(state),
        nonce: o.nonce ?? VECTOR_NONCE,
        code_verifier: b64u(),
        browser_binding_sha256: sha256hex(binding),
        prompt: o.prompt ?? null,
        created_at: new Date((o.criadaEmS ?? VECTOR_NOW_S - 600) * 1000).toISOString(),
        expires_at: new Date((o.expiraEmS ?? agoraS + 600) * 1000).toISOString(),
      })
      .execute();
    return { state, binding, cookie: `__Host-cmiam_tx=${binding}` };
  }

  /** `nome=valor` do `Set-Cookie` da resposta, pronto para reenviar como `Cookie`. */
  const cookieDe = (r: { headers: Record<string, unknown> }) =>
    String(([] as string[]).concat((r.headers["set-cookie"] as string[]) ?? [])[0]).split(";")[0]!;

  const callback = (corpo: Record<string, unknown>, cookie?: string) => {
    const r = request(server()).post("/auth/cmiam/callback");
    if (cookie) r.set("cookie", cookie);
    return r.send(corpo);
  };

  /** Token assinado pela chave de teste: claims de `id.valid` com os desvios do caso. */
  function assinar(
    desvios: Record<string, unknown> = {},
    cabecalho: Record<string, unknown> = {},
    chave: TestKeyPair = idp,
  ): string {
    const claims = {
      ...baseClaims,
      sid: `csid_${b64u(8)}`,
      organization_id: ZERO_ORG,
      local_user_id: LOCAL_USER,
      sub: EXTERNAL_ID,
      ...desvios,
    };
    return signJws(
      { alg: "EdDSA", kid: idp.kid, typ: "JWT", ...cabecalho },
      claims,
      chave.privateKey,
    );
  }

  async function sessoesDoUsuario(): Promise<number> {
    const linhas = await migrator
      .selectFrom("user_sessions")
      .select("id")
      .where("user_id", "=", LOCAL_USER)
      .execute();
    return linhas.length;
  }

  beforeAll(async () => {
    await migrator.deleteFrom("organizations").where("id", "=", ZERO_ORG).execute();
    await migrator
      .insertInto("organizations")
      .values({ id: ZERO_ORG, name: "org do login unico (teste M3-1)", slug: "m31-login-unico" })
      .execute();
    await migrator
      .insertInto("users")
      .values({
        id: LOCAL_USER,
        organization_id: ZERO_ORG,
        email: "gerida@m31.test",
        name: "Gerida M31",
        role: "org_admin",
        is_master_email: false,
      })
      .execute();

    // `iam_ended_sid` é da M3-2. Se a migration dela ainda não está neste banco, o spec cria uma
    // tabela equivalente e a derruba no fim; antes disso, o teste de tolerância roda SEM ela.
    criouEndedSid = !(await existeEndedSid());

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
      .overrideProvider(CMIAM_LOGIN_CONFIG)
      .useValue(() => config)
      .overrideProvider(CMIAM_LINK_STATE)
      .useValue({ ler: async () => estadoDaLigacao })
      .compile();
    app = moduleRef.createNestApplication<NestFastifyApplication>(new FastifyAdapter());
    await app.init();
    await app.getHttpAdapter().getInstance().ready();
    auth = app.get(AuthService);
    oidc = app.get(CmiamOidcService);
  });

  afterAll(async () => {
    await app.close();
    if (criouEndedSid) await sql`drop table if exists iam_ended_sid`.execute(migrator);
    await migrator.deleteFrom("organizations").where("id", "=", ZERO_ORG).execute();
    await closeTestDbConnections();
  });

  async function garantirEndedSid() {
    if (!criouEndedSid) return;
    await sql`
      create table if not exists iam_ended_sid (
        organization_id uuid not null references organizations(id) on delete cascade,
        sid text not null,
        ended_at timestamptz not null default now(),
        primary key (organization_id, sid)
      )
    `.execute(migrator);
    await sql`grant select, insert on iam_ended_sid to cmcrm_app`.execute(migrator);
  }

  // ===========================================================================================
  // tolerância a iam_ended_sid ausente (M3-2 ainda não aplicada neste banco): roda ANTES de o spec
  // criar a tabela para o V15
  // ===========================================================================================
  describe("iam_ended_sid ausente", () => {
    it("sem a tabela, a consulta tolerante deixa o login passar (a tabela é da M3-2)", async (ctx) => {
      if (await existeEndedSid()) ctx.skip();
      await preparar();
      const tx = await novaTransacao();
      cmiam.idToken = assinar();
      const r = await callback({ code: "c-tolerante", state: tx.state, iss: ISSUER }, tx.cookie);
      expect(r.status).toBe(200);
    });
  });

  // ===========================================================================================
  // start
  // ===========================================================================================
  describe("start", () => {
    it("404 fora de managed: sem linha (local), preparing e frozen — e nenhuma transação gravada", async () => {
      await migrator
        .deleteFrom("iam_integration")
        .where("organization_id", "=", ZERO_ORG)
        .execute();
      await migrator.deleteFrom("iam_login_tx").where("organization_id", "=", ZERO_ORG).execute();
      await request(server()).get("/auth/cmiam/start").expect(404);
      for (const m of ["local", "preparing", "frozen"]) {
        await modo(m);
        const r = await request(server()).get("/auth/cmiam/start").expect(404);
        expect(r.headers["set-cookie"]).toBeUndefined();
      }
      const linhas = await migrator.selectFrom("iam_login_tx").select("state_sha256").execute();
      expect(linhas).toHaveLength(0);
    });

    it("managed: redirect com authorize + PKCE S256, cookie __Host- Strict e transação gravada só por hash", async () => {
      await preparar();
      const r = await request(server()).get("/auth/cmiam/start").expect(200);
      expect(r.headers["cache-control"]).toBe("no-store");
      expect(r.body.mode).toBe("redirect");
      const url = new URL(r.body.url as string);
      expect(`${url.origin}${url.pathname}`).toBe(AUTHORIZE);
      const q = url.searchParams;
      expect(q.get("response_type")).toBe("code");
      expect(q.get("client_id")).toBe("cmcrm");
      expect(q.get("redirect_uri")).toBe(REDIRECT);
      expect(q.get("scope")).toBe("openid");
      expect(q.get("code_challenge_method")).toBe("S256");
      expect(q.get("state")).toMatch(/^[A-Za-z0-9_-]{43}$/);
      expect(q.get("nonce")).toMatch(/^[A-Za-z0-9_-]{43}$/);
      expect(q.get("code_challenge")).toMatch(/^[A-Za-z0-9_-]{43}$/);

      const setCookie = String(([] as string[]).concat(r.headers["set-cookie"] ?? [])[0]);
      expect(setCookie).toMatch(/^__Host-cmiam_tx=[A-Za-z0-9_-]{43};/);
      for (const atributo of ["Secure", "HttpOnly", "SameSite=Strict", "Path=/", "Max-Age=600"]) {
        expect(setCookie).toContain(atributo);
      }
      expect(setCookie).not.toMatch(/Domain=/i);

      const binding = /__Host-cmiam_tx=([^;]+)/.exec(setCookie)![1]!;
      const tx = await migrator
        .selectFrom("iam_login_tx")
        .selectAll()
        .where("state_sha256", "=", sha256hex(q.get("state")!))
        .executeTakeFirstOrThrow();
      expect(tx.browser_binding_sha256).toBe(sha256hex(binding));
      expect(tx.nonce).toBe(q.get("nonce"));
      // O `state` e o cookie nunca ficam em claro no banco; o verificador é o que o CMIaM exige de volta.
      expect(JSON.stringify(tx)).not.toContain(q.get("state")!);
      expect(JSON.stringify(tx)).not.toContain(binding);
      expect(createHash("sha256").update(tx.code_verifier).digest("base64url")).toBe(
        q.get("code_challenge"),
      );
      expect(tx.return_to).toBe("/");
    });

    it("return_to só aceita caminho relativo; o resto vira /", async () => {
      await preparar();
      for (const [entrada, esperado] of [
        ["/app/oportunidades?x=1", "/app/oportunidades?x=1"],
        ["//evil.example", "/"],
        ["https://evil.example", "/"],
        ["/a\\b", "/"],
        ["/a\nb", "/"],
      ] as const) {
        const r = await request(server())
          .get("/auth/cmiam/start")
          .query({ return_to: entrada })
          .expect(200);
        const state = new URL(r.body.url as string).searchParams.get("state")!;
        const tx = await migrator
          .selectFrom("iam_login_tx")
          .select("return_to")
          .where("state_sha256", "=", sha256hex(state))
          .executeTakeFirstOrThrow();
        expect(tx.return_to, entrada).toBe(esperado);
      }
    });

    it("os três modos: redirect, contingency e unavailable (estado da ligação)", async () => {
      await preparar();
      const normal = await request(server()).get("/auth/cmiam/start").expect(200);
      expect(normal.body.mode).toBe("redirect");

      await migrator.deleteFrom("iam_login_tx").execute();
      estadoDaLigacao = "contingency";
      const c = await request(server()).get("/auth/cmiam/start").expect(200);
      expect(c.body).toEqual({ mode: "contingency" });
      expect(c.headers["set-cookie"]).toBeUndefined();

      estadoDaLigacao = "anomaly";
      const a = await request(server()).get("/auth/cmiam/start").expect(200);
      expect(a.body).toEqual({ mode: "unavailable" });
      expect(a.headers["set-cookie"]).toBeUndefined();

      // Contingência e anomalia não gravam transação nenhuma.
      expect(
        await migrator.selectFrom("iam_login_tx").select("state_sha256").execute(),
      ).toHaveLength(0);
      estadoDaLigacao = "available";
    });

    it("limite do start por IP no Postgres: acima do teto, 429 com Retry-After; recusas auditadas por amostragem com a contagem", async () => {
      await preparar();
      const opcoes = app.get(CMIAM_CONTINGENCY_OPTIONS) as ContingencyOptions;
      const teto = opcoes.startIpMax;
      opcoes.startIpMax = 3;
      await migrator.deleteFrom("iam_contingency_limit").where("scope", "=", "start_ip").execute();
      const acao = "auth.cmiam.start_rate_limited";
      const antes = await migrator
        .selectFrom("audit_log")
        .select("id")
        .where("organization_id", "=", ZERO_ORG)
        .where("action", "=", acao)
        .execute();
      try {
        for (let i = 0; i < 3; i++) await request(server()).get("/auth/cmiam/start").expect(200);
        for (let i = 4; i <= 6; i++) {
          const r = await request(server()).get("/auth/cmiam/start").expect(429);
          expect(r.body).toEqual({ error: "rate_limited" });
          expect(Number(r.headers["retry-after"])).toBeGreaterThanOrEqual(1);
          expect(r.headers["set-cookie"]).toBeUndefined();
        }
        // Só a 1ª recusa do IP na janela (4) e cada múltiplo do teto (6) viram linha, com a contagem.
        const novas = (
          await migrator
            .selectFrom("audit_log")
            .select(["id", "changes"])
            .where("organization_id", "=", ZERO_ORG)
            .where("action", "=", acao)
            .orderBy("created_at", "asc")
            .execute()
        ).filter((l) => !antes.some((a) => a.id === l.id));
        expect(
          novas.map((l) => (l.changes as { requests_in_window: number }).requests_in_window),
        ).toEqual([4, 6]);
        expect(JSON.stringify(novas)).not.toMatch(/127\.0\.0\.1/); // o IP não vai para a trilha
      } finally {
        opcoes.startIpMax = teto;
        await migrator
          .deleteFrom("iam_contingency_limit")
          .where("scope", "=", "start_ip")
          .execute();
      }
    });

    it("sidEncerrado falha FECHADO: sem a tabela iam_ended_sid o erro sobe (nunca vira 'não encerrado')", async () => {
      const servico = app.get(CmiamLoginService) as unknown as {
        sidEncerrado(org: string, sid: string): Promise<boolean>;
      };
      expect(await servico.sidEncerrado(ZERO_ORG, `sid-${randomUUID()}`)).toBe(false);
      await sql`alter table iam_ended_sid rename to iam_ended_sid_fora`.execute(migrator);
      try {
        await expect(servico.sidEncerrado(ZERO_ORG, `sid-${randomUUID()}`)).rejects.toMatchObject({
          code: "42P01",
        });
      } finally {
        await sql`alter table iam_ended_sid_fora rename to iam_ended_sid`.execute(migrator);
      }
    });

    it("managed sem configuração do login: unavailable (e erro no log), nunca 500 nem redirect", async () => {
      await preparar();
      const db = app.get(KYSELY_DB);
      const semConfig = new CmiamLoginService(
        db,
        new CmiamOidcService(db, () => null),
        auth,
        { ler: async () => "available" as const },
        new CmiamAuditoria(db),
        app.get(ContingencyLimits),
      );
      // `organizacao()` cai no ambiente quando não há configuração.
      process.env.CMIAM_BOUND_ORG = ZERO_ORG;
      try {
        expect((await semConfig.iniciar()).corpo).toEqual({ mode: "unavailable" });
      } finally {
        delete process.env.CMIAM_BOUND_ORG;
      }
    });
  });

  // ===========================================================================================
  // callback: o caminho feliz de ponta a ponta (start real -> callback real)
  // ===========================================================================================
  describe("callback: sucesso", () => {
    it("start -> callback: sessão local com o MESMO corpo do login local, sid local e cmiam_sid gravado", async () => {
      await preparar();
      const inicio = await request(server()).get("/auth/cmiam/start").expect(200);
      const q = new URL(inicio.body.url as string).searchParams;
      const cookie = String(([] as string[]).concat(inicio.headers["set-cookie"] ?? [])[0]).split(
        ";",
      )[0]!;
      const sidCentral = `csid_${b64u(8)}`;
      cmiam.idToken = assinar({ nonce: q.get("nonce"), sid: sidCentral, identity_epoch: 9 });
      const antes = await sessoesDoUsuario();

      const r = await callback(
        { code: b64u(24), state: q.get("state"), iss: ISSUER },
        cookie,
      ).expect(200);

      // O corpo é o do login local: mesmas chaves, e nada do CMIaM.
      expect(Object.keys(r.body).sort()).toEqual(
        ["accessToken", "expiresIn", "mustChangePassword", "refreshToken", "user"].sort(),
      );
      expect(Object.keys(r.body.user).sort()).toEqual(
        ["email", "id", "name", "organizationId", "role"].sort(),
      );
      expect(r.body.user).toMatchObject({ id: LOCAL_USER, organizationId: ZERO_ORG });
      expect(r.body.mustChangePassword).toBe(false);
      expect(r.headers["cache-control"]).toBe("no-store");
      expect(String(([] as string[]).concat(r.headers["set-cookie"] ?? [])[0])).toMatch(
        /^__Host-cmiam_tx=; Max-Age=0;/,
      );

      // JWT local: `sid` = id da linha de user_sessions, NUNCA o sid central.
      const payload = JSON.parse(
        Buffer.from(r.body.accessToken.split(".")[1], "base64url").toString(),
      );
      expect(payload.sid).not.toBe(sidCentral);
      const linha = await migrator
        .selectFrom("user_sessions")
        .select(["id", "cmiam_sid", "user_id", "revoked_at"])
        .where("id", "=", payload.sid)
        .executeTakeFirstOrThrow();
      expect(linha).toMatchObject({ cmiam_sid: sidCentral, user_id: LOCAL_USER, revoked_at: null });
      expect(await sessoesDoUsuario()).toBe(antes + 1);

      // A sessão vale de verdade: o guard aceita o token (GET /session).
      const sessao = await request(server())
        .get("/session")
        .set("authorization", `Bearer ${r.body.accessToken}`)
        .expect(200);
      expect(sessao.body.user?.id ?? sessao.body.id).toBe(LOCAL_USER);

      // A transação foi consumida e a época subiu.
      expect(
        await migrator.selectFrom("iam_login_tx").select("state_sha256").execute(),
      ).toHaveLength(0);
      const vinculo = await migrator
        .selectFrom("iam_account_link")
        .select(["last_known_epoch", "last_login_at", "auth_source"])
        .where("local_user_id", "=", LOCAL_USER)
        .executeTakeFirstOrThrow();
      expect(Number(vinculo.last_known_epoch)).toBe(9);
      // 0170: o que a tela de Usuários mostra em "Último acesso" e "Origem".
      expect(vinculo.last_login_at).not.toBeNull();
      expect(vinculo.auth_source).toBe("cmiam");

      // C-1: o login entra em audit_log (doc 01 §10), com a pessoa e sem nada da prova.
      const auditado = await migrator
        .selectFrom("audit_log")
        .select(["actor_user_id", "entity_id", "changes", "actor_service"])
        .where("organization_id", "=", ZERO_ORG)
        .where("action", "=", "auth.cmiam.login")
        .orderBy("created_at")
        .execute();
      expect(auditado.length).toBeGreaterThanOrEqual(1);
      const ultimo = auditado[auditado.length - 1]!;
      expect(ultimo).toMatchObject({
        actor_user_id: LOCAL_USER,
        entity_id: LOCAL_USER,
        actor_service: "cmiam",
      });
      const texto = JSON.stringify(ultimo.changes);
      for (const segredo of [sidCentral, q.get("state")!, q.get("nonce")!, cmiam.idToken]) {
        expect(texto).not.toContain(segredo);
      }

      // E o corpo tem o formato do login local de uma conta de outra organização, sem integração.
      const outra = await createSyntheticOrg("Local M31");
      const local = await migrator
        .insertInto("users")
        .values({
          organization_id: outra.id,
          email: "local@m31.test",
          name: "Local",
          role: "member",
          is_master_email: false,
          password_hash: await hashPassword("Senha-Local-Teste-2026#"),
        })
        .returning("id")
        .executeTakeFirstOrThrow();
      const loginLocal = await request(server())
        .post("/auth/login")
        .send({ email: "local@m31.test", senha: "Senha-Local-Teste-2026#" })
        .expect(200);
      expect(Object.keys(r.body).sort()).toEqual(Object.keys(loginLocal.body).sort());
      expect(Object.keys(r.body.user).sort()).toEqual(Object.keys(loginLocal.body.user).sort());
      await migrator.deleteFrom("users").where("id", "=", local.id).execute();
    });

    it("troca do code: UMA chamada ao /oidc/token, com private_key_jwt Ed25519, PKCE e redirect_uri exatos", async () => {
      await preparar();
      const inicio = await request(server()).get("/auth/cmiam/start").expect(200);
      const q = new URL(inicio.body.url as string).searchParams;
      const cookie = String(([] as string[]).concat(inicio.headers["set-cookie"] ?? [])[0]).split(
        ";",
      )[0]!;
      cmiam.idToken = assinar({ nonce: q.get("nonce") });
      await callback(
        { code: "codigo-de-uso-unico-123", state: q.get("state"), iss: ISSUER },
        cookie,
      ).expect(200);

      expect(cmiam.tokenCalls).toBe(1);
      const f = cmiam.lastForm!;
      expect(f.get("grant_type")).toBe("authorization_code");
      expect(f.get("code")).toBe("codigo-de-uso-unico-123");
      expect(f.get("redirect_uri")).toBe(REDIRECT);
      expect(f.get("client_id")).toBe("cmcrm");
      expect(f.get("client_assertion_type")).toBe(
        "urn:ietf:params:oauth:client-assertion-type:jwt-bearer",
      );
      expect(createHash("sha256").update(f.get("code_verifier")!).digest("base64url")).toBe(
        q.get("code_challenge"),
      );
      const asserção = parseJws(f.get("client_assertion")!);
      expect(asserção.header).toMatchObject({
        alg: "EdDSA",
        typ: "cmiam-client+jwt",
        kid: clientKey.kid,
      });
      expect(asserção.payload).toMatchObject({
        iss: "cmcrm",
        sub: "cmcrm",
        aud: `${BASE_PRIVADA}/oidc/token`,
      });
      expect(verifyEd25519(asserção.signingInput, asserção.signature, clientKey.publicJwk)).toBe(
        true,
      );
      // Sem segredo de cliente.
      expect(f.has("client_secret")).toBe(false);
    });

    it("vetor id.valid do SDK passa pelo callback de verdade (V1 a V19 com os valores do vetor)", async () => {
      await preparar();
      const tx = await novaTransacao();
      cmiam.idToken = idValid.token;
      const r = await callback({ code: "c-vetor", state: tx.state, iss: ISSUER }, tx.cookie).expect(
        200,
      );
      expect(r.body.user.id).toBe(LOCAL_USER);
    });

    it("V18 não se aplica ao CMCRM (sem MFA local): amr sem `mfa` é aceito", async () => {
      await preparar();
      const tx = await novaTransacao();
      cmiam.idToken = assinar({ amr: ["pwd"] });
      const r = await callback({ code: "c-v18", state: tx.state, iss: ISSUER }, tx.cookie);
      expect(r.status).toBe(200);
    });
  });

  // ===========================================================================================
  // callback: a transação (state, cookie, iss, uso único)
  // ===========================================================================================
  // porta do primeiro administrador (contrato 2B): só entra a pessoa reservada, já administradora
  // ===========================================================================================
  describe("porta do primeiro administrador aberta", () => {
    afterAll(async () => {
      await migrator
        .updateTable("users")
        .set({ role: "org_admin", is_master_email: false })
        .where("id", "=", LOCAL_USER)
        .execute();
      await migrator.deleteFrom("user_sessions").where("user_id", "=", LOCAL_USER).execute();
    });

    async function abrirPorta(reservada: string | null) {
      await preparar();
      await migrator.deleteFrom("user_sessions").where("user_id", "=", LOCAL_USER).execute();
      await migrator
        .deleteFrom("iam_integration")
        .where("organization_id", "=", ZERO_ORG)
        .execute();
      await sql`
        insert into iam_integration (organization_id, integration_mode, first_admin, first_admin_external_id)
        values (${ZERO_ORG}, 'managed', 'open', ${reservada})
      `.execute(migrator);
    }
    const porta = async () =>
      (
        await migrator
          .selectFrom("iam_integration")
          .select("first_admin")
          .where("organization_id", "=", ZERO_ORG)
          .executeTakeFirstOrThrow()
      ).first_admin;
    async function entrar() {
      const tx = await novaTransacao();
      cmiam.idToken = assinar();
      return callback({ code: "c-porta", state: tx.state, iss: ISSUER }, tx.cookie);
    }

    it("a tela sabe que ninguém entrou", async () => {
      await abrirPorta(null);
      const r = await request(server()).get("/auth/cmiam/modo").expect(200);
      expect(r.body.aguardandoPrimeiroAdmin).toBe(true);
    });

    it("quem não é a reservada não entra, e a porta segue aberta", async () => {
      for (const reservada of [null, randomUUID()]) {
        await abrirPorta(reservada);
        const r = await entrar();
        expect(r.status).toBe(403);
        expect(await sessoesDoUsuario()).toBe(0);
        expect(await porta()).toBe("open");
      }
    });

    it("a reservada ainda sem administração não entra; administradora entra, fecha a porta e vira o mestre", async () => {
      await abrirPorta(EXTERNAL_ID);
      await migrator
        .updateTable("users")
        .set({ role: "member" })
        .where("id", "=", LOCAL_USER)
        .execute();
      expect((await entrar()).status).toBe(403);
      expect(await porta()).toBe("open");

      await migrator
        .updateTable("users")
        .set({ role: "org_admin" })
        .where("id", "=", LOCAL_USER)
        .execute();
      expect((await entrar()).status).toBe(200);
      expect(await porta()).toBe("closed");
      const conta = await migrator
        .selectFrom("users")
        .select("is_master_email")
        .where("id", "=", LOCAL_USER)
        .executeTakeFirstOrThrow();
      expect(conta.is_master_email).toBe(true);
      const trilha = await migrator
        .selectFrom("audit_log")
        .select("action")
        .where("organization_id", "=", ZERO_ORG)
        .where("action", "=", "iam.first_admin_closed")
        .execute();
      expect(trilha.length).toBeGreaterThan(0);
      // fechada nunca reabre
      await expect(
        sql`update iam_integration set first_admin = 'open' where organization_id = ${ZERO_ORG}`.execute(
          migrator,
        ),
      ).rejects.toThrow(/só fecha/);
    });
  });

  // ===========================================================================================
  describe("callback: transação", () => {
    it("code/state reutilizados: a segunda tentativa é recusada e o CMIaM é chamado UMA vez", async () => {
      await preparar();
      const tx = await novaTransacao();
      cmiam.idToken = assinar();
      const corpo = { code: "c-reuso", state: tx.state, iss: ISSUER };
      await callback(corpo, tx.cookie).expect(200);
      const segunda = await callback(corpo, tx.cookie).expect(400);
      expect(segunda.body).toEqual({ error: "invalid_state" });
      expect(cmiam.tokenCalls).toBe(1);
    });

    it("code já gasto no CMIaM (invalid_grant): 400 login_rejected, sem sessão e sem repetir a troca", async () => {
      await preparar();
      const tx = await novaTransacao();
      cmiam.tokenStatus = 400;
      cmiam.tokenBody = { error: "invalid_grant" };
      const antes = await sessoesDoUsuario();
      const r = await callback({ code: "c-gasto", state: tx.state, iss: ISSUER }, tx.cookie).expect(
        400,
      );
      expect(r.body).toEqual({ error: "login_rejected" });
      expect(cmiam.tokenCalls).toBe(1);
      expect(await sessoesDoUsuario()).toBe(antes);
    });

    it("F11-C70: duas /start do mesmo navegador (cookie reapresentado) dividem o binding; o callback com o cookie da última fecha com a URL de QUALQUER das duas", async () => {
      await preparar();
      const a = await request(server()).get("/auth/cmiam/start").expect(200);
      const cookieA = cookieDe(a);
      // A segunda chegou com o cookie da primeira (a tela montou duas vezes): mesmo binding.
      const b = await request(server()).get("/auth/cmiam/start").set("cookie", cookieA).expect(200);
      expect(cookieDe(b)).toBe(cookieA);
      const stateA = new URL(a.body.url as string).searchParams;
      const stateB = new URL(b.body.url as string).searchParams;
      expect(stateA.get("state")).not.toBe(stateB.get("state"));
      // Cookie e state da MESMA transação: a URL da primeira também fecha com o cookie que ficou.
      cmiam.idToken = assinar({ nonce: stateA.get("nonce"), sid: `csid_${b64u(8)}` });
      await callback({ code: b64u(24), state: stateA.get("state"), iss: ISSUER }, cookieA).expect(
        200,
      );
      cmiam.idToken = assinar({ nonce: stateB.get("nonce"), sid: `csid_${b64u(8)}` });
      await callback({ code: b64u(24), state: stateB.get("state"), iss: ISSUER }, cookieA).expect(
        200,
      );
    });

    it("F11-C70: a defesa CSRF segue inteira — cookie de OUTRA transação/navegador é recusado, e cookie sem pendente não é reaproveitado", async () => {
      await preparar();
      const dono = await request(server()).get("/auth/cmiam/start").expect(200);
      const outro = await request(server()).get("/auth/cmiam/start").expect(200); // sem cookie: outro navegador
      expect(cookieDe(outro)).not.toBe(cookieDe(dono));
      const q = new URL(dono.body.url as string).searchParams;
      cmiam.idToken = assinar({ nonce: q.get("nonce"), sid: `csid_${b64u(8)}` });
      const corpo = { code: b64u(24), state: q.get("state"), iss: ISSUER };
      expect((await callback(corpo, cookieDe(outro)).expect(400)).body).toEqual({
        error: "browser_mismatch",
      });
      expect(cmiam.tokenCalls).toBe(0);
      // Cookie bem formado mas sem transação pendente (vencida/gasta/inventada): binding NOVO.
      const orfao = `__Host-cmiam_tx=${b64u()}`;
      const novo = await request(server())
        .get("/auth/cmiam/start")
        .set("cookie", orfao)
        .expect(200);
      expect(cookieDe(novo)).not.toBe(orfao);
      // A transação do dono não foi gasta e ainda fecha com o cookie dele.
      await callback(corpo, cookieDe(dono)).expect(200);
    });

    it("F11-C70: GET /modo não grava transação nem cookie; 404 fora de managed; os três modos", async () => {
      await migrator.deleteFrom("iam_login_tx").where("organization_id", "=", ZERO_ORG).execute();
      await modo("local");
      await request(server()).get("/auth/cmiam/modo").expect(404);
      await preparar();
      const ok = await request(server()).get("/auth/cmiam/modo").expect(200);
      expect(ok.body).toEqual({
        mode: "available",
        origem: expect.stringMatching(/^https?:\/\/[^/]+$/),
      });
      expect(ok.headers["set-cookie"]).toBeUndefined();
      expect(ok.headers["cache-control"]).toBe("no-store");
      estadoDaLigacao = "contingency";
      expect((await request(server()).get("/auth/cmiam/modo").expect(200)).body).toEqual({
        mode: "contingency",
      });
      estadoDaLigacao = "anomaly";
      expect((await request(server()).get("/auth/cmiam/modo").expect(200)).body).toEqual({
        mode: "unavailable",
      });
      estadoDaLigacao = "available";
      expect(
        await migrator.selectFrom("iam_login_tx").select("state_sha256").execute(),
      ).toHaveLength(0);
    });

    it("cookie ausente ou diferente: browser_mismatch, e a transação do dono NÃO é gasta", async () => {
      await preparar();
      const tx = await novaTransacao();
      cmiam.idToken = assinar();
      const corpo = { code: "c-cookie", state: tx.state, iss: ISSUER };
      expect((await callback(corpo).expect(400)).body).toEqual({ error: "browser_mismatch" });
      expect((await callback(corpo, `__Host-cmiam_tx=${b64u()}`).expect(400)).body).toEqual({
        error: "browser_mismatch",
      });
      // Cookie malformado vale como ausente.
      expect((await callback(corpo, "__Host-cmiam_tx=curto").expect(400)).body).toEqual({
        error: "browser_mismatch",
      });
      expect(cmiam.tokenCalls).toBe(0);
      await callback(corpo, tx.cookie).expect(200);
    });

    it("state desconhecido, ausente, malformado ou vencido: invalid_state", async () => {
      await preparar();
      const vencida = await novaTransacao({
        expiraEmS: Math.floor(Date.now() / 1000) - 5,
        criadaEmS: VECTOR_NOW_S - 900,
      });
      const cookie = `__Host-cmiam_tx=${b64u()}`;
      for (const [state, ck] of [
        [b64u(), cookie],
        [undefined, cookie],
        ["curto", cookie],
        [vencida.state, vencida.cookie],
      ] as const) {
        const r = await callback({ code: "c", state, iss: ISSUER }, ck).expect(400);
        expect(r.body, String(state)).toEqual({ error: "invalid_state" });
      }
      expect(cmiam.tokenCalls).toBe(0);
      // C-1: a recusa também entra em audit_log (uma linha por tentativa, sem o `state` recebido).
      const recusas = await migrator
        .selectFrom("audit_log")
        .select("changes")
        .where("organization_id", "=", ZERO_ORG)
        .where("action", "=", "auth.cmiam.state_rejected")
        .execute();
      expect(recusas.length).toBeGreaterThanOrEqual(4);
      expect(JSON.stringify(recusas)).toContain("invalid_state");
    });

    it("iss ausente ou divergente: issuer_mismatch, sem consumir a transação nem chamar o CMIaM", async () => {
      await preparar();
      const tx = await novaTransacao();
      for (const iss of [undefined, "", "https://outro.example", `${ISSUER}/`]) {
        const r = await callback({ code: "c", state: tx.state, iss }, tx.cookie).expect(400);
        expect(r.body, String(iss)).toEqual({ error: "issuer_mismatch" });
      }
      expect(cmiam.tokenCalls).toBe(0);
      cmiam.idToken = assinar();
      await callback({ code: "c", state: tx.state, iss: ISSUER }, tx.cookie).expect(200);
    });

    it("erro do CMIaM no retorno: access_denied vira 403; outro erro, 400; nenhum chama /oidc/token", async () => {
      await preparar();
      const a = await novaTransacao();
      expect(
        (
          await callback({ error: "access_denied", state: a.state, iss: ISSUER }, a.cookie).expect(
            403,
          )
        ).body,
      ).toEqual({
        error: "access_denied",
      });
      const b = await novaTransacao();
      expect(
        (
          await callback({ error: "server_error", state: b.state, iss: ISSUER }, b.cookie).expect(
            400,
          )
        ).body,
      ).toEqual({
        error: "login_rejected",
      });
      const c = await novaTransacao();
      expect((await callback({ state: c.state, iss: ISSUER }, c.cookie).expect(400)).body).toEqual({
        error: "login_rejected",
      });
      expect(cmiam.tokenCalls).toBe(0);
    });

    it("integração fora de managed entre o start e o callback: 403 integration_not_managed, sem chamar o CMIaM", async () => {
      await preparar();
      for (const m of ["frozen", "preparing", "local"]) {
        const tx = await novaTransacao();
        await modo(m);
        const r = await callback({ code: "c", state: tx.state, iss: ISSUER }, tx.cookie).expect(
          403,
        );
        expect(r.body, m).toEqual({ error: "integration_not_managed" });
      }
      expect(cmiam.tokenCalls).toBe(0);
    });

    it("falhas do canal privado: timeout 503, TLS/pino 502, asserção recusada 502, CMIaM fora 503", async () => {
      await preparar();
      const caso = async (preparo: () => void) => {
        const tx = await novaTransacao();
        preparo();
        return callback({ code: "c", state: tx.state, iss: ISSUER }, tx.cookie);
      };
      const timeout = Object.assign(new Error("tempo"), { name: "TimeoutError" });
      expect(
        (
          await caso(() => {
            cmiam.tokenError = timeout;
          })
        ).body,
      ).toEqual({ error: "cmiam_timeout" });
      cmiam.tokenError = undefined;
      expect(
        (
          await caso(() => {
            cmiam.tokenError = Object.assign(new Error("pino"), { code: "CMIAM_PIN_MISMATCH" });
          })
        ).status,
      ).toBe(502);
      cmiam.tokenError = undefined;
      const invalidClient = await caso(() => {
        cmiam.tokenStatus = 401;
        cmiam.tokenBody = { error: "invalid_client" };
      });
      expect(invalidClient.status).toBe(502);
      expect(invalidClient.body).toEqual({ error: "client_auth_failed" });
      cmiam.tokenStatus = 200;
      cmiam.tokenBody = undefined;
      const fora = await caso(() => {
        cmiam.tokenError = new Error("ECONNREFUSED");
      });
      expect(fora.status).toBe(503);
      expect(fora.body).toEqual({ error: "cmiam_unreachable" });
    });
  });

  // ===========================================================================================
  // callback: V1 a V19 e o vínculo, um a um
  // ===========================================================================================
  describe("callback: validações da prova (V1 a V19)", () => {
    /** Tenta o callback com `token`, sem nenhuma sessão nova; devolve a resposta. */
    async function tentar(token: string, tx?: Awaited<ReturnType<typeof novaTransacao>>) {
      const t = tx ?? (await novaTransacao());
      cmiam.idToken = token;
      const antes = await sessoesDoUsuario();
      const r = await callback({ code: "c-prova", state: t.state, iss: ISSUER }, t.cookie);
      if (r.status !== 200) {
        expect(await sessoesDoUsuario(), "nenhuma sessão pode ser criada em recusa").toBe(antes);
      }
      return r;
    }
    const recusado = (r: { status: number; body: unknown }, status: number, error: string) => {
      expect(r.status).toBe(status);
      expect(r.body).toEqual({ error });
    };

    it("vetores JWS do SDK (id.*): cada recusa vira invalid_proof ou clock_skew, e nenhuma cria sessão", async () => {
      await preparar();
      const recusas = vectors.jws.cases.filter((c) => c.kind === "id_token" && !c.expect.ok);
      expect(recusas.length).toBeGreaterThanOrEqual(20);
      for (const c of recusas) {
        const relogio = c.expect.code === "JWS_EXPIRED" || c.expect.code === "JWS_IAT_FUTURE";
        const r = await tentar(c.token);
        // Os vetores de exp/iat de 61 s ficam fora da tolerância do SDK (60 s): clock_skew.
        expect(r.status, c.id).toBe(401);
        expect((r.body as { error: string }).error, c.id).toBe(
          relogio ? "clock_skew" : "invalid_proof",
        );
      }
    });

    it("vetores id.exp_59s_ago e id.iat_future_59s (dentro da tolerância) passam", async () => {
      await preparar();
      for (const id of ["id.exp_59s_ago", "id.iat_future_59s"]) {
        const caso = vectors.jws.cases.find((c) => c.id === id)!;
        expect((await tentar(caso.token)).status, id).toBe(200);
      }
    });

    it("V1: não é JWS de três partes", async () => {
      await preparar();
      recusado(await tentar("abc.def"), 401, "invalid_proof");
      recusado(await tentar("a.b.c.d"), 401, "invalid_proof");
      recusado(await tentar(""), 401, "invalid_proof");
    });

    it("V2: alg none, HS256 e RS256 recusados", async () => {
      await preparar();
      const claims = {
        ...baseClaims,
        organization_id: ZERO_ORG,
        local_user_id: LOCAL_USER,
        sub: EXTERNAL_ID,
      };
      for (const alg of ["none", "HS256", "RS256"]) {
        recusado(
          await tentar(testing.rawJws({ alg, kid: idp.kid, typ: "JWT" }, claims, "AAAA")),
          401,
          "invalid_proof",
        );
      }
    });

    it("V3: typ diferente de JWT e cabeçalhos proibidos (jku, jwk, x5u, x5c, crit)", async () => {
      await preparar();
      recusado(await tentar(assinar({}, { typ: "logout+jwt" })), 401, "invalid_proof");
      recusado(await tentar(assinar({}, { typ: "cmiam-machine+jwt" })), 401, "invalid_proof");
      recusado(await tentar(assinar({}, { typ: "jwt" })), 401, "invalid_proof");
      for (const h of ["jku", "jwk", "x5u", "x5c", "crit"]) {
        recusado(
          await tentar(assinar({}, { [h]: h === "crit" ? ["exp"] : "https://x.example" })),
          401,
          "invalid_proof",
        );
      }
    });

    it("V4: kid ausente ou fora do JWKS", async () => {
      await preparar();
      recusado(await tentar(assinar({}, { kid: "nao-existe" })), 401, "invalid_proof");
      recusado(await tentar(assinar({}, { kid: undefined })), 401, "invalid_proof");
    });

    it("V5: assinatura de outra chave com o kid certo", async () => {
      await preparar();
      recusado(await tentar(assinar({}, {}, outraChave)), 401, "invalid_proof");
    });

    it("V6: iss divergente", async () => {
      await preparar();
      recusado(await tentar(assinar({ iss: "https://outro.example" })), 401, "invalid_proof");
      recusado(await tentar(assinar({ iss: `${ISSUER}/` })), 401, "invalid_proof");
    });

    it("V7: aud lista, aud de outro produto, aud ausente", async () => {
      await preparar();
      recusado(await tentar(assinar({ aud: ["cmcrm"] })), 401, "invalid_proof");
      recusado(await tentar(assinar({ aud: "cmpcp" })), 401, "invalid_proof");
      recusado(await tentar(assinar({ aud: undefined })), 401, "invalid_proof");
    });

    it("V8: exp vencido além de 60 s é clock_skew (59 s ainda vale)", async () => {
      await preparar();
      recusado(await tentar(assinar({ exp: VECTOR_NOW_S - 61 })), 401, "clock_skew");
      const dentro = await tentar(assinar({ exp: VECTOR_NOW_S - 59 }));
      expect(dentro.status).toBe(200);
    });

    it("V9: iat no futuro além de 60 s e iat com mais de 180 s são clock_skew", async () => {
      await preparar();
      recusado(await tentar(assinar({ iat: VECTOR_NOW_S + 61 })), 401, "clock_skew");
      recusado(await tentar(assinar({ iat: VECTOR_NOW_S - 181 })), 401, "clock_skew");
    });

    it("V10: auth_time no futuro", async () => {
      await preparar();
      recusado(await tentar(assinar({ auth_time: VECTOR_NOW_S + 61 })), 401, "invalid_proof");
    });

    it("V11: nonce diferente do da transação", async () => {
      await preparar();
      recusado(await tentar(assinar({ nonce: b64u() })), 401, "invalid_proof");
      recusado(await tentar(assinar({ nonce: undefined })), 401, "invalid_proof");
    });

    it("V12: cada claim obrigatória ausente", async () => {
      await preparar();
      for (const k of [
        "sub",
        "sid",
        "jti",
        "local_user_id",
        "identity_epoch",
        "contract_version",
      ]) {
        recusado(await tentar(assinar({ [k]: undefined })), 401, "invalid_proof");
      }
    });

    it("V13: contract_version fora de N e N-1", async () => {
      await preparar();
      recusado(await tentar(assinar({ contract_version: "2" })), 401, "invalid_proof");
    });

    it("V14: organization_id diferente da organização ligada, e tenant_id no lugar dela", async () => {
      await preparar();
      recusado(await tentar(assinar({ organization_id: randomUUID() })), 401, "invalid_proof");
      recusado(
        await tentar(assinar({ organization_id: undefined, tenant_id: ZERO_ORG })),
        401,
        "invalid_proof",
      );
      // As duas claims juntas, mesmo com a organização certa: o contrato manda recusar.
      recusado(await tentar(assinar({ tenant_id: ZERO_ORG })), 401, "invalid_proof");
    });

    it("V15: sid já encerrado (iam_ended_sid) é session_revoked", async () => {
      await preparar();
      await garantirEndedSid();
      const sid = `csid_${b64u(8)}`;
      await sql`insert into iam_ended_sid (organization_id, sid) values (${ZERO_ORG}, ${sid})`.execute(
        migrator,
      );
      recusado(await tentar(assinar({ sid })), 401, "session_revoked");
    });

    it("V16: identity_epoch menor que a última conhecida é 409 stale_identity; igual ou maior passa", async () => {
      await preparar({ epoch: 7 });
      recusado(await tentar(assinar({ identity_epoch: 6 })), 409, "stale_identity");
      expect((await tentar(assinar({ identity_epoch: 7 }))).status).toBe(200);
      expect((await tentar(assinar({ identity_epoch: 8 }))).status).toBe(200);
      // A época subiu e não desce: o 7 de antes agora é velho.
      recusado(await tentar(assinar({ identity_epoch: 7 })), 409, "stale_identity");
    });

    it("V17: com prompt=login, auth_time anterior à criação da transação é recusado", async () => {
      await preparar();
      // auth_time do token = 1794999900; transação criada 100 s depois dele.
      const velha = await novaTransacao({ prompt: "login", criadaEmS: 1_795_000_000 });
      recusado(await tentar(assinar(), velha), 401, "invalid_proof");
      // Sem prompt=login o mesmo token passa; com a transação anterior ao auth_time, também.
      expect(
        (await tentar(assinar(), await novaTransacao({ criadaEmS: 1_795_000_000 }))).status,
      ).toBe(200);
      const nova = await novaTransacao({ prompt: "login", criadaEmS: 1_794_999_800 });
      expect((await tentar(assinar(), nova)).status).toBe(200);
    });

    it("V19: vínculo congelado (managed) é 403 integration_not_managed; sem chamar a sessão", async () => {
      await preparar({ status: "frozen" });
      recusado(await tentar(assinar()), 403, "integration_not_managed");
    });

    it("vínculo: sem linha é link_unprovisioned; external_id diferente é link_conflict", async () => {
      await preparar();
      await migrator
        .deleteFrom("iam_account_link")
        .where("organization_id", "=", ZERO_ORG)
        .execute();
      recusado(await tentar(assinar()), 403, "link_unprovisioned");
      await vincular({ external: randomUUID() });
      recusado(await tentar(assinar()), 403, "link_conflict");
      // local_user_id que não é UUID nunca chega ao banco como UUID: sem vínculo, sem 500.
      await vincular();
      recusado(await tentar(assinar({ local_user_id: "nao-e-uuid" })), 403, "link_unprovisioned");
    });

    it("conta local inativa: 401 account_inactive, sem sessão", async () => {
      await preparar();
      await migrator
        .updateTable("users")
        .set({ status: "inativo" })
        .where("id", "=", LOCAL_USER)
        .execute();
      try {
        recusado(await tentar(assinar()), 401, "account_inactive");
      } finally {
        await migrator
          .updateTable("users")
          .set({ status: "ativo" })
          .where("id", "=", LOCAL_USER)
          .execute();
      }
    });

    it("corrida com o back-channel: sid encerrado ENTRE a prova e a sessão revoga a sessão e responde session_revoked", async () => {
      await preparar();
      await garantirEndedSid();
      const sid = `csid_${b64u(8)}`;
      const original = auth.abrirSessaoCmiam.bind(auth);
      const espiao = vi.spyOn(auth, "abrirSessaoCmiam").mockImplementation(async (...args) => {
        const sessao = await original(...args);
        await sql`insert into iam_ended_sid (organization_id, sid) values (${ZERO_ORG}, ${sid})`.execute(
          migrator,
        );
        return sessao;
      });
      try {
        const tx = await novaTransacao();
        cmiam.idToken = assinar({ sid });
        const r = await callback({ code: "c-corrida", state: tx.state, iss: ISSUER }, tx.cookie);
        recusado(r, 401, "session_revoked");
        const linhas = await migrator
          .selectFrom("user_sessions")
          .select(["revoked_at", "revoked_reason"])
          .where("cmiam_sid", "=", sid)
          .execute();
        expect(linhas).toHaveLength(1);
        expect(linhas[0]!.revoked_at).not.toBeNull();
        expect(linhas[0]!.revoked_reason).toBe("logout-central");
      } finally {
        espiao.mockRestore();
      }
    });
  });

  // ===========================================================================================
  // conta mestre: a sessão aberta pela janela de emergência acaba com a janela
  // ===========================================================================================
  describe("janela de emergência do mestre", () => {
    it("a sessão local nasce limitada ao fim da janela, a renovação também, e com a janela fechada a sessão cai", async () => {
      await preparar();
      const senha = "Senha-Mestre-Teste-2026#";
      const email = "mestre@m31.test";
      const mestre = await migrator
        .insertInto("users")
        .values({
          organization_id: ZERO_ORG,
          email,
          name: "Mestre",
          role: "org_admin",
          is_master_email: true,
          password_hash: await hashPassword(senha),
        })
        .returning("id")
        .executeTakeFirstOrThrow();
      await migrator
        .insertInto("iam_account_link")
        .values({
          organization_id: ZERO_ORG,
          account_link_id: randomUUID(),
          local_user_id: mestre.id,
          external_id: randomUUID(),
          status: "active",
        })
        .execute();
      const fimDaJanela = new Date(Date.now() + 20 * 60_000);
      const abrirJanela = (fim: Date) =>
        migrator
          .updateTable("iam_integration")
          .set({ emergency_window_until: fim.toISOString() })
          .where("organization_id", "=", ZERO_ORG)
          .execute();
      const ultimaSessao = () =>
        migrator
          .selectFrom("user_sessions")
          .select(["expires_at", "revoked_at", "revoked_reason"])
          .where("user_id", "=", mestre.id)
          .orderBy("created_at", "desc")
          .executeTakeFirstOrThrow();

      // Sem janela, o mestre gerido não entra com senha local.
      await request(server()).post("/auth/login").send({ email, senha }).expect(401);

      await abrirJanela(fimDaJanela);
      const entrada = await request(server())
        .post("/auth/login")
        .send({ email, senha })
        .expect(200);
      const aberta = await ultimaSessao();
      expect(new Date(aberta.expires_at).getTime()).toBeLessThanOrEqual(fimDaJanela.getTime());
      expect(new Date(aberta.expires_at).getTime()).toBeGreaterThan(Date.now());

      const renovada = await request(server())
        .post("/auth/refresh")
        .send({ refreshToken: entrada.body.refreshToken })
        .expect(200);
      expect(new Date((await ultimaSessao()).expires_at).getTime()).toBeLessThanOrEqual(
        fimDaJanela.getTime(),
      );

      // A janela fecha: a renovação seguinte derruba a sessão, e a conta continua gerida.
      await abrirJanela(new Date(Date.now() - 60_000));
      await request(server())
        .post("/auth/refresh")
        .send({ refreshToken: renovada.body.refreshToken })
        .expect(401);
      expect((await ultimaSessao()).revoked_reason).toBe("janela-de-emergencia-encerrada");
      await request(server()).post("/auth/login").send({ email, senha }).expect(401);
    });
  });

  // ===========================================================================================
  // R18 -> iam_jwks_cache
  // ===========================================================================================
  describe("JWKS: cache local e R18", () => {
    const lerCache = () =>
      migrator
        .selectFrom("iam_jwks_cache")
        .select(["jwks", "fetched_at"])
        .where("organization_id", "=", ZERO_ORG)
        .executeTakeFirst();
    const kids = (linha: { jwks: unknown } | undefined) =>
      ((linha?.jwks as { keys: Jwk[] } | undefined)?.keys ?? []).map((k) => k.kid).sort();

    it("o gancho de R18 é o serviço real (não o no-op): CMIAM_JWKS_INVALIDATION -> CmiamOidcService", () => {
      expect(app.get(CMIAM_JWKS_INVALIDATION)).toBe(oidc);
    });

    it("R18 invalida o cache: busca o JWKS pelo canal e troca iam_jwks_cache", async () => {
      await preparar();
      await migrator.deleteFrom("iam_jwks_cache").where("organization_id", "=", ZERO_ORG).execute();
      cmiam.jwks = [vectorLoginJwk];
      await oidc.invalidate(ZERO_ORG);
      expect(kids(await lerCache())).toEqual([vectorLoginJwk.kid]);
      const antes = cmiam.jwksCalls;

      // O CMIaM rotaciona: publica B ao lado de A. O aviso troca o cache NA HORA, sem esperar prazo.
      cmiam.jwks = [vectorLoginJwk, idp.publicJwk];
      await oidc.invalidate(ZERO_ORG);
      expect(cmiam.jwksCalls).toBe(antes + 1);
      expect(kids(await lerCache())).toEqual([idp.kid, vectorLoginJwk.kid].sort());
    });

    it("resposta inválida (vazia, três chaves, kid repetido) é descartada: o cache fica como estava", async () => {
      await preparar();
      cmiam.jwks = [vectorLoginJwk, idp.publicJwk];
      await oidc.invalidate(ZERO_ORG);
      const antes = kids(await lerCache());
      expect(antes).toHaveLength(2);
      for (const ruim of [
        { keys: [] },
        { keys: [vectorLoginJwk, idp.publicJwk, { ...clientKey.publicJwk, kid: "terceira" }] },
        { keys: [vectorLoginJwk, { ...idp.publicJwk, kid: vectorLoginJwk.kid }] },
        { keys: [{ ...vectorLoginJwk, crv: "P-256" }] },
        "lixo",
      ]) {
        cmiam.jwksBody = ruim;
        await oidc.invalidate(ZERO_ORG);
        expect(kids(await lerCache()), JSON.stringify(ruim).slice(0, 40)).toEqual(antes);
      }
      cmiam.jwksBody = undefined;
    });

    it("organização que não é a ligada é ignorada (nenhuma busca)", async () => {
      const antes = cmiam.jwksCalls;
      await oidc.invalidate(randomUUID());
      expect(cmiam.jwksCalls).toBe(antes);
    });

    it("CMIaM fora no aviso: nada lança e o cache continua valendo", async () => {
      await preparar();
      cmiam.jwks = [vectorLoginJwk, idp.publicJwk];
      await oidc.invalidate(ZERO_ORG);
      const antes = kids(await lerCache());
      cmiam.jwksDown = true;
      try {
        await expect(oidc.invalidate(ZERO_ORG)).resolves.toBeUndefined();
      } finally {
        cmiam.jwksDown = false;
      }
      expect(kids(await lerCache())).toEqual(antes);
    });

    it("o cache sobrevive a reinício: novo serviço carrega iam_jwks_cache sem tocar a rede", async () => {
      await preparar();
      cmiam.jwks = [vectorLoginJwk, idp.publicJwk];
      await oidc.invalidate(ZERO_ORG);
      const semRede: typeof fetch = async () => {
        throw new Error("rede proibida");
      };
      const novo = new CmiamOidcService(app.get(KYSELY_DB), () => ({
        ...config,
        fetchImpl: semRede,
      }));
      const client = novo.client()!;
      await client.jwks.ready;
      expect(client.jwks.keys.map((k) => k.kid).sort()).toEqual(
        [idp.kid, vectorLoginJwk.kid].sort(),
      );
      expect((await client.jwks.lookup(idp.kid))?.kid).toBe(idp.kid);
    });

    it("isolamento: cmcrm_app não lê o cache de outra organização (RLS)", async () => {
      await preparar();
      cmiam.jwks = [vectorLoginJwk];
      await oidc.invalidate(ZERO_ORG);
      const linhas = await getAppDb()
        .selectFrom("iam_jwks_cache")
        .select("organization_id")
        .execute();
      expect(linhas).toHaveLength(0); // sem contexto de tenant, a policy esconde tudo
    });
  });
});
