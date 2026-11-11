import { afterEach, describe, expect, it } from "vitest";
import { ApiError } from "../api/client.js";
import {
  bloqueioDeLicencaDoErro,
  definirModoDeBloqueio,
  lerModoDeBloqueio,
  sinalizarBloqueioDeLicenca,
} from "./licenca.js";
import { mensagemDeAcao, mensagemDeCarregamento } from "./mensagens.js";

/**
 * QA F4 B-F4-003/B-F4-005 — o tratamento do 403 de licença é CENTRAL: o cliente HTTP alimenta o
 * estado e as funções de mensagem do produto distinguem "licença" de "perfil sem permissão".
 */
afterEach(() => definirModoDeBloqueio(null));

describe("sinalizarBloqueioDeLicenca", () => {
  it("403 LICENSE_READ_ONLY liga o modo somente leitura", () => {
    sinalizarBloqueioDeLicenca(403, { code: "LICENSE_READ_ONLY" });
    expect(lerModoDeBloqueio()).toBe("read_only");
  });

  it("403 LICENSE_FULL_LOCKOUT liga o Bloqueio Total", () => {
    sinalizarBloqueioDeLicenca(403, { code: "LICENSE_FULL_LOCKOUT" });
    expect(lerModoDeBloqueio()).toBe("full_lockout");
  });

  it("403 de permissão comum e outros status não mexem no modo", () => {
    sinalizarBloqueioDeLicenca(403, { code: "PASSWORD_CHANGE_REQUIRED" });
    sinalizarBloqueioDeLicenca(403, {});
    sinalizarBloqueioDeLicenca(500, { code: "LICENSE_READ_ONLY" });
    expect(lerModoDeBloqueio()).toBeNull();
  });
});

describe("mensagens de erro com 403 de licença", () => {
  const somenteLeitura = new ApiError(
    403,
    "instalação em somente leitura pelo CMSaaS — escrita negada",
    {
      code: "LICENSE_READ_ONLY",
    },
  );
  const bloqueioTotal = new ApiError(
    403,
    "instalação em bloqueio total pelo CMSaaS — acesso suspenso",
    {
      code: "LICENSE_FULL_LOCKOUT",
    },
  );

  it("identifica o modo a partir do ApiError", () => {
    expect(bloqueioDeLicencaDoErro(somenteLeitura)).toBe("read_only");
    expect(bloqueioDeLicencaDoErro(bloqueioTotal)).toBe("full_lockout");
    expect(bloqueioDeLicencaDoErro(new ApiError(403, "Forbidden resource"))).toBeNull();
    expect(bloqueioDeLicencaDoErro(new Error("x"))).toBeNull();
  });

  it("carregar em Bloqueio Total diz acesso suspenso, não 'você não tem acesso'", () => {
    expect(mensagemDeCarregamento(bloqueioTotal, "as tarefas")).toBe(
      "Acesso suspenso pelo administrador da plataforma.",
    );
  });

  it("agir em Somente Leitura diz somente leitura, não 'sem permissão'", () => {
    expect(mensagemDeAcao(somenteLeitura, "criar a tarefa")).toBe(
      "Instalação em somente leitura pelo CMSaaS — não é possível criar a tarefa.",
    );
  });

  it("403 de permissão comum mantém a frase de perfil", () => {
    const erro = new ApiError(403, "Forbidden resource", { code: "FORBIDDEN" });
    expect(mensagemDeAcao(erro, "criar a tarefa")).toBe(
      "Você não tem permissão para criar a tarefa.",
    );
    expect(mensagemDeCarregamento(erro, "as tarefas")).toBe("Você não tem acesso às tarefas.");
  });
});
