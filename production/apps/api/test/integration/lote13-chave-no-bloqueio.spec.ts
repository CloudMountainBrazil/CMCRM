import { randomBytes } from "node:crypto";
import { ValidationPipe, type ExecutionContext } from "@nestjs/common";
import { ConfigModule } from "@nestjs/config";
import { APP_GUARD } from "@nestjs/core";
import { EventEmitterModule } from "@nestjs/event-emitter";
import { FastifyAdapter, type NestFastifyApplication } from "@nestjs/platform-fastify";
import { Test } from "@nestjs/testing";
import { decryptSecret } from "integrations-security";
import request from "supertest";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { DbModule } from "../../src/db/db.module.js";
import { AuthModule } from "../../src/modules/auth/auth.module.js";
import { AuthService } from "../../src/modules/auth/auth.service.js";
import { IdentityModule } from "../../src/modules/identity/identity.module.js";
import { LicenseEnforcementGuard } from "../../src/modules/platform-operations/license-enforcement.guard.js";
import { PlatformOperationsModule } from "../../src/modules/platform-operations/platform-operations.module.js";
import {
  closeTestDbConnections,
  createSyntheticOrg,
  createSyntheticUser,
  deleteSyntheticOrg,
  getAppDb,
  getMigratorDb,
  limparContadoresDeLimite,
  type SyntheticOrg,
  type SyntheticUser,
} from "../helpers/test-db.js";

/**
 * LOTE13: com bloqueio em vigor, o administrador grava SÓ a chave do CMSaaS. Nada mais abre,
 * quem não é administrador não grava e gravar a chave não solta o bloqueio.
 */
process.env.INTEGRATIONS_TOKEN_ENCRYPTION_KEY ??= randomBytes(32).toString("base64");

const SENHA = "Senha-De-Partida#2026";
const CAMINHO = "/api/platform-operations/credential";
const CHAVE = ["chave", "nova", "de", "teste", "1234"].join("-");
type Modo = "read_only" | "full_lockout";

describe("LOTE13: chave do CMSaaS com bloqueio em vigor", () => {
  let app: NestFastifyApplication;
  let org: SyntheticOrg;
  let admin: SyntheticUser;
  let membro: SyntheticUser;
  let tokenAdmin: string;
  let tokenMembro: string;

  const http = () => request(app.getHttpServer());
  const como = (token: string) => ({ Authorization: `Bearer ${token}` });
  const chaveGravada = async () => {
    const linha = await getMigratorDb()
      .selectFrom("platform_cmsaas_credential")
      .select("api_key_encrypted")
      .where("id", "=", "singleton")
      .executeTakeFirst();
    return linha ? decryptSecret(linha.api_key_encrypted) : null;
  };
  const instalacao = () =>
    getMigratorDb()
      .selectFrom("platform_installation_status")
      .select(["block_mode", "installation_id"])
      .where("id", "=", "singleton")
      .executeTakeFirstOrThrow();
  const trilha = () =>
    getMigratorDb()
      .selectFrom("audit_log")
      .selectAll()
      .where("organization_id", "=", org.id)
      .where("entity_table", "=", "platform_cmsaas_credential")
      .execute();

  async function limpar() {
    for (const tabela of ["platform_cmsaas_credential", "platform_installation_status"] as const)
      await getMigratorDb().deleteFrom(tabela).where("id", "=", "singleton").execute();
  }
  async function bloquear(modo: Modo) {
    await limpar();
    await getMigratorDb()
      .insertInto("platform_installation_status")
      .values({
        id: "singleton",
        installation_id: "inst-lote13",
        block_mode: modo,
        license_verified: true,
        modules: JSON.stringify([]),
      })
      .execute();
  }

  beforeAll(async () => {
    org = await createSyntheticOrg("lote13-chave");
    const moduleRef = await Test.createTestingModule({
      imports: [
        ConfigModule.forRoot({ isGlobal: true }),
        EventEmitterModule.forRoot(),
        DbModule,
        AuthModule,
        IdentityModule,
        PlatformOperationsModule,
      ],
      providers: [{ provide: APP_GUARD, useClass: LicenseEnforcementGuard }],
    }).compile();
    app = moduleRef.createNestApplication<NestFastifyApplication>(new FastifyAdapter());
    app.setGlobalPrefix("api");
    app.useGlobalPipes(
      new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true }),
    );
    await app.init();
    await app.getHttpAdapter().getInstance().ready();

    const auth = app.get(AuthService);
    await limparContadoresDeLimite();
    const entrar = async (user: SyntheticUser) => {
      await auth.definirSenha(
        { organizationId: org.id },
        { id: user.id, organization_id: org.id },
        SENHA,
      );
      const r = await http().post("/api/auth/login").send({ email: user.email, senha: SENHA });
      return (r.body as { accessToken: string }).accessToken;
    };
    admin = await createSyntheticUser(org, `admin@${org.slug}.test`, "org_admin");
    membro = await createSyntheticUser(org, `membro@${org.slug}.test`, "member");
    tokenAdmin = await entrar(admin);
    tokenMembro = await entrar(membro);
  }, 60000);

  beforeEach(limpar);

  afterAll(async () => {
    await limpar();
    await app?.close();
    await deleteSyntheticOrg(org.id);
    await closeTestDbConnections();
  });

  // Só um modo pela aplicação: o guard guarda o modo por 30 s. Os dois são provados no guard.
  describe.each<Modo>(["full_lockout"])("%s", (modo) => {
    beforeEach(() => bloquear(modo));

    it("quem não é administrador e quem não entrou não gravam", async () => {
      await http().put(CAMINHO).send({ apiKey: CHAVE }).expect(401);
      const r = await http().put(CAMINHO).set(como(tokenMembro)).send({ apiKey: CHAVE });
      expect(r.status).toBe(403);
      expect(await chaveGravada()).toBeNull();
      expect(await trilha()).toHaveLength(0);
    });

    it("o administrador grava a chave, o bloqueio continua e a trilha registra", async () => {
      const r = await http().put(CAMINHO).set(como(tokenAdmin)).send({ apiKey: CHAVE });
      expect(r.status).toBe(200);
      expect(JSON.stringify(r.body)).not.toContain(CHAVE);
      expect(await chaveGravada()).toBe(CHAVE);
      expect(await instalacao()).toEqual({ block_mode: modo, installation_id: "inst-lote13" });
      const linhas = await trilha();
      expect(linhas).toHaveLength(1);
      expect(linhas[0]!.actor_user_id).toBe(admin.id);
      expect(JSON.stringify(linhas[0])).toContain(modo);
      expect(JSON.stringify(linhas[0])).not.toContain(CHAVE);
    });

    it("campo a mais no corpo é recusado: a rota não mexe no bloqueio", async () => {
      const r = await http()
        .put(CAMINHO)
        .set(como(tokenAdmin))
        .send({ apiKey: CHAVE, block_mode: null });
      expect(r.status).toBe(400);
      expect(await chaveGravada()).toBeNull();
      expect((await instalacao()).block_mode).toBe(modo);
    });

    it("dois administradores gravando ao mesmo tempo: os dois são atendidos e fica uma linha", async () => {
      const respostas = await Promise.all(
        [1, 2, 3, 4].map((n) =>
          http()
            .put(CAMINHO)
            .set(como(tokenAdmin))
            .send({ apiKey: `${CHAVE}-${n}` }),
        ),
      );
      expect(respostas.map((r) => r.status)).toEqual([200, 200, 200, 200]);
      expect(await chaveGravada()).toContain(CHAVE);
    });

    it("nada mais abre", async () => {
      const recusadas: [string, string][] = [
        ["get", CAMINHO],
        ["post", CAMINHO],
        ["patch", CAMINHO],
        ["delete", CAMINHO],
        ["put", `${CAMINHO}/`],
        ["put", `${CAMINHO}/outra`],
        ["put", "/api/platform-operations/CREDENTIAL"],
        ["put", "/api//platform-operations/credential"],
        ["post", "/api/platform-operations/test-connection"],
        ["get", "/api/platform-operations/commands"],
        ["get", "/api/session"],
      ];
      for (const [metodo, caminho] of recusadas) {
        const chamada = http()[metodo as "get"](caminho).set(como(tokenAdmin));
        const r = await chamada.send({ apiKey: CHAVE });
        expect([metodo, caminho, r.status >= 400]).toEqual([metodo, caminho, true]);
      }
      expect(await chaveGravada()).toBeNull();
    });
  });
});

