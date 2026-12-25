import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { OpportunityCardContent } from "./OpportunityCard.js";

describe("cartão do Kanban, quem é o dono", () => {
  it("as iniciais e o nome são da mesma pessoa; o pré-vendas vem rotulado", () => {
    render(
      <OpportunityCardContent
        riskLevel="baixo"
        opportunity={
          {
            name: "Negócio",
            companyName: "Empresa",
            value: "10",
            currency: "BRL",
            status: "aberta",
            ownerName: "Mariana Costa",
            presalesUserName: "Rafael Albuquerque",
          } as never
        }
      />,
    );
    expect(screen.getByText("MC").parentElement?.textContent).toContain("MCMariana Costa");
    expect(screen.getByText("Pré-vendas: Rafael Albuquerque")).toBeTruthy();
  });
});
