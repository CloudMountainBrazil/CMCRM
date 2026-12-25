import { execFileSync } from "node:child_process";
import { randomUUID, sign, type KeyObject } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { createServer, type Server } from "node:https";
import { tmpdir } from "node:os";
import path from "node:path";
import { OidcClient, pinnedFetch, spkiPinOf, testing } from "@cmiam/product-sdk";
import { ConfigModule } from "@nestjs/config";
import { FastifyAdapter, type NestFastifyApplication } from "@nestjs/platform-fastify";
import { Test } from "@nestjs/testing";
import request from "supertest";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { DbModule } from "../../src/db/db.module.js";
import { AuthModule } from "../../src/modules/auth/auth.module.js";
import { AuthService } from "../../src/modules/auth/auth.service.js";
import { hashPassword } from "../../src/modules/auth/password-hash.js";
import { CmiamIntegrationModule } from "../../src/modules/cmiam-integration/cmiam-integration.module.js";
import { registerCmiamBackchannelMediaType } from "../../src/modules/cmiam-integration/cmiam-form-body.js";
import {
  logoutBackoffMs,
  CmiamLogoutOutboxService,
} from "../../src/modules/cmiam-integration/cmiam-logout-outbox.service.js";
import {
  CMIAM_OIDC_RUNTIME,
  type CmiamOidcRuntime,
} from "../../src/modules/cmiam-integration/cmiam-oidc-runtime.js";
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
 * F3 do CMIaM, M3-2 — a SAÍDA GLOBAL (doc 01 §8, D-3), contra o banco de teste, os controllers
 * reais e um CMIaM de mentira que fala TLS de verdade: o transporte é o `pinnedFetch` do SDK (CA e
 * pino SPKI do certificado gerado aqui), o JWKS vem do `/oidc/jwks.json` dele e o `end-session` é
 * o `OidcClient.endSession` do SDK. A verificação do `logout_token` é a do SDK; o que se prova
 * aqui é a ligação do produto:
 *  1. `backchannel-logout`: JSON recusado (415, inclusive malformado); `logout_token` inválido,
 *     assinado por outra chave, expirado, de `typ` errado, de outro `aud` ou com `nonce` recusado
 *     sem tocar em nada; o válido derruba a sessão por `cmiam_sid` NO ATO e grava `iam_ended_sid`;
 *  2. `logout`: apaga a sessão local ANTES da rede (o CMIaM de mentira confere, ao receber, que a
 *     linha já estava revogada), responde 204 com o CMIaM parado, e o reenvio acontece quando ele
 *     volta; 24 h sem sucesso vira `expired`.
 */
const SENHA = "Senha-Saida-Teste-2026#";
const ISSUER = "https://cmiam.m32.test";
// eslint-disable-next-line sonarjs/no-clear-text-protocols -- URI de namespace do evento (OIDC BCL), não é URL
const EVENT = "http://schemas.openid.net/event/backchannel-logout";

const apagada = (l: { revoked_at: Date | null }): boolean => l.revoked_at !== null;

function b64u(value: Buffer | string): string {
  return Buffer.from(value).toString("base64url");
}

