import { All, Controller, Inject, Logger, Req, Res, UseFilters } from "@nestjs/common";
import { ApiExcludeController } from "@nestjs/swagger";
import type { FastifyReply, FastifyRequest } from "fastify";
import { CmiamEnvelopeExceptionFilter, cmiamErrorEnvelope } from "./cmiam-error-envelope.js";
import { CmiamMachineAuthService } from "./cmiam-machine-auth.service.js";
import { CmiamMachineRoutesService, type MachineResponse } from "./cmiam-machine-routes.service.js";

/**
 * F3 do CMIaM — a porta de máquina `/api/external/cmiam` (CMIaM `docs/03-api-de-maquina.md` §1.3
 * e §3). Molde: `PresalesInboundController` — sem `JwtAuthGuard` (quem chama é uma máquina) e sem
 * o `AllExceptionsFilter` global (o corpo de erro é o do CONTRATO), por isso cada resposta sai por
 * `@Res()` e o filtro do controller reescreve as exceções que chegam de guard e de parser.
 *
 * ## Quem faz o quê
 *
 * Uma única entrada para qualquer método e caminho, porque a rota é resolvida pelo SDK depois de
 * autenticar (doc 03 §3: "rota inexistente responde 401 sem token válido e 404 com token válido"):
 *
 * 1. `CmiamMachineAuthService`: passos 1–13 (`authenticateMachineRequest` do `@cmiam/product-sdk`),
 *    com `iam_machine_key`, `iam_machine_jti`, `iam_integration` e a licença como ganchos;
 * 2. `CmiamMachineRoutesService`: passos 14–16 (esquema, idempotência por `iam_applied_operation`,
 *    negócio) de R01 a R20 (`IMPLEMENTED_ROUTES`; R11 só para `permission_profile` e `team`). Rota fora
 *    dessa lista responde `ROUTE_NOT_AVAILABLE`.
 *
 * Não existe verificador de JWS escrito aqui: tudo o que é criptografia e V1–V19 é do SDK.
 *
 * `rawBody` está ligado no app (`main.ts`): o `body_sha256` do token cobre os bytes crus. Não há
 * compressão na API nem no nginx do compose, então nada altera o corpo antes dele. `Authorization`,
 * corpo e query nunca são registrados nem devolvidos.
 *
 * Fora de `ALWAYS_ALLOWED` da licença esta rota seria barrada com o 403 do guard de licença, no
 * formato errado: por isso `/api/external/cmiam` está isenta lá e o contrato aplica a própria lista
 * de rotas permitidas dentro do módulo (doc 03 §4).
 */
@ApiExcludeController()
@UseFilters(CmiamEnvelopeExceptionFilter)
@Controller("external/cmiam")
export class CmiamExternalController {
  private readonly logger = new Logger("CmiamExternal");

  constructor(
    @Inject(CmiamMachineAuthService) private readonly auth: CmiamMachineAuthService,
    @Inject(CmiamMachineRoutesService) private readonly routes: CmiamMachineRoutesService,
  ) {}

  @All()
  raiz(@Req() request: FastifyRequest, @Res() reply: FastifyReply): Promise<void> {
    return this.tratar(request, reply);
  }

  @All("*")
  qualquer(@Req() request: FastifyRequest, @Res() reply: FastifyReply): Promise<void> {
    return this.tratar(request, reply);
  }

  private async tratar(request: FastifyRequest, reply: FastifyReply): Promise<void> {
    let response: MachineResponse;
    try {
      const body = (request as FastifyRequest & { rawBody?: Buffer | string }).rawBody;
      const bytes =
        typeof body === "string" ? Buffer.from(body, "utf8") : (body ?? Buffer.alloc(0));
      const header = request.headers.authorization;
      const auth = await this.auth.authenticate(
        {
          method: request.method,
          // O request-target CRU (caminho e query como na linha de requisição): é o `htp` do token.
          target: request.raw.url ?? request.url,
          authorization: Array.isArray(header) ? header[0] : header,
          body: bytes,
        },
        request.ip ?? "desconhecido",
      );
      response = auth.ok
        ? await this.routes.dispatch(auth.request, bytes)
        : {
            status: auth.failure.status,
            body: auth.failure.envelope,
            ...(auth.failure.retryAfterSec === undefined
              ? {}
              : { retryAfterSec: auth.failure.retryAfterSec }),
          };
    } catch (err) {
      // Nunca a mensagem: erro de banco pode citar valores.
      this.logger.error(`falha na porta de máquina: ${err instanceof Error ? err.name : "erro"}`);
      response = {
        status: 500,
        body: cmiamErrorEnvelope("INTERNAL_ERROR", "Falha inesperada.", { retryable: true }),
      };
    }
    if (response.retryAfterSec !== undefined)
      void reply.header("Retry-After", String(response.retryAfterSec));
    void reply.status(response.status).type("application/json").send(response.body);
  }
}
