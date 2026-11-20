import { randomUUID } from "node:crypto";
import { ConfigModule } from "@nestjs/config";
import { FastifyAdapter, type NestFastifyApplication } from "@nestjs/platform-fastify";
import { Test } from "@nestjs/testing";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { AllExceptionsFilter } from "../../src/common/filters/all-exceptions.filter.js";
import { DbModule } from "../../src/db/db.module.js";
import { AuthModule } from "../../src/modules/auth/auth.module.js";
import { SessionTokenService } from "../../src/modules/auth/session-token.service.js";
import { PermissionsModule } from "../../src/modules/permissions/permissions.module.js";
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
 * F4 do CMIaM, SEC-2 achado 1 (alto) — a sessão nascida de liberação temporária (`cmiam_grant`,
 * doc 02 §9) é reduzida: não gerencia usuários, equipes nem perfis, não designa e-mail mestre e não
 * emite liberação. Um administrador-alvo de `mfa_waiver` entra com `org_admin` e, sem este corte,
 * teria a hora toda como administrador pleno. A sessão de contingência (`cmiam_contingency`, F3)
 * e a sessão comum NÃO são tocadas: o guard só olha `auth_method = 'cmiam_grant'`.
 */
const migrator = getMigratorDb();
const ALVO = randomUUID();

const ROTAS: [string, string][] = [
  ["POST", "/api/users/invite"],
  ["PATCH", `/api/users/${ALVO}/assignment`],
  ["POST", `/api/users/${ALVO}/role`],
  ["POST", `/api/users/${ALVO}/master`],
  ["POST", `/api/users/${ALVO}/deactivate`],
  ["POST", `/api/users/${ALVO}/reactivate`],
  ["POST", `/api/users/${ALVO}/remove`],
  ["POST", `/api/users/${ALVO}/redefinir-senha`],
  ["POST", "/api/teams"],
  ["PATCH", `/api/teams/${ALVO}`],
  ["PATCH", `/api/teams/${ALVO}/active`],
  ["DELETE", `/api/teams/${ALVO}`],
  ["POST", "/api/permission-profiles"],
  ["PATCH", `/api/permission-profiles/${ALVO}`],
  ["DELETE", `/api/permission-profiles/${ALVO}`],
];

describe("SEC-2 achado 1: sessão cmiam_grant é reduzida", () => {
  let app: NestFastifyApplication;
  let org: SyntheticOrg;
  let admin: SyntheticUser;
  const token: Record<string, string> = {};

  async function sessao(authMethod: string | null): Promise<string> {
    const s = await migrator
      .insertInto("user_sessions")
      .values({
        organization_id: org.id,
        user_id: admin.id,
        refresh_token_hash: randomUUID(),
        expires_at: new Date(Date.now() + 3_600_000).toISOString(),
        auth_method: authMethod,
      })
      .returning("id")
      .executeTakeFirstOrThrow();
    return app.get(SessionTokenService).emitir({
      userId: admin.id,
      organizationId: org.id,
      email: admin.email,
      papeisDeInstalacao: [],
      sessionId: s.id,
    });
  }

  const chamar = (metodo: string, url: string, t: string) =>
    app.inject({
      method: metodo as "POST",
      url,
      headers:
        metodo === "DELETE"
          ? { authorization: `Bearer ${t}` }
          : { authorization: `Bearer ${t}`, "content-type": "application/json" },
      payload: metodo === "DELETE" ? undefined : "{}",
    });

  beforeAll(async () => {
    org = await createSyntheticOrg("sec2-grant");
    admin = await createSyntheticUser(
      org,
      `adm-${randomUUID().slice(0, 6)}@sec2.test`,
      "org_admin",
    );
    const moduleRef = await Test.createTestingModule({
      imports: [
        ConfigModule.forRoot({ isGlobal: true }),
        DbModule,
        AuthModule,
        UsersTeamsModule,
        PermissionsModule,
      ],
    }).compile();
    app = moduleRef.createNestApplication<NestFastifyApplication>(new FastifyAdapter());
    app.setGlobalPrefix("api");
    const logger = { setContext: () => undefined, error: () => undefined, warn: () => undefined };
    app.useGlobalFilters(new AllExceptionsFilter(logger as never));
    await app.init();
    await app.getHttpAdapter().getInstance().ready();
    token["grant"] = await sessao("cmiam_grant");
    token["contingency"] = await sessao("cmiam_contingency");
    token["comum"] = await sessao(null);
  });

  afterAll(async () => {
    await app.close();
    await deleteSyntheticOrg(org.id);
    await closeTestDbConnections();
  });

  it.each(ROTAS)("%s %s → 403 GRANT_SESSION_RESTRICTED com sessão cmiam_grant", async (m, url) => {
    const r = await chamar(m, url, token["grant"]!);
    expect(r.statusCode).toBe(403);
    expect(JSON.stringify(r.json())).toMatch(/GRANT_SESSION_RESTRICTED/);
  });

  it.each(ROTAS)(
    "%s %s → a sessão de contingência (cmiam_contingency) e a comum seguem como antes",
    async (m, url) => {
      for (const quem of ["contingency", "comum"]) {
        const r = await chamar(m, url, token[quem]!);
        expect(JSON.stringify(r.json())).not.toMatch(/GRANT_SESSION_RESTRICTED/);
        expect(r.statusCode).not.toBe(401);
      }
    },
  );
});