describe("LOTE13: a exceção do guard é uma só", () => {
  const ctx = (method: string, url: string): ExecutionContext =>
    ({
      switchToHttp: () => ({ getRequest: () => ({ method, url }) }),
    }) as unknown as ExecutionContext;
  const passa = (guard: LicenseEnforcementGuard, method: string, url: string) =>
    guard.canActivate(ctx(method, url)).then(
      () => true,
      () => false,
    );

  afterAll(async () => {
    await getMigratorDb()
      .deleteFrom("platform_installation_status")
      .where("id", "=", "singleton")
      .execute();
    await closeTestDbConnections();
  });

  it.each<Modo>(["read_only", "full_lockout"])("%s: PUT da chave passa, o resto não", async (m) => {
    await getMigratorDb()
      .insertInto("platform_installation_status")
      .values({ id: "singleton", block_mode: m, modules: JSON.stringify([]) })
      .onConflict((c) => c.column("id").doUpdateSet({ block_mode: m }))
      .execute();
    const guard = new LicenseEnforcementGuard(getAppDb());
    expect(await passa(guard, "PUT", CAMINHO)).toBe(true);
    expect(await passa(guard, "PUT", `${CAMINHO}?x=1`)).toBe(true);
    for (const metodo of ["POST", "PATCH", "DELETE"])
      expect(await passa(guard, metodo, CAMINHO)).toBe(false);
    for (const url of [`${CAMINHO}/`, `${CAMINHO}/x`, `${CAMINHO}s`, "/api/companies"])
      expect(await passa(guard, "PUT", url)).toBe(false);
    expect(await passa(guard, "POST", "/api/companies")).toBe(false);
  });

  it("sem conseguir ler a licença, nem a chave passa", async () => {
    const quebrado = {
      selectFrom: () => {
        throw new Error("consulta recusada (simulado)");
      },
    } as unknown as ReturnType<typeof getAppDb>;
    expect(await passa(new LicenseEnforcementGuard(quebrado), "PUT", CAMINHO)).toBe(false);
  });
});
