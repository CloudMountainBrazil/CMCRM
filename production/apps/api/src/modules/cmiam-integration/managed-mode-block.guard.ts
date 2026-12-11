import {
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  HttpException,
  HttpStatus,
  Inject,
  Injectable,
} from "@nestjs/common";
import type { FastifyRequest } from "fastify";
import type { Kysely } from "kysely";
import type { Database, TenantContext } from "db";
import { KYSELY_DB } from "../../db/db.module.js";
import { readIntegrationMode } from "./integration-mode.js";

/**
 * F3 do CMIaM (19/11/2026) — bloqueia, em `integration_mode = 'managed'`, as rotas locais que o
 * CMIaM passa a administrar (CMIaM `docs/03-api-de-maquina.md` §4):
 *
 *  - `POST /users/invite`, `PATCH /users/:id/assignment`, `POST /users/:id/role`,
 *    `POST /users/:id/redefinir-senha`;
 *  - `POST /teams`, `PATCH /teams/:id`, `PATCH /teams/:id/active`, `DELETE /teams/:id`;
 *  - `POST /permission-profiles`, `PATCH /permission-profiles/:id`, `DELETE /permission-profiles/:id`.
 *
 * Ficam LIBERADAS, de propósito, e por isso sem este guard: `POST /users/:id/deactivate`, `POST /users/:id/reactivate` (CRM-L14: o serviço recusa só a conta com vínculo ao CMIaM) e
 * `POST /users/:id/remove` (desligamento local é sempre possível e entra na reconciliação),
 * `POST /users/:id/master` (D-6) e `PATCH /users/me`.
 *
 * Em `local`, `preparing` e `frozen` o guard NÃO faz nada: `preparing` ainda é "antes do bloqueio
 * local" e `frozen` devolve as telas locais.
 *
 * Roda DEPOIS de `JwtAuthGuard` (precisa de `request.tenantContext`) e depois de `OrgAdminGuard`,
 * para quem não é administrador receber o mesmo 403 de sempre. Sem tenant, ou sem conseguir ler o
 * modo, FALHA FECHADO (mesma disciplina do `OrgAdminGuard`).
 *
 * A resposta é 409, e não 403: o front trata 403 com `PASSWORD_CHANGE_REQUIRED` como "vá trocar a
 * senha", e esta recusa não é de permissão — a ação existe, mas é feita no CMIaM.
 */
@Injectable()
export class ManagedModeBlockGuard implements CanActivate {
  constructor(@Inject(KYSELY_DB) private readonly db: Kysely<Database>) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context
      .switchToHttp()
      .getRequest<FastifyRequest & { tenantContext?: TenantContext }>();
    const tenantContext = request.tenantContext;
    if (!tenantContext) throw new ForbiddenException("sessão sem tenant identificado");

    let mode: Awaited<ReturnType<typeof readIntegrationMode>>;
    try {
      mode = await readIntegrationMode(this.db, tenantContext.organizationId);
    } catch {
      throw new HttpException(
        {
          statusCode: HttpStatus.SERVICE_UNAVAILABLE,
          code: "INTEGRATION_STATE_UNAVAILABLE",
          message: "não foi possível verificar o modo da integração com o CMIaM",
        },
        HttpStatus.SERVICE_UNAVAILABLE,
      );
    }

    if (mode === "managed") {
      throw new HttpException(
        {
          statusCode: HttpStatus.CONFLICT,
          code: "MANAGED_BY_CMIAM",
          message:
            "Esta alteração é feita no CMIaM: usuários, equipes e perfis desta organização são administrados lá.",
        },
        HttpStatus.CONFLICT,
      );
    }
    return true;
  }
}
