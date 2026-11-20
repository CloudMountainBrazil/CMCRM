import { execFileSync } from "node:child_process";
import { randomBytes, randomUUID, sign } from "node:crypto";
import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer, type Server } from "node:https";
import { tmpdir } from "node:os";
import path from "node:path";
import {
  deriveVerifierH,
  pinnedFetch,
  spkiPinOf,
  storedVerifierValue,
  testing,
  type LinkState,
} from "@cmiam/product-sdk";
import { ConfigModule } from "@nestjs/config";
import { FastifyAdapter, type NestFastifyApplication } from "@nestjs/platform-fastify";
import { Test } from "@nestjs/testing";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { DbModule } from "../../src/db/db.module.js";
import { AuthModule } from "../../src/modules/auth/auth.module.js";
import { CmiamIntegrationModule } from "../../src/modules/cmiam-integration/cmiam-integration.module.js";
import { CmiamLinkProberService } from "../../src/modules/cmiam-contingency/cmiam-link-prober.service.js";
import { CmiamReconciliationService } from "../../src/modules/cmiam-contingency/cmiam-reconciliation.service.js";
import {
  CMIAM_LOGIN_CONFIG,
  type CmiamLoginConfig,
} from "../../src/modules/cmiam-login/cmiam-login.config.js";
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
 * F3 do CMIaM, C-3 — reconciliação P06 (doc 02 §12). Prova, com o CMIaM de mentira por HTTPS (CA e
 * pino do SDK) e o banco de teste:
 *  1. o login de contingência grava UM `iam_contingency_event` (época do verificador, evidência);
 *  2. em `RECOVERING` a sonda envia P06 em lote, e `RECOVERING` só sai depois da reconciliação;
 *  3. `revoke_session` (época menor que a vigente) derruba a sessão limitada, também a renovada;
 *  4. o reenvio do mesmo lote repete chave e bytes e não duplica efeito nem auditoria;
 *  5. pendência acima de 24 h alerta o sino uma vez por evento.
 */
const ISSUER = "https://cmiam.c3.test";
const SENHA = "Senha-De-Contingencia-2026#";
const b64u = (v: Buffer | string) => Buffer.from(v).toString("base64url");

interface ItemRecebido {
  item_ref: string;
  contingency_event_id: string;
  kind: string;
  local_user_id: string;
  evidence_id?: string;
  occurred_at: string;
  identity_epoch?: number;
  outcome: string;
}
interface PedidoRecebido {
  chave: string;
  corpo: string;
  itens: ItemRecebido[];
}

