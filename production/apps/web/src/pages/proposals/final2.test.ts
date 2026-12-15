import { describe, expect, it } from "vitest";
import { rotuloDoStatusDaProposta, versaoExibida } from "./format.js";
import { frasesDasEtapas } from "./ProposalsPanel.js";
import type { ProposalPresalesOriginDto } from "../../api/proposals.js";

/** CRM-FINAL2: versão do Pre-Sales, estado dos eventos, papel na linha da etapa. */
describe("proposta do Pre-Sales no cartão", () => {
  it("D1: mostra a versão do Pre-Sales (v2), não a ordem no CRM (v4); a do CRM fica para o que nasceu no CRM", () => {
    expect(versaoExibida({ version: 4, origin: "presales", presalesVersion: 2 })).toBe(2);
    expect(versaoExibida({ version: 4, origin: "crm" })).toBe(4);
    expect(versaoExibida({ version: 4, origin: "presales", presalesVersion: null })).toBe(4);
  });
  it("D1: o rótulo é o estado que o Pre-Sales vive, não 'Rascunho' para sempre", () => {
    const base = { status: "rascunho" as const, origin: "presales" as const };
    expect(rotuloDoStatusDaProposta({ ...base, presalesEstado: "draft" })).toBe("Rascunho");
    expect(rotuloDoStatusDaProposta({ ...base, presalesEstado: "in_approval" })).toBe(
      "Em aprovação no Pre-Sales",
    );
    expect(rotuloDoStatusDaProposta({ ...base, presalesEstado: "approved" })).toBe(
      "Aprovada no Pre-Sales",
    );
    expect(rotuloDoStatusDaProposta({ status: "enviada", origin: "presales" })).toBe(
      "Entregue pelo Pre-Sales",
    );
    expect(rotuloDoStatusDaProposta({ status: "rascunho", origin: "crm" })).toBe("Rascunho");
  });
  it("D3/D4: 'Etapa N de M aprovada por <nome> (<papel>) em <data>', inclusive a última", () => {
    const origem = {
      approvals: [
        {
          step: 1,
          stepsTotal: 2,
          approvedByName: "Ana",
          approverRole: "Gerente",
          approvedAt: "2026-12-08T10:00:00Z",
        },
        {
          step: 2,
          stepsTotal: 2,
          approvedByName: "Beto",
          approverRole: null,
          approvedAt: "2026-12-08T10:05:00Z",
        },
      ],
    } as unknown as ProposalPresalesOriginDto;
    const f = frasesDasEtapas(origem);
    expect(f[0]).toMatch(/^Etapa 1 de 2 aprovada por Ana \(Gerente\) em /u);
    expect(f[1]).toMatch(/^Etapa 2 de 2 aprovada por Beto em /u);
  });
  it("HML87: a hora da aprovação é a de São Paulo (shared/datetime), não a do navegador", () => {
    const origem = {
      approvals: [
        {
          step: 1,
          stepsTotal: 1,
          approvedByName: "Ana",
          approverRole: null,
          approvedAt: "2026-12-15T01:18:19Z",
        },
      ],
    } as unknown as ProposalPresalesOriginDto;
    // 01:18:19 UTC = 22:18:19 do dia 14 em São Paulo (UTC-3), a mesma hora do Histórico.
    expect(frasesDasEtapas(origem)[0]).toBe(
      "Etapa 1 de 1 aprovada por Ana em 14/12/2026, 22:18:19.",
    );
  });
});
