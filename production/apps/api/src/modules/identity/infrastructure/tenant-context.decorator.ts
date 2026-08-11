import { createParamDecorator, type ExecutionContext } from "@nestjs/common";
import type { FastifyRequest } from "fastify";
import type { TenantContext } from "db";

export const TenantCtx = createParamDecorator(
  (_data: unknown, ctx: ExecutionContext): TenantContext => {
    const request = ctx
      .switchToHttp()
      .getRequest<FastifyRequest & { tenantContext?: TenantContext }>();
    if (!request.tenantContext) {
      throw new Error(
        "tenantContext ausente na request — JwtAuthGuard não rodou antes deste handler?",
      );
    }
    return request.tenantContext;
  },
);
