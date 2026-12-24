import { describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { CompanySearchField } from "./CompanySearchField.js";

vi.mock("../../api/companies.js", () => ({
  listCompanies: vi.fn().mockResolvedValue([{ id: "c1", name: "Hospital Serra Clara" }]),
}));

describe("CompanySearchField", () => {
  it("continua listando quando o foco sai e volta antes de a lista fechar", async () => {
    vi.useFakeTimers();
    render(<CompanySearchField placeholder="empresa" onSelect={() => {}} />);
    const campo = screen.getByPlaceholderText("empresa");

    // O menu "Criar" devolve o foco ao botão no mesmo instante em que o diálogo o toma.
    fireEvent.focus(campo);
    fireEvent.blur(campo);
    fireEvent.focus(campo);
    fireEvent.change(campo, { target: { value: "Hosp" } });
    await act(() => vi.advanceTimersByTimeAsync(600));

    expect(screen.getByRole("button", { name: "Hospital Serra Clara" })).toBeTruthy();
    vi.useRealTimers();
  });
});
