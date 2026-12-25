import { fireEvent, render, screen } from "@testing-library/react";
import { useState } from "react";
import { describe, expect, it } from "vitest";
import { DataTable } from "../pages/tasks/ui.js";

function Aberto() {
  const [aberto, setAberto] = useState(false);
  return (
    <button type="button" onClick={() => setAberto(true)}>
      {aberto ? "janela aberta" : "Editar"}
    </button>
  );
}

// Colunas novas a cada chamada, como numa tela que redesenha.
const tabela = () => (
  <DataTable
    columns={[{ id: "acoes", header: "", cell: () => <Aberto /> }]}
    data={[{ id: "1" }]}
    getRowId={(linha: { id: string }) => linha.id}
    caption="t"
  />
);

const fontes = import.meta.glob("../**/*.tsx", {
  eager: true,
  query: "?raw",
  import: "default",
}) as Record<string, string>;

describe("célula de tabela", () => {
  it("o que está aberto na linha sobrevive ao redesenho da tela", () => {
    const { rerender } = render(tabela());
    fireEvent.click(screen.getByRole("button", { name: "Editar" }));
    rerender(tabela());
    expect(screen.getByRole("button").textContent).toBe("janela aberta");
  });

  it("nenhuma tabela monta a célula com flexRender", () => {
    const achados = Object.entries(fontes)
      .filter(([, texto]) => texto.includes("flexRender(cell.column.columnDef.cell"))
      .map(([arquivo]) => arquivo);
    expect(achados).toEqual([]);
  });
});
