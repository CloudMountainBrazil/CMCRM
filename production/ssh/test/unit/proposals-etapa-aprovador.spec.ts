import { describe, expect, it } from "vitest";
import {
  etapasAprovadasDaVersao,
  nomeDeQuemAprovouAEtapa,
  papelDeQuemAprovouAEtapa,
} from "../../src/modules/proposals/proposals.service.js";

/** CRM-FINAL1 D3: o nome de quem aprovou cada etapa (campo opcional do evento). */
describe("nomeDeQuemAprovouAEtapa", () => {
  it("usa details.approver_name quando o Pre-Sales o declara (vale mais que o ator)", () => {
    expect(nomeDeQuemAprovouAEtapa({ step: 1, approver_name: " Mariana Costa " }, "Sistema")).toBe(
      "Mariana Costa",
    );
  });
  it("sem o campo, cai no ator do evento", () => {
    expect(nomeDeQuemAprovouAEtapa({ step: 1 }, "Carlos Lima")).toBe("Carlos Lima");
  });
  it("sem campo e sem ator, null (a tela mostra a etapa sem nome)", () => {
    expect(nomeDeQuemAprovouAEtapa({ step: 2 }, null)).toBeNull();
    expect(nomeDeQuemAprovouAEtapa(null, null)).toBeNull();
    expect(nomeDeQuemAprovouAEtapa({ approver_name: "   " }, "  ")).toBeNull();
  });
});

/** CRM-FINAL2 D3/D4: papel na etapa; a última etapa (e o `proposal_ready` depois) sem duplicar. */
describe("etapasAprovadasDaVersao", () => {
  const ev = (details: Record<string, unknown>, quando: string) => ({
    approvedByName: null,
    approvedAt: new Date(quando),
    details,
  });
  it("papel opcional: só vale texto não vazio", () => {
    expect(papelDeQuemAprovouAEtapa({ approver_role: " Diretor " })).toBe("Diretor");
    expect(papelDeQuemAprovouAEtapa({ approver_role: "  " })).toBeNull();
    expect(papelDeQuemAprovouAEtapa({})).toBeNull();
  });
  it("etapa 1, etapa 2 de 2 e reenvio da 2: duas linhas, com papel, da versão pedida", () => {
    const linhas = etapasAprovadasDaVersao(
      [
        ev(
          {
            proposal_version: 2,
            step: 1,
            steps_total: 2,
            approver_name: "Ana",
            approver_role: "Gerente",
          },
          "2026-12-08T10:00:00Z",
        ),
        ev(
          {
            proposal_version: 2,
            step: 2,
            steps_total: 2,
            approver_name: "Beto",
            approver_role: "Diretor",
          },
          "2026-12-08T10:05:00Z",
        ),
        ev(
          {
            proposal_version: 2,
            step: 2,
            steps_total: 2,
            approver_name: "Beto",
            approver_role: "Diretor",
          },
          "2026-12-08T10:06:00Z",
        ),
        ev(
          { proposal_version: 1, step: 1, steps_total: 1, approver_name: "Outra versão" },
          "2026-12-08T09:00:00Z",
        ),
      ],
      2,
    );
    expect(linhas.map((l) => [l.step, l.stepsTotal, l.approvedByName, l.approverRole])).toEqual([
      [1, 2, "Ana", "Gerente"],
      [2, 2, "Beto", "Diretor"],
    ]);
  });
});
