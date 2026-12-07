import { afterEach, describe, expect, it } from "vitest";
import { ApiError } from "../api/client.js";
import {
  lerVerificacaoIndisponivel,
  sinalizarLicencaVerificada,
  verificacaoDeLicencaIndisponivelDoErro,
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
afterEach(() => {
  definirModoDeBloqueio(null);
  sinalizarLicencaVerificada();
});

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

/** CRM-F (acréscimo, efeito do CRM-C): o 503 fail-closed não é suspensão e passa sozinho. */
describe("503 LICENSE_CHECK_UNAVAILABLE (verificação de licença indisponível)", () => {
  it("liga o estado próprio, sem mexer no modo de bloqueio (somente leitura/total)", () => {
    sinalizarBloqueioDeLicenca(503, { code: "LICENSE_CHECK_UNAVAILABLE" });
    expect(lerVerificacaoIndisponivel()).toBe(true);
    expect(lerModoDeBloqueio()).toBeNull();
  });

  it("a primeira resposta boa limpa o estado", () => {
    sinalizarBloqueioDeLicenca(503, { code: "LICENSE_CHECK_UNAVAILABLE" });
    sinalizarLicencaVerificada();
    expect(lerVerificacaoIndisponivel()).toBe(false);
  });

  it("503 comum e 403 de suspensão não são o estado novo", () => {
    sinalizarBloqueioDeLicenca(503, {});
    sinalizarBloqueioDeLicenca(403, { code: "LICENSE_READ_ONLY" });
    expect(lerVerificacaoIndisponivel()).toBe(false);
    expect(lerModoDeBloqueio()).toBe("read_only");
  });

  it("a mensagem da tela diz o que houve, nem 'sem permissão' nem falha genérica", () => {
    const erro = new ApiError(503, "x", { code: "LICENSE_CHECK_UNAVAILABLE" });
    expect(verificacaoDeLicencaIndisponivelDoErro(erro)).toBe(true);
    expect(mensagemDeCarregamento(erro, "as empresas")).toMatch(/verificar a licença/);
    expect(mensagemDeAcao(erro, "salvar a empresa")).toMatch(/verificar a licença/);
    expect(mensagemDeCarregamento(new ApiError(503, "x"), "as empresas")).toBe(
      "Não foi possível carregar as empresas.",
    );
  });
});
