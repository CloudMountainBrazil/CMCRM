import {
  ArgumentsHost,
  Catch,
  ExceptionFilter,
  HttpException,
  HttpStatus,
  Inject,
} from "@nestjs/common";
import * as Sentry from "@sentry/node";
import { redactUrl } from "integrations-security";
import type { FastifyReply, FastifyRequest } from "fastify";
import { PinoLogger } from "nestjs-pino";
import {
  isCmiamMachinePath,
  sendCmiamEnvelope,
} from "../../modules/cmiam-integration/cmiam-error-envelope.js";
import { CODIGO_CHAVE_AUSENTE } from "../../modules/privacy/chave-ausente.js";

const CODIGO_TROCA_DE_SENHA = "PASSWORD_CHANGE_REQUIRED";
const PRESALES_INBOUND_PREFIX = "/api/external/presales/v1";

/**
 * CRM-L14: id que não é uuid numa rota `/:id` chegava ao Postgres e voltava como 22P02
 * (`invalid input syntax for type uuid`), que o filtro devolvia como 500. É erro do chamador, não
 * do servidor: 400 com texto claro, em TODA rota, sem depender de cada controller lembrar do pipe.
 */
function isInvalidUuidDriverError(exception: unknown): boolean {
  if (exception instanceof HttpException || typeof exception !== "object" || exception === null) {
    return false;
  }
  const { code, message } = exception as { code?: unknown; message?: unknown };
  return code === "22P02" && typeof message === "string" && /type uuid/i.test(message);
}

function isPresalesInboundPath(url: string | undefined): boolean {
  const path = (url ?? "").split("?")[0] ?? "";
  return path === PRESALES_INBOUND_PREFIX || path.startsWith(`${PRESALES_INBOUND_PREFIX}/`);
}

/**
 * Fase 6 (doc 10 §3): filtro global de exceção — hoje uma exceção não tratada em produção
 * só é visível via acesso manual ao host/console (achado do prompt desta fase). Este
 * filtro garante DUAS coisas para toda exceção 5xx que escapa de um handler: (1) uma
 * linha de log estruturado com os campos mínimos do programa (nunca o corpo da
 * requisição — só `request_id`/`route`/`method`/`status_code`, mesma allowlist do
 * `logger.module.ts`), e (2) (item 5) `Sentry.captureException()` explícito.
 *
 * Achado real (rodando de verdade, GlitchTip no ar): `Sentry.setupFastifyErrorHandler()`
 * (registrado condicionalmente em `main.ts`) sozinho NÃO captura exceções lançadas dentro
 * de um handler do Nest -- este filtro `@Catch()` intercepta e responde a requisição
 * (`response.send()`) ANTES de qualquer `onError` hook nativo do Fastify rodar, então o
 * hook do Sentry nunca chega a ver a exceção nesse caminho. O hook do Fastify continua
 * útil para erros que nunca chegam ao pipeline do Nest (ex. erro de parsing de body,
 * plugin); a chamada explícita abaixo é o caminho real para os 5xx do Nest.
 */
@Catch()
export class AllExceptionsFilter implements ExceptionFilter {
  // doc 10 §6 item 1: `@Inject()` explícito -- `tsx`/`esbuild` não emitem
  // `design:paramtypes` (mesmo achado documentado em outros construtores Nest do
  // projeto), então a injeção implícita por tipo do Nest não resolve `PinoLogger` aqui.
  constructor(@Inject(PinoLogger) private readonly logger: PinoLogger) {
    this.logger.setContext(AllExceptionsFilter.name);
  }

