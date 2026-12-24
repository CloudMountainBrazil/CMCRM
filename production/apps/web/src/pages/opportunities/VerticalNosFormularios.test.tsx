import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { CreateOpportunityDialog } from "./CreateOpportunityDialog.js";
import { PresalesPanel } from "./PresalesPanel.js";
import { escolhaPeloNome, SEM_ESCOLHA } from "../../shared/VerticalFields.js";
import { listVerticals, type VerticalDto } from "../../api/verticals.js";
import * as presales from "../../api/presales.js";

vi.mock("../../shell/useSession.js", async (original) => ({
  ...(await original<object>()),
  useShellData: () => ({ user: { role: "org_admin", capabilities: [] } }),
}));
vi.mock("../../api/verticals.js", () => ({ listVerticals: vi.fn() }));
vi.mock("../../api/users-teams.js", () => ({ listUsers: vi.fn(async () => []) }));
vi.mock("../../api/pipelines.js", async (original) => ({
  ...(await original<object>()),
  listPipelines: vi.fn(async () => []),
}));
vi.mock("../../api/proposals.js", () => ({ listProposalsByOpportunity: vi.fn(async () => []) }));
vi.mock("./usePresalesLiveUpdates.js", () => ({ usePresalesLiveUpdates: vi.fn() }));
vi.mock("../../api/presales.js", async (original) => ({
  ...(await original<object>()),
  getPresalesStatus: vi.fn(),
  listPresalesDemands: vi.fn(async () => []),
  getPresalesResponseTimes: vi.fn(async () => null),
  draftPresalesSheet: vi.fn(),
  createPresalesDemand: vi.fn(async () => ({})),
}));

const item = (id: string, name: string, isActive = true) => ({
  id,
  name,
  isActive,
  sortOrder: 0,
  used: false,
});
const CATALOGO: VerticalDto[] = [
  { ...item("v1", "Saúde"), subverticals: [item("s1", "Hospitais privados")] },
  { ...item("v2", "Educação"), subverticals: [item("s2", "Ensino superior")] },
];
const opcoes = (rotulo: string) =>
  [...(screen.getByLabelText(rotulo) as HTMLSelectElement).options].map((o) => o.textContent);

beforeEach(() => {
  vi.mocked(listVerticals).mockResolvedValue(CATALOGO);
});

describe("vertical nos formulários (0174)", () => {
  it("criar oportunidade: a subvertical lista só as da vertical escolhida e zera ao trocar", async () => {
    render(<CreateOpportunityDialog onCreated={() => undefined} />);
    fireEvent.click(screen.getByRole("button", { name: "+ Oportunidade" }));
    await screen.findByRole("option", { name: "Saúde" });
    const sub = screen.getByLabelText("Subvertical (opcional)") as HTMLSelectElement;
    expect(sub.disabled).toBe(true);

    const vertical = screen.getByLabelText("Vertical (opcional)");
    fireEvent.change(vertical, { target: { value: "v1" } });
    expect(opcoes("Subvertical (opcional)")).toEqual(["Sem subvertical", "Hospitais privados"]);
    fireEvent.change(sub, { target: { value: "s1" } });
    fireEvent.change(vertical, { target: { value: "v2" } });
    expect(sub.value).toBe("");
    expect(opcoes("Subvertical (opcional)")).toEqual(["Sem subvertical", "Ensino superior"]);
  });

  it("liga o texto da IA só por nome igual", () => {
    expect(escolhaPeloNome(CATALOGO, { vertical: " saude " })).toEqual({
      verticalId: "v1",
      subverticalId: "",
    });
    expect(escolhaPeloNome(CATALOGO, { vertical: "Saúde pública" })).toEqual(SEM_ESCOLHA);
  });

  it("Pré-vendas: sem cadastro, diz o motivo e dá o atalho ao administrador", async () => {
    vi.mocked(listVerticals).mockResolvedValue([]);
    vi.mocked(presales.getPresalesStatus).mockResolvedValue({
      hasKey: true,
      keyHint: null,
      keyReceivedAt: null,
      integrado: true,
    } as unknown as presales.PresalesStatusDto);
    vi.mocked(presales.draftPresalesSheet).mockResolvedValue({
      sheet: { title: "T", vertical: "Saúde" },
      documentos: [],
      caracteresLidos: 0,
    } as unknown as presales.RascunhoDaFichaDto);
    render(<PresalesPanel opportunityId="o1" />);
    fireEvent.click(await screen.findByRole("button", { name: /Enviar para pré-vendas/ }));
    const atalho = await screen.findByRole("link", { name: "Cadastrar vertical" });
    expect(atalho.getAttribute("href")).toBe("/app/admin/verticals");
    await waitFor(() =>
      expect(screen.getByTestId("presales-pendencias-envio").textContent).toContain("Vertical"),
    );
  });
});
