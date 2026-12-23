import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";

vi.mock("../../api/users-teams.js", () => ({
  listUsers: () => Promise.resolve([{ id: "u1", name: "Vítor Fictício" }]),
}));
vi.mock("../../api/pipelines.js", async (original) => ({
  ...(await original<typeof import("../../api/pipelines.js")>()),
  listPipelines: () =>
    Promise.resolve([{ id: "p1", name: "Vendas", stages: [{ id: "e1", name: "Proposta" }] }]),
}));
vi.mock("../../api/verticals.js", () => ({
  listVerticals: () => Promise.resolve([{ id: "v1", name: "Saúde" }]),
}));
vi.mock("../../shared/CustomFieldsSection.js", () => ({
  useCustomFieldDefinitions: () => [],
}));

const { CondicaoDaRegra } = await import("./CondicaoDaRegra.js");

const montar = (original: Record<string, unknown> | null) => {
  const onChange = vi.fn();
  render(
    <CondicaoDaRegra
      entidade="opportunity"
      gatilho="mudanca_etapa"
      original={original}
      editada={null}
      onChange={onChange}
    />,
  );
  return onChange;
};

describe("CondicaoDaRegra", () => {
  it("abre a condição gravada em campos, com o nome do valor de lista", async () => {
    const onChange = montar({
      any: [
        { field: "stage_id", op: "eq", value: "e1" },
        { field: "probability", op: "gte", value: 60 },
      ],
    });
    expect(await screen.findByRole("combobox", { name: "Valor 1" })).toHaveTextContent("Proposta");
    fireEvent.change(screen.getByLabelText("Valor 2"), { target: { value: "70" } });
    expect(onChange).toHaveBeenLastCalledWith({
      combinador: "any",
      linhas: [
        { field: "stage_id", op: "eq", value: "e1", tipo: "lista" },
        { field: "probability", op: "gte", value: "70", tipo: "numero" },
      ],
    });
  });

  it("o que não cabe nos campos aparece em texto e só muda a pedido", async () => {
    const onChange = montar({
      all: [
        { field: "vertical_id", op: "eq", value: "v1" },
        {
          any: [
            { field: "owner_user_id", op: "eq", value: "u1" },
            { field: "name", op: "is_null" },
          ],
        },
      ],
    });
    expect(await screen.findByTestId("auto-condition-frase")).toHaveTextContent(
      "Vertical é igual a “Saúde” e (Responsável é igual a “Vítor Fictício” ou Nome está vazio)",
    );
    expect(onChange).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Substituir por campos" }));
    expect(onChange).toHaveBeenCalledWith({ combinador: "all", linhas: [] });
  });
});
