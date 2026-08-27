import { All, Body, Controller, Headers, Inject, Param, Post, Put, Req, Res } from "@nestjs/common";
import { ApiExcludeController } from "@nestjs/swagger";
import type { FastifyReply, FastifyRequest } from "fastify";
import type { Kysely } from "kysely";
import type { Database } from "db";
import { KYSELY_DB } from "../../db/db.module.js";
import { PairKeyVerifierService, type VerifiedPair } from "./pair-key-verifier.service.js";
import { PresalesInboundService } from "./presales-inbound.service.js";

/**
 * F3 de `fleet-manager:docs/cdc/16-integracao-cmcrm-presales.md` — a porta de máquina do CMCRM, e
 * o espelho do que a F1 construiu no PreSales. Endereço da spec:
 * `docs/cdc/16-contratos/cmcrm-inbound.v1.yaml`, `servers.url = https://{host}/api/external/presales/v1`.
 *
 * ## Por que esta porta responde sozinha, sem os guards e sem o filtro global
 *
 * `JwtAuthGuard` não serve: quem chama é uma máquina com a chave do par, não uma pessoa com token
 * OIDC — mesma razão pela qual os webhooks do Read.ai e do WhatsApp também não o usam. E o corpo
 * de erro é o do CONTRATO (`{error, message, details}`), não o do NestJS: deixar o
 * `AllExceptionsFilter` formatar faria o outro lado ler um campo que a spec não declara. Por isso
 * cada handler escreve na resposta com `@Res()`.
 *
 * ## Cinco caminhos agora, e três que ainda não existem
 *
 * A spec tem oito. A F3 abriu os três primeiros; a F4 acrescentou a proposta com itens e o
 * documento dela. Busca e criação de empresa e oportunidade são F6: eles **não existem** e o
 * `@All` no fim é o que garante isso de forma
 * verificável: com chave válida respondem **404**, que é a única maneira de provar que ainda não
 * existem em vez de existirem pela metade. Sem chave respondem **401**, antes de resolver a rota —
 * quem não tem par não mapeia, por tentativa e erro, o que existe do outro lado.
 */
@ApiExcludeController()
@Controller("external/presales/v1")
export class PresalesInboundController {
  constructor(
    @Inject(KYSELY_DB) private readonly db: Kysely<Database>,
    @Inject(PairKeyVerifierService) private readonly verificador: PairKeyVerifierService,
    @Inject(PresalesInboundService) private readonly inbound: PresalesInboundService,
  ) {}

  /** Devolve o par verificado, ou já escreve a recusa e devolve `null`. */
  private async autenticar(
    request: FastifyRequest,
    reply: FastifyReply,
  ): Promise<VerifiedPair | null> {
    const cabecalho = request.headers["x-pair-key"];
    const chave = (Array.isArray(cabecalho) ? cabecalho[0] : cabecalho) ?? "";
    const veredito = await this.verificador.verificar(chave);
    if (veredito.ok) return veredito.pair;
    reply
      .status(veredito.status)
      .type("application/json")
      .send({ error: veredito.error, message: veredito.message });
    return null;
  }

  @All("pair/verify")
  async verificarPar(@Req() request: FastifyRequest, @Res() reply: FastifyReply) {
    if (request.method !== "GET" && request.method !== "HEAD") {
      // Autentica ANTES de recusar o método: um 405 sem chave já contaria que este caminho existe.
      if (!(await this.autenticar(request, reply))) return;
      reply
        .status(405)
        .type("application/json")
        .send({ error: "method_not_allowed", message: "Use GET on /pair/verify." });
      return;
    }
    const par = await this.autenticar(request, reply);
    if (!par) return;

    const linha = await this.db
      .selectFrom("platform_installation_status")
      .select(["installation_id"])
      .where("id", "=", "singleton")
      .executeTakeFirst();

    reply
      .status(200)
      .type("application/json")
      .send({
        // Do lado do par, não do banco local: é o CMSaaS que decide de quem é cada lado, e
        // `installation_id` já foi conferido contra o daqui na autenticação.
        installation_id: par.sides.cmcrm.installation_id,
        customer_id: par.customerId,
        environment: par.sides.cmcrm.environment,
        product: "cmcrm",
        // Fora do contrato mínimo, e útil: é o que permite ao PreSales marcar o par cruzado (D03)
        // sem uma segunda chamada ao CMSaaS.
        cross_environment: par.crossEnvironment,
        installation_known_locally: linha?.installation_id ?? null,
      });
  }

