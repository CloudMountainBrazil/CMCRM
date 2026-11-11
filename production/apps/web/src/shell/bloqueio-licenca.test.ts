import { createElement } from "react";
import { act, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { AcessoSuspenso } from "../pages/AppShellLayout.js";
import {
  DICA_SOMENTE_LEITURA,
  definirModoDeBloqueio,
  TEXTO_DO_BLOQUEIO,
  useEscritaBloqueada,
} from "../shared/licenca.js";

/**
 * QA F4 B-F4-003/B-F4-005 — componentes: o botão de escrita acompanha o modo da licença e o
 * Bloqueio Total tem UM estado com o motivo da faixa. Sem JSX de propósito (arquivo `.ts`).
 */
afterEach(() => definirModoDeBloqueio(null));

function BotaoDeEscrita() {
  const escrita = useEscritaBloqueada();
  return createElement(
    "button",
    { type: "button", disabled: escrita.desabilitado, title: escrita.dica },
    "+ Tarefa",
  );
}

describe("botão de escrita sob o modo da licença", () => {
  it("habilitado e sem dica quando nada está bloqueado", () => {
    render(createElement(BotaoDeEscrita));
    const botao = screen.getByRole("button", { name: "+ Tarefa" });
    expect(botao).toBeEnabled();
    expect(botao).not.toHaveAttribute("title");
  });

  it("desabilitado com a dica 'Instalação em somente leitura' em read_only", () => {
    definirModoDeBloqueio("read_only");
    render(createElement(BotaoDeEscrita));
    const botao = screen.getByRole("button", { name: "+ Tarefa" });
    expect(botao).toBeDisabled();
    expect(botao).toHaveAttribute("title", DICA_SOMENTE_LEITURA);
  });

  it("reage a um 403 que chega depois da montagem", () => {
    render(createElement(BotaoDeEscrita));
    expect(screen.getByRole("button", { name: "+ Tarefa" })).toBeEnabled();
    act(() => definirModoDeBloqueio("read_only"));
    expect(screen.getByRole("button", { name: "+ Tarefa" })).toBeDisabled();
  });
});

describe("Bloqueio Total", () => {
  it("mostra um estado único com o motivo da faixa, sem 'sem acesso' nem lista vazia", () => {
    render(createElement(AcessoSuspenso));
    expect(
      screen.getByText("Acesso suspenso pelo administrador da plataforma"),
    ).toBeInTheDocument();
    expect(screen.getByText(TEXTO_DO_BLOQUEIO.full_lockout)).toBeInTheDocument();
    expect(screen.queryByText(/não tem acesso/i)).toBeNull();
  });
});
