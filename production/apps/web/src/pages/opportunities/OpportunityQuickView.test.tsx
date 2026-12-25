import { describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { OpportunityListItemDto } from "../../api/opportunities.js";

const navigateMock = vi.fn();

vi.mock("@tanstack/react-router", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@tanstack/react-router")>();
  return { ...actual, useNavigate: () => navigateMock };
});

const cmpcp = { integrado: true, demandas: 0 };
vi.mock("../../api/presales.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../api/presales.js")>()),
  getPresalesStatus: () => Promise.resolve({ integrado: cmpcp.integrado }),
  listPresalesDemands: () =>
    Promise.resolve(Array.from({ length: cmpcp.demandas }, (_, i) => ({ id: `d-${i}` }))),
}));

const { OpportunityQuickView } = await import("./OpportunityQuickView.js");

/** Mesmos campos de `buildOpportunity` em `OpportunityDetailPage.test.tsx` — um só item da lista. */
function buildOpportunity(overrides: Partial<OpportunityListItemDto> = {}): OpportunityListItemDto {
  return {
    id: "opp-1",
    name: "Expansão Empresa Azul",
    companyId: "company-1",
    companyName: "Empresa Azul",
    pipelineId: "pipeline-1",
    stageId: "stage-1",
    stageKey: "qualificacao",
    stageName: "Qualificação",
    stageType: "aberta",
    dealType: "nova_venda",
    ownerUserId: "user-1",
    ownerName: "Ana Vendas",
    presalesUserId: null,
    presalesUserName: null,
    origin: "Indicação",
    status: "aberta",
    value: "50000",
    currency: "BRL",
    expectedCloseDate: "2026-09-01",
    probability: 60,
    nextAction: "Enviar proposta",
    nextActionDate: "2026-08-20",
    outcomeReason: null,
    latestProposalSummary: null,
    risks: [],
    lastContactAt: "2026-08-14T12:00:00.000Z",
    createdAt: "2026-08-01T12:00:00.000Z",
    updatedAt: "2026-08-14T12:00:00.000Z",
    customFields: {},
    ...overrides,
  };
}

describe("OpportunityQuickView", () => {
  it("abre com o nome da oportunidade e os seis cartões", () => {
    render(
      <OpportunityQuickView
        opportunity={buildOpportunity()}
        open={true}
        onOpenChange={vi.fn()}
        triggerRef={{ current: null }}
      />,
    );

    expect(screen.getByRole("dialog", { name: "Expansão Empresa Azul" })).toBeInTheDocument();
    for (const title of [
      "Comercial",
      "Pessoas",
      "Prazo e ação",
      "Riscos",
      "Situação atual",
      "Atalhos",
    ]) {
      expect(screen.getByText(title)).toBeInTheDocument();
    }
  });

  it("mostra '—' quando o campo não existe no DTO", () => {
    render(
      <OpportunityQuickView
        opportunity={buildOpportunity({ origin: null, ownerName: null, presalesUserName: null })}
        open={true}
        onOpenChange={vi.fn()}
        triggerRef={{ current: null }}
      />,
    );

    expect(screen.getAllByText("—").length).toBeGreaterThanOrEqual(3);
  });

  it("'Abrir 360' navega para a 360 e fecha o popup", async () => {
    const onOpenChange = vi.fn();
    render(
      <OpportunityQuickView
        opportunity={buildOpportunity()}
        open={true}
        onOpenChange={onOpenChange}
        triggerRef={{ current: null }}
      />,
    );

    await userEvent.click(screen.getByRole("button", { name: "Abrir 360" }));

    expect(navigateMock).toHaveBeenCalledWith({
      to: "/app/opportunities/$opportunityId",
      params: { opportunityId: "opp-1" },
      search: {},
    });
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });

  it("'Fechar' chama onOpenChange(false)", async () => {
    const onOpenChange = vi.fn();
    render(
      <OpportunityQuickView
        opportunity={buildOpportunity()}
        open={true}
        onOpenChange={onOpenChange}
        triggerRef={{ current: null }}
      />,
    );

    // o botão X do cabeçalho tem o MESMO aria-label "Fechar" — distingue pelo texto visível,
    // que o X (só ícone) não tem.
    await userEvent.click(screen.getByText("Fechar"));

    expect(onOpenChange).toHaveBeenCalledWith(false);
  });

  it.each([
    ["chave válida, interruptor desligado", true, 0, true],
    ["sem chave e sem demanda", false, 0, false],
    ["sem chave e com demanda", false, 1, true],
  ])("atalho Mensagens — %s", async (_caso, integrado, demandas, aparece) => {
    cmpcp.integrado = integrado;
    cmpcp.demandas = demandas;
    render(
      <OpportunityQuickView
        opportunity={buildOpportunity()}
        open={true}
        onOpenChange={vi.fn()}
        triggerRef={{ current: null }}
      />,
    );
    await new Promise((r) => setTimeout(r, 50));
    expect(screen.queryByRole("button", { name: "Mensagens" }) !== null).toBe(aparece);
    cmpcp.integrado = true;
    cmpcp.demandas = 0;
  });
});
