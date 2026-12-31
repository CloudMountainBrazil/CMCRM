import { type CanActivate, type ExecutionContext } from "@nestjs/common";
import { Test } from "@nestjs/testing";
import { FastifyAdapter, type NestFastifyApplication } from "@nestjs/platform-fastify";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { DbModule } from "../../src/db/db.module.js";
import { JwtAuthGuard } from "../../src/modules/identity/infrastructure/jwt-auth.guard.js";
import { OrgAdminGuard } from "../../src/modules/permissions/org-admin.guard.js";
import { PasswordPolicyController } from "../../src/modules/password-policy/password-policy.controller.js";
import { RecuperacaoService } from "../../src/modules/auth/recuperacao.service.js";
import { PasswordPolicyService } from "../../src/modules/password-policy/password-policy.service.js";
import { PermissionProfilesController } from "../../src/modules/permissions/permission-profiles.controller.js";
import { PermissionProfilesService } from "../../src/modules/permissions/permission-profiles.service.js";
import { UsersListAdminGuard } from "../../src/modules/users-teams/users-list-admin.guard.js";
import { TeamsController } from "../../src/modules/users-teams/teams.controller.js";
import { UsersController } from "../../src/modules/users-teams/users.controller.js";
import { UsersTeamsService } from "../../src/modules/users-teams/users-teams.service.js";
import { TenantExportJobService } from "../../src/modules/privacy/tenant-export-job.service.js";
import { ManagedModeBlockGuard } from "../../src/modules/cmiam-integration/managed-mode-block.guard.js";
import type { IntegrationMode } from "../../src/modules/cmiam-integration/integration-mode.js";
import {
  closeTestDbConnections,
  createSyntheticOrg,
  deleteSyntheticOrg,
  getMigratorDb,
  type SyntheticOrg,
} from "../helpers/test-db.js";

/**
 * F3 do CMIaM, onda 1 — o guard de bloqueio em `managed` nas rotas locais que o CMIaM administra
 * (doc 03 §4). Prova de ROTA, não só do guard: sobe os três controllers reais com `Fastify` e faz
 * pedidos HTTP. `JwtAuthGuard` e `OrgAdminGuard` são trocados por um que só põe o tenant (a
 * autenticação tem teste próprio); os serviços são substituídos por um stub que responde 200 — então
 * "passou" significa que o pedido chegou ao handler, e "409" que o guard o barrou antes.
 *
 * Treze rotas bloqueadas; cinco liberadas (deactivate, reactivate, remove, master, PATCH /users/me).
 */
const BLOQUEADAS: [string, string][] = [
  ["POST", "/users/invite"],
  ["PATCH", "/users/u1/assignment"],
  ["POST", "/users/u1/role"],
  ["POST", "/users/u1/redefinir-senha"],
  ["POST", "/users/u1/enviar-convite"],
  ["POST", "/teams"],
  ["PATCH", "/teams/t1"],
  ["PATCH", "/teams/t1/active"],
  ["DELETE", "/teams/t1"],
  ["POST", "/permission-profiles"],
  ["PATCH", "/permission-profiles/p1"],
  ["DELETE", "/permission-profiles/p1"],
  ["PUT", "/password-policy"],
];
const LIBERADAS: [string, string][] = [
  ["POST", "/users/u1/deactivate"],
  // CRM-L14 (20b): a recusa por vínculo ao CMIaM é do serviço (teste próprio: crm-l14.spec.ts).
  ["POST", "/users/u1/reactivate"],
  ["POST", "/users/u1/remove"],
  ["POST", "/users/u1/master"],
  ["PATCH", "/users/me"],
];