describe("C-3: reconciliação P06 do retorno ao normal", () => {
  let app: NestFastifyApplication;
  let prober: CmiamLinkProberService;
  let fonte: CmiamReconciliationService;
  let org: SyntheticOrg;
  let admin: SyntheticUser;
  let tmp: string;
  let pepperDir: string;
  let pepper: Uint8Array;
  let config: CmiamLoginConfig;
  const m = getMigratorDb();

  // O CMIaM de mentira.
  let server: Server;
  let port = 0;
  let certPem = "";
  let keyPem = "";
  const central = testing.generateEd25519("cmiam-c3-central");
  const clientKey = testing.generateEd25519("cmcrm-c3-client");
  const cmiam = {
    /** Época vigente por `local_user_id`: item com época menor vira `revoke_session`. */
    vigente: new Map<string, number>(),
    /** Resposta fixa por `contingency_event_id`, vence a regra de época. */
    forcar: new Map<string, string>(),
    foraDoAr: false,
    /** `service_state` que a sonda assinada devolve (`license_suspended` = SERVICE_REFUSED). */
    servico: "ok",
    /** Processa o pedido e derruba a conexão sem responder (a rede caiu na volta). */
    perderResposta: false,
    pedidos: [] as PedidoRecebido[],
    guardadas: new Map<string, { corpo: string; resposta: string }>(),
  };

  let t = Date.now();
  const relogio = () => t;
  const avancar = (ms: number) => {
    t += ms;
  };
  let ipSeq = 0;

  function respostaDaSonda(nonce: string): string {
    const agora = Math.floor(Date.now() / 1000);
    const cab = { alg: "EdDSA", typ: "cmiam-availability+jwt", kid: central.kid };
    const claims = {
      iss: ISSUER,
      aud: "cmcrm",
      nonce,
      iat: agora,
      exp: agora + 30,
      service_state: cmiam.servico,
      contract_version: "1",
    };
    const entrada = `${b64u(JSON.stringify(cab))}.${b64u(JSON.stringify(claims))}`;
    return `${entrada}.${b64u(sign(null, Buffer.from(entrada), central.privateKey))}`;
  }

  function tratarP06(corpo: string, res: import("node:http").ServerResponse): void {
    const json = JSON.parse(corpo) as { idempotency_key: string; items: ItemRecebido[] };
    cmiam.pedidos.push({ chave: json.idempotency_key, corpo, itens: json.items });
    const anterior = cmiam.guardadas.get(json.idempotency_key);
    let resposta: string;
    if (anterior) {
      // O CMIaM guarda a resposta por chave: mesma chave e mesmos bytes = mesma resposta.
      if (anterior.corpo !== corpo) {
        res.writeHead(409, { "content-type": "application/json" });
        res.end(JSON.stringify({ error: { code: "IDEMPOTENCY_KEY_REUSED" } }));
        return;
      }
      resposta = anterior.resposta;
    } else {
      const item_result = json.items.map((i) => {
        const forcado = cmiam.forcar.get(i.item_ref);
        const vigente = cmiam.vigente.get(i.local_user_id);
        const outcome =
          forcado ??
          (vigente !== undefined && (i.identity_epoch ?? 0) < vigente
            ? "revoke_session"
            : "accepted");
        return { item_ref: i.item_ref, outcome };
      });
      resposta = JSON.stringify({ contract_version: "1", summary: {}, item_result });
      cmiam.guardadas.set(json.idempotency_key, { corpo, resposta });
    }
    if (cmiam.perderResposta) {
      res.socket?.destroy();
      return;
    }
    res.writeHead(200, { "content-type": "application/json" });
    res.end(resposta);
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
        } else if (req.method === "POST" && req.url === "/internal/v1/availability") {
          res.writeHead(200, { "content-type": "application/jose" });
          res.end(respostaDaSonda((JSON.parse(corpo) as { nonce: string }).nonce));
        } else if (req.method === "POST" && req.url === "/internal/v1/contingency/reconcile") {
          if (cmiam.foraDoAr) {
            res.writeHead(503);
            res.end("{}");
            return;
          }
          tratarP06(corpo, res);
        } else if (req.method === "GET" && req.url?.startsWith("/internal/v1/security-events")) {
          res.writeHead(200, { "content-type": "application/json" });
          res.end(
            JSON.stringify({
              contract_version: "1",
              events: [],
              next_cursor: "0",
              has_more: false,
            }),
          );
        } else {
          res.writeHead(404);
          res.end();
        }
      });
    });
    return new Promise((resolve) => server.listen(port, "127.0.0.1", resolve));
  }

  function criarConfig(): CmiamLoginConfig {
    const base = `https://localhost:${port}`;
    const pin = spkiPinOf(certPem);
    return {
      issuer: ISSUER,
      authorizationEndpoint: `${ISSUER}/oidc/authorize`,
      baseUrl: base,
      caPem: certPem,
      pins: [pin],
      clientId: "cmcrm",
      redirectUri: "https://cmcrm.c3.test/auth/cmiam/retorno",
      clientKey: { kid: clientKey.kid, privateKey: clientKey.privateKey },
      boundOrg: org.id,
      probeBaseUrl: base,
      fetchImpl: pinnedFetch({ caPem: certPem, pins: [pin] }),
    };
  }

  beforeAll(async () => {
    process.env.CMIAM_PROBE_INTERVAL_MS = "0";
    process.env.CMIAM_FEED_INTERVAL_MS = "0";
    process.env.CMIAM_OUTBOX_DRAIN_INTERVAL_MS = "0";
    pepperDir = mkdtempSync(path.join(tmpdir(), "c3-pepper-"));
    const arquivo = path.join(pepperDir, "contingency-pepper");
    pepper = new Uint8Array(Buffer.alloc(32, 7));
    writeFileSync(arquivo, pepper, { mode: 0o600 });
    chmodSync(arquivo, 0o600);
    process.env.CMIAM_CONTINGENCY_PEPPER_FILE = arquivo;
    process.env.CMIAM_CONTINGENCY_PEPPER_ID = "p1";

    org = await createSyntheticOrg("c3-reconcilia");
    admin = await createSyntheticUser(org, "admin@c3.test", "org_admin");
    await m
      .insertInto("iam_integration")
      .values({ organization_id: org.id, integration_mode: "managed" })
      .execute();

    tmp = mkdtempSync(path.join(tmpdir(), "c3-tls-"));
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
    prober = app.get(CmiamLinkProberService);
    fonte = app.get(CmiamReconciliationService);
  });

  afterAll(async () => {
    await app.close();
    server.closeAllConnections();
    await new Promise<void>((resolve) => server.close(() => resolve()));
    rmSync(tmp, { recursive: true, force: true });
    rmSync(pepperDir, { recursive: true, force: true });
    await m.deleteFrom("iam_contingency_limit").execute();
    await deleteSyntheticOrg(org.id);
    await closeTestDbConnections();
  });

  beforeEach(async () => {
    cmiam.vigente.clear();
    cmiam.forcar.clear();
    cmiam.guardadas.clear();
    cmiam.pedidos.length = 0;
    cmiam.foraDoAr = false;
    cmiam.servico = "ok";
    cmiam.perderResposta = false;
    t = Date.now();
    await m.deleteFrom("iam_contingency_limit").execute();
    await m.deleteFrom("iam_contingency_event").where("organization_id", "=", org.id).execute();
    await m.deleteFrom("iam_link_state").where("organization_id", "=", org.id).execute();
    await m.deleteFrom("iam_availability_evidence").where("organization_id", "=", org.id).execute();
    await m.deleteFrom("notifications").where("organization_id", "=", org.id).execute();
    await m
      .deleteFrom("audit_log")
      .where("organization_id", "=", org.id)
      .where("action", "=", "contingency.reconciled")
      .execute();
  });

  async function semear(estado: LinkState) {
    await m.deleteFrom("iam_link_state").where("organization_id", "=", org.id).execute();
    await m
      .insertInto("iam_link_state")
      .values({
        organization_id: org.id,
        state: estado,
        since: new Date(t).toISOString(),
        ever_available: true,
      })
      .execute();
  }

  async function estadoNoBanco(): Promise<string> {
    const l = await m
      .selectFrom("iam_link_state")
      .select("state")
      .where("organization_id", "=", org.id)
      .executeTakeFirstOrThrow();
    return l.state;
  }

  async function volta() {
    avancar(10_000);
    return prober.sondar(relogio);
  }

  async function contaGerida(label: string, epoch = 3) {
    const user = await createSyntheticUser(org, `${label}-${randomUUID().slice(0, 6)}@c3.test`);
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

  async function entrar(email: string) {
    const r = await app.inject({
      method: "POST",
      url: "/auth/login",
      remoteAddress: `10.77.${Math.floor(++ipSeq / 250)}.${(ipSeq % 250) + 1}`,
      headers: { "content-type": "application/json" },
      payload: JSON.stringify({ email, senha: SENHA }),
    });
    expect(r.statusCode).toBe(200);
    return r.json() as { refreshToken: string };
  }

  const renovar = (refreshToken: string) =>
    app.inject({
      method: "POST",
      url: "/auth/refresh",
      headers: { "content-type": "application/json" },
      payload: JSON.stringify({ refreshToken }),
    });

  /** Login de contingência de uma conta nova: devolve o evento gravado e o refresh da sessão. */
  async function loginDeContingencia(label: string, epoch = 3) {
    const conta = await contaGerida(label, epoch);
    await semear("CONTINGENCY");
    const sessao = await entrar(conta.user.email);
    const linha = await m
      .selectFrom("user_sessions")
      .select(["id", "contingency_event_id"])
      .where("user_id", "=", conta.user.id)
      .executeTakeFirstOrThrow();
    return {
      ...conta,
      refreshToken: sessao.refreshToken,
      sessionId: linha.id,
      eventId: linha.contingency_event_id!,
    };
  }

  async function evento(eventId: string) {
    return m
      .selectFrom("iam_contingency_event")
      .selectAll()
      .where("contingency_event_id", "=", eventId)
      .executeTakeFirstOrThrow();
  }

  async function sessoesAbertas(eventId: string): Promise<number> {
    const r = await m
      .selectFrom("user_sessions")
      .select("id")
      .where("contingency_event_id", "=", eventId)
      .where("revoked_at", "is", null)
      .execute();
    return r.length;
  }

  const auditoriasDe = (eventId: string) =>
    m
      .selectFrom("audit_log")
      .select("changes")
      .where("organization_id", "=", org.id)
      .where("action", "=", "contingency.reconciled")
      .where("entity_id", "=", eventId)
      .execute();

  // ===========================================================================================
  it("o login de contingência grava UM evento: época do verificador, evidência e id da sessão", async () => {
    const a = await loginDeContingencia("evento", 5);
    const e = await evento(a.eventId);
    expect(e).toMatchObject({
      organization_id: org.id,
      local_user_id: a.user.id,
      kind: "login_success",
      outcome: "success",
      retry_count: 0,
      reconcile_outcome: null,
      reconciled_at: null,
    });
    expect(String(e.identity_epoch)).toBe("5");
    const ev = await m
      .selectFrom("iam_availability_evidence")
      .select(["evidence_id", "reason"])
      .where("organization_id", "=", org.id)
      .executeTakeFirstOrThrow();
    expect(ev.reason).toBe("contingency_login");
    expect(e.evidence_id).toBe(ev.evidence_id);

    // Um segundo login é OUTRO evento; o mesmo evento não entra duas vezes.
    await entrar(a.user.email);
    const todos = await m
      .selectFrom("iam_contingency_event")
      .select("contingency_event_id")
      .where("organization_id", "=", org.id)
      .execute();
    expect(todos).toHaveLength(2);
    await expect(
      m
        .insertInto("iam_contingency_event")
        .values({
          organization_id: org.id,
          contingency_event_id: a.eventId,
          local_user_id: a.user.id,
          identity_epoch: 5,
          occurred_at: new Date().toISOString(),
        })
        .execute(),
    ).rejects.toThrow(/iam_contingency_event_pkey|duplicate/);
  });

  it("login recusado (senha errada) NÃO gera evento", async () => {
    const conta = await contaGerida("errada");
    await semear("CONTINGENCY");
    const r = await app.inject({
      method: "POST",
      url: "/auth/login",
      remoteAddress: `10.78.0.${(++ipSeq % 250) + 1}`,
      headers: { "content-type": "application/json" },
      payload: JSON.stringify({ email: conta.user.email, senha: "senha errada 123" }),
    });
    expect(r.statusCode).toBe(401);
    const n = await m
      .selectFrom("iam_contingency_event")
      .select("contingency_event_id")
      .where("organization_id", "=", org.id)
      .execute();
    expect(n).toHaveLength(0);
  });

  it("em RECOVERING a sonda envia P06 em lote (id, época, evidência) e RECOVERING só sai depois do reconcile", async () => {
    const a = await loginDeContingencia("lote");
    const b = await loginDeContingencia("lote2");
    // Fora do ar: o lote é tentado e fica pendente; 6 sondas não tiram de RECOVERING.
    cmiam.foraDoAr = true;
    expect((await volta()).estado).toBe("RECOVERING");
    for (let i = 0; i < 5; i++) expect((await volta()).estado).toBe("RECOVERING");
    expect(await estadoNoBanco()).toBe("RECOVERING");
    expect((await evento(a.eventId)).reconciled_at).toBeNull();

    // O CMIaM volta: o lote sai uma vez, os dois itens são confirmados e o estado conclui.
    cmiam.foraDoAr = false;
    cmiam.pedidos.length = 0;
    const r = await volta();
    expect(cmiam.pedidos).toHaveLength(1);
    const pedido = cmiam.pedidos[0]!;
    expect(pedido.chave).toMatch(/^[A-Za-z0-9._:-]{16,128}$/);
    expect(pedido.itens.map((i) => i.item_ref).sort()).toEqual([a.eventId, b.eventId].sort());
    const itemA = pedido.itens.find((i) => i.item_ref === a.eventId)!;
    const eventoA = await evento(a.eventId);
    expect(itemA).toEqual({
      item_ref: a.eventId,
      contingency_event_id: a.eventId,
      kind: "login_success",
      local_user_id: a.user.id,
      evidence_id: eventoA.evidence_id,
      occurred_at: new Date(eventoA.occurred_at).toISOString(),
      identity_epoch: 3,
      outcome: "success",
    });
    expect(r.estado).toBe("NORMAL");
    expect(await estadoNoBanco()).toBe("NORMAL");
    for (const id of [a.eventId, b.eventId]) {
      const e = await evento(id);
      expect(e.reconcile_outcome).toBe("accepted");
      expect(e.reconciled_at).not.toBeNull();
    }
    // `accepted`: a sessão segue (a primeira renovação é que exige prova nova).
    expect(await sessoesAbertas(a.eventId)).toBe(1);
  });

  it("identity_epoch menor que a vigente: revoke_session derruba a sessão limitada (também a renovada), audita e alerta", async () => {
    const a = await loginDeContingencia("epoca", 3);
    const outra = await loginDeContingencia("segue", 3);
    // Renovação ainda com o verificador aberto: a linha nova herda o `contingency_event_id`.
    const r1 = await renovar(a.refreshToken);
    expect(r1.statusCode).toBe(200);
    const refreshAtual = (r1.json() as { refreshToken: string }).refreshToken;

    await m
      .updateTable("iam_account_link")
      .set({ last_known_epoch: 4 })
      .where("local_user_id", "=", a.user.id)
      .execute();
    cmiam.vigente.set(a.user.id, 4);
    await volta(); // CONTINGENCY → RECOVERING, P06 no mesmo ciclo

    expect((await evento(a.eventId)).reconcile_outcome).toBe("revoke_session");
    expect((await evento(outra.eventId)).reconcile_outcome).toBe("accepted");
    const vivas = await m
      .selectFrom("user_sessions")
      .select(["revoked_at", "revoked_reason"])
      .where("contingency_event_id", "=", a.eventId)
      .where("revoked_reason", "=", "reconciliacao-cmiam")
      .execute();
    expect(vivas).toHaveLength(1);
    const emAberto = await m
      .selectFrom("user_sessions")
      .select("id")
      .where("contingency_event_id", "=", a.eventId)
      .where("revoked_at", "is", null)
      .execute();
    expect(emAberto).toHaveLength(0);
    expect(refreshAtual.length).toBeGreaterThan(0);
    // A outra pessoa, sem conflito, segue.
    expect(await sessoesAbertas(outra.eventId)).toBe(1);

    const auditoria = await auditoriasDe(a.eventId);
    expect(auditoria).toHaveLength(1);
    expect(JSON.stringify(auditoria[0]!.changes)).toContain("revoke_session");
    const avisos = await m
      .selectFrom("notifications")
      .select(["title", "user_id", "source_id"])
      .where("organization_id", "=", org.id)
      .where("title", "=", "Sessão de contingência encerrada na reconciliação")
      .execute();
    expect(avisos).toHaveLength(1);
    expect(avisos[0]).toMatchObject({ user_id: admin.id, source_id: a.eventId });
  });

  it("item rejeitado: registro local mantido, conta como confirmado e alerta o sino", async () => {
    const a = await loginDeContingencia("rejeitado");
    cmiam.forcar.set(a.eventId, "rejected");
    await volta();
    const e = await evento(a.eventId);
    expect(e.reconcile_outcome).toBe("rejected");
    const avisos = await m
      .selectFrom("notifications")
      .select("title")
      .where("organization_id", "=", org.id)
      .where("title", "=", "O CMIaM rejeitou um item da reconciliação")
      .execute();
    expect(avisos).toHaveLength(1);
    // A sessão não cai por `rejected`.
    expect(await sessoesAbertas(a.eventId)).toBe(1);
  });

  it("retry mantém o item pendente e RECOVERING; a chave do próximo envio muda e a resposta nova conclui", async () => {
    const a = await loginDeContingencia("retry");
    cmiam.forcar.set(a.eventId, "retry");
    expect((await volta()).estado).toBe("RECOVERING");
    expect((await volta()).estado).toBe("RECOVERING");
    expect((await evento(a.eventId)).reconcile_outcome).toBeNull();
    expect(Number((await evento(a.eventId)).retry_count)).toBeGreaterThanOrEqual(2);
    const chaves = new Set(cmiam.pedidos.map((p) => p.chave));
    expect(chaves.size).toBe(cmiam.pedidos.length);

    cmiam.forcar.delete(a.eventId);
    for (let i = 0; i < 5; i++) await volta();
    expect((await evento(a.eventId)).reconcile_outcome).toBe("accepted");
    expect(await estadoNoBanco()).toBe("NORMAL");
  });

  it("reenvio do mesmo lote (resposta perdida na rede) repete chave e bytes e NÃO duplica efeito nem auditoria", async () => {
    const a = await loginDeContingencia("reenvio", 3);
    await m
      .updateTable("iam_account_link")
      .set({ last_known_epoch: 4 })
      .where("local_user_id", "=", a.user.id)
      .execute();
    cmiam.vigente.set(a.user.id, 4);

    cmiam.perderResposta = true;
    expect((await volta()).estado).toBe("RECOVERING");
    expect(cmiam.pedidos).toHaveLength(1);
    expect((await evento(a.eventId)).reconciled_at).toBeNull();

    cmiam.perderResposta = false;
    await volta();
    expect(cmiam.pedidos.length).toBeGreaterThanOrEqual(2);
    const [p1, p2] = cmiam.pedidos;
    expect(p2!.chave).toBe(p1!.chave);
    expect(p2!.corpo).toBe(p1!.corpo);
    expect(cmiam.guardadas.size).toBe(1);
    expect((await evento(a.eventId)).reconcile_outcome).toBe("revoke_session");

    // Confirmado: nenhum envio a mais, uma auditoria só, um alerta só.
    const enviados = cmiam.pedidos.length;
    for (let i = 0; i < 3; i++) await volta();
    expect(cmiam.pedidos).toHaveLength(enviados);
    expect(await auditoriasDe(a.eventId)).toHaveLength(1);
    const direto = await fonte.send(org.id, [{ itemRef: a.eventId }]);
    expect(direto.get(a.eventId)).toBe("revoke_session");
    expect(cmiam.pedidos).toHaveLength(enviados);
    const avisos = await m
      .selectFrom("notifications")
      .select("id")
      .where("organization_id", "=", org.id)
      .where("title", "=", "Sessão de contingência encerrada na reconciliação")
      .execute();
    expect(avisos).toHaveLength(1);
  });

  it("F4 C6: contingency_code_used vai a P06 SEMPRE com code_id; code_consumed só confirma; o reenvio não duplica o evento", async () => {
    const a = await loginDeContingencia("codigo", 3);
    const codeId = randomUUID();
    const eventId = randomUUID();
    await m
      .insertInto("iam_contingency_event")
      .values({
        organization_id: org.id,
        contingency_event_id: eventId,
        local_user_id: a.user.id,
        kind: "contingency_code_used",
        identity_epoch: 3,
        occurred_at: new Date().toISOString(),
        outcome: "success",
        code_id: codeId,
      })
      .execute();
    cmiam.forcar.set(eventId, "code_consumed");

    cmiam.perderResposta = true;
    expect((await volta()).estado).toBe("RECOVERING");
    const item = cmiam.pedidos[0]!.itens.find((i) => i.item_ref === eventId)!;
    expect(item).toMatchObject({
      item_ref: eventId,
      contingency_event_id: eventId,
      kind: "contingency_code_used",
      local_user_id: a.user.id,
      identity_epoch: 3,
      outcome: "success",
      code_id: codeId,
    });
    // O login_success da mesma sessão NÃO leva code_id.
    expect(cmiam.pedidos[0]!.itens.find((i) => i.item_ref === a.eventId)).not.toHaveProperty(
      "code_id",
    );

    // Reenvio (a resposta se perdeu): mesma chave e mesmos bytes; `code_consumed` só marca a confirmação.
    cmiam.perderResposta = false;
    await volta();
    const [p1, p2] = cmiam.pedidos;
    expect(p2!.chave).toBe(p1!.chave);
    expect(p2!.corpo).toBe(p1!.corpo);
    const e = await evento(eventId);
    expect(e.reconcile_outcome).toBe("code_consumed");
    expect(e.reconciled_at).not.toBeNull();
    expect(e.code_id).toBe(codeId);
    const enviados = cmiam.pedidos.length;
    const direto = await fonte.send(org.id, [{ itemRef: eventId }]);
    expect(direto.get(eventId)).toBe("code_consumed");
    expect(cmiam.pedidos).toHaveLength(enviados);
    const linhas = await m
      .selectFrom("iam_contingency_event")
      .select("contingency_event_id")
      .where("contingency_event_id", "=", eventId)
      .execute();
    expect(linhas).toHaveLength(1);
    expect(await auditoriasDe(eventId)).toHaveLength(1);
    // A auditoria leva o code_id (só id), nunca o código.
    expect(JSON.stringify((await auditoriasDe(eventId))[0]!.changes)).toContain(codeId);
  });

  it("lote de 201 eventos sai em dois pedidos (200 + 1)", async () => {
    const a = await loginDeContingencia("grande");
    const base = new Date();
    const linhas = Array.from({ length: 200 }, (_, i) => ({
      organization_id: org.id,
      contingency_event_id: randomUUID(),
      local_user_id: a.user.id,
      identity_epoch: 3,
      occurred_at: new Date(base.getTime() - 60_000 - i).toISOString(),
    }));
    await m.insertInto("iam_contingency_event").values(linhas).execute();
    await volta();
    expect(cmiam.pedidos.map((p) => p.itens.length).sort((x, y) => x - y)).toEqual([1, 200]);
    const pendentes = await m
      .selectFrom("iam_contingency_event")
      .select("contingency_event_id")
      .where("organization_id", "=", org.id)
      .where("reconciled_at", "is", null)
      .execute();
    expect(pendentes).toHaveLength(0);
  });

  it("SERVICE_REFUSED reconcilia em ciclo, sem esperar o fim da suspensão e sem mudar o estado (doc 02 §12)", async () => {
    const a = await loginDeContingencia("suspensa");
    await semear("SERVICE_REFUSED");
    cmiam.servico = "license_suspended";
    const r = await volta();
    expect(r.estado).toBe("SERVICE_REFUSED");
    expect(cmiam.pedidos).toHaveLength(1);
    expect((await evento(a.eventId)).reconcile_outcome).toBe("accepted");
    expect(await estadoNoBanco()).toBe("SERVICE_REFUSED");
  });

  it("pendência acima de 24 h alerta o sino UMA vez por evento; abaixo disso não alerta", async () => {
    const a = await loginDeContingencia("antigo");
    cmiam.foraDoAr = true;
    const velho = new Date(t - 25 * 3_600_000).toISOString();
    await m
      .updateTable("iam_contingency_event")
      .set({ occurred_at: velho })
      .where("contingency_event_id", "=", a.eventId)
      .execute();
    const novo = randomUUID();
    await m
      .insertInto("iam_contingency_event")
      .values({
        organization_id: org.id,
        contingency_event_id: novo,
        local_user_id: a.user.id,
        identity_epoch: 3,
        occurred_at: new Date(t - 23 * 3_600_000).toISOString(),
      })
      .execute();

    await volta();
    await volta();
    const avisos = async () =>
      m
        .selectFrom("notifications")
        .select(["title", "user_id"])
        .where("organization_id", "=", org.id)
        .where("title", "=", "Reconciliação com o CMIaM pendente há mais de 24 h")
        .execute();
    expect(await avisos()).toHaveLength(1);
    expect((await evento(a.eventId)).alerted_at).not.toBeNull();
    expect((await evento(novo)).alerted_at).toBeNull();

    // 2 h depois o segundo evento passa de 24 h: alerta só o novo, sem repetir o velho.
    avancar(2 * 3_600_000);
    await volta();
    expect(await avisos()).toHaveLength(2);
    avancar(10_000);
    await volta();
    expect(await avisos()).toHaveLength(2);
  });
});
