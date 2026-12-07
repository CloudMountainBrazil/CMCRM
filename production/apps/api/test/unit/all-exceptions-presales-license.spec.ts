import { HttpException, type ArgumentsHost } from "@nestjs/common";
import { describe, expect, it, vi } from "vitest";
import { AllExceptionsFilter } from "../../src/common/filters/all-exceptions.filter.js";

/**
 * S-INT-02: o guard de licença recusa a porta de máquina do PreSales com 503; o corpo que o CMPCP
 * lê é o do CONTRATO (`{error, message}`) e o `Retry-After` acompanha. Fora dessa porta o filtro
 * segue com o corpo de sempre.
 */
function montar(url: string) {
  const enviado: { status?: number; corpo?: unknown; cabecalhos: Record<string, string> } = {
    cabecalhos: {},
  };
  const reply = {
    header(k: string, v: string) {
      enviado.cabecalhos[k] = v;
      return reply;
    },
    type: () => reply,
    status(n: number) {
      enviado.status = n;
      return reply;
    },
    send(c: unknown) {
      enviado.corpo = c;
      return reply;
    },
  };
  const host = {
    switchToHttp: () => ({
      getResponse: () => reply,
      getRequest: () => ({ id: "r1", url, method: "POST", routeOptions: { url } }),
    }),
  } as unknown as ArgumentsHost;
  const logger = { setContext: vi.fn(), error: vi.fn(), warn: vi.fn() };
  const filtro = new AllExceptionsFilter(logger as never);
  return { enviado, host, filtro, logger };
}

const bloqueio = () =>
  new HttpException(
    {
      statusCode: 503,
      code: "LICENSE_FULL_LOCKOUT",
      error: "license_full_lockout",
      message: "instalação em bloqueio total",
      retryAfterSeconds: 60,
    },
    503,
  );

describe("AllExceptionsFilter: recusa de licença na porta do PreSales", () => {
  it("503 com corpo {error, message} do contrato e Retry-After; sem erro no Sentry/log de erro", () => {
    const { enviado, host, filtro, logger } = montar("/api/external/presales/v1/demandas");
    filtro.catch(bloqueio(), host);
    expect(enviado.status).toBe(503);
    expect(enviado.corpo).toEqual({
      error: "license_full_lockout",
      message: "instalação em bloqueio total",
    });
    expect(enviado.cabecalhos["Retry-After"]).toBe("60");
    expect(logger.error).not.toHaveBeenCalled();
  });

  it("fora da porta do PreSales o corpo é {statusCode, message} e leva o code da licença", () => {
    const { enviado, host, filtro } = montar("/api/companies");
    filtro.catch(bloqueio(), host);
    expect(enviado.status).toBe(503);
    expect(enviado.corpo).toEqual({
      statusCode: 503,
      message: "instalação em bloqueio total",
      code: "LICENSE_FULL_LOCKOUT",
    });
  });

  it("503 de verificação indisponível (corpo REAL do guard) devolve o code ao front", () => {
    const { enviado, host, filtro } = montar("/api/companies");
    filtro.catch(
      new HttpException(
        {
          statusCode: 503,
          code: "LICENSE_CHECK_UNAVAILABLE",
          error: "license_check_unavailable",
          message: "não foi possível verificar a licença — tente novamente em instantes",
          retryAfterSeconds: 30,
        },
        503,
      ),
      host,
    );
    expect(enviado.status).toBe(503);
    expect(enviado.corpo).toEqual({
      statusCode: 503,
      message: "não foi possível verificar a licença — tente novamente em instantes",
      code: "LICENSE_CHECK_UNAVAILABLE",
    });
    expect(enviado.cabecalhos["Retry-After"]).toBe("30");
  });

  it("403 de troca de senha obrigatória (corpo REAL do JwtAuthGuard) devolve o code ao front", () => {
    const { enviado, host, filtro } = montar("/api/companies");
    filtro.catch(
      new HttpException(
        {
          statusCode: 403,
          code: "PASSWORD_CHANGE_REQUIRED",
          message: "é preciso definir uma senha nova antes de continuar",
        },
        403,
      ),
      host,
    );
    expect(enviado.status).toBe(403);
    expect(enviado.corpo).toEqual({
      statusCode: 403,
      message: "é preciso definir uma senha nova antes de continuar",
      code: "PASSWORD_CHANGE_REQUIRED",
    });
  });

  it("a porta do PreSales não ganha o code de senha: corpo do contrato inalterado", () => {
    const { enviado, host, filtro } = montar("/api/external/presales/v1/demandas");
    filtro.catch(
      new HttpException(
        { code: "PASSWORD_CHANGE_REQUIRED", error: "forbidden", message: "recusado" },
        403,
      ),
      host,
    );
    expect(enviado.corpo).toEqual({ error: "forbidden", message: "recusado" });
  });

  it("o code de erro que não é de licença nem de senha continua descartado", () => {
    const { enviado, host, filtro } = montar("/api/users");
    filtro.catch(new HttpException({ message: "gerido", code: "MANAGED_BY_CMIAM" }, 409), host);
    expect(enviado.corpo).toEqual({ statusCode: 409, message: "gerido" });
  });
});

describe("AllExceptionsFilter: campos extras do objeto lançado (A-C-01)", () => {
  it("409 com existingCompanyId (string) devolve o campo; o resto do objeto segue descartado", () => {
    const { enviado, host, filtro } = montar("/api/companies/x");
    filtro.catch(
      new HttpException(
        { message: "duplicada", existingCompanyId: "abc", openOpportunities: [1] },
        409,
      ),
      host,
    );
    expect(enviado.corpo).toEqual({
      statusCode: 409,
      message: "duplicada",
      existingCompanyId: "abc",
    });
  });

  it("409 de arquivamento (openOpportunities) mantém o corpo de antes", () => {
    const { enviado, host, filtro } = montar("/api/companies/x");
    filtro.catch(
      new HttpException({ message: "aberta", openOpportunities: [{ id: "1" }] }, 409),
      host,
    );
    expect(enviado.corpo).toEqual({ statusCode: 409, message: "aberta" });
  });

  it("existingCompanyId em status que não é 409 não vaza", () => {
    const { enviado, host, filtro } = montar("/api/companies/x");
    filtro.catch(new HttpException({ message: "ruim", existingCompanyId: "abc" }, 400), host);
    expect(enviado.corpo).toEqual({ statusCode: 400, message: "ruim" });
  });
});