describe("guard de bloqueio em managed: 13 rotas bloqueadas, 5 liberadas", () => {
  let app: NestFastifyApplication;
  let org: SyntheticOrg;

  beforeAll(async () => {
    org = await createSyntheticOrg("cmiam-managed-routes");

    /** Qualquer método do serviço responde um objeto vazio: o que importa é ter chegado nele. */
    // `then` fora: o Nest dá `await` no valor do provider, e um `then` falso penduraria a resolução.
    const stub = new Proxy(
      {},
      { get: (_alvo, prop) => (prop === "then" ? undefined : async () => ({ ok: true })) },
    );
    const poeTenant: CanActivate = {
      canActivate(context: ExecutionContext) {
        const request = context
          .switchToHttp()
          .getRequest<{ tenantContext?: unknown; authClaims?: unknown }>();
        request.tenantContext = { organizationId: org.id };
        // `@ViewerEmail()` lê o e-mail do token que `JwtAuthGuard` põe na request.
        request.authClaims = { email: "admin@cmiam-managed-routes.test", sub: "sub-de-teste" };
        return true;
      },
    };
    const passa: CanActivate = { canActivate: () => true };

    const moduleRef = await Test.createTestingModule({
      imports: [DbModule],
      controllers: [
        UsersController,
        TeamsController,
        PermissionProfilesController,
        PasswordPolicyController,
      ],
      providers: [
        { provide: UsersTeamsService, useValue: stub },
        { provide: PasswordPolicyService, useValue: stub },
        { provide: PermissionProfilesService, useValue: stub },
        { provide: RecuperacaoService, useValue: stub },
        { provide: TenantExportJobService, useValue: stub },
      ],
    })
      .overrideGuard(JwtAuthGuard)
      .useValue(poeTenant)
      .overrideGuard(OrgAdminGuard)
      .useValue(passa)
      .overrideGuard(UsersListAdminGuard)
      .useValue(passa)
      .compile();
    app = moduleRef.createNestApplication<NestFastifyApplication>(new FastifyAdapter());
    await app.init();
    await app.getHttpAdapter().getInstance().ready();
  });

  afterEach(async () => {
    await getMigratorDb()
      .deleteFrom("iam_integration")
      .where("organization_id", "=", org.id)
      .execute();
  });

  afterAll(async () => {
    await app.close();
    await deleteSyntheticOrg(org.id);
    await closeTestDbConnections();
  });

  async function definirModo(modo: IntegrationMode): Promise<void> {
    await getMigratorDb()
      .insertInto("iam_integration")
      .values({ organization_id: org.id, integration_mode: modo })
      .execute();
  }

  async function chamar(metodo: string, url: string) {
    const resposta = await app.inject({
      method: metodo as "POST",
      url,
      payload: metodo === "DELETE" ? undefined : {},
    });
    return resposta;
  }

  it("`local` (sem linha): as 17 rotas chegam ao handler — nada muda", async () => {
    for (const [metodo, url] of [...BLOQUEADAS, ...LIBERADAS]) {
      const r = await chamar(metodo, url);
      expect(r.statusCode, `${metodo} ${url}`).toBeLessThan(300);
    }
  });

  it.each(["preparing", "frozen"] as const)("`%s`: as 17 rotas seguem passando", async (modo) => {
    await definirModo(modo);
    for (const [metodo, url] of [...BLOQUEADAS, ...LIBERADAS]) {
      const r = await chamar(metodo, url);
      expect(r.statusCode, `${modo} ${metodo} ${url}`).toBeLessThan(300);
    }
  });

  it("`managed`: as 12 rotas recebem 409 MANAGED_BY_CMIAM e as 5 liberadas passam", async () => {
    await definirModo("managed");
    for (const [metodo, url] of BLOQUEADAS) {
      const r = await chamar(metodo, url);
      expect(r.statusCode, `${metodo} ${url}`).toBe(409);
      expect(r.json().code, `${metodo} ${url}`).toBe("MANAGED_BY_CMIAM");
    }
    for (const [metodo, url] of LIBERADAS) {
      const r = await chamar(metodo, url);
      expect(r.statusCode, `${metodo} ${url}`).toBeLessThan(300);
    }
  });

  it("`managed` numa organização não bloqueia outra organização", async () => {
    const outra = await createSyntheticOrg("cmiam-managed-routes-outra");
    try {
      await getMigratorDb()
        .insertInto("iam_integration")
        .values({ organization_id: outra.id, integration_mode: "managed" })
        .execute();
      const r = await chamar("POST", "/users/invite"); // contexto desta app = `org`, em local
      expect(r.statusCode).toBeLessThan(300);
    } finally {
      await deleteSyntheticOrg(outra.id);
    }
  });

  it("falha FECHADA: sem tenant 403, e erro ao ler o modo vira 503 (nunca libera)", async () => {
    const semTenant = new ManagedModeBlockGuard({} as never);
    const ctx = (req: object) =>
      ({ switchToHttp: () => ({ getRequest: () => req }) }) as unknown as ExecutionContext;
    await expect(semTenant.canActivate(ctx({}))).rejects.toMatchObject({ status: 403 });

    const bancoQuebrado = new ManagedModeBlockGuard({
      transaction: () => ({
        execute: async () => {
          throw new Error("banco fora");
        },
      }),
    } as never);
    await expect(
      bancoQuebrado.canActivate(ctx({ tenantContext: { organizationId: org.id } })),
    ).rejects.toMatchObject({ status: 503 });
  });
});
