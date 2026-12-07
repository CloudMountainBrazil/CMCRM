import { ConfigModule } from "@nestjs/config";
import { FastifyAdapter, type NestFastifyApplication } from "@nestjs/platform-fastify";
import { Test } from "@nestjs/testing";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { DbModule } from "../../src/db/db.module.js";
import { AuthModule } from "../../src/modules/auth/auth.module.js";
import { hashPassword } from "../../src/modules/auth/password-hash.js";
import {
  LOGIN_FAIL_MAX_POR_CONTA,
  LOGIN_FAIL_MAX_POR_IP,
  RateLimitCountersService,
  SCOPE_LOGIN_FAIL_CONTA,
  SCOPE_LOGIN_FAIL_IP,
  hashChave,
} from "../../src/modules/auth/rate-limit-counters.service.js";
import {
  closeTestDbConnections,
  createSyntheticOrg,
  createSyntheticUser,
  deleteSyntheticOrg,
  getAppDb,
  getMigratorDb,
  type SyntheticOrg,
  type SyntheticUser,
} from "../helpers/test-db.js";

/**
 * CRM-D (S-CRM-05, EXT-CRM-17; decisão do dono, 06/12/2026): 5 FALHAS por conta e 20 por IP em 15
 * min, 429 com `Retry-After`, sem bloqueio permanente, sem enumerar usuário, contador no banco
 * (compartilhado entre réplicas). Cada teste usa IP (X-Forwarded-For) e e-mail próprios, para
 * que um não consuma o contador do outro.
 */
const SENHA = "Senha-Do-Limitador-CRM-D#2026";

