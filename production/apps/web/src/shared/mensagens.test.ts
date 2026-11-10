import { describe, expect, it } from "vitest";
import { ApiError, SEM_RESPOSTA_DO_SERVIDOR } from "../api/client.js";
import { mensagemDeAcao, mensagemDeCarregamento } from "./mensagens.js";

/**
 * CMCRM-F4-012 (QA F4, 10/11/2026): `mensagemDeCarregamento` tratava 429 igual a qualquer
 * outra falha ("Não foi possível carregar os dados da organização.") quando o backend já diz
 * a causa real e o tempo exato de espera (`RateLimitBucketStore`). `mensagemDeAcao` já
 * preservava a mensagem do backend para qualquer status não-403/não-rede (ver o cabeçalho de
 * `mensagens.ts`), então o 429 de uma AÇÃO ("POST /users/:id/role") já saía certo — só o
 * CARREGAMENTO precisava do mesmo tratamento.
 */
describe("mensagemDeCarregamento — 429 preserva a mensagem real do backend (CMCRM-F4-012)", () => {
  it("429 devolve a mensagem do backend (causa + tempo de espera), não o genérico", () => {
    const erro = new ApiError(
      429,
      "limite de requisições atingido (600 a cada 60s) — tente novamente em 21s",
    );
    expect(mensagemDeCarregamento(erro, "os dados da organização")).toBe(
      "limite de requisições atingido (600 a cada 60s) — tente novamente em 21s",
    );
  });

  it("403 continua com a frase de permissão própria, não a mensagem crua do backend", () => {
    const erro = new ApiError(403, "Forbidden resource");
    expect(mensagemDeCarregamento(erro, "as aprovações")).toBe(
      "Você não tem acesso às aprovações.",
    );
  });

  it("sem resposta do servidor continua com a frase própria", () => {
    const erro = new ApiError(SEM_RESPOSTA_DO_SERVIDOR, "não foi possível falar com o servidor");
    expect(mensagemDeCarregamento(erro, "o pipeline")).toBe(
      "Não foi possível falar com o servidor para carregar o pipeline. Verifique a conexão e tente de novo.",
    );
  });

  it("500 genérico continua com a frase padrão, sem vazar o texto interno do backend", () => {
    const erro = new ApiError(500, "Internal server error");
    expect(mensagemDeCarregamento(erro, "os relatórios")).toBe(
      "Não foi possível carregar os relatórios.",
    );
  });

  it("mensagemDeAcao já preservava 429 (comportamento inalterado, só confirmando)", () => {
    const erro = new ApiError(
      429,
      "limite de requisições atingido (600 a cada 60s) — tente novamente em 21s",
    );
    expect(mensagemDeAcao(erro, "promover este usuário")).toBe(
      "limite de requisições atingido (600 a cada 60s) — tente novamente em 21s",
    );
  });
});