  @Post("demands/:demandRef/events")
  async receberEvento(
    @Param("demandRef") demandRef: string,
    @Headers("idempotency-key") idempotencyKey: string | undefined,
    @Body() corpo: unknown,
    @Req() request: FastifyRequest,
    @Res() reply: FastifyReply,
  ) {
    const par = await this.autenticar(request, reply);
    if (!par) return;
    const resposta = await this.inbound.registrarEvento(par, demandRef, idempotencyKey, corpo);
    reply.status(resposta.status).type("application/json").send(resposta.corpo);
  }

  @Put("demands/:demandRef/project")
  async receberEstadoDoProjeto(
    @Param("demandRef") demandRef: string,
    @Headers("idempotency-key") idempotencyKey: string | undefined,
    @Body() corpo: unknown,
    @Req() request: FastifyRequest,
    @Res() reply: FastifyReply,
  ) {
    const par = await this.autenticar(request, reply);
    if (!par) return;
    const resposta = await this.inbound.aplicarEstadoDoProjeto(
      par,
      demandRef,
      idempotencyKey,
      corpo,
    );
    reply.status(resposta.status).type("application/json").send(resposta.corpo);
  }

  @Post("demands/:demandRef/proposals")
  async receberProposta(
    @Param("demandRef") demandRef: string,
    @Headers("idempotency-key") idempotencyKey: string | undefined,
    @Body() corpo: unknown,
    @Req() request: FastifyRequest,
    @Res() reply: FastifyReply,
  ) {
    const par = await this.autenticar(request, reply);
    if (!par) return;
    const resposta = await this.inbound.registrarProposta(par, demandRef, idempotencyKey, corpo);
    reply.status(resposta.status).type("application/json").send(resposta.corpo);
  }

  /**
   * O binário da proposta.
   *
   * Sem `Idempotency-Key` — e a ausência é do contrato, não um esquecimento: aqui a identidade da
   * mensagem é o próprio `sha256` do conteúdo, exatamente como no upload de edital da F1. Uma
   * chave de idempotência ao lado do hash daria duas verdades sobre a mesma coisa.
   *
   * O corpo chega como `Buffer` porque `main.ts` registra um parser de `application/octet-stream`;
   * sem ele o Fastify recusaria com 415 antes de qualquer código desta classe rodar.
   */
  @Put("demands/:demandRef/proposals/:version/document")
  async receberDocumentoDaProposta(
    @Param("demandRef") demandRef: string,
    @Param("version") version: string,
    @Req() request: FastifyRequest,
    @Res() reply: FastifyReply,
  ) {
    const par = await this.autenticar(request, reply);
    if (!par) return;
    const bruto = request.body;
    const conteudo = Buffer.isBuffer(bruto) ? bruto : undefined;
    const resposta = await this.inbound.guardarDocumentoDaProposta(
      par,
      demandRef,
      version,
      conteudo,
    );
    reply.status(resposta.status).type("application/json").send(resposta.corpo);
  }

  /**
   * O que ainda não existe (F6) e o que nunca existiu.
   *
   * Declarado por último de propósito: o roteador do Fastify casa a rota mais específica primeiro,
   * então os três caminhos acima continuam sendo atendidos por seus handlers.
   *
   * O curinga é `"*"`, e nao `"*path"`: a forma NOMEADA e a do Express 5, que a documentacao do
   * NestJS 11 adotou, e o `find-my-way` do Fastify a recusa em tempo de BOOT — "Wildcard must be
   * the last character in the route". `tsc --noEmit` passa limpo e a aplicacao nao sobe; foi
   * medido aqui, e e o mesmo genero de defeito que "typecheck limpo nao prova execucao".
   */
  @All("*")
  async naoExiste(@Req() request: FastifyRequest, @Res() reply: FastifyReply) {
    if (!(await this.autenticar(request, reply))) return;
    reply.status(404).type("application/json").send({
      error: "not_implemented_yet",
      message: "This path is not part of the version of the contract this installation implements.",
    });
  }
}
