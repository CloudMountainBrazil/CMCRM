import { Body, Controller, Get, HttpCode, Inject, Post, Req, UseGuards } from "@nestjs/common";
import { ApiBearerAuth, ApiOperation, ApiTags } from "@nestjs/swagger";
import type { FastifyRequest } from "fastify";
import type { TenantContext } from "db";
import { TenantCtx } from "../identity/infrastructure/tenant-context.decorator.js";
import { PasswordPolicyService } from "../password-policy/password-policy.service.js";
import { AuthService } from "./auth.service.js";
import { LoginRateLimitGuard } from "./login-rate-limit.guard.js";
import { RefreshRateLimitGuard } from "./refresh-rate-limit.guard.js";
import { SessaoPendenteGuard } from "./sessao-pendente.guard.js";
import {
  ChangePasswordDto,
  LoginDto,
  RecuperarSenhaDto,
  RedefinirPorLinkDto,
  RefreshDto,
} from "./dto/auth.dto.js";
import { RecuperacaoService } from "./recuperacao.service.js";

/**
 * F4 do doc 17 (01/09/2026) — a porta de entrada do CMCRM, agora dentro do CMCRM.
 *
 * Substitui o redirecionamento para a tela hospedada do Keycloak. As três primeiras rotas são
 * públicas por natureza (não há sessão para exigir antes de criá-la); as duas últimas rodam sob
 * `SessaoPendenteGuard`, que é o `JwtAuthGuard` sem o gate de troca de senha — sem elas, quem cai
 * na troca obrigatória ficaria trancado do lado de fora com um formulário que não sabe o que
 * pedir nem consegue submeter.
 *
 * O que NENHUMA resposta daqui devolve, em nenhum ramo: hash de senha (atual ou do histórico) e o
 * motivo real de uma recusa de credencial. "E-mail ou senha inválidos" é a mesma frase para
 * e-mail inexistente, senha errada e conta sem credencial local — as três, de propósito.
 */
@ApiTags("auth")
@Controller("auth")
export class AuthController {
  constructor(
    @Inject(AuthService) private readonly auth: AuthService,
    @Inject(PasswordPolicyService) private readonly politicas: PasswordPolicyService,
    @Inject(RecuperacaoService) private readonly recuperacao: RecuperacaoService,
  ) {}

  @Get("recuperacao")
  @ApiOperation({ summary: "Diz se esta instalação envia link de recuperação por e-mail" })
  situacaoDaRecuperacao() {
    return this.recuperacao.situacao();
  }

  @Post("recuperar-senha")
  @HttpCode(202)
  @ApiOperation({
    summary: "Pede o link de recuperação. A resposta é a mesma exista ou não a conta.",
  })
  async recuperarSenha(
    @Body() dto: RecuperarSenhaDto,
    @Req() request: FastifyRequest,
  ): Promise<void> {
    await this.recuperacao.solicitar(dto.email, request.ip);
  }

  @Post("redefinir-senha")
  @HttpCode(204)
  @ApiOperation({ summary: "Cria a senha nova com o link de recuperação ou de convite" })
  async redefinirPorLink(
    @Body() dto: RedefinirPorLinkDto,
    @Req() request: FastifyRequest,
  ): Promise<void> {
    await this.recuperacao.redefinir(dto.token, dto.senhaNova, request.ip);
  }

  @Post("login")
  @HttpCode(200)
  @UseGuards(LoginRateLimitGuard)
  @ApiOperation({
    summary:
      "Entra com e-mail e senha. Devolve access token (curto) + refresh token (rotativo) e diz se a senha precisa ser trocada antes de qualquer outra coisa.",
  })
  login(@Body() dto: LoginDto, @Req() request: FastifyRequest) {
    return this.auth.login(dto.email, dto.senha, metadados(request), {
      codigoContingencia:
        typeof dto.codigoContingencia === "string" ? dto.codigoContingencia : undefined,
      codigoLiberacao: typeof dto.codigoLiberacao === "string" ? dto.codigoLiberacao : undefined,
    });
  }

  /**
   * 200 e não 201: renovar não cria recurso novo do ponto de vista de quem chama — é a mesma
   * sessão continuando. (Que por dentro seja uma linha nova em `user_sessions`, por causa da
   * rotação, é detalhe de implementação da revogação, não do contrato.)
   */
  @Post("refresh")
  @HttpCode(200)
  @UseGuards(RefreshRateLimitGuard)
  @ApiOperation({
    summary:
      "Renova a sessão e ROTACIONA o refresh token. Reapresentar um token já rotacionado derruba todas as sessões daquele usuário.",
  })
  refresh(@Body() dto: RefreshDto, @Req() request: FastifyRequest) {
    return this.auth.refresh(dto.refreshToken, metadados(request));
  }

  /**
   * 204 sempre, inclusive para um token que não existe. Um logout que respondesse 404 para token
   * desconhecido contaria a um estranho quais tokens são válidos.
   */
  @Post("logout")
  @HttpCode(204)
  @ApiOperation({ summary: "Encerra a sessão do refresh token informado. Idempotente." })
  async logout(@Body() dto: RefreshDto): Promise<void> {
    await this.auth.logout(dto.refreshToken);
  }

  @Get("password-policy")
  @UseGuards(SessaoPendenteGuard)
  @ApiBearerAuth()
  @ApiOperation({
    summary:
      "A política desta organização e os requisitos, para o formulário de senha acender enquanto se digita. Acessível com a senha pendente — é justamente quem precisa dela.",
  })
  politica(@TenantCtx() tenantContext: TenantContext) {
    return this.politicas.lerPoliticaParaTela(tenantContext);
  }

  @Post("change-password")
  @HttpCode(204)
  @UseGuards(SessaoPendenteGuard)
  @ApiBearerAuth()
  @ApiOperation({
    summary:
      "Troca a própria senha. Serve para a troca voluntária e para a obrigatória — não há duas telas nem duas rotas. Valida a política NO SERVIDOR e registra no histórico de reuso.",
  })
  async trocarSenha(
    @TenantCtx() tenantContext: TenantContext,
    @Req() request: FastifyRequest & { authClaims?: { sub?: string; sid?: string } },
    @Body() dto: ChangePasswordDto,
  ): Promise<void> {
    await this.auth.trocarPropriaSenha(
      tenantContext,
      String(request.authClaims?.sub),
      dto.senhaAtual,
      dto.senhaNova,
      // A sessão que fez a troca sobrevive; as outras caem. Sem isto, trocar a senha implicaria
      // entrar de novo em seguida, todas as vezes.
      request.authClaims?.sid,
    );
  }
}

/**
 * IP e user-agent ficam na linha da sessão para que "de onde entrei" seja uma pergunta
 * respondível — é o mínimo para alguém reconhecer uma sessão que não é sua. Nenhum dos dois
 * participa de decisão de autorização: são dados que o cliente controla.
 */
function metadados(request: FastifyRequest) {
  const agente = request.headers["user-agent"];
  return {
    ip: request.ip,
    userAgent: (Array.isArray(agente) ? agente[0] : agente)?.slice(0, 400) ?? null,
  };
}
