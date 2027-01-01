import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { ProposalItemsTable } from "./ProposalItemsTable.js";

/** LOTE16 (PAR-TELA-D): quantidade × unitário e total da linha. */
const abrir = (unitPrice: string, lineTotal: string) =>
  render(
    <ProposalItemsTable
      items={[
        {
          id: "i1",
          description: "Switch",
          quantity: "7",
          unitPrice,
          discountPercent: "0",
          lineTotal,
        } as never,
      ]}
      currency="BRL"
      totalValue={lineTotal}
      legenda="Itens"
    />,
  );

describe("unitário arredondado", () => {
  it("diferença de centavos é explicada sem mudar valor", () => {
    abrir("1314.82", "9203.72");
    expect(screen.getByTestId("proposta-unitario-arredondado")).toHaveTextContent("arredondado");
    expect(document.body.textContent).toContain("1.314,82");
    expect(document.body.textContent).toContain("9.203,72");
  });

  it("conta que fecha não tem nota", () => {
    abrir("1314.82", "9203.74");
    expect(screen.queryByTestId("proposta-unitario-arredondado")).toBeNull();
  });

  it("diferença maior que o arredondamento não é chamada de arredondamento", () => {
    abrir("1234.57", "9203.72");
    expect(screen.queryByTestId("proposta-unitario-arredondado")).toBeNull();
  });
});
