import { describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import { ShellDataContext } from "../../shell/ShellDataContext.js";
import type { ShellData } from "../../shell/useSession.js";

vi.mock("../../shared/permissao.js", async (original) => ({
  ...(await original<typeof import("../../shared/permissao.js")>()),
  useCapacidadeDaSessao: () => null,
}));

const { ReportsPage } = await import("./ReportsPage.js");

describe("ReportsPage com a sessão em falha", () => {
  it("diz o que houve e oferece nova tentativa, em vez de ficar em branco", () => {
    const casca = {
      indisponivel: true,
      motivoDaIndisponibilidade: "Não foi possível carregar os dados da organização.",
    } as ShellData;
    render(
      <ShellDataContext.Provider value={casca}>
        <ReportsPage />
      </ShellDataContext.Provider>,
    );
    expect(screen.getByRole("alert")).toHaveTextContent("Não foi possível carregar");
    expect(screen.getByRole("button", { name: "Tentar de novo" })).toBeInTheDocument();
  });
});
