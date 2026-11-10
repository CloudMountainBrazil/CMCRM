import { describe, expect, it } from "vitest";
import { render, screen } from "@testing-library/react";
import { NENHUM_CAMPO_PERSONALIZADO, Select } from "./CompaniesPage.js";

/**
 * CMCRM-F4-002 (QA F4, reteste R2): o Radix Select reserva `value=""` pra "nada selecionado" —
 * `Select.Value` ignora o item correspondente e cai no placeholder (em branco) mesmo havendo
 * um item com `value=""` e rótulo "Campo personalizado: nenhum". Isso só aparecia certo com o
 * menu ABERTO (lista de opções), nunca no gatilho fechado. A correção trocou o sentinela de ""
 * para `NENHUM_CAMPO_PERSONALIZADO` ("nenhum") em todo `CompaniesPage.tsx` — `Select` em si é
 * genérico e exportado só para este teste (sem mudar comportamento), mesma convenção de
 * `DedupSection` em `AdminDuplicatesPage.test.tsx`.
 */
describe("Select (CompaniesPage) — sentinela de 'nenhum' do filtro de campo personalizado", () => {
  it("NENHUM_CAMPO_PERSONALIZADO não é a string vazia (o sentinela reservado do Radix Select)", () => {
    expect(NENHUM_CAMPO_PERSONALIZADO).not.toBe("");
  });

  it("mostra o rótulo do item 'nenhum' com o menu fechado, sem nunca abri-lo", () => {
    render(
      <Select
        aria-label="Filtrar por campo personalizado"
        value={NENHUM_CAMPO_PERSONALIZADO}
        options={[
          { value: NENHUM_CAMPO_PERSONALIZADO, label: "Campo personalizado: nenhum" },
          { value: "custom-1", label: "Setor" },
        ]}
      />,
    );

    const trigger = screen.getByRole("combobox", { name: "Filtrar por campo personalizado" });
    expect(trigger).toHaveTextContent("Campo personalizado: nenhum");
  });

  it('value="" (sentinela reservado do Radix) continua em branco com o menu fechado — por isso a correção não usa mais ""', () => {
    render(
      <Select
        aria-label="Filtrar por campo personalizado"
        value=""
        options={[
          { value: "", label: "Campo personalizado: nenhum" },
          { value: "custom-1", label: "Setor" },
        ]}
      />,
    );

    const trigger = screen.getByRole("combobox", { name: "Filtrar por campo personalizado" });
    expect(trigger).toHaveTextContent("");
  });

  it("troca para o rótulo do item escolhido quando value aponta pra outro item", () => {
    render(
      <Select
        aria-label="Filtrar por campo personalizado"
        value="custom-1"
        options={[
          { value: NENHUM_CAMPO_PERSONALIZADO, label: "Campo personalizado: nenhum" },
          { value: "custom-1", label: "Setor" },
        ]}
      />,
    );

    const trigger = screen.getByRole("combobox", { name: "Filtrar por campo personalizado" });
    expect(trigger).toHaveTextContent("Setor");
  });
});
