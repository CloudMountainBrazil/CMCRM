import { CanActivate, ExecutionContext, Inject, Injectable } from "@nestjs/common";
import type { FastifyRequest } from "fastify";
import { OrgAdminGuard } from "../permissions/org-admin.guard.js";

/**
 * CMCRM-019 (QA E2E 08/11/2026): `GET /users` é um único path HTTP (fixo em `apps/web`) que
 * serve dois contratos — seletor de responsável (qualquer autenticado, projeção mínima) e
 * listagem administrativa completa (e-mail, perfil, status de desativação). Delega para o
 * `OrgAdminGuard` real só quando `includeInactive=true` (a mesma query usada pela tela de
 * Administração) em vez de duplicar a checagem de role.
 */
@Injectable()
export class UsersListAdminGuard implements CanActivate {
  constructor(@Inject(OrgAdminGuard) private readonly orgAdminGuard: OrgAdminGuard) {}

  canActivate(context: ExecutionContext): Promise<boolean> | boolean {
    const request = context.switchToHttp().getRequest<FastifyRequest>();
    const query = request.query as Record<string, unknown> | undefined;
    if (query?.includeInactive !== "true") {
      return true;
    }
    return this.orgAdminGuard.canActivate(context);
  }
}
