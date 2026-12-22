import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import type { CompanyDetailDto } from "../../api/companies.js";
import type { CompanyEnrichmentDto } from "../../api/enrichment.js";

/**
 * CRM-F3N (ordem do dono, 07/12/2026: "Só não mostrar"): sem a Econodata configurada, nenhuma
 * linha do cartão de enriquecimento a cita. Com ela configurada, o comportamento anterior fica.
 */
const { getEnrichmentMock } = vi.hoisted(() => ({ getEnrichmentMock: vi.fn() }));

vi.mock("../../api/enrichment.js", async () => {
  const real =
    await vi.importActual<typeof import("../../api/enrichment.js")>("../../api/enrichment.js");
  return { ...real, getCompanyEnrichment: getEnrichmentMock };
});
vi.mock("../../shell/useSession.js", () => ({
  useShellData: () => ({ user: null }),
  temCapacidade: () => true,
}));

import { CompanyEnrichmentCard, semEconodataNaRodada } from "./CompanyEnrichmentCard.js";

const empresa = { id: "c1", name: "Petrobras", taxId: "33000167000101" } as CompanyDetailDto;

function dto(over: Partial<CompanyEnrichmentDto> & { configurada: boolean }): CompanyEnrichmentDto {
  return {
    companyId: "c1",
    fields: [],
    latestRun: null,
    quota: {
      monthlyTokenCap: null,
      currentMonthTokens: 0,
      remaining: null,
      usageMonth: null,
      refreshDays: 30,
      econodataConfigured: over.configurada,
      decisionMakersEnabled: false,
      providerBalance: null,
      providerBalanceError: null,
    },
    ...over,
  };
}

const rodadaAntiga = {
  id: "r1",
  status: "parcial",
  triggerType: "manual",
  sources: ["brasilapi"],
  buckets: [],
  estimatedTokens: null,
  tokensCharged: 0,
  fieldsWritten: 12,
  fieldsSkippedManual: 0,
  errorMessage:
    "Econodata não configurada para esta organização (Administração › Integrações) — só os dados da Receita Federal foram atualizados",
  startedAt: "2026-12-07T15:00:00.000Z",
  finishedAt: "2026-12-07T15:00:02.000Z",
};

describe("CompanyEnrichmentCard — Econodata escondida enquanto não configurada", () => {
  beforeEach(() => getEnrichmentMock.mockReset());

  it("não configurada: estado vazio e linha de cota só falam da Receita Federal", async () => {
    getEnrichmentMock.mockResolvedValue(dto({ configurada: false }));
    const { container } = render(<CompanyEnrichmentCard company={empresa} />);
    expect(
      await screen.findByText(/consultar os dados públicos da Receita Federal\./),
    ).toBeTruthy();
    expect(screen.getByText("Fonte: dados públicos da Receita Federal.")).toBeTruthy();
    expect(container.textContent ?? "").not.toMatch(/econodata/i);
  });

  it("não configurada: rodada antiga 'parcial' pela Econodata aparece Concluída e sem a frase", async () => {
    getEnrichmentMock.mockResolvedValue(dto({ configurada: false, latestRun: rodadaAntiga }));
    const { container } = render(<CompanyEnrichmentCard company={empresa} />);
    expect(await screen.findByText("Concluído")).toBeTruthy();
    expect(screen.queryByText("Parcial")).toBeNull();
    expect(container.textContent ?? "").not.toMatch(/econodata/i);
  });

  it("não configurada: falha real de outra fonte continua Parcial, sem a parte da Econodata", () => {
    const r = semEconodataNaRodada({
      ...rodadaAntiga,
      errorMessage: `Receita Federal: timeout | ${rodadaAntiga.errorMessage}`,
    });
    expect(r.status).toBe("parcial");
    expect(r.errorMessage).toBe("Receita Federal: timeout");
  });

  it("configurada: o comportamento atual fica (menciona a Econodata e mantém o Parcial)", async () => {
    getEnrichmentMock.mockResolvedValue(
      dto({
        configurada: true,
        latestRun: { ...rodadaAntiga, errorMessage: "Econodata: saldo insuficiente" },
      }),
    );
    render(<CompanyEnrichmentCard company={empresa} />);
    expect(await screen.findByText("Parcial")).toBeTruthy();
    expect(screen.getByText("Econodata: saldo insuficiente")).toBeTruthy();
    expect(screen.getByText(/consultar a Receita Federal e a Econodata\./)).toBeTruthy();
  });
});
