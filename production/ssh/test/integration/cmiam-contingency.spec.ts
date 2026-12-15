import { execFileSync } from "node:child_process";
import { randomUUID, sign } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { createServer, type Server } from "node:https";
import { tmpdir } from "node:os";
import path from "node:path";
import {
  applyLinkEvent,
  LINK_STATES,
  pinnedFetch,
  spkiPinOf,
  testing,
  type LinkState,
  type ProbeClass,
} from "@cmiam/product-sdk";
import { ConfigModule } from "@nestjs/config";
import { FastifyAdapter, type NestFastifyApplication } from "@nestjs/platform-fastify";
import { Test } from "@nestjs/testing";
import { createDb, createPool, type Database } from "db";
import type { Kysely } from "kysely";
import request from "supertest";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { DbModule, KYSELY_DB } from "../../src/db/db.module.js";
import { AuthModule } from "../../src/modules/auth/auth.module.js";
import { AuthService } from "../../src/modules/auth/auth.service.js";
import { CmiamIntegrationModule } from "../../src/modules/cmiam-integration/cmiam-integration.module.js";
import { CmiamLogoutOutboxService } from "../../src/modules/cmiam-integration/cmiam-logout-outbox.service.js";
import { CmiamCommandError } from "../../src/modules/cmiam-integration/cmiam-integration.commands.js";
import {
  declararContingencia,
  encerrarContingencia,
  statusDaContingencia,
} from "../../src/modules/cmiam-contingency/cmiam-contingency.commands.js";
import { PgLinkStateStore } from "../../src/modules/cmiam-contingency/cmiam-link-store.js";
import {
  CmiamLinkProberService,
  type ReconciliationSource,
} from "../../src/modules/cmiam-contingency/cmiam-link-prober.service.js";
import {
  CmiamSecurityFeedService,
  MOTIVO_RECUSA_CMIAM,
} from "../../src/modules/cmiam-contingency/cmiam-security-feed.service.js";
import { CmiamAuditoria } from "../../src/modules/cmiam-login/cmiam-auditoria.js";
import { CmiamLinkStateService } from "../../src/modules/cmiam-login/cmiam-link-state.js";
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
  createSyntheticUser,
  deleteSyntheticOrg,
  getMigratorDb,
  type SyntheticOrg,
  type SyntheticUser,
} from "../helpers/test-db.js";

/**
 * F3 do CMIaM, C-1 — a CONTINGÊNCIA, parte 1 (doc 02 §3.1 a §3.5, §5): sonda, estado e feed.
 *
 * O CMIaM de mentira fala TLS de verdade (CA e pino SPKI do certificado gerado aqui). A sonda é a
 * `probeAvailability` do SDK, a máquina de estados é o `reduce` do SDK gravado em `iam_link_state`
 * pelo produto, e o relógio da máquina é injetado (`sondar(agora)`), então "12 falhas e 120 s" se
 * prova sem esperar 120 s. O que se prova:
 *  1. a tabela de classificação de §3.2: cada observação do servidor vira a classe certa;
 *  2. a tabela de estados de §3.3, estado a estado: login pelo CMIaM oferecido e verificador
 *     aberto/fechado; `ANOMALY` nunca abre o verificador; pino errado é `anomaly`;
 *  3. `RECOVERING` só sai com `reconcile([])` (ou a reconciliação concluída);
 *  4. o feed P05: `revoke_sessions=true` derruba a sessão (inclusive o refresh), o livro de
 *     recusas, a idempotência, o evento obsoleto, o cursor e a falha que não avança o cursor;
 *  5. o comando `cmiam-contingency` e o `start` lendo o estado real.
 */
const ISSUER = "https://cmiam.c1.test";
const PRODUTO = "cmcrm";

type Modo =
  | "ok"
  | "degraded"
  | "license_suspended"
  | "reset"
  | "lento"
  | "mudo"
  | "503_probe"
  | "503_nu"
  | "404"
  | "401"
  | "302"
  | "500"
  | "jws_lixo"
  | "assinatura"
  | "kid"
  | "nonce"
  | "aud"
  | "iss"
  | "relogio"
  | "contrato"
  | "typ"
  | "service_state";

interface EventoDoFeed {
  event_id: string;
  seq: string;
  product: string;
  external_id: string;
  local_user_id: string;
  type: string;
  refusal_code: string | null;
  revoke_sessions: boolean;
  identity_epoch: number;
  occurred_at: string;
}

const b64u = (v: Buffer | string) => Buffer.from(v).toString("base64url");

