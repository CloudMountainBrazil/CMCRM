import {
  All,
  Body,
  Controller,
  Get,
  Headers,
  Inject,
  Param,
  Post,
  Put,
  Query,
  Req,
  Res,
} from "@nestjs/common";
import { ApiExcludeController } from "@nestjs/swagger";
import type { FastifyReply, FastifyRequest } from "fastify";
import { CmpexInboundService, type RespostaDaPorta } from "./cmpex-inbound.service.js";
import {
  CmpexPairKeyVerifierService,
  type VerifiedCmpexPair,
} from "./cmpex-pair-key-verifier.service.js";

/**
 * CMPEX F7, K1-CRM-B (C5, C6, C8, C11) — a porta de máquina `external/cmpex/v1`.
 *
 * Mesma forma da porta do PreSales (`presales-inbound.controller.ts`): sem `JwtAuthGuard` (quem chama
 * é uma máquina com a chave do par, não uma pessoa), corpo de erro do CONTRATO (`{error, message}`),
 * cada handler escreve na resposta com `@Res()`. E o mesmo cuidado com a existência: `@All("*")`
 * responde 404 com chave válida e 401 sem ela, antes de resolver a rota.
 *
 * Nove quesitos de segurança:
 *  1. toda rota exige chave de par (verificada no CMSaaS, com o lado `cmpex` presente);
 *  2. a chave não expira aqui — quem revoga é o CMSaaS, com cache de no máximo 60 s;
 *  3. limite de falhas de autenticação por origem (`LimiteDeFalhas`): 429 depois de 20 em 5 min;
 *  4. não há senha nesta porta;
 *  5. IDOR: toda leitura e escrita corre em `withTenant` da organização do par, sob RLS: id de outra
 *     organização é 404, e organização não pareada é um 403 uniforme;
 *  6. a chave de saída fica cifrada em `integration_settings`; nada de chave no front nem no git;
 *  7. entrada validada (uuid, tamanhos, contrato do aditivo);
 *  8. erro sem detalhe interno (o corpo de erro é o do contrato; exceção inesperada vira 500 mudo);
 *  9. RLS FORCE em todas as tabelas novas.
 */

const JANELA_MS = 5 * 60_000;
const MAX_FALHAS = 20;

/** Contador de falhas de autenticação por origem, em memória (a API não tem Redis; ver o verificador do PreSales). */
export class LimiteDeFalhas {
  private readonly falhas = new Map<string, { n: number; ate: number }>();

  bloqueado(origem: string, agora = Date.now()): boolean {
    const f = this.falhas.get(origem);
    if (!f) return false;
    if (f.ate <= agora) {
      this.falhas.delete(origem);
      return false;
    }
    return f.n >= MAX_FALHAS;
  }

  registrar(origem: string, agora = Date.now()): void {
    while (this.falhas.size >= 2000) {
      const antiga = this.falhas.keys().next().value;
      if (antiga === undefined) break;
      this.falhas.delete(antiga);
    }
    const f = this.falhas.get(origem);
    if (!f || f.ate <= agora) this.falhas.set(origem, { n: 1, ate: agora + JANELA_MS });
    else f.n += 1;
  }

  limpar(origem: string): void {
    this.falhas.delete(origem);
  }
}

@ApiExcludeController()
@Controller("external/cmpex/v1")
export class CmpexInboundController {
  private readonly limite = new LimiteDeFalhas();

  constructor(
    @Inject(CmpexPairKeyVerifierService) private readonly verificador: CmpexPairKeyVerifierService,
    @Inject(CmpexInboundService) private readonly inbound: CmpexInboundService,
  ) {}

  private async autenticar(
    request: FastifyRequest,
    reply: FastifyReply,
  ): Promise<VerifiedCmpexPair | null> {
    const origem = request.ip || "desconhecida";
    if (this.limite.bloqueado(origem)) {
      reply.status(429).type("application/json").send({
        error: "too_many_attempts",
        message: "Too many failed authentications; try again later.",
      });
      return null;
    }
    const cabecalho = request.headers["x-pair-key"];
    const chave = (Array.isArray(cabecalho) ? cabecalho[0] : cabecalho) ?? "";
    const veredito = await this.verificador.verificar(chave);
    if (veredito.ok) {
      this.limite.limpar(origem);
      return veredito.pair;
    }
    if (veredito.status !== 502) this.limite.registrar(origem);
    reply
      .status(veredito.status)
      .type("application/json")
      .send({ error: veredito.error, message: veredito.message });
    return null;
  }

