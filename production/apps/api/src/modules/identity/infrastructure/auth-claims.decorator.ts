import { createParamDecorator, type ExecutionContext } from "@nestjs/common";
import type { FastifyRequest } from "fastify";
import type { CmcrmTokenClaims } from "../../auth/token-claims.js";

export const AuthClaims = createParamDecorator(
  (_data: unknown, ctx: ExecutionContext): CmcrmTokenClaims => {
    const request = ctx
      .switchToHttp()
      .getRequest<FastifyRequest & { authClaims?: CmcrmTokenClaims }>();
    if (!request.authClaims) {
      throw new Error(
        "authClaims ausente na request — JwtAuthGuard não rodou antes deste handler?",
      );
    }
    return request.authClaims;
  },
);