  catch(exception: unknown, host: ArgumentsHost): void {
    const ctx = host.switchToHttp();
    const response = ctx.getResponse<FastifyReply>();
    const request = ctx.getRequest<FastifyRequest>();

    const uuidInvalido = isInvalidUuidDriverError(exception);
    let status: number = HttpStatus.INTERNAL_SERVER_ERROR;
    if (uuidInvalido) status = HttpStatus.BAD_REQUEST;
    else if (exception instanceof HttpException) status = exception.getStatus();
    const isServerError = status >= HttpStatus.INTERNAL_SERVER_ERROR;

    const exceptionResponse =
      exception instanceof HttpException ? exception.getResponse() : undefined;
    let message: string | string[];
    if (uuidInvalido) message = "identificador inválido: esperado um UUID";
    else if (typeof exceptionResponse === "string") message = exceptionResponse;
    else
      message =
        (exceptionResponse as { message?: string | string[] } | undefined)?.message ??
        "Erro interno do servidor";

    // 503 de licença (bloqueio total na porta do PreSales, verificação indisponível) é estado
    // esperado e se repete a cada tentativa do remetente: vai a `warn`, não ao Sentry.
    const codigo = (exceptionResponse as { code?: unknown } | undefined)?.code;
    const recusaDeLicenca =
      status === HttpStatus.SERVICE_UNAVAILABLE &&
      typeof codigo === "string" &&
      codigo.startsWith("LICENSE_");

    // Nunca o corpo da requisição/exceção completa — só metadado allowlisted (mesmo
    // princípio do logger.module.ts). Erro 5xx vira `error()` (aciona alerta/GlitchTip);
    // 4xx fica em `warn()` (esperado do fluxo normal de validação/autorização).
    const logFields = {
      request_id: request.id,
      route: redactUrl(request.routeOptions.url ?? request.url),
      method: request.method,
      status_code: status,
    };
    if (isServerError && !recusaDeLicenca) {
      this.logger.error(
        logFields,
        exception instanceof Error ? exception.stack : String(exception),
      );
      // Fingerprint/agrupamento automático do GlitchTip por stack trace (comportamento
      // padrão do SDK, compatível com Sentry) -- `release`/`environment` já vêm de
      // `initSentry()` (main.ts). Só 5xx (erro real de aplicação) -- 4xx é fluxo
      // esperado de validação/autorização, nunca deveria virar "issue" no error tracker.
      Sentry.captureException(exception, {
        contexts: { request: logFields },
      });
    } else {
      this.logger.warn(
        logFields,
        exception instanceof Error ? exception.message : String(exception),
      );
    }

    // F3 do CMIaM: a porta de máquina responde no envelope do contrato, inclusive para o que
    // acontece antes de a rota existir (corpo que não é JSON). Só o formato muda: o log acima é o mesmo.
    if (isCmiamMachinePath(request.url)) {
      sendCmiamEnvelope(response, status);
      return;
    }

    // 429 que sabe quando liberar (limite de contingência, cota pesada) diz isso no cabeçalho também.
    const espera = (exceptionResponse as { retryAfterSeconds?: unknown } | undefined)
      ?.retryAfterSeconds;
    const comEspera = status === HttpStatus.TOO_MANY_REQUESTS || recusaDeLicenca;
    if (comEspera && typeof espera === "number" && espera > 0) {
      void response.header("Retry-After", String(Math.ceil(espera)));
    }

    // S-INT-02: a porta de máquina do PreSales fala o corpo do CONTRATO (`{error, message}`), também
    // quando quem recusa é o guard de licença, antes de o controller existir.
    const erroDoContrato = (exceptionResponse as { error?: unknown } | undefined)?.error;
    if (isPresalesInboundPath(request.url) && typeof erroDoContrato === "string") {
      void response
        .status(status)
        .type("application/json")
        .send({ error: erroDoContrato, message });
      return;
    }

    // A-C-01: o 409 de CNPJ duplicado diz QUAL empresa já tem o CNPJ. Allowlist de um campo: o
    // restante do objeto lançado continua descartado (o corpo dos demais erros não muda).
    const existingCompanyId = (exceptionResponse as { existingCompanyId?: unknown } | undefined)
      ?.existingCompanyId;
    // CRM-F2: o `code` das recusas de licença (`LICENSE_*`) chega ao corpo — o front decide a faixa
    // ("verificação indisponível", somente leitura, bloqueio total) por ele. Allowlist pelo prefixo:
    // os `code` dos demais erros continuam descartados, e `statusCode`/`message` seguem como eram.
    // CRM-F3: idem para `PASSWORD_CHANGE_REQUIRED` (403 do `JwtAuthGuard`): é por ele que o cliente
    // leva a pessoa à tela de troca de senha. Só esse valor exato; os demais `code` seguem descartados.
    const codigoDeLicenca =
      typeof codigo === "string" &&
      (codigo.startsWith("LICENSE_") ||
        codigo.startsWith("VERTICAL_") ||
        // Licitação: a tela precisa do motivo e dos certames parecidos para a pessoa decidir.
        codigo.startsWith("BID_") ||
        codigo === CODIGO_TROCA_DE_SENHA ||
        codigo === CODIGO_CHAVE_AUSENTE)
        ? codigo
        : undefined;
    void response.status(status).send({
      statusCode: status,
      message,
      ...(codigoDeLicenca ? { code: codigoDeLicenca } : {}),
      ...(status === HttpStatus.CONFLICT && typeof existingCompanyId === "string"
        ? { existingCompanyId }
        : {}),
      ...(status === HttpStatus.CONFLICT && codigoDeLicenca?.startsWith("BID_")
        ? { candidates: (exceptionResponse as { candidates?: unknown }).candidates }
        : {}),
    });
  }
}