  private enviar(reply: FastifyReply, r: RespostaDaPorta): void {
    reply.status(r.status).type("application/json").send(r.corpo);
  }

  /** Autentica e resolve a organização; já responde a recusa e devolve `null`. */
  private async contexto(
    request: FastifyRequest,
    reply: FastifyReply,
    declarada: string | undefined,
  ): Promise<{ par: VerifiedCmpexPair; organizationId: string } | null> {
    const par = await this.autenticar(request, reply);
    if (!par) return null;
    const org = await this.inbound.resolverOrganizacao(par, declarada);
    if (!org.ok) {
      this.enviar(reply, org.resposta);
      return null;
    }
    return { par, organizationId: org.organizationId };
  }

  @Get("pair/verify")
  async verificarPar(@Req() request: FastifyRequest, @Res() reply: FastifyReply) {
    const par = await this.autenticar(request, reply);
    if (!par) return;
    reply
      .status(200)
      .type("application/json")
      .send({
        installation_id: par.sides.cmcrm.installation_id,
        customer_id: par.customerId,
        environment: par.sides.cmcrm.environment,
        product: "cmcrm",
        organizations: await this.inbound.organizacoesElegiveis(par),
      });
  }

  @Get("outbox")
  async outbox(
    @Query() query: Record<string, unknown>,
    @Headers("x-crm-organization-id") organizacao: string | undefined,
    @Req() request: FastifyRequest,
    @Res() reply: FastifyReply,
  ) {
    const ctx = await this.contexto(request, reply, organizacao);
    if (!ctx) return;
    this.enviar(reply, await this.inbound.lerOutbox(ctx.organizationId, query));
  }

  @Get("opportunities/:id")
  async retrato(
    @Param("id") id: string,
    @Headers("x-crm-organization-id") organizacao: string | undefined,
    @Req() request: FastifyRequest,
    @Res() reply: FastifyReply,
  ) {
    const ctx = await this.contexto(request, reply, organizacao);
    if (!ctx) return;
    this.enviar(reply, await this.inbound.retrato(ctx.organizationId, id));
  }

  @Put("opportunities/:id/projects/:desdobramento")
  async vincular(
    @Param("id") id: string,
    @Param("desdobramento") desdobramento: string,
    @Body() corpo: unknown,
    @Headers("x-crm-organization-id") organizacao: string | undefined,
    @Req() request: FastifyRequest,
    @Res() reply: FastifyReply,
  ) {
    const ctx = await this.contexto(request, reply, organizacao);
    if (!ctx) return;
    this.enviar(
      reply,
      await this.inbound.vincularProjeto(ctx.organizationId, ctx.par, id, desdobramento, corpo),
    );
  }

  @Post("addendum-events")
  async aditivo(
    @Body() corpo: unknown,
    @Headers("idempotency-key") idempotencyKey: string | undefined,
    @Headers("x-crm-organization-id") organizacao: string | undefined,
    @Req() request: FastifyRequest,
    @Res() reply: FastifyReply,
  ) {
    const ctx = await this.contexto(request, reply, organizacao);
    if (!ctx) return;
    this.enviar(
      reply,
      await this.inbound.receberAditivo(ctx.organizationId, corpo, idempotencyKey),
    );
  }

  /** Qualquer outro caminho: 404 com chave válida, 401 sem ela — quem não tem par não mapeia a porta. */
  @All("*")
  async desconhecido(@Req() request: FastifyRequest, @Res() reply: FastifyReply) {
    const par = await this.autenticar(request, reply);
    if (!par) return;
    reply
      .status(404)
      .type("application/json")
      .send({ error: "not_found", message: "No such route in CMCRM external/cmpex/v1." });
  }
}
