import { describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import type { AccountFacts, AccountIntelligencePanelDto } from "../../api/account-intelligence.js";
import type { AccountIntelligencePanelData } from "./AccountIntelligencePanel.js";
import { CompanyIntelligenceOverview } from "./CompanyDetailPage.js";

function buildFacts(): AccountFacts {
  return {
    health: {
      score: 80,
      severity: "saudavel",
      factors: [],
      metrics: {
        openOpportunities: 1,
        openOpportunitiesValue: 10_000,
        openOpportunitiesWithoutNextAction: 0,
        openOpportunitiesOverdueClose: 0,
        openOpportunitiesStale21d: 0,
        wonOpportunities12m: 0,
        lostOpportunities12m: 0,
        contactsTotal: 2,
        contactsWithDecisionRole: 1,
        contactsHostileWithoutPlan: 0,
        daysSinceLastInteraction: 1,
        registrationIrregular: false,
        hasOwner: true,
        openTasks: 0,
        overdueTasks: 0,
        meetings90d: 0,
      },
    },
    risks: [],
    digest: { since: null, isFirstVisit: false, entries: [] },
    whitespace: {
      available: false,
      unavailableReason: "sem dado",
      purchased: [],
      offered: [],
      whitespace: [],
    },
    benchmark: { peerCount: 0, criteria: "", metrics: [] },
    watermarkAt: null,
  };
}

function buildPanel(
  overrides: Partial<AccountIntelligencePanelDto> = {},
): AccountIntelligencePanelDto {
  return {
    facts: buildFacts(),
    generated: null,
    cache: {
      isStale: true,
      staleReason: "nunca_gerado",
      staleLabel: "A análise de IA desta conta ainda não foi gerada.",
      ageHours: null,
    },
    run: null,
    ...overrides,
  };
}

function buildIntelligence(panel: AccountIntelligencePanelDto): AccountIntelligencePanelData {
  return {
    panel,
    loading: false,
    busy: false,
    error: null,
    notice: null,
    handleGenerate: vi.fn(),
    pollRun: vi.fn(),
    setError: vi.fn(),
    setNotice: vi.fn(),
  };
}

/**
 * Achado da revisão de UX (item C3 do roadmap, Fase 1): no estado "nunca gerado" o backend marca
 * `cache.isStale = true` com `staleReason: "nunca_gerado"` (contrato documentado em
 * `account-intelligence.service.ts`) — o MESMO sinal que também significa "cache velho de
 * verdade". A Visão geral não pode repetir duas vezes "não tem análise": o banner já cobre a
 * ação, o staleLabel e os cards de IA (que só dizem "Depende da análise de IA.") não deveriam
 * aparecer. O Health score, por vir do banco, continua.
 */
describe("CompanyIntelligenceOverview — estado sem análise (C3)", () => {
  it("sem análise: mostra só o banner, sem staleLabel e sem os cards de SOW/poder de compra; Health score continua", () => {
    render(
      <CompanyIntelligenceOverview
        intelligence={buildIntelligence(buildPanel())}
        onOpenIntelligenceTab={vi.fn()}
      />,
    );

    expect(screen.getByText(/Sem análise ainda/)).toBeInTheDocument();
    expect(
      screen.queryByText("A análise de IA desta conta ainda não foi gerada."),
    ).not.toBeInTheDocument();
    expect(screen.queryByText("Share of Wallet")).not.toBeInTheDocument();
    expect(screen.queryByText("Poder de compra")).not.toBeInTheDocument();
    expect(screen.getByText("Health score da conta")).toBeInTheDocument();
  });

  it("análise existente e velha por idade: mostra o aviso de cache velho e os três cards", () => {
    const panel = buildPanel({
      generated: {
        sections: {},
        evidence: null,
        confidence: null,
        generatedAt: "2026-08-01T00:00:00.000Z",
        model: "modelo-x",
        costUsd: 0,
      },
      cache: {
        isStale: true,
        staleReason: "idade",
        staleLabel: "A análise foi gerada há 90 dias.",
        ageHours: 2160,
      },
    });

    render(
      <CompanyIntelligenceOverview
        intelligence={buildIntelligence(panel)}
        onOpenIntelligenceTab={vi.fn()}
      />,
    );

    expect(screen.getByText("A análise foi gerada há 90 dias.")).toBeInTheDocument();
    expect(screen.getByText("Share of Wallet")).toBeInTheDocument();
    expect(screen.getByText("Poder de compra")).toBeInTheDocument();
    expect(screen.getByText("Health score da conta")).toBeInTheDocument();
  });
});
