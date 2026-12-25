import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { EditarAlcadasDialog } from "./EditarAlcadasDialog.js";

describe("alçadas: todo campo tem rótulo à vista", () => {
  it("mostra De, Até, Quem decide e Prazo (horas)", () => {
    render(
      <EditarAlcadasDialog
        faixas={[
          {
            minPercent: "10",
            maxPercent: "20",
            autoApprove: false,
            requiredCapability: "approvals.decide",
            deadlineHours: 24,
          } as never,
        ]}
        onFechar={() => undefined}
        onSalvo={async () => undefined}
      />,
    );
    for (const rotulo of ["De (%)", "Até (%)", "Quem decide", "Prazo (horas)"]) {
      expect(screen.getByText(rotulo)).toBeVisible();
    }
  });
});
