import { Controller, Get, Inject, Query, Res } from "@nestjs/common";
import { ApiExcludeController } from "@nestjs/swagger";
import type { FastifyReply } from "fastify";
import { CalendarConnectionsService } from "./calendar-connections/calendar-connections.service.js";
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
  constructor(
    @Inject(IntegrationsService) private readonly integrations: IntegrationsService,
    @Inject(CalendarConnectionsService)
    private readonly calendarConnections: CalendarConnectionsService,
  ) {}

  /**
   * Fase 11.1 (doc 12): o MESMO `GOOGLE_OAUTH_REDIRECT_URI`/callback atende dois fluxos —
   * Google Workspace (`integration_connections`, e-mail+calendário) e Google Calendar standalone
   * (`integration_calendar_connections`) — para não exigir um segundo redirect URI cadastrado no
   * Google Cloud Console. `state` é opaco e de uso único em cada tabela; tenta a tabela nova
   * primeiro (retorna `null` se o `state` não pertencer a ela) antes de cair no fluxo existente.
   */
  @Get("google/callback")
  async googleCallback(
    @Query("code") code: string | undefined,
    @Query("state") state: string | undefined,
    @Res() reply: FastifyReply,
  ) {
    const calendarRedirect = await this.calendarConnections.tryHandleCallback(code, state);
    const redirectUrl =
      calendarRedirect ?? (await this.integrations.handleGoogleCallback(code, state));
    reply.status(302).redirect(redirectUrl);
  }

  @Get("microsoft/callback")
  async microsoftCallback(
    @Query("code") code: string | undefined,
    @Query("state") state: string | undefined,
    @Res() reply: FastifyReply,
  ) {
    const redirectUrl = await this.integrations.handleMicrosoftCallback(code, state);
    reply.status(302).redirect(redirectUrl);
  }
}