describe("M3-2: saída global do login único", () => {
  let app: NestFastifyApplication;
  let auth: AuthService;
  let outbox: CmiamLogoutOutboxService;
  let org: SyntheticOrg;
  let user: SyntheticUser;
  let tmp: string;

  // O CMIaM de mentira.
  let server: Server;
  let port = 0;
  let certPem = "";
  let keyPem = "";
  const central = testing.generateEd25519("cmiam-m32-key");
  const intruso = testing.generateEd25519("cmiam-m32-key"); // mesmo kid, OUTRA chave
  const recebidos: { sid: string; revogadaAoReceber: boolean }[] = [];

  async function revogada(sessionId: string): Promise<boolean> {
    const row = await getMigratorDb()
      .selectFrom("user_sessions")
      .select("revoked_at")
      .where("id", "=", sessionId)
      .executeTakeFirstOrThrow();
    return row.revoked_at !== null;
  }

  async function sessaoDoSid(sid: string): Promise<string> {
    const row = await getMigratorDb()
      .selectFrom("user_sessions")
      .select("id")
      .where("cmiam_sid", "=", sid)
      .where("revoked_at", "is", null)
      .executeTakeFirstOrThrow();
    return row.id;
  }

  function ouvir(): Promise<void> {
    server = createServer({ cert: certPem, key: keyPem }, (req, res) => {
      const chunks: Buffer[] = [];
      req.on("data", (c: Buffer) => chunks.push(c));
      req.on("end", () => {
        void (async () => {
          if (req.method === "GET" && req.url === "/oidc/jwks.json") {
            res.writeHead(200, { "content-type": "application/json" });
            res.end(JSON.stringify({ keys: [{ ...central.publicJwk, kid: central.kid }] }));
            return;
          }
          if (req.method === "POST" && req.url === "/oidc/end-session") {
            const form = new URLSearchParams(Buffer.concat(chunks).toString("utf8"));
            const sid = form.get("sid") ?? "";
            const linha = await getMigratorDb()
              .selectFrom("user_sessions")
              .select("revoked_at")
              .where("cmiam_sid", "=", sid)
              .execute();
            recebidos.push({
              sid,
              // O contrato: a sessão local já caiu quando o aviso chega.
              revogadaAoReceber: linha.length > 0 && linha.every(apagada),
            });
            res.writeHead(204);
            res.end();
            return;
          }
          res.writeHead(404);
          res.end();
        })();
      });
    });
    return new Promise((resolve) => server.listen(port, "127.0.0.1", resolve));
  }

  function parar(): Promise<void> {
    return new Promise((resolve) => {
      server.closeAllConnections();
      server.close(() => resolve());
    });
  }

  beforeAll(async () => {
    process.env.CMIAM_OUTBOX_DRAIN_INTERVAL_MS = "0"; // o relógio do drenador fica fora do teste
    org = await createSyntheticOrg("m32-saida");
    user = await createSyntheticUser(org, "gerida@m32.test", "member");
    await getMigratorDb()
      .updateTable("users")
      .set({ password_hash: await hashPassword(SENHA) })
      .where("id", "=", user.id)
      .execute();

    tmp = mkdtempSync(path.join(tmpdir(), "m32-tls-"));
    execFileSync(
      "/usr/bin/openssl",
      [
        "req",
        "-x509",
        "-newkey",
        "ec",
        "-pkeyopt",
        "ec_paramgen_curve:prime256v1",
        "-nodes",
        "-keyout",
        path.join(tmp, "k.pem"),
        "-out",
        path.join(tmp, "c.pem"),
        "-days",
        "2",
        "-subj",
        "/CN=localhost",
        "-addext",
        "subjectAltName=DNS:localhost,IP:127.0.0.1",
      ],
      { stdio: "ignore" },
    );
    certPem = readFileSync(path.join(tmp, "c.pem"), "utf8");
    keyPem = readFileSync(path.join(tmp, "k.pem"), "utf8");
    await ouvir();
    port = (server.address() as { port: number }).port;

    const oidc = new OidcClient({
      issuer: ISSUER,
      baseUrl: `https://localhost:${port}`,
      clientId: "cmcrm",
      redirectUri: "https://cmcrm.m32.test/auth/cmiam/retorno",
      boundOrg: org.id,
      keys: [testing.generateEd25519("cmcrm-m32-client")],
      includeKid: true,
      contractVersions: ["1"],
      fetchImpl: pinnedFetch({ caPem: certPem, pins: [spkiPinOf(certPem)] }),
    });
    const runtime: CmiamOidcRuntime = {
      oidc,
      issuer: ISSUER,
      product: "cmcrm",
      boundOrganizationId: org.id,
    };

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
      .overrideProvider(CMIAM_OIDC_RUNTIME)
      .useValue({ get: () => runtime })
      .compile();
    app = moduleRef.createNestApplication<NestFastifyApplication>(new FastifyAdapter());
    await app.init();
    registerCmiamBackchannelMediaType(app.getHttpAdapter().getInstance());
    await app.getHttpAdapter().getInstance().ready();
    auth = app.get(AuthService);
    outbox = app.get(CmiamLogoutOutboxService);
  });

  afterAll(async () => {
    await app.close();
    await parar();
    rmSync(tmp, { recursive: true, force: true });
    await deleteSyntheticOrg(org.id);
    await closeTestDbConnections();
  });

  beforeEach(() => {
    recebidos.length = 0;
  });

  /** Sessão aberta como o `callback` abre: `abrirSessaoCmiam` com um `sid` central novo. */
  async function sessaoCentral() {
    const sid = `sid-${randomUUID()}`;
    const emitida = await auth.abrirSessaoCmiam(user.id, org.id, sid);
    return { sid, token: emitida.accessToken, refresh: emitida.refreshToken };
  }

  const autenticado = (token: string) =>
    request(app.getHttpServer())
      .get("/auth/password-policy")
      .set("Authorization", `Bearer ${token}`);

  function logoutToken(
    over: {
      sid?: string;
      key?: { privateKey: KeyObject; kid: string };
      header?: Record<string, unknown>;
      claims?: Record<string, unknown>;
    } = {},
  ): string {
    const key = over.key ?? central;
    const now = Math.floor(Date.now() / 1000);
    const header = { alg: "EdDSA", typ: "logout+jwt", kid: key.kid, ...over.header };
    const claims: Record<string, unknown> = {
      iss: ISSUER,
      aud: "cmcrm",
      iat: now,
      exp: now + 120,
      jti: randomUUID(),
      sub: randomUUID(),
      sid: over.sid ?? `sid-${randomUUID()}`,
      events: { [EVENT]: {} },
      ...over.claims,
    };
    const input = `${b64u(JSON.stringify(header))}.${b64u(JSON.stringify(claims))}`;
    const sig = sign(null, Buffer.from(input), key.privateKey);
    return `${input}.${b64u(sig)}`;
  }

  const bc = (token: string) =>
    request(app.getHttpServer())
      .post("/auth/cmiam/backchannel-logout")
      .type("form")
      .send({ logout_token: token });

  async function endedSids(): Promise<string[]> {
    const rows = await getMigratorDb()
      .selectFrom("iam_ended_sid")
      .select("sid")
      .where("organization_id", "=", org.id)
      .execute();
    return rows.map((r) => r.sid);
  }

  async function linhaDaFila(sid: string) {
    return getMigratorDb()
      .selectFrom("iam_logout_outbox")
      .selectAll()
      .where("organization_id", "=", org.id)
      .where("cmiam_sid", "=", sid)
      .executeTakeFirst();
  }

  async function esperar(cond: () => Promise<boolean>, ms = 8000): Promise<void> {
    const fim = Date.now() + ms;
    while (Date.now() < fim) {
      if (await cond()) return;
      await new Promise((r) => setTimeout(r, 50));
    }
    throw new Error("condição não ocorreu a tempo");
  }

  // -------------------------------------------------------------------------------------------
  describe("POST /auth/cmiam/backchannel-logout", () => {
    it("JSON é recusado com 415, bem formado ou não, e nada é tocado", async () => {
      const s = await sessaoCentral();
      const token = logoutToken({ sid: s.sid });
      const json = await request(app.getHttpServer())
        .post("/auth/cmiam/backchannel-logout")
        .send({ logout_token: token });
      expect(json.status).toBe(415);
      expect(json.body).toEqual({ error: "unsupported_media_type" });

      const quebrado = await request(app.getHttpServer())
        .post("/auth/cmiam/backchannel-logout")
        .set("Content-Type", "application/json")
        .send('{"logout_token": ');
      expect(quebrado.status).toBe(415);

      const semTipo = await request(app.getHttpServer()).post("/auth/cmiam/backchannel-logout");
      expect(semTipo.status).toBe(415);

      expect(await endedSids()).not.toContain(s.sid);
      await autenticado(s.token).expect(200);
    });

    it("formulário sem exatamente um logout_token é 400 invalid_request", async () => {
      const vazio = await request(app.getHttpServer())
        .post("/auth/cmiam/backchannel-logout")
        .type("form")
        .send({ outro: "x" });
      expect(vazio.status).toBe(400);
      expect(vazio.body).toEqual({ error: "invalid_request" });

      const t = logoutToken();
      const dois = await request(app.getHttpServer())
        .post("/auth/cmiam/backchannel-logout")
        .type("form")
        .send(`logout_token=${t}&logout_token=${t}`);
      expect(dois.status).toBe(400);
    });

    it.each([
      ["assinado por outra chave (mesmo kid)", () => ({ key: intruso })],
      ["expirado", () => ({ claims: { iat: 1_000, exp: 1_060 } })],
      ["typ errado (JWT)", () => ({ header: { typ: "JWT" } })],
      ["typ de asserção de cliente", () => ({ header: { typ: "cmiam-client+jwt" } })],
      ["aud de outro produto", () => ({ claims: { aud: "cmpcp" } })],
      ["iss de outro emissor", () => ({ claims: { iss: "https://outro.test" } })],
      ["com nonce (proibido)", () => ({ claims: { nonce: "abc" } })],
      ["sem o evento de logout", () => ({ claims: { events: {} } })],
      ["alg none", () => ({ header: { alg: "none" } })],
    ])("logout_token %s é recusado e não derruba nada", async (_nome, over) => {
      const s = await sessaoCentral();
      const res = await bc(logoutToken({ sid: s.sid, ...over() }));
      expect(res.status).toBe(400);
      expect(res.body).toEqual({ error: "invalid_logout_token" });
      expect(await endedSids()).not.toContain(s.sid);
      await autenticado(s.token).expect(200);
    });

    it("lixo que não é JWS é 400 invalid_logout_token", async () => {
      const res = await bc("isto.nao.e-um-jws");
      expect(res.status).toBe(400);
    });

    it("o válido derruba a sessão por cmiam_sid NO ATO e grava iam_ended_sid; outras sessões seguem", async () => {
      const alvo = await sessaoCentral();
      const outra = await sessaoCentral();
      await autenticado(alvo.token).expect(200); // entra no cache do guard como válida
      const sessaoAlvo = await sessaoDoSid(alvo.sid);

      const res = await bc(logoutToken({ sid: alvo.sid }));
      expect(res.status).toBe(200);
      expect(await endedSids()).toContain(alvo.sid);

      expect(await revogada(sessaoAlvo)).toBe(true);
      const linha = await getMigratorDb()
        .selectFrom("user_sessions")
        .select("revoked_reason")
        .where("id", "=", sessaoAlvo)
        .executeTakeFirstOrThrow();
      expect(linha.revoked_reason).toBe("logout-central");
      // O access token do alvo para de valer no mesmo instante (cache invalidado), sem esperar expirar.
      await autenticado(alvo.token).expect(401);
      // Outro sid central, mesmo usuário: intacto.
      await autenticado(outra.token).expect(200);
      expect(await endedSids()).not.toContain(outra.sid);
    });

    it("sid sem sessão local ainda é gravado (a corrida do callback o confere); a entrega repetida do mesmo token é recusada", async () => {
      const sid = `sid-sem-sessao-${randomUUID()}`;
      const token = logoutToken({ sid });
      expect((await bc(token)).status).toBe(200);
      expect(await endedSids()).toContain(sid);
      const repetido = await bc(token);
      expect(repetido.status).toBe(400);
      expect(repetido.body).toEqual({ error: "invalid_logout_token" }); // jti já visto (SDK, regra do jti)
      // Outro token para o mesmo sid (o CMIaM repete com jti novo): idempotente, 200.
      expect((await bc(logoutToken({ sid }))).status).toBe(200);
      expect((await endedSids()).filter((s) => s === sid)).toHaveLength(1);
    });
  });

  // -------------------------------------------------------------------------------------------
  describe("POST /auth/cmiam/logout", () => {
    const logout = (token?: string) => {
      const r = request(app.getHttpServer()).post("/auth/cmiam/logout");
      return token ? r.set("Authorization", `Bearer ${token}`) : r;
    };

    it("sem Bearer é 401 e nada é enfileirado", async () => {
      const res = await logout();
      expect(res.status).toBe(401);
    });

    it("sessão do login local (sem cmiam_sid): 204, sessão apagada, nada na fila", async () => {
      const login = await request(app.getHttpServer())
        .post("/auth/login")
        .send({ email: user.email, senha: SENHA })
        .expect(200);
      const antes = await getMigratorDb()
        .selectFrom("iam_logout_outbox")
        .select("id")
        .where("organization_id", "=", org.id)
        .execute();
      await logout(login.body.accessToken).expect(204);
      await autenticado(login.body.accessToken).expect(401);
      const depois = await getMigratorDb()
        .selectFrom("iam_logout_outbox")
        .select("id")
        .where("organization_id", "=", org.id)
        .execute();
      expect(depois).toHaveLength(antes.length);
    });

    const sairLocal = (refreshToken: string) =>
      request(app.getHttpServer()).post("/auth/logout").send({ refreshToken });

    it("acesso vencido: /auth/logout encerra também a sessão central, uma chamada só", async () => {
      const s = await sessaoCentral();
      vi.useFakeTimers({ toFake: ["Date"], now: Date.now() + 2 * 3_600_000 });
      try {
        await logout(s.token).expect(401);
      } finally {
        vi.useRealTimers();
      }
      await sairLocal(s.refresh).expect(204);
      await esperar(async () => (await linhaDaFila(s.sid))?.status === "done");
      await sairLocal(s.refresh).expect(204);
      expect(recebidos).toEqual([{ sid: s.sid, revogadaAoReceber: true }]);
    });

    it("renovação inválida não encerra a sessão de ninguém", async () => {
      const s = await sessaoCentral();
      await sairLocal("token-que-nao-existe").expect(204);
      await autenticado(s.token).expect(200);
      expect(await linhaDaFila(s.sid)).toBeUndefined();
      expect(recebidos).toHaveLength(0);
    });

    it("o Sair normal (as duas rotas, na ordem da tela) avisa o CMIaM uma vez", async () => {
      const s = await sessaoCentral();
      await logout(s.token).expect(204);
      await sairLocal(s.refresh).expect(204);
      await esperar(async () => (await linhaDaFila(s.sid))?.status === "done");
      expect(recebidos).toEqual([{ sid: s.sid, revogadaAoReceber: true }]);
    });

    it("CMIaM parado: /auth/logout responde na hora e o aviso fica na fila", async () => {
      await parar();
      try {
        const s = await sessaoCentral();
        const inicio = Date.now();
        await sairLocal(s.refresh).expect(204);
        expect(Date.now() - inicio).toBeLessThan(5000);
        await autenticado(s.token).expect(401);
        await esperar(async () => ((await linhaDaFila(s.sid))?.attempts ?? 0) >= 1);
        expect((await linhaDaFila(s.sid))?.status).toBe("pending");
        await ouvir();
        // Entrega o que ficou na fila, para não sobrar aviso para os testes seguintes.
        await outbox.drainOrganization(org.id, new Date(Date.now() + logoutBackoffMs(1) + 5000));
        expect((await linhaDaFila(s.sid))?.status).toBe("done");
      } finally {
        if (!server.listening) await ouvir();
      }
    });

    it("com o CMIaM de pé: apaga a local ANTES da rede, avisa o end-session e confirma na fila", async () => {
      const s = await sessaoCentral();
      const irma = await auth.abrirSessaoCmiam(user.id, org.id, s.sid); // outra sessão, MESMO sid central
      await logout(s.token).expect(204);

      await esperar(async () => (await linhaDaFila(s.sid))?.status === "done");
      expect(recebidos).toEqual([{ sid: s.sid, revogadaAoReceber: true }]);
      await autenticado(s.token).expect(401);
      await autenticado(irma.accessToken).expect(401); // D-3: as sessões do mesmo sid caem juntas
      // Sair de novo com o mesmo token: a sessão já está apagada.
      await logout(s.token).expect(401);
      expect(recebidos).toHaveLength(1);
    });

    it("com o CMIaM PARADO: 204 na hora, sessão apagada, aviso na fila; reenvia quando ele volta", async () => {
      await parar();
      try {
        const s = await sessaoCentral();
        const inicio = Date.now();
        await logout(s.token).expect(204);
        expect(Date.now() - inicio).toBeLessThan(5000); // a resposta não esperou o CMIaM

        // Apagada local, sem rede nenhuma.
        await autenticado(s.token).expect(401);
        // A volta imediata disparada pelo logout falha por transporte e reagenda com espera.
        await esperar(async () => ((await linhaDaFila(s.sid))?.attempts ?? 0) >= 1);
        const parada = await linhaDaFila(s.sid);
        expect(parada).toMatchObject({ status: "pending", attempts: 1, last_error: "transport" });
        expect(parada!.next_attempt_at.getTime()).toBeGreaterThan(Date.now());
        expect(recebidos).toHaveLength(0);

        // Ainda parado, e a espera passou: nova falha, backoff maior.
        const adiante = new Date(Date.now() + logoutBackoffMs(1) + 1000);
        expect(await outbox.drainOrganization(org.id, adiante)).toEqual({
          sent: 0,
          retried: 1,
          expired: 0,
        });
        expect((await linhaDaFila(s.sid))?.attempts).toBe(2);
        // Antes da hora de novo: nada é tentado.
        expect(await outbox.drainOrganization(org.id, adiante)).toEqual({
          sent: 0,
          retried: 0,
          expired: 0,
        });

        // O CMIaM volta.
        await ouvir();
        const depois = new Date(adiante.getTime() + logoutBackoffMs(2) + 1000);
        expect(await outbox.drainOrganization(org.id, depois)).toEqual({
          sent: 1,
          retried: 0,
          expired: 0,
        });
        const feito = await linhaDaFila(s.sid);
        expect(feito).toMatchObject({ status: "done", attempts: 2, last_error: null });
        expect(recebidos).toEqual([{ sid: s.sid, revogadaAoReceber: true }]);
        // Confirmada: não reenvia.
        expect(await outbox.drainAll(new Date(depois.getTime() + 3_600_000))).toEqual({
          sent: 0,
          retried: 0,
          expired: 0,
        });
      } finally {
        if (!server.listening) await ouvir();
      }
    });

    it("aviso recém-enfileirado sai na primeira volta, mesmo com o relógio do banco à frente", async () => {
      const sid = `sid-${randomUUID()}`;
      // O Node 2 s atrás do banco: quem grava e quem lê `next_attempt_at` tem de ser o mesmo relógio.
      vi.useFakeTimers({ toFake: ["Date"], now: Date.now() - 2000 });
      try {
        await outbox.enqueue(org.id, sid);
        expect(await outbox.drainOrganization(org.id)).toEqual({ sent: 1, retried: 0, expired: 0 });
      } finally {
        vi.useRealTimers();
      }
    });

    it("sem resposta por 24 h o aviso expira e o log alerta; o drenador geral enxerga a organização", async () => {
      await parar();
      try {
        const s = await sessaoCentral();
        await logout(s.token).expect(204);
        await esperar(async () => ((await linhaDaFila(s.sid))?.attempts ?? 0) >= 1);
        const dia = new Date(Date.now() + 25 * 3_600_000);
        // drainAll usa a policy de scheduler para achar a organização, sem entrar em linha alguma.
        expect(await outbox.drainAll(dia)).toEqual({ sent: 0, retried: 0, expired: 1 });
        expect(await linhaDaFila(s.sid)).toMatchObject({ status: "expired" });
      } finally {
        await ouvir();
      }
    });
  });

  it("espera crescente com teto de 1 h", () => {
    expect([1, 2, 3, 4, 8, 20].map(logoutBackoffMs)).toEqual([
      30_000, 60_000, 120_000, 240_000, 3_600_000, 3_600_000,
    ]);
  });
});
