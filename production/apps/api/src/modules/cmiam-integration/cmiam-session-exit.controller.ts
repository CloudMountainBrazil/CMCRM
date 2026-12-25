import {
  Controller,
  HttpCode,
  Inject,
  Post,
  Req,
  Res,
  UseGuards,
  type OnModuleInit,
} from "@nestjs/common";
import { ApiBearerAuth, ApiExcludeEndpoint, ApiOperation, ApiTags } from "@nestjs/swagger";
import type { FastifyReply, FastifyRequest } from "fastify";
import type { TenantContext } from "db";
import { AuthService } from "../auth/auth.service.js";
import { SessaoPendenteGuard } from "../auth/sessao-pendente.guard.js";
import { TenantCtx } from "../identity/infrastructure/tenant-context.decorator.js";
import { CmiamBackchannelService } from "./cmiam-backchannel.service.js";
import { CmiamLogoutOutboxService } from "./cmiam-logout-outbox.service.js";

/**
 * F3 do CMIaM, M3-2 — a SAÍDA GLOBAL do login único (CMIaM `docs/01-protocolo-oidc.md` §8, D-3).
 * `start` e `callback` (a entrada) são de outro controller sob o mesmo prefixo `auth/cmiam`.
 *
 * `logout` (Bearer da sessão local → 204): a ordem é o contrato. 1) a sessão local é revogada e o
 * cache de revogação do guard invalidado, 2) só então o `sid` central entra na fila
 * (`iam_logout_outbox`), 3) uma volta de envio é disparada SEM esperar. A resposta nunca depende
 * do CMIaM: com ele fora do ar o usuário já saiu e o aviso fica na fila por até 24 h. As demais
 * sessões locais do mesmo `sid` (D-3: o mesmo login e navegador) caem no mesmo ato.
 *
 * `backchannel-logout` (formulário `logout_token`, sem Bearer — a autenticação é a assinatura do
 * token, verificada pelo SDK): ver `CmiamBackchannelService`. Responde por `@Res` para que o
 * `AllExceptionsFilter` não reescreva o corpo do protocolo.
 *
 * Guard do `logout`: `SessaoPendenteGuard`, não `JwtAuthGuard` — sair precisa funcionar também com
 * a troca de senha pendente. É o mesmo guard de `POST /auth/change-password`: assinatura, `org_id`,
 * `users.status` e sessão revogada.
 */
@ApiTags("auth")
@Controller("auth/cmiam")
export class CmiamSessionExitController implements OnModuleInit {
  constructor(
    @Inject(AuthService) private readonly auth: AuthService,
    @Inject(CmiamLogoutOutboxService) private readonly outbox: CmiamLogoutOutboxService,
    @Inject(CmiamBackchannelService) private readonly backchannel: CmiamBackchannelService,
  ) {}

  /** `POST /auth/logout` (token de renovação) usa o mesmo encerramento central desta rota. */
  onModuleInit(): void {
    this.auth.registrarSaidaCentral((organizationId, cmiamSid) =>
      this.encerrarCentral(organizationId, cmiamSid),
    );
  }

  private async encerrarCentral(organizationId: string, cmiamSid: string): Promise<void> {
    await this.auth.revogarPorCmiamSid(organizationId, cmiamSid);
    await this.outbox.enqueue(organizationId, cmiamSid);
    this.outbox.kick(organizationId);
  }

  @Post("logout")
  @HttpCode(204)
  @UseGuards(SessaoPendenteGuard)
  @ApiBearerAuth()
  @ApiOperation({
    summary:
      "Sai do login único: encerra a sessão local ANTES de qualquer rede e enfileira o aviso ao CMIaM (repetido por até 24 h). 204 mesmo com o CMIaM fora do ar.",
  })
  async logout(
    @TenantCtx() tenantContext: TenantContext,
    @Req() request: FastifyRequest & { authClaims?: { sub?: string; sid?: string } },
  ): Promise<void> {
    const sid = request.authClaims?.sid;
    if (!sid) return;
    const encerrada = await this.auth.encerrarSessaoLocal(sid);
    if (!encerrada?.cmiamSid) return; // sessão do login local: nada a avisar ao CMIaM
    await this.encerrarCentral(tenantContext.organizationId, encerrada.cmiamSid);
  }

  @Post("backchannel-logout")
  @ApiExcludeEndpoint()
  async backchannelLogout(
    @Req() request: FastifyRequest,
    @Res() reply: FastifyReply,
  ): Promise<void> {
    const result = await this.backchannel.handle({
      contentType: request.headers["content-type"],
      body: formBytes(request),
    });
    void reply
      .status(result.status)
      .header("Cache-Control", "no-store")
      .type("application/json")
      .send(result.body);
  }
}

/**
 * Os bytes do formulário para o SDK. Com `rawBody: true` (o `main.ts`) são os crus; sem ele, o
 * Nest já entregou o corpo parseado e o formulário é reconstruído — repetição de campo vira
 * repetição de par, que o `parseLogoutForm` do SDK recusa (exatamente um `logout_token`).
 */
function formBytes(request: FastifyRequest): string | Uint8Array {
  const raw = (request as FastifyRequest & { rawBody?: Buffer | string }).rawBody;
  if (raw !== undefined) return raw;
  const pairs = new URLSearchParams();
  const body = request.body;
  if (body && typeof body === "object") {
    for (const [name, value] of Object.entries(body as Record<string, unknown>)) {
      for (const v of Array.isArray(value) ? value : [value]) pairs.append(name, String(v));
    }
  }
  return pairs.toString();
}
