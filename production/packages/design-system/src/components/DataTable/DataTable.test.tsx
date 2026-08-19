import { describe, expect, it, vi } from "vitest";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ColumnDef } from "@tanstack/react-table";
import { DataTable } from "./DataTable";

interface Row {
  id: string;
  name: string;
  value: number;
}

const rows: Row[] = [
  { id: "1", name: "Beta", value: 20 },
  { id: "2", name: "Alfa", value: 10 },
  { id: "3", name: "Gama", value: 30 },
];

const columns: ColumnDef<Row>[] = [
  { accessorKey: "name", header: "Nome" },
  { accessorKey: "value", header: "Valor", meta: { align: "right" } },
];

function bodyRowTexts() {
  const rowgroups = screen.getAllByRole("rowgroup");
  const tbody = rowgroups[rowgroups.length - 1];
  if (!tbody) throw new Error("tbody não encontrado");
  return within(tbody)
    .getAllByRole("row")
    .map((row) => row.textContent);
}

describe("DataTable", () => {
  it("renderiza cabeçalhos e linhas", () => {
    render(<DataTable columns={columns} data={rows} />);
    expect(screen.getByRole("columnheader", { name: /nome/i })).toBeTruthy();
    expect(screen.getByText("Beta")).toBeTruthy();
    expect(screen.getByText("Gama")).toBeTruthy();
  });

  it("mostra mensagem de vazio quando não há linhas", () => {
    render(<DataTable columns={columns} data={[]} emptyMessage="Nada por aqui" />);
    expect(screen.getByText("Nada por aqui")).toBeTruthy();
  });

  it("ordena ao clicar no cabeçalho da coluna", async () => {
    const user = userEvent.setup();
    render(<DataTable columns={columns} data={rows} />);

    expect(bodyRowTexts()[0]).toContain("Beta");

    await user.click(screen.getByRole("button", { name: /nome/i }));
    expect(bodyRowTexts()[0]).toContain("Alfa");

    await user.click(screen.getByRole("button", { name: /nome/i }));
    expect(bodyRowTexts()[0]).toContain("Gama");
  });

  it("seleciona linhas e reporta via onSelectionChange", async () => {
    const user = userEvent.setup();
    const onSelectionChange = vi.fn();
    render(
      <DataTable columns={columns} data={rows} selectable onSelectionChange={onSelectionChange} />,
    );

    await user.click(screen.getByRole("checkbox", { name: "Selecionar linha 1" }));

    expect(onSelectionChange).toHaveBeenCalledWith([rows[0]]);
  });

  it("pagina os resultados", async () => {
    const user = userEvent.setup();
    render(<DataTable columns={columns} data={rows} pageSize={2} />);

    expect(screen.getByText("Beta")).toBeTruthy();
    expect(screen.queryByText("Gama")).toBeNull();

    const nextButton = screen.getByRole("button", { name: "Próxima" });
    const prevButton = screen.getByRole("button", { name: "Anterior" });
    expect((prevButton as HTMLButtonElement).disabled).toBe(true);

    await user.click(nextButton);

    expect(screen.getByText("Gama")).toBeTruthy();
    expect(screen.queryByText("Beta")).toBeNull();
    expect((nextButton as HTMLButtonElement).disabled).toBe(true);
  });

  it("abre a linha pelo teclado (Enter) quando onRowClick é informado", async () => {
    const user = userEvent.setup();
    const onRowClick = vi.fn();
    render(<DataTable columns={columns} data={rows} onRowClick={onRowClick} />);

    const row = screen.getByRole("row", { name: /abrir detalhes da linha 1/i });
    row.focus();
    await user.keyboard("{Enter}");

    expect(onRowClick).toHaveBeenCalledWith(rows[0]);
  });
});
