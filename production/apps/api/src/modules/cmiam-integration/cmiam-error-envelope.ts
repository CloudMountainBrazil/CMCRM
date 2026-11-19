import { ArgumentsHost, Catch, ExceptionFilter, HttpException, HttpStatus } from "@nestjs/common";
import type { FastifyReply } from "fastify";
import { CMIAM_CONTRACT_VERSION } from "./integration-mode.js";

/**
 * Envelope de erro do contrato de máquina do CMIaM (`docs/03-api-de-maquina.md` §2 e §9):
 *
 *     { contract_version, request_jti, error: { code, message, retryable, details } }
 *
 * `request_jti` é `null` quando o token não pôde ser validado — e, nesta onda, sempre é: o
 * verificador de JWS de máquina chega com o SDK na onda seguinte.
 */
export interface CmiamErrorEnvelope {
  contract_version: string;
  request_jti: string | null;
  error: { code: string; message: string; retryable: boolean; details: Record<string, unknown> };
}

export function cmiamErrorEnvelope(
  code: string,
  message: string,
  options: { retryable?: boolean; requestJti?: string | null } = {},
): CmiamErrorEnvelope {
  return {
    contract_version: CMIAM_CONTRACT_VERSION,
    request_jti: options.requestJti ?? null,
    error: { code, message, retryable: options.retryable ?? false, details: {} },
  };
}

/** Código do catálogo (§9) para o status que o Nest/Fastify produziu antes de chegar ao handler. */
function codeForStatus(status: number): { code: string; retryable: boolean; message: string } {
  switch (status) {
    case HttpStatus.BAD_REQUEST:
    case HttpStatus.UNSUPPORTED_MEDIA_TYPE:
      return { code: "VALIDATION_FAILED", retryable: false, message: "Pedido fora do esquema." };
    case HttpStatus.NOT_FOUND:
      return { code: "NOT_FOUND", retryable: false, message: "Rota inexistente." };
    case HttpStatus.PAYLOAD_TOO_LARGE:
      return { code: "PAYLOAD_TOO_LARGE", retryable: false, message: "Corpo acima do limite." };
    case HttpStatus.TOO_MANY_REQUESTS:
      return { code: "RATE_LIMITED", retryable: true, message: "Limite de requisições excedido." };
    default:
      return status >= 500
        ? { code: "INTERNAL_ERROR", retryable: true, message: "Falha inesperada." }
        : { code: "VALIDATION_FAILED", retryable: false, message: "Pedido recusado." };
  }
}

/** Prefixo da porta de máquina; o `AllExceptionsFilter` global o usa para escolher o formato de erro. */
export const CMIAM_MACHINE_PREFIX = "/api/external/cmiam";

export function isCmiamMachinePath(url: string | undefined): boolean {
  const path = (url ?? "").split("?")[0] ?? "";
  return path === CMIAM_MACHINE_PREFIX || path.startsWith(`${CMIAM_MACHINE_PREFIX}/`);
}

/** Escreve o envelope de erro do contrato para o status que o Nest/Fastify produziu. */
export function sendCmiamEnvelope(
  reply: FastifyReply,
  status: number,
  retryAfterSeconds?: number,
): void {
  const { code, retryable, message } = codeForStatus(status);
  if (status === HttpStatus.TOO_MANY_REQUESTS && retryAfterSeconds) {
    void reply.header("Retry-After", String(retryAfterSeconds));
  }
  void reply
    .status(status)
    .type("application/json")
    .send(cmiamErrorEnvelope(code, message, { retryable }));
}

/**
 * Filtro DESTE controller. Existe porque o `AllExceptionsFilter` global responde `{statusCode,
 * message}` — formato que o CMIaM não lê. Exceção lançada por guard global (o 429 do
 * `GlobalRateLimitGuard`) passa pelos filtros da rota, então este a reescreve no envelope do
 * contrato. O que acontece ANTES da rota (corpo que não é JSON) não passa por aqui: o
 * `AllExceptionsFilter` chama `sendCmiamEnvelope` para este mesmo prefixo. Nunca devolve a
 * mensagem original (pode citar o corpo).
 */
@Catch()
export class CmiamEnvelopeExceptionFilter implements ExceptionFilter {
  catch(exception: unknown, host: ArgumentsHost): void {
    const reply = host.switchToHttp().getResponse<FastifyReply>();
    const status =
      exception instanceof HttpException ? exception.getStatus() : HttpStatus.INTERNAL_SERVER_ERROR;
    let retryAfter: number | undefined;
    if (status === HttpStatus.TOO_MANY_REQUESTS && exception instanceof HttpException) {
      const body = exception.getResponse();
      if (typeof body === "object")
        retryAfter = (body as { retryAfterSeconds?: number }).retryAfterSeconds;
    }
    sendCmiamEnvelope(reply, status, retryAfter);
  }
}
