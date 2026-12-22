import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";

const api = vi.hoisted(() => ({ getEnrichmentQuota: vi.fn(), setDecisionMakersEnabled: vi.fn() }));
vi.mock("../../api/enrichment.js", () => api);

const { DecisionMakersCard } = await import("./DecisionMakersCard.js");
const desligado = { econodataConfigured: true, decisionMakersEnabled: false };

describe("DecisionMakersCard (N014)", () => {
  beforeEach(() => vi.clearAllMocks());

  it("só liga depois do aviso aceito", async () => {
    api.getEnrichmentQuota.mockResolvedValue(desligado);
    api.setDecisionMakersEnabled.mockResolvedValue({});
    render(<DecisionMakersCard canConfigure />);
    const ligar = await screen.findByRole("button", { name: "Ligar decisores" });
    expect(ligar).toBeDisabled();
    await userEvent.click(screen.getByRole("checkbox"));
    await userEvent.click(ligar);
    expect(api.setDecisionMakersEnabled).toHaveBeenCalledWith(true);
  });

  it("quem não é administrador não tem botão", async () => {
    api.getEnrichmentQuota.mockResolvedValue(desligado);
    render(<DecisionMakersCard canConfigure={false} />);
    expect(await screen.findByText(/Só o administrador/)).toBeInTheDocument();
    expect(screen.queryByRole("button")).toBeNull();
  });

  it("sem Econodata configurada, não mostra nada", async () => {
    api.getEnrichmentQuota.mockResolvedValue({ ...desligado, econodataConfigured: false });
    const { container } = render(<DecisionMakersCard canConfigure />);
    await vi.waitFor(() => expect(api.getEnrichmentQuota).toHaveBeenCalled());
    expect(container).toBeEmptyDOMElement();
  });
});