describe("C-1: contingência, parte 1 (sonda, estado e feed)", () => {
  let app: NestFastifyApplication;
  let db: Kysely<Database>;
  let iamAdmin: Kysely<Database>;
  let prober: CmiamLinkProberService;
  let feed: CmiamSecurityFeedService;
  let leitor: CmiamLinkStateService;
  let auth: AuthService;
  let org: SyntheticOrg;
  let admin: SyntheticUser;
  let tmp: string;
  let config: CmiamLoginConfig;

  // O CMIaM de mentira.
  let server: Server;
  let port = 0;
  let certPem = "";
  let keyPem = "";
  const central = testing.generateEd25519("cmiam-c1-central");
  const intruso = testing.generateEd25519("cmiam-c1-central"); // mesmo kid, OUTRA chave
  const outro = testing.generateEd25519("cmiam-c1-outro"); // kid que o JWKS não publica
  const clientKey = testing.generateEd25519("cmcrm-c1-client");
  const sonda = { modo: "ok" as Modo, chamadas: 0 };
  const eventosDoCmiam: EventoDoFeed[] = [];
  const consultasDoFeed: string[] = [];
  let feedForaDoAr = false;

  // Relógio da máquina de estados (ms), injetado em `sondar`.
  let t = Date.UTC(2026, 10, 19, 12, 0, 0);
  const relogio = () => t;
  const avancar = (ms: number) => {
    t += ms;
  };

  function respostaDaSonda(
    nonce: string,
    modo: Modo,
  ): { status: number; headers: Record<string, string>; body: string } {
    const agora = Math.floor(Date.now() / 1000);
    const claims: Record<string, unknown> = {
      iss: ISSUER,
      aud: PRODUTO,
      nonce,
      iat: agora,
      exp: agora + 30,
      service_state: "ok",
      contract_version: "1",
    };
    let chave = central;
    const cab: Record<string, unknown> = {
      alg: "EdDSA",
      typ: "cmiam-availability+jwt",
      kid: central.kid,
    };
    switch (modo) {
      case "degraded":
        claims.service_state = "degraded";
        break;
      case "license_suspended":
        claims.service_state = "license_suspended";
        break;
      case "assinatura":
        chave = intruso;
        break;
      case "kid":
        chave = outro;
        cab.kid = outro.kid;
        break;
      case "nonce":
        claims.nonce = b64u(randomUUID());
        break;
      case "aud":
        claims.aud = "cmpcp";
        break;
      case "iss":
        claims.iss = "https://outro.emissor";
        break;
      case "relogio":
        claims.iat = agora + 300;
        claims.exp = agora + 330;
        break;
      case "contrato":
        claims.contract_version = "2";
        break;
      case "typ":
        cab.typ = "JWT";
        break;
      case "service_state":
        claims.service_state = "desconhecido";
        break;
      default:
        break;
    }
    const entrada = `${b64u(JSON.stringify(cab))}.${b64u(JSON.stringify(claims))}`;
    const assinatura = sign(null, Buffer.from(entrada), chave.privateKey);
    return {
      status: 200,
      headers: { "content-type": "application/jose" },
      body: `${entrada}.${b64u(assinatura)}`,
    };
  }

  function ouvir(): Promise<void> {
    server = createServer({ cert: certPem, key: keyPem }, (req, res) => {
      const pedaco: Buffer[] = [];
      req.on("data", (c: Buffer) => pedaco.push(c));
      req.on("end", () => {
        const corpo = Buffer.concat(pedaco).toString("utf8");
        if (req.method === "GET" && req.url === "/oidc/jwks.json") {
          res.writeHead(200, { "content-type": "application/json" });
          res.end(JSON.stringify({ keys: [{ ...central.publicJwk, kid: central.kid }] }));
          return;
        }
        if (req.method === "POST" && req.url === "/internal/v1/availability") {
          sonda.chamadas += 1;
          const modo = sonda.modo;
          if (modo === "reset") {
            req.socket.destroy();
            return;
          }
          if (modo === "mudo") return; // nunca responde: o prazo de 2 s da sonda estoura
          if (modo === "lento") {
            setTimeout(() => {
              const r = respostaDaSonda((JSON.parse(corpo) as { nonce: string }).nonce, "ok");
              res.writeHead(r.status, r.headers);
              res.end(r.body);
            }, 600);
            return;
          }
          if (modo === "503_probe") {
            res.writeHead(503, { "x-cmiam-listener": "probe" });
            res.end("{}");
            return;
          }
          const simples: Partial<Record<Modo, [number, Record<string, string>]>> = {
            "503_nu": [503, {}],
            "404": [404, {}],
            "401": [401, {}],
            "500": [500, {}],
            "302": [302, { location: "https://outro.exemplo/" }],
          };
          const direto = simples[modo];
          if (direto) {
            res.writeHead(direto[0], direto[1]);
            res.end("{}");
            return;
          }
          if (modo === "jws_lixo") {
            res.writeHead(200, { "content-type": "application/jose" });
            res.end("isto.nao.e-jws");
            return;
          }
          const r = respostaDaSonda((JSON.parse(corpo) as { nonce: string }).nonce, modo);
          res.writeHead(r.status, r.headers);
          res.end(r.body);
          return;
        }
        if (req.method === "GET" && req.url?.startsWith("/internal/v1/security-events")) {
          const url = new URL(req.url, "https://x");
          const depois = url.searchParams.get("after") ?? "0";
          consultasDoFeed.push(depois);
          if (feedForaDoAr) {
            res.writeHead(503);
            res.end("{}");
            return;
          }
          const lote = eventosDoCmiam.filter((e) => BigInt(e.seq) > BigInt(depois));
          res.writeHead(200, { "content-type": "application/json" });
          res.end(
            JSON.stringify({
              contract_version: "1",
              events: lote,
              next_cursor: lote.length > 0 ? lote[lote.length - 1]!.seq : depois,
              has_more: false,
            }),
          );
          return;
        }
        res.writeHead(404);
        res.end();
      });
    });
    return new Promise((resolve) => server.listen(port, "127.0.0.1", resolve));
  }

  const parar = () =>
    new Promise<void>((resolve) => {
      server.closeAllConnections();
      server.close(() => resolve());
    });

  function criarConfig(sobre: Partial<CmiamLoginConfig> = {}): CmiamLoginConfig {
    const base = `https://localhost:${port}`;
    const pin = spkiPinOf(certPem);
    return {
      issuer: ISSUER,
      authorizationEndpoint: "https://cmiam.c1.test/oidc/authorize",
      baseUrl: base,
      caPem: certPem,
      pins: [pin],
      clientId: PRODUTO,
      redirectUri: "https://cmcrm.c1.test/auth/cmiam/retorno",
      clientKey: { kid: clientKey.kid, privateKey: clientKey.privateKey },
      boundOrg: org.id,
      probeBaseUrl: base,
      fetchImpl: pinnedFetch({ caPem: certPem, pins: [pin] }),
      ...sobre,
    };
  }

  beforeAll(async () => {
    // Os relógios do sondador, do feed e da fila ficam fora do teste: cada volta é chamada à mão.
    process.env.CMIAM_PROBE_INTERVAL_MS = "0";
    process.env.CMIAM_FEED_INTERVAL_MS = "0";
    process.env.CMIAM_OUTBOX_DRAIN_INTERVAL_MS = "0";

    org = await createSyntheticOrg("c1-contingencia");
    admin = await createSyntheticUser(org, "admin@c1.test", "org_admin");

    tmp = mkdtempSync(path.join(tmpdir(), "c1-tls-"));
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
    config = criarConfig();

    await getMigratorDb()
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
      .overrideProvider(CMIAM_LOGIN_CONFIG)
      .useValue(() => config)
      .compile();
    app = moduleRef.createNestApplication<NestFastifyApplication>(new FastifyAdapter());
    await app.init();
    await app.getHttpAdapter().getInstance().ready();
    db = app.get(KYSELY_DB);
    prober = app.get(CmiamLinkProberService);
    feed = app.get(CmiamSecurityFeedService);
    leitor = app.get(CmiamLinkStateService);
    auth = app.get(AuthService);

    const url = process.env.IAM_ADMIN_DATABASE_URL;
    if (!url)
      throw new Error("IAM_ADMIN_DATABASE_URL ausente — packages/db/.env.test desatualizado");
    iamAdmin = createDb(createPool(url, 2));
  });

  afterAll(async () => {
    await app.close();
    await parar();
    rmSync(tmp, { recursive: true, force: true });
    await deleteSyntheticOrg(org.id);
    await iamAdmin.destroy();
    await closeTestDbConnections();
  });

  beforeEach(async () => {
    sonda.modo = "ok";
    sonda.chamadas = 0;
    feedForaDoAr = false;
    t = Date.UTC(2026, 10, 19, 12, 0, 0);
    await limparEstado();
  });

  async function limparEstado() {
    const m = getMigratorDb();
    await m.deleteFrom("iam_link_state").where("organization_id", "=", org.id).execute();
    await m.deleteFrom("iam_availability_evidence").where("organization_id", "=", org.id).execute();
    await m.deleteFrom("iam_refusal_ledger").where("organization_id", "=", org.id).execute();
    await m.deleteFrom("notifications").where("organization_id", "=", org.id).execute();
  }

  async function estadoNoBanco(): Promise<LinkState> {
    return leitor.estado(org.id);
  }

  /** Uma volta da sonda com o servidor no `modo`, avançando o relógio da máquina antes. */
  async function volta(modo: Modo, avancaMs = 10_000) {
    sonda.modo = modo;
    avancar(avancaMs);
    return prober.sondar(relogio);
  }

  async function semear(estado: LinkState, extra: Record<string, unknown> = {}) {
    const m = getMigratorDb();
    await m.deleteFrom("iam_link_state").where("organization_id", "=", org.id).execute();
    await m
      .insertInto("iam_link_state")
      .values({
        organization_id: org.id,
        state: estado,
        since: new Date(t).toISOString(),
        ever_available: true,
        ...extra,
      })
      .execute();
  }

  // ===========================================================================================
  describe("classificação da sonda (doc 02 §3.2)", () => {
    const tabela: [Modo, ProbeClass, string][] = [
      ["ok", "available", "ok"],
      ["license_suspended", "service_refused", "license_suspended"],
      ["degraded", "unavailable", "self_reported"],
      ["reset", "unavailable", ""],
      ["lento", "available", "ok"],
      ["mudo", "unavailable", ""],
      ["503_probe", "unavailable", "http_503"],
      ["503_nu", "anomaly", "http_503_sem_cabecalho"],
      ["404", "anomaly", "http_404"],
      ["401", "anomaly", "http_401"],
      ["302", "anomaly", "http_302"],
      ["500", "anomaly", "http_500"],
      ["jws_lixo", "anomaly", "jws_invalido"],
      ["assinatura", "anomaly", "assinatura"],
      ["kid", "anomaly", "kid_desconhecido"],
      ["nonce", "anomaly", "nonce"],
      ["aud", "anomaly", "iss_aud"],
      ["iss", "anomaly", "iss_aud"],
      ["relogio", "anomaly", "relogio"],
      ["contrato", "anomaly", "contract_version"],
      ["typ", "anomaly", "typ_ou_alg"],
      ["service_state", "anomaly", "service_state"],
    ];

    it.each(tabela)("%s → %s", async (modo, classe, motivo) => {
      await semear("NORMAL");
      sonda.modo = modo;
      const r = await prober.sondar(relogio);
      expect(r.executado).toBe(true);
      expect(r.classe).toBe(classe);
      if (motivo) expect(r.motivo).toBe(motivo);
    });

    it("pino SPKI divergente é anomaly (CA válida, chave não fixada) e vai a ANOMALY", async () => {
      const errado = "A".repeat(43);
      const oidc = new CmiamOidcService(db, () =>
        criarConfig({
          pins: [errado],
          fetchImpl: pinnedFetch({ caPem: certPem, pins: [errado] }),
        }),
      );
      const outroSondador = new CmiamLinkProberService(db, oidc, feed, new CmiamAuditoria(db));
      await semear("NORMAL");
      const r = await outroSondador.sondar(relogio);
      expect(r.classe).toBe("anomaly");
      expect(await estadoNoBanco()).toBe("ANOMALY");
    });

    it("conexão recusada é unavailable", async () => {
      const oidc = new CmiamOidcService(db, () =>
        criarConfig({ probeBaseUrl: "https://localhost:1" }),
      );
      const outroSondador = new CmiamLinkProberService(db, oidc, feed, new CmiamAuditoria(db));
      const r = await outroSondador.sondar(relogio);
      expect(r.classe).toBe("unavailable");
      expect(r.motivo).toBe("ECONNREFUSED");
    });

    it("sem CMIAM_PROBE_BASE_URL o sondador não roda; em modo local também não", async () => {
      const semSonda = new CmiamOidcService(db, () => criarConfig({ probeBaseUrl: undefined }));
      const s1 = new CmiamLinkProberService(db, semSonda, feed, new CmiamAuditoria(db));
      expect(await s1.sondar(relogio)).toEqual({ executado: false, pulou: "sem_sonda" });
      expect(sonda.chamadas).toBe(0);

      const modo = (m: string) =>
        getMigratorDb()
          .updateTable("iam_integration")
          .set({ integration_mode: m })
          .where("organization_id", "=", org.id)
          .execute();
      try {
        await modo("frozen");
        expect((await prober.sondar(relogio)).executado).toBe(true);
        await modo("local");
        expect(await prober.sondar(relogio)).toEqual({ executado: false, pulou: "modo_local" });
      } finally {
        await modo("managed");
      }
    });
  });

  // ===========================================================================================
  describe("máquina de estados no banco (doc 02 §3.3)", () => {
    it("queda: 12 falhas em menos de 120 s seguem em DEGRADING; a 13ª, aos 120 s, abre CONTINGENCY", async () => {
      expect((await volta("ok")).estado).toBe("NORMAL");
      let ultimo;
      for (let i = 0; i < 12; i++) ultimo = await volta("reset");
      // 12 falhas, 110 s depois da primeira: o limiar de falhas passou, a janela ainda não.
      expect(ultimo?.estado).toBe("DEGRADING");
      expect(await leitor.ler(org.id)).toBe("available");
      expect((await volta("reset")).estado).toBe("CONTINGENCY");
      expect(await leitor.ler(org.id)).toBe("contingency");
      expect(await leitor.verificadorAberto(org.id)).toBe(true);

      // A evidência e a auditoria de cada mudança de estado, com o motivo técnico.
      const evidencias = await getMigratorDb()
        .selectFrom("iam_availability_evidence")
        .select(["class", "reason", "state_from", "state_to", "failure_count", "kid", "nonce_hash"])
        .where("organization_id", "=", org.id)
        .orderBy("observed_at")
        .execute();
      expect(evidencias.map((e) => `${e.state_from}>${e.state_to}`)).toEqual([
        "NORMAL>DEGRADING",
        "DEGRADING>CONTINGENCY",
      ]);
      expect(evidencias.every((e) => e.class === "unavailable")).toBe(true);
      expect(evidencias[0]!.reason).toMatch(/^(ECONNRESET|UND_ERR_SOCKET)$/);
      expect(evidencias[1]!.failure_count).toBe(13);
      const ids = await getMigratorDb()
        .selectFrom("iam_availability_evidence")
        .select("evidence_id")
        .where("organization_id", "=", org.id)
        .execute();
      const auditoria = (
        await getMigratorDb()
          .selectFrom("audit_log")
          .select(["changes", "actor_service"])
          .where("organization_id", "=", org.id)
          .where("action", "=", "contingency.state_changed")
          .execute()
      ).filter((a) =>
        ids.some((i) => i.evidence_id === (a.changes as { evidence_id: string }).evidence_id),
      );
      expect(auditoria).toHaveLength(2);
      expect(auditoria.every((a) => a.actor_service === "cmiam-contingency")).toBe(true);

      // Alerta ao sino na entrada em CONTINGENCY (e só nela, aqui).
      const avisos = await getMigratorDb()
        .selectFrom("notifications")
        .select(["user_id", "kind", "title"])
        .where("organization_id", "=", org.id)
        .execute();
      expect(avisos).toEqual([
        {
          user_id: admin.id,
          kind: "cmiam_acesso_administrativo",
          title: "Login único em contingência",
        },
      ]);
    });

    it("sem nenhuma resposta available desde o pareamento, a contingência não abre", async () => {
      let ultimo;
      for (let i = 0; i < 20; i++) ultimo = await volta("reset", 30_000);
      expect(ultimo?.estado).toBe("DEGRADING");
      expect(await leitor.verificadorAberto(org.id)).toBe(false);
    });

    it("CONTINGENCY → RECOVERING com available; em RECOVERING o login pelo CMIaM volta e o verificador fecha", async () => {
      await semear("CONTINGENCY");
      const r = await volta("ok");
      expect(r.estado).toBe("RECOVERING");
      expect(await leitor.ler(org.id)).toBe("available");
      expect(await leitor.verificadorAberto(org.id)).toBe(false);
    });

    it("RECOVERING só sai com a reconciliação: 3 sondas sozinhas não bastam; reconcile([]) conclui", async () => {
      await semear("RECOVERING");
      const armazem = new PgLinkStateStore(db, org.id, { actorService: "cmiam-contingency" });
      for (let i = 0; i < 5; i++) {
        avancar(10_000);
        const s = await applyLinkEvent(armazem, { kind: "probe", at: t, cls: "available" });
        expect(s.snapshot.state).toBe("RECOVERING");
      }
      expect(await estadoNoBanco()).toBe("RECOVERING");
      // O evento de reconciliação, mesmo sem nada a reportar, é o que libera.
      const fim = await applyLinkEvent(armazem, { kind: "reconciliation", at: t, outcomes: [] });
      expect(fim.snapshot.state).toBe("NORMAL");
      expect(await estadoNoBanco()).toBe("NORMAL");
    });

    it("o sondador reconcilia sozinho: RECOVERING + 3 available = NORMAL (reconcile([]) obrigatório do produto)", async () => {
      await semear("CONTINGENCY");
      expect((await volta("ok")).estado).toBe("RECOVERING");
      expect((await volta("ok")).estado).toBe("RECOVERING");
      expect((await volta("ok")).estado).toBe("RECOVERING");
      expect((await volta("ok")).estado).toBe("NORMAL");
      const avisos = await getMigratorDb()
        .selectFrom("notifications")
        .select("title")
        .where("organization_id", "=", org.id)
        .execute();
      expect(avisos.map((a) => a.title)).toContain("Ligação com o CMIaM restabelecida");
    });

    it("pendência de reconciliação sem confirmação mantém RECOVERING; confirmada, conclui", async () => {
      let resposta: string | null = "retry";
      const fonte: ReconciliationSource = {
        pending: async () => [{ itemRef: "item-1" }],
        send: async (_org, lote) => new Map(lote.map((i) => [i.itemRef, resposta])),
      };
      const oidc = new CmiamOidcService(db, () => criarConfig());
      const comPendencia = new CmiamLinkProberService(
        db,
        oidc,
        feed,
        new CmiamAuditoria(db),
        fonte,
      );
      await semear("RECOVERING");
      for (let i = 0; i < 5; i++) {
        avancar(10_000);
        expect((await comPendencia.sondar(relogio)).estado).toBe("RECOVERING");
      }
      resposta = "accepted";
      avancar(10_000);
      expect((await comPendencia.sondar(relogio)).estado).toBe("NORMAL");
    });

    it("ANOMALY: uma queda depois dela não abre a contingência; 3 available levam a RECOVERING", async () => {
      expect((await volta("ok")).estado).toBe("NORMAL");
      expect((await volta("assinatura")).estado).toBe("ANOMALY");
      expect(await leitor.ler(org.id)).toBe("anomaly");
      expect(await leitor.verificadorAberto(org.id)).toBe(false);
      for (let i = 0; i < 30; i++) {
        const r = await volta("reset", 30_000);
        expect(r.estado).toBe("ANOMALY");
      }
      expect(await leitor.verificadorAberto(org.id)).toBe(false);
      expect((await volta("ok")).estado).toBe("ANOMALY");
      expect((await volta("ok")).estado).toBe("ANOMALY");
      expect((await volta("ok")).estado).toBe("RECOVERING");
    });

    it("anomaly fecha a contingência aberta: CONTINGENCY → ANOMALY, verificador fechado", async () => {
      await semear("CONTINGENCY");
      expect(await leitor.verificadorAberto(org.id)).toBe(true);
      expect((await volta("jws_lixo")).estado).toBe("ANOMALY");
      expect(await leitor.verificadorAberto(org.id)).toBe(false);
    });

    it("SERVICE_REFUSED: license_suspended abre na primeira resposta; queda não muda; anomaly fecha; 3 service_refused reabrem", async () => {
      expect((await volta("ok")).estado).toBe("NORMAL");
      expect((await volta("license_suspended")).estado).toBe("SERVICE_REFUSED");
      expect(await leitor.ler(org.id)).toBe("contingency");
      expect(await leitor.verificadorAberto(org.id)).toBe(true);
      expect((await volta("reset")).estado).toBe("SERVICE_REFUSED");
      expect((await volta("assinatura")).estado).toBe("ANOMALY");
      expect(await leitor.verificadorAberto(org.id)).toBe(false);
      expect((await volta("license_suspended")).estado).toBe("ANOMALY");
      expect((await volta("license_suspended")).estado).toBe("ANOMALY");
      expect((await volta("license_suspended")).estado).toBe("SERVICE_REFUSED");
      expect((await volta("ok")).estado).toBe("RECOVERING");
    });

    it("duas voltas ao mesmo tempo: só um executor (trava de sessão no Postgres)", async () => {
      sonda.modo = "lento";
      const primeira = prober.sondar(relogio);
      await new Promise((r) => setTimeout(r, 150));
      const segunda = await prober.sondar(relogio);
      expect(segunda).toEqual({ executado: false, pulou: "trava_ocupada" });
      expect((await primeira).executado).toBe(true);
      // Solta a trava: a volta seguinte roda.
      sonda.modo = "ok";
      expect((await prober.sondar(relogio)).executado).toBe(true);
    });
  });

  // ===========================================================================================
  describe("tabela de estados: login pelo CMIaM e verificador (doc 02 §3.3), estado a estado", () => {
    const tabela: Record<
      LinkState,
      { start: "available" | "contingency" | "anomaly"; verificador: boolean }
    > = {
      NORMAL: { start: "available", verificador: false },
      DEGRADING: { start: "available", verificador: false },
      RECOVERING: { start: "available", verificador: false },
      CONTINGENCY: { start: "contingency", verificador: true },
      DECLARED: { start: "contingency", verificador: true },
      SERVICE_REFUSED: { start: "contingency", verificador: true },
      ANOMALY: { start: "anomaly", verificador: false },
    };

    it("cobre os sete estados do SDK", () => {
      expect(Object.keys(tabela).sort()).toEqual([...LINK_STATES].sort());
    });

    it.each(Object.entries(tabela))("%s", async (estado, esperado) => {
      await semear(estado as LinkState);
      expect(await leitor.ler(org.id)).toBe(esperado.start);
      expect(await leitor.verificadorAberto(org.id)).toBe(esperado.verificador);
    });

    it("o `start` do login lê o estado REAL: redirect, contingency e unavailable", async () => {
      const login = app.get(CmiamLoginService);
      await semear("NORMAL");
      expect((await login.iniciar()).corpo.mode).toBe("redirect");
      await semear("DEGRADING");
      expect((await login.iniciar()).corpo.mode).toBe("redirect");
      await semear("CONTINGENCY");
      expect((await login.iniciar()).corpo).toEqual({ mode: "contingency" });
      await semear("DECLARED");
      expect((await login.iniciar()).corpo).toEqual({ mode: "contingency" });
      await semear("SERVICE_REFUSED");
      expect((await login.iniciar()).corpo).toEqual({ mode: "contingency" });
      await semear("ANOMALY");
      expect((await login.iniciar()).corpo).toEqual({ mode: "unavailable" });
    });

    it("sem linha, o estado é NORMAL; valor inválido no banco falha FECHADO (lança)", async () => {
      expect(await leitor.estado(org.id)).toBe("NORMAL");
      expect(await leitor.verificadorAberto(org.id)).toBe(false);
      // O CHECK da migration já impede gravar valor fora do conjunto.
      await expect(semear("INEXISTENTE" as LinkState)).rejects.toThrow();
    });

    it("isolamento: cmcrm_app não lê o estado de outra organização (RLS)", async () => {
      const outraOrg = await createSyntheticOrg("c1-outra");
      try {
        await semear("CONTINGENCY");
        expect(await leitor.estado(outraOrg.id)).toBe("NORMAL");
        expect(await leitor.verificadorAberto(outraOrg.id)).toBe(false);
      } finally {
        await deleteSyntheticOrg(outraOrg.id);
      }
    });
  });

  // ===========================================================================================
  describe("feed de eventos P05 (doc 02 §5)", () => {
    let usuario: SyntheticUser;
    let externalId: string;
    let seq = 100;

    function evento(sobre: Partial<EventoDoFeed> & Pick<EventoDoFeed, "type">): EventoDoFeed {
      seq += 1;
      return {
        event_id: `evt_${seq}`,
        seq: String(seq),
        product: PRODUTO,
        external_id: externalId,
        local_user_id: usuario.id,
        refusal_code: null,
        revoke_sessions: false,
        identity_epoch: 5,
        occurred_at: "2026-11-19T12:00:00Z",
        ...sobre,
      };
    }

    async function novaSessao() {
      const emitida = await auth.abrirSessaoCmiam(usuario.id, org.id, `sid-${randomUUID()}`);
      return { token: emitida.accessToken, refresh: emitida.refreshToken };
    }

    const sessaoViva = async (token: string) =>
      (
        await request(app.getHttpServer())
          .get("/auth/password-policy")
          .set("Authorization", `Bearer ${token}`)
      ).status === 200;

    beforeAll(async () => {
      usuario = await createSyntheticUser(org, "feed@c1.test", "member");
      externalId = randomUUID();
      await getMigratorDb()
        .insertInto("iam_account_link")
        .values({
          organization_id: org.id,
          account_link_id: randomUUID(),
          local_user_id: usuario.id,
          external_id: externalId,
          status: "active",
          last_known_epoch: 4,
        })
        .execute();
    });

    beforeEach(async () => {
      eventosDoCmiam.length = 0;
      consultasDoFeed.length = 0;
      await getMigratorDb()
        .updateTable("iam_account_link")
        .set({ last_known_epoch: 4 })
        .where("local_user_id", "=", usuario.id)
        .execute();
    });

    it("refusal_set com revoke_sessions=true derruba a sessão E o refresh, grava o livro e o cursor", async () => {
      const s = await novaSessao();
      expect(await sessaoViva(s.token)).toBe(true);
      eventosDoCmiam.push(
        evento({
          type: "refusal_set",
          refusal_code: "person_suspended",
          revoke_sessions: true,
          identity_epoch: 6,
        }),
      );

      const r = await feed.drenar(org.id);
      expect(r).toMatchObject({ executado: true, eventos: 1 });

      expect(await sessaoViva(s.token)).toBe(false);
      const refresh = await request(app.getHttpServer())
        .post("/auth/refresh")
        .send({ refreshToken: s.refresh });
      expect(refresh.status).toBe(401);
      const linha = await getMigratorDb()
        .selectFrom("user_sessions")
        .select(["revoked_at", "revoked_reason"])
        .where("user_id", "=", usuario.id)
        .where("revoked_reason", "=", MOTIVO_RECUSA_CMIAM)
        .execute();
      expect(linha.length).toBeGreaterThan(0);

      const livro = await getMigratorDb()
        .selectFrom("iam_refusal_ledger")
        .select(["refusal_code", "identity_epoch", "cleared_at", "external_id"])
        .where("organization_id", "=", org.id)
        .execute();
      expect(livro).toEqual([
        {
          refusal_code: "person_suspended",
          identity_epoch: "6",
          cleared_at: null,
          external_id: externalId,
        },
      ]);
      const estado = await getMigratorDb()
        .selectFrom("iam_link_state")
        .select(["security_cursor", "last_feed_at"])
        .where("organization_id", "=", org.id)
        .executeTakeFirstOrThrow();
      expect(estado.security_cursor).toBe(String(seq));
      expect(estado.last_feed_at).not.toBeNull();
      const vinculo = await getMigratorDb()
        .selectFrom("iam_account_link")
        .select("last_known_epoch")
        .where("local_user_id", "=", usuario.id)
        .executeTakeFirstOrThrow();
      expect(vinculo.last_known_epoch).toBe("6");
      const trilha = await getMigratorDb()
        .selectFrom("audit_log")
        .select("changes")
        .where("organization_id", "=", org.id)
        .where("action", "=", "contingency.refusal_set")
        .execute();
      expect(trilha).toHaveLength(1);
      expect(JSON.stringify(trilha[0]!.changes)).toContain("person_suspended");
    });

    it("o cursor guardado vai em `after` e a mesma página reaplicada é idempotente (sem duplicar livro)", async () => {
      const e = evento({
        type: "refusal_set",
        refusal_code: "person_disabled",
        revoke_sessions: false,
        identity_epoch: 7,
      });
      eventosDoCmiam.push(e);
      await feed.drenar(org.id);
      await feed.drenar(org.id);
      expect(consultasDoFeed).toEqual(["0", String(seq)]);
      // Reaplicar a MESMA página (cursor perdido numa queda) não duplica o livro nem a época.
      await getMigratorDb()
        .updateTable("iam_link_state")
        .set({ security_cursor: "0" })
        .where("organization_id", "=", org.id)
        .execute();
      await feed.drenar(org.id);
      const livro = await getMigratorDb()
        .selectFrom("iam_refusal_ledger")
        .select("event_id")
        .where("organization_id", "=", org.id)
        .execute();
      expect(livro).toHaveLength(1);
    });

    it("evento mais antigo que o last_known_epoch não muda nada, nem derruba sessão", async () => {
      const s = await novaSessao();
      eventosDoCmiam.push(
        evento({
          type: "refusal_set",
          refusal_code: "person_suspended",
          revoke_sessions: true,
          identity_epoch: 3,
        }),
      );
      await feed.drenar(org.id);
      expect(await sessaoViva(s.token)).toBe(true);
      const livro = await getMigratorDb()
        .selectFrom("iam_refusal_ledger")
        .select("event_id")
        .where("organization_id", "=", org.id)
        .execute();
      expect(livro).toHaveLength(0);
      const trilha = await getMigratorDb()
        .selectFrom("audit_log")
        .select("changes")
        .where("organization_id", "=", org.id)
        .where("action", "=", "contingency.refusal_set")
        .orderBy("created_at", "desc")
        .limit(1)
        .executeTakeFirstOrThrow();
      expect(JSON.stringify(trilha.changes)).toContain('"obsoleto"');
    });

    it("refusal_cleared carimba cleared_at; epoch_advanced sobe a época e derruba com revoke_sessions", async () => {
      eventosDoCmiam.push(
        evento({
          type: "refusal_set",
          refusal_code: "link_revoked",
          revoke_sessions: false,
          identity_epoch: 8,
        }),
      );
      await feed.drenar(org.id);
      eventosDoCmiam.push(evento({ type: "refusal_cleared", identity_epoch: 9 }));
      await feed.drenar(org.id);
      const livro = await getMigratorDb()
        .selectFrom("iam_refusal_ledger")
        .select("cleared_at")
        .where("organization_id", "=", org.id)
        .execute();
      expect(livro).toHaveLength(1);
      expect(livro[0]!.cleared_at).not.toBeNull();

      const s = await novaSessao();
      eventosDoCmiam.push(
        evento({ type: "epoch_advanced", revoke_sessions: true, identity_epoch: 12 }),
      );
      await feed.drenar(org.id);
      expect(await sessaoViva(s.token)).toBe(false);
      const vinculo = await getMigratorDb()
        .selectFrom("iam_account_link")
        .select("last_known_epoch")
        .where("local_user_id", "=", usuario.id)
        .executeTakeFirstOrThrow();
      expect(vinculo.last_known_epoch).toBe("12");
    });

    it("evento de outro produto, de conta sem vínculo e de tipo desconhecido é ignorado, e o cursor anda", async () => {
      const s = await novaSessao();
      eventosDoCmiam.push(
        evento({
          type: "refusal_set",
          product: "cmpcp",
          refusal_code: "person_suspended",
          revoke_sessions: true,
        }),
        evento({
          type: "refusal_set",
          local_user_id: randomUUID(),
          refusal_code: "person_suspended",
          revoke_sessions: true,
        }),
        evento({ type: "novo_tipo", revoke_sessions: true }),
      );
      const r = await feed.drenar(org.id);
      expect(r.eventos).toBe(3);
      expect(await sessaoViva(s.token)).toBe(true);
      const estado = await getMigratorDb()
        .selectFrom("iam_link_state")
        .select("security_cursor")
        .where("organization_id", "=", org.id)
        .executeTakeFirstOrThrow();
      expect(estado.security_cursor).toBe(String(seq));
    });

    it("falha ao aplicar NÃO avança o cursor: a página volta na próxima volta e a sessão cai então", async () => {
      const s = await novaSessao();
      eventosDoCmiam.push(
        evento({
          type: "refusal_set",
          refusal_code: "credential_compromised",
          revoke_sessions: true,
          identity_epoch: 10,
        }),
      );
      const quebrado = new CmiamSecurityFeedService(db, app.get(CmiamOidcService), {
        revogarSessoesDoUsuario: async () => {
          throw new Error("falha simulada");
        },
      });
      await expect(quebrado.drenar(org.id)).rejects.toThrow("falha simulada");
      const antes = await getMigratorDb()
        .selectFrom("iam_link_state")
        .select("security_cursor")
        .where("organization_id", "=", org.id)
        .executeTakeFirst();
      expect(antes?.security_cursor ?? "0").toBe("0");
      expect(await sessaoViva(s.token)).toBe(true);

      await feed.drenar(org.id);
      expect(await sessaoViva(s.token)).toBe(false);
    });

    it("CMIaM do feed fora do ar: nada lança, o cursor fica e last_feed_at não é carimbado", async () => {
      feedForaDoAr = true;
      const r = await feed.drenar(org.id);
      expect(r).toMatchObject({ executado: true, erro: "http_503" });
      const estado = await getMigratorDb()
        .selectFrom("iam_link_state")
        .select(["security_cursor", "last_feed_at"])
        .where("organization_id", "=", org.id)
        .executeTakeFirst();
      expect(estado?.last_feed_at ?? null).toBeNull();
    });

    it("organização que não é a ligada não consulta o feed", async () => {
      expect(await feed.drenar(randomUUID())).toEqual({ executado: false, paginas: 0, eventos: 0 });
      expect(consultasDoFeed).toHaveLength(0);
    });

    it("o aviso R18 antecipa a consulta (disparar roda uma volta em segundo plano)", async () => {
      const s = await novaSessao();
      eventosDoCmiam.push(
        evento({
          type: "refusal_set",
          refusal_code: "person_suspended",
          revoke_sessions: true,
          identity_epoch: 11,
        }),
      );
      feed.disparar(org.id);
      const fim = Date.now() + 8000;
      while (Date.now() < fim && (await sessaoViva(s.token))) {
        await new Promise((r) => setTimeout(r, 50));
      }
      expect(await sessaoViva(s.token)).toBe(false);
    });
  });

  // ===========================================================================================
  describe("comando cmiam-contingency (doc 02 §3.4)", () => {
    const probeAnomalia = async () => ({ cls: "anomaly" as ProbeClass, reason: "pin_mismatch" });

    it("recusa fora de ANOMALY, e recusa se a sonda responder available ou service_refused", async () => {
      await semear("NORMAL");
      await expect(
        declararContingencia(iamAdmin, org.id, {
          reason: "teste",
          operator: "op-teste",
          probe: probeAnomalia,
          now: relogio,
        }),
      ).rejects.toMatchObject({ code: "DECLARE_NOT_IN_ANOMALY" });
      expect(await estadoNoBanco()).toBe("NORMAL");

      await semear("ANOMALY");
      for (const cls of ["available", "service_refused"] as const) {
        await expect(
          declararContingencia(iamAdmin, org.id, {
            reason: "teste",
            operator: "op-teste",
            probe: async () => ({ cls, reason: "x" }),
            now: relogio,
          }),
        ).rejects.toMatchObject({ code: "DECLARE_PROBE_RESPONDED" });
      }
      expect(await estadoNoBanco()).toBe("ANOMALY");
      expect(await leitor.verificadorAberto(org.id)).toBe(false);
      const recusas = await getMigratorDb()
        .selectFrom("audit_log")
        .select("changes")
        .where("organization_id", "=", org.id)
        .where("action", "=", "contingency.declare_refused")
        .execute();
      expect(recusas.length).toBeGreaterThanOrEqual(3);
    });

    it("exige motivo e prazo válido (1 a 240 min)", async () => {
      await semear("ANOMALY");
      const base = { operator: "op", probe: probeAnomalia, now: relogio };
      await expect(
        declararContingencia(iamAdmin, org.id, { ...base, reason: "  " }),
      ).rejects.toMatchObject({ code: "USAGE" });
      await expect(
        declararContingencia(iamAdmin, org.id, { ...base, reason: "x", ttlMinutes: 0 }),
      ).rejects.toMatchObject({ code: "USAGE" });
      await expect(
        declararContingencia(iamAdmin, org.id, { ...base, reason: "x", ttlMinutes: 241 }),
      ).rejects.toMatchObject({ code: "USAGE" });
      await expect(
        declararContingencia(iamAdmin, org.id, { ...base, reason: "x", ttlMinutes: 1.5 }),
      ).rejects.toMatchObject({ code: "USAGE" });
      expect(await estadoNoBanco()).toBe("ANOMALY");
    });

    it("declara a partir de ANOMALY: DECLARED, verificador aberto, auditoria com o operador, alerta com a idade do feed", async () => {
      await semear("ANOMALY", { last_feed_at: new Date(t - 5 * 60_000).toISOString() });
      const r = await declararContingencia(iamAdmin, org.id, {
        reason: "certificado do CMIaM vencido",
        ttlMinutes: 60,
        operator: "sakae",
        probe: probeAnomalia,
        now: relogio,
      });
      expect(r.until.getTime()).toBe(t + 60 * 60_000);
      expect(r.lastFeedAgeSeconds).toBeGreaterThanOrEqual(300);
      expect(await estadoNoBanco()).toBe("DECLARED");
      expect(await leitor.ler(org.id)).toBe("contingency");
      expect(await leitor.verificadorAberto(org.id)).toBe(true);

      const declarada = await getMigratorDb()
        .selectFrom("audit_log")
        .select(["changes", "actor_service"])
        .where("organization_id", "=", org.id)
        .where("action", "=", "contingency.declared")
        .orderBy("created_at", "desc")
        .executeTakeFirstOrThrow();
      expect(declarada.actor_service).toBe("cmiam-cli");
      expect(declarada.changes).toMatchObject({
        os_operator: "sakae",
        reason: "certificado do CMIaM vencido",
        ttl_minutes: 60,
      });
      const mudanca = await getMigratorDb()
        .selectFrom("audit_log")
        .select("changes")
        .where("organization_id", "=", org.id)
        .where("action", "=", "contingency.state_changed")
        .orderBy("created_at", "desc")
        .executeTakeFirstOrThrow();
      expect(mudanca.changes).toMatchObject({
        from: "ANOMALY",
        to: "DECLARED",
        cause: "declaration",
        os_operator: "sakae",
      });
      const alerta = await getMigratorDb()
        .selectFrom("notifications")
        .select(["title", "body"])
        .where("organization_id", "=", org.id)
        .where("user_id", "=", admin.id)
        .executeTakeFirstOrThrow();
      expect(alerta.title).toBe("Contingência do login único DECLARADA");
      expect(alerta.body).toContain("Último feed de eventos há 5 min");
    });

    it("sondas em DECLARED: anomaly mantém, available leva a RECOVERING, e o prazo vencido volta a ANOMALY", async () => {
      await semear("ANOMALY");
      await declararContingencia(iamAdmin, org.id, {
        reason: "x",
        ttlMinutes: 2,
        operator: "op",
        probe: probeAnomalia,
        now: relogio,
      });
      expect((await volta("assinatura")).estado).toBe("DECLARED");
      expect((await volta("ok")).estado).toBe("RECOVERING");

      await semear("ANOMALY");
      await declararContingencia(iamAdmin, org.id, {
        reason: "x",
        ttlMinutes: 2,
        operator: "op",
        probe: probeAnomalia,
        now: relogio,
      });
      expect((await volta("assinatura", 3 * 60_000)).estado).toBe("ANOMALY");
      expect(await leitor.verificadorAberto(org.id)).toBe(false);
    });

    it("teto cumulativo de 240 min por incidente: passado o teto, recusa e o estado volta a ANOMALY", async () => {
      await semear("ANOMALY");
      const declarar = (ttl: number) =>
        declararContingencia(iamAdmin, org.id, {
          reason: "x",
          ttlMinutes: ttl,
          operator: "op",
          probe: probeAnomalia,
          now: relogio,
        });
      await declarar(200);
      avancar(100 * 60_000); // 100 min gastos
      const renovada = await declarar(200); // renova: só restam 140
      expect(renovada.until.getTime()).toBe(t + 140 * 60_000);
      avancar(141 * 60_000); // o prazo venceu e o teto esgotou
      await expect(declarar(60)).rejects.toMatchObject({ code: "DECLARE_CAP_REACHED" });
      expect(await estadoNoBanco()).toBe("ANOMALY");
      expect(await leitor.verificadorAberto(org.id)).toBe(false);
    });

    it("end encerra a declaração (volta a ANOMALY) e recusa quando não há declaração", async () => {
      await semear("ANOMALY");
      await expect(
        encerrarContingencia(iamAdmin, org.id, { reason: "x", operator: "op", now: relogio }),
      ).rejects.toMatchObject({
        code: "END_NOT_DECLARED",
      });
      await declararContingencia(iamAdmin, org.id, {
        reason: "x",
        operator: "op",
        probe: probeAnomalia,
        now: relogio,
      });
      const r = await encerrarContingencia(iamAdmin, org.id, {
        reason: "certificado renovado",
        operator: "op",
        now: relogio,
      });
      expect(r.state).toBe("ANOMALY");
      expect(await leitor.verificadorAberto(org.id)).toBe(false);
      const fim = await getMigratorDb()
        .selectFrom("audit_log")
        .select("changes")
        .where("organization_id", "=", org.id)
        .where("action", "=", "contingency.declaration_ended")
        .executeTakeFirstOrThrow();
      expect(fim.changes).toMatchObject({ os_operator: "op", reason: "certificado renovado" });
    });

    it("status: estado, declaração, última sonda, cursor e idade do feed", async () => {
      await semear("ANOMALY", {
        security_cursor: "77",
        last_feed_at: new Date(t - 90_000).toISOString(),
      });
      const s = await statusDaContingencia(iamAdmin, org.id, "op", new Date(t));
      expect(s).toMatchObject({
        state: "ANOMALY",
        securityCursor: "77",
        lastFeedAgeSeconds: 90,
        openRefusals: 0,
        declaredUntil: null,
      });
      expect(await statusDaContingencia(iamAdmin, randomUUID(), "op")).toMatchObject({
        state: "NORMAL",
        lastFeedAgeSeconds: null,
      });
    });

    it("organization-id inválido é erro de uso", async () => {
      await expect(statusDaContingencia(iamAdmin, "nao-e-uuid", "op")).rejects.toBeInstanceOf(
        CmiamCommandError,
      );
    });

    it("cmcrm_iam_admin escreve o estado e o alerta, mas não apaga o livro de recusas", async () => {
      await semear("ANOMALY");
      await expect(
        iamAdmin.deleteFrom("iam_refusal_ledger").where("organization_id", "=", org.id).execute(),
      ).rejects.toThrow(/permission denied/);
      await expect(
        iamAdmin.deleteFrom("iam_link_state").where("organization_id", "=", org.id).execute(),
      ).rejects.toThrow(/permission denied/);
    });
  });

  // ===========================================================================================
  describe("acabamentos do M3-1/M3-2/M2-4", () => {
    it("a auditoria da recusa que um desconhecido provoca é limitada a 30 linhas por minuto, com a contagem do excedente", async () => {
      const auditoria = new CmiamAuditoria(db);
      const acao = "auth.cmiam.state_rejected";
      const agora = Date.now();
      for (let i = 0; i < 35; i++) {
        await auditoria.registrar(
          org.id,
          acao,
          { detalhes: { code: "invalid_state" }, limitar: true },
          agora + i,
        );
      }
      const contar = async () =>
        (
          await getMigratorDb()
            .selectFrom("audit_log")
            .select("changes")
            .where("organization_id", "=", org.id)
            .where("action", "=", acao)
            .execute()
        ).length;
      const antes = await contar();
      expect(antes).toBeGreaterThanOrEqual(30);
      await auditoria.registrar(
        org.id,
        acao,
        { detalhes: { code: "invalid_state" }, limitar: true },
        agora + 61_000,
      );
      const linhas = await getMigratorDb()
        .selectFrom("audit_log")
        .select("changes")
        .where("organization_id", "=", org.id)
        .where("action", "=", acao)
        .execute();
      expect(linhas).toHaveLength(antes + 1);
      expect(JSON.stringify(linhas.map((l) => l.changes))).toContain(
        '"suprimidos_na_janela_anterior":5',
      );
    });

    it("aviso de saída expirado vira audit_log e UM alerta no sino com a contagem; a varredura apaga done e expired antigos", async () => {
      const m = getMigratorDb();
      const dia = 24 * 60 * 60_000;
      const base = {
        organization_id: org.id,
        status: "pending",
        next_attempt_at: new Date(Date.now() - 60_000).toISOString(),
      };
      // Dois pendentes vencidos há tempo.
      await m
        .insertInto("iam_logout_outbox")
        .values([
          { ...base, cmiam_sid: `sid-exp-${randomUUID()}` },
          { ...base, cmiam_sid: `sid-exp-${randomUUID()}` },
        ])
        .execute();
      await m
        .updateTable("iam_logout_outbox")
        .set({ expires_at: new Date(Date.now() - 60_000).toISOString() as never })
        .where("organization_id", "=", org.id)
        .where("status", "=", "pending")
        .execute();

      const fila = app.get(CmiamLogoutOutboxService);
      const r = await fila.drainOrganization(org.id);
      expect(r.expired).toBe(2);

      const trilha = await m
        .selectFrom("audit_log")
        .select("changes")
        .where("organization_id", "=", org.id)
        .where("action", "=", "auth.cmiam.logout_pending")
        .execute();
      expect(trilha).toHaveLength(2);
      const avisos = await m
        .selectFrom("notifications")
        .select(["kind", "title", "body", "source_table"])
        .where("organization_id", "=", org.id)
        .where("user_id", "=", admin.id)
        .execute();
      expect(avisos).toHaveLength(1);
      expect(avisos[0]).toMatchObject({
        kind: "cmiam_acesso_administrativo",
        title: "Saída do login único não confirmada",
        source_table: "iam_logout_outbox",
      });
      expect(avisos[0]!.body).toContain("2 avisos");

      // Varredura: done > 7 dias e expired > 30 dias saem; recentes e pendentes ficam.
      const quando = (dias: number) => new Date(Date.now() - dias * dia).toISOString();
      await m.deleteFrom("iam_logout_outbox").where("organization_id", "=", org.id).execute();
      await m
        .insertInto("iam_logout_outbox")
        .values([
          {
            organization_id: org.id,
            cmiam_sid: "done-velho",
            status: "done",
            completed_at: quando(8),
          },
          {
            organization_id: org.id,
            cmiam_sid: "done-novo",
            status: "done",
            completed_at: quando(1),
          },
          {
            organization_id: org.id,
            cmiam_sid: "exp-velho",
            status: "expired",
            completed_at: quando(31),
          },
          {
            organization_id: org.id,
            cmiam_sid: "exp-novo",
            status: "expired",
            completed_at: quando(10),
          },
          { organization_id: org.id, cmiam_sid: "pendente", status: "pending" },
        ])
        .execute();
      const v = await fila.varrer();
      expect(v.removidas).toBeGreaterThanOrEqual(2);
      const restam = await m
        .selectFrom("iam_logout_outbox")
        .select("cmiam_sid")
        .where("organization_id", "=", org.id)
        .orderBy("cmiam_sid")
        .execute();
      expect(restam.map((x) => x.cmiam_sid)).toEqual(["done-novo", "exp-novo", "pendente"]);
    });
  });
});
