import { Body, Controller, Get, HttpCode, Inject, Post, Query, Req, Res } from "@nestjs/common";
import { ApiOperation, ApiTags } from "@nestjs/swagger";
import type { FastifyReply, FastifyRequest } from "fastify";
import {
  CmiamLoginError,
  CmiamLoginService,
  cookieDaTransacaoApagado,
} from "./cmiam-login.service.js";

/**
 * F3 do CMIaM, M3-1 — `GET /auth/cmiam/start` e `POST /auth/cmiam/callback` (doc 01 §3.2).
 *
 * Públicas: não há sessão para exigir antes de criá-la. O limite por IP é o `GlobalRateLimitGuard`
 * (prefixo `/api/auth/cmiam`, `CMIAM_AUTH_RATE_LIMIT_PER_MINUTE`, por processo) MAIS, no `start`, o
 * limite no Postgres (`CMIAM_START_IP_MAX` por minuto, com auditoria amostrada das recusas); a
 * isenção de licença já está em `ALWAYS_ALLOWED`. `logout` e `backchannel-logout` são de outro controller (M3-2).
 *
 * As respostas de erro seguem o contrato do front, `{ error: "<código>" }`, sem passar pelo
 * `AllExceptionsFilter`; `Cache-Control: no-store` em todas (a de `start` leva Set-Cookie, a de
 * `callback` leva o corpo de sessão).
 */
@ApiTags("auth")
@Controller("auth/cmiam")
export class CmiamLoginController {
  constructor(@Inject(CmiamLoginService) private readonly login: CmiamLoginService) {}

  @Get("start")
  @ApiOperation({
    summary:
      "Inicia o login pelo CMIaM. 404 fora de integration_mode='managed'; senão {mode:'redirect',url}, {mode:'contingency'} ou {mode:'unavailable'}.",
  })
  async start(
    @Query("return_to") returnTo: unknown,
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
  ) {
    reply.header("Cache-Control", "no-store");
    try {
      const { corpo, cookie } = await this.login.iniciar(
        returnTo,
        request.ip,
        request.headers.cookie,
      );
      if (cookie) reply.header("Set-Cookie", cookie);
      return corpo;
    } catch (erro) {
      return responderErro(reply, erro);
    }
  }

  @Get("modo")
  @ApiOperation({
    summary:
      "Estado da entrada única SEM criar transação nem cookie: {mode:'available'|'contingency'|'unavailable'}; 404 fora de managed. A tela de login consulta aqui; o /start é do clique.",
  })
  async modo(@Res({ passthrough: true }) reply: FastifyReply) {
    reply.header("Cache-Control", "no-store");
    try {
      const mode = await this.login.modo();
      const emergencia = await this.login.janelaDeEmergenciaAberta();
      const origem = mode === "available" ? await this.login.origemDaEntrada() : undefined;
      const semAdmin = await this.login.aguardandoPrimeiroAdmin();
      return {
        mode,
        ...(origem && { origem }),
        ...(emergencia && { emergencia }),
        ...(semAdmin && { aguardandoPrimeiroAdmin: true }),
      };
    } catch (erro) {
      return responderErro(reply, erro);
    }
  }

  @Post("callback")
  @HttpCode(200)
  @ApiOperation({
    summary:
      "Troca code/state/iss pela sessão local. Sucesso devolve o MESMO corpo do login local; erro devolve {error}.",
  })
  async callback(
    @Body() corpo: Record<string, unknown> | undefined,
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
  ) {
    reply.header("Cache-Control", "no-store");
    try {
      const sessao = await this.login.concluir(
        corpo ?? {},
        request.headers.cookie,
        metadados(request),
      );
      reply.header("Set-Cookie", cookieDaTransacaoApagado());
      return sessao;
    } catch (erro) {
      return responderErro(reply, erro, true);
    }
  }
}

/**
 * Recusa conhecida vira `{error}` com o status do contrato. Qualquer outra exceção sobe (500 pelo
 * filtro global): nunca vira sessão. Depois de consumir a transação o cookie some em toda recusa que
 * a tenha gasto — apagar um cookie que não existe é inofensivo, e deixar um órfão não ajuda ninguém.
 */
function responderErro(reply: FastifyReply, erro: unknown, apagarCookie = false) {
  if (!(erro instanceof CmiamLoginError)) throw erro;
  if (apagarCookie) reply.header("Set-Cookie", cookieDaTransacaoApagado());
  if (erro.retryAfterSeconds !== undefined)
    reply.header("Retry-After", String(erro.retryAfterSeconds));
  reply.status(erro.status);
  return { error: erro.code };
}

/** Igual a `AuthController`: IP e user-agent ficam na linha da sessão e em nenhuma decisão. */
function metadados(request: FastifyRequest) {
  const agente = request.headers["user-agent"];
  return {
    ip: request.ip,
    userAgent: (Array.isArray(agente) ? agente[0] : agente)?.slice(0, 400) ?? null,
  };
}
