import { describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { FilterBar } from "./FilterBar";

describe("FilterBar", () => {
  it("chama onSearchChange ao digitar na busca", async () => {
    const user = userEvent.setup();
    const onSearchChange = vi.fn();
    render(
      <FilterBar searchValue="" onSearchChange={onSearchChange} searchLabel="Buscar empresas" />,
    );

    await user.type(screen.getByRole("searchbox", { name: "Buscar empresas" }), "Atlas");

    expect(onSearchChange).toHaveBeenCalledTimes(5);
    expect(onSearchChange).toHaveBeenLastCalledWith("s");
  });

  it("renderiza filtros e ações adicionais", () => {
    render(
      <FilterBar actions={<button type="button">Novo</button>}>
        <span>Filtro extra</span>
      </FilterBar>,
    );

    expect(screen.getByText("Filtro extra")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Novo" })).toBeTruthy();
  });

  it("não renderiza a busca quando onSearchChange não é informado", () => {
    render(<FilterBar />);
    expect(screen.queryByRole("searchbox")).toBeNull();
  });
});