describe("CRM-D: limitador de FALHAS de login (conta e IP), atômico e compartilhado", () => {
  let org: SyntheticOrg;
  let usuario: SyntheticUser;
  const apps: NestFastifyApplication[] = [];
  let replicaA: NestFastifyApplication;
  let replicaB: NestFastifyApplication;
  const chavesUsadas: string[] = [];
  let seq = 0;

  async function subirReplica(): Promise<NestFastifyApplication> {
    const moduleRef = await Test.createTestingModule({
      imports: [ConfigModule.forRoot({ isGlobal: true }), DbModule, AuthModule],
    }).compile();
    const app = moduleRef.createNestApplication<NestFastifyApplication>(
      new FastifyAdapter({ trustProxy: true }),
    );
    await app.init();
    await app.getHttpAdapter().getInstance().ready();
    apps.push(app);
    return app;
  }

  const novoIp = () => `10.77.${Math.floor(++seq / 250)}.${(seq % 250) + 1}`;
  const novoEmail = (prefixo: string) => `${prefixo}-${++seq}@crm-d.test`;

  const entrar = (app: NestFastifyApplication, ip: string, email: string, senha: string) => {
    chavesUsadas.push(hashChave(email.trim().toLowerCase()), ip);
    return request(app.getHttpServer())
      .post("/auth/login")
      .set("X-Forwarded-For", ip)
      .send({ email, senha });
  };

  async function novaConta(prefixo: string): Promise<string> {
    const email = novoEmail(prefixo);
    const u = await createSyntheticUser(org, email, "member");
    await getMigratorDb()
      .updateTable("users")
      .set({ password_hash: await hashPassword(SENHA) })
      .where("id", "=", u.id)
      .execute();
    return email;
  }

  beforeAll(async () => {
    org = await createSyntheticOrg("crm-d-login");
    usuario = await createSyntheticUser(org, "base@crm-d.test", "member");
    await getMigratorDb()
      .updateTable("users")
      .set({ password_hash: await hashPassword(SENHA) })
      .where("id", "=", usuario.id)
      .execute();
    replicaA = await subirReplica();
    replicaB = await subirReplica();
  });

  afterAll(async () => {
    await getMigratorDb()
      .deleteFrom("rate_limit_counters")
      .where("key", "in", chavesUsadas.length ? chavesUsadas : ["-"])
      .execute();
    for (const app of apps) await app.close();
    await deleteSyntheticOrg(org.id);
    await closeTestDbConnections();
  });

  it("5 falhas na mesma conta: a 6ª é 429 com Retry-After, inclusive com a senha CERTA", async () => {
    const email = await novaConta("conta5");
    const ip = novoIp();
    for (let i = 0; i < LOGIN_FAIL_MAX_POR_CONTA; i += 1) {
      expect((await entrar(replicaA, ip, email, "errada")).status).toBe(401);
    }
    const certa = await entrar(replicaA, ip, email, SENHA);
    expect(certa.status).toBe(429);
    const espera = Number(certa.headers["retry-after"]);
    expect(espera).toBeGreaterThan(0);
    expect(espera).toBeLessThanOrEqual(15 * 60);
  });

  it("20 falhas de contas DIFERENTES no mesmo IP: a seguinte é 429 com Retry-After", async () => {
    const ip = novoIp();
    for (let i = 0; i < LOGIN_FAIL_MAX_POR_IP; i += 1) {
      expect((await entrar(replicaA, ip, novoEmail("ip20"), "errada")).status).toBe(401);
    }
    const proxima = await entrar(replicaA, ip, novoEmail("ip20"), "errada");
    expect(proxima.status).toBe(429);
    expect(Number(proxima.headers["retry-after"])).toBeGreaterThan(0);
    const linha = await getMigratorDb()
      .selectFrom("rate_limit_counters")
      .select("count")
      .where("scope", "=", SCOPE_LOGIN_FAIL_IP)
      .where("key", "=", ip)
      .executeTakeFirstOrThrow();
    expect(linha.count).toBe(LOGIN_FAIL_MAX_POR_IP);
  });

  it("e-mail inexistente recebe a MESMA resposta (401 e depois 429), sem enumerar usuário", async () => {
    const existente = await novaConta("enum");
    const fantasma = novoEmail("fantasma");
    const ipA = novoIp();
    const ipB = novoIp();
    const corpos: Record<string, unknown[]> = { existente: [], fantasma: [] };
    for (let i = 0; i <= LOGIN_FAIL_MAX_POR_CONTA; i += 1) {
      const a = await entrar(replicaA, ipA, existente, "errada");
      const b = await entrar(replicaA, ipB, fantasma, "errada");
      expect(a.status).toBe(b.status);
      corpos.existente!.push(a.status === 429 ? Object.keys(a.body) : a.body);
      corpos.fantasma!.push(b.status === 429 ? Object.keys(b.body) : b.body);
    }
    expect(corpos.fantasma).toEqual(corpos.existente);
    expect((await entrar(replicaA, ipB, fantasma, "errada")).status).toBe(429);
  });

  it("senha certa ZERA o contador da conta", async () => {
    const email = await novaConta("zera");
    const ip = novoIp();
    for (let i = 0; i < LOGIN_FAIL_MAX_POR_CONTA - 1; i += 1) {
      await entrar(replicaA, ip, email, "errada");
    }
    expect((await entrar(replicaA, ip, email, SENHA)).status).toBe(200);
    for (let i = 0; i < LOGIN_FAIL_MAX_POR_CONTA; i += 1) {
      expect((await entrar(replicaA, ip, email, "errada")).status).toBe(401);
    }
    expect((await entrar(replicaA, ip, email, "errada")).status).toBe(429);
  });

  it("duas réplicas dividem o contador: 3 falhas na A + 2 na B bloqueiam a conta nas duas", async () => {
    const email = await novaConta("replicas");
    const ip = novoIp();
    for (let i = 0; i < 3; i += 1) await entrar(replicaA, ip, email, "errada");
    for (let i = 0; i < 2; i += 1) await entrar(replicaB, ip, email, "errada");
    expect((await entrar(replicaA, ip, email, SENHA)).status).toBe(429);
    expect((await entrar(replicaB, ip, email, SENHA)).status).toBe(429);
  });

  it("o contador é atômico: 40 falhas simultâneas por duas instâncias não perdem nenhuma", async () => {
    const a = new RateLimitCountersService(getAppDb());
    const b = new RateLimitCountersService(getAppDb());
    const chave = hashChave(novoEmail("atomico"));
    chavesUsadas.push(chave);
    await Promise.all(
      Array.from({ length: 40 }, (_, i) =>
        (i % 2 ? a : b).hit(SCOPE_LOGIN_FAIL_CONTA, chave, 60_000),
      ),
    );
    const linha = await getMigratorDb()
      .selectFrom("rate_limit_counters")
      .select("count")
      .where("scope", "=", SCOPE_LOGIN_FAIL_CONTA)
      .where("key", "=", chave)
      .executeTakeFirstOrThrow();
    expect(linha.count).toBe(40);
  });

  it("sem bloqueio permanente: vencida a janela de 15 min, a senha certa entra de novo", async () => {
    const email = await novaConta("janela");
    const ip = novoIp();
    for (let i = 0; i < LOGIN_FAIL_MAX_POR_CONTA; i += 1)
      await entrar(replicaA, ip, email, "errada");
    expect((await entrar(replicaA, ip, email, SENHA)).status).toBe(429);
    await getMigratorDb()
      .updateTable("rate_limit_counters")
      .set({ window_start: new Date(Date.now() - 16 * 60_000).toISOString() })
      .where("scope", "=", SCOPE_LOGIN_FAIL_CONTA)
      .where("key", "=", hashChave(email))
      .execute();
    expect((await entrar(replicaA, ip, email, SENHA)).status).toBe(200);
  });

  it("EXT-CRM-17: o ledger recebe no máximo 5 linhas login_failed por conta na janela", async () => {
    const email = await novaConta("ledger");
    const ip = novoIp();
    for (let i = 0; i < 12; i += 1) await entrar(replicaA, ip, email, "errada");
    const conta = await getMigratorDb()
      .selectFrom("users")
      .select("id")
      .where("email", "=", email)
      .executeTakeFirstOrThrow();
    const linhas = await getMigratorDb()
      .selectFrom("audit_log")
      .select("id")
      .where("organization_id", "=", org.id)
      .where("action", "=", "auth.local.login_failed")
      .where("entity_id", "=", conta.id)
      .execute();
    expect(linhas).toHaveLength(LOGIN_FAIL_MAX_POR_CONTA);
  });
});
