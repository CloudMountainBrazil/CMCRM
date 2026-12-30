import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import type { OpportunityListItemDto } from "../../api/opportunities.js";

const correctSaleDate = vi.fn().mockResolvedValue({});
vi.mock("../../api/opportunities.js", () => ({ correctSaleDate }));
const { ClosedBanner } = await import("./DataDaVenda.js");

const ganha = {
  id: "opp-1",
  status: "ganha",
  value: "1000",
  currency: "BRL",
  outcomeReason: null,
  saleClosedAt: "2020-03-10T12:00:00.000Z",
} as unknown as OpportunityListItemDto;

describe("data da venda na ficha ganha", () => {
  it("mostra a data e a correção de mês anterior pede justificativa", async () => {
    render(<ClosedBanner rotulo="Ganha" opportunity={ganha} podeCorrigir onCorrigida={vi.fn()} />);
    expect(screen.getByText(/Venda em 10\/03\/2020/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Corrigir data" }));
    fireEvent.change(screen.getByLabelText("Data em que a venda foi fechada"), {
      target: { value: "2020-04-02" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Salvar data" }));
    expect(correctSaleDate).not.toHaveBeenCalled();
    fireEvent.change(screen.getByLabelText("Justificativa"), {
      target: { value: "Data do contrato" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Salvar data" }));
    await waitFor(() =>
      expect(correctSaleDate).toHaveBeenCalledWith("opp-1", {
        effectiveCloseDate: "2020-04-02",
        justification: "Data do contrato",
      }),
    );
  });

  it("sem permissão de escrita não há botão", () => {
    render(
      <ClosedBanner
        rotulo="Ganha"
        opportunity={ganha}
        podeCorrigir={false}
        onCorrigida={vi.fn()}
      />,
    );
    expect(screen.queryByRole("button", { name: "Corrigir data" })).toBeNull();
  });
});
