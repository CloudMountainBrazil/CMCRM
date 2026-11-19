import { All, Controller, UseFilters, Res } from "@nestjs/common";
import { ApiExcludeController } from "@nestjs/swagger";
import type { FastifyReply } from "fastify";
import { CmiamEnvelopeExceptionFilter, cmiamErrorEnvelope } from "./cmiam-error-envelope.js";

/**
 * F3 do CMIaM — esqueleto da porta de máquina `/api/external/cmiam` (CMIaM
 * `docs/03-api-de-maquina.md` §1.3 e §3). Molde: `PresalesInboundController` — sem `JwtAuthGuard`
 * (quem chama é uma máquina) e sem o `AllExceptionsFilter` global (o corpo de erro é o do
 * CONTRATO), por isso cada resposta sai por `@Res()` e o filtro do controller reescreve as
 * exceções que chegam de guard e de parser.
 *
 * ## Enquanto não há verificador, a porta não existe
 *
 * O verificador do JWS de máquina (16 passos, `iam_machine_key`, `iam_machine_jti`, `iam_applied_operation`)
 * vem do `@cmiam/product-sdk` na onda seguinte e NÃO é escrito aqui. Até lá TODO caminho, método e
 * corpo responde **404 `NOT_FOUND`** no envelope do contrato — igual para quem tem e para quem não tem
 * chave, e igual em `local`: ninguém mapeia a superfície por tentativa e erro. `Authorization`,
 * corpo e query nunca são lidos nem registrados aqui.
 *
 * `rawBody` já está ligado no app (`main.ts`): o `body_sha256` do token cobre os bytes crus.
 * Não há compressão na API nem no nginx do compose, então nada altera o corpo antes dele.
 *
 * Fora de `ALWAYS_ALLOWED` da licença esta rota seria barrada com o 403 do guard de licença, no
 * formato errado: por isso `/api/external/cmiam` está isenta lá e o contrato aplica a própria lista
 * de rotas permitidas dentro do módulo (doc 03 §4).
 */
@ApiExcludeController()
@UseFilters(CmiamEnvelopeExceptionFilter)
@Controller("external/cmiam")
export class CmiamExternalController {
  @All()
  raiz(@Res() reply: FastifyReply): void {
    this.naoExiste(reply);
  }

  @All("*")
  qualquer(@Res() reply: FastifyReply): void {
    this.naoExiste(reply);
  }

  private naoExiste(reply: FastifyReply): void {
    reply
      .status(404)
      .type("application/json")
      .send(cmiamErrorEnvelope("NOT_FOUND", "Rota inexistente."));
  }
}
