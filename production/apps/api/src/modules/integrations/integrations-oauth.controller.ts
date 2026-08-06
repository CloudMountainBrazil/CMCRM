import { Controller, Get, Inject, Query, Res } from "@nestjs/common";
import { ApiExcludeController } from "@nestjs/swagger";
import type { FastifyReply } from "fastify";
import { IntegrationsService } from "./integrations.service.js";

/**
 * Callback OAuth real (Google/Microsoft, ADR 0008/0009) — rota PÚBLICA: o provedor redireciona
 * o BROWSER diretamente para cá (navegação de topo, não um `fetch`), então não há como anexar
 * o Bearer token do CMCRM. `@ApiExcludeController()`: não é um endpoint de produto, não deve
 * aparecer no Swagger consumido por `packages/contracts` (mesmo padrão do webhook do WhatsApp).
 * Sempre responde com um REDIRECT 302 de volta para a tela de Integrações do frontend (nunca
 * JSON) — é uma navegação de página, não uma chamada de API.
 */
@ApiExcludeController()
@Controller("integrations")
export class IntegrationsOAuthController {
  constructor(@Inject(IntegrationsService) private readonly integrations: IntegrationsService) {}

  @Get("google/callback")
  async googleCallback(@Query("code") code: string | undefined, @Query("state") state: string | undefined, @Res() reply: FastifyReply) {
    const redirectUrl = await this.integrations.handleGoogleCallback(code, state);
    reply.status(302).redirect(redirectUrl);
  }

  @Get("microsoft/callback")
  async microsoftCallback(@Query("code") code: string | undefined, @Query("state") state: string | undefined, @Res() reply: FastifyReply) {
    const redirectUrl = await this.integrations.handleMicrosoftCallback(code, state);
    reply.status(302).redirect(redirectUrl);
  }
}
