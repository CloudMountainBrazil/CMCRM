import { beforeEach, describe, expect, it, vi } from "vitest";
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { ApiError } from "../../api/client.js";
import type { TodayOverviewDto } from "../../api/today.js";
import { renderWithPageChrome } from "../../shell/renderWithPageChrome.js";
import { computeTodayGridSpans } from "./ui.js";

/**
 * Obra 1 (dono da conta, 16/11/2026) — F3: 8º contador "Contas sem responsável" na Central de
 * pendências do Meu Dia. Contrato: `pending.contasSemDono` ausente = sem `companies.owner.queue`
 * (7 contadores); presente = 8 contadores, painel com até 5 contas, `OwnerSelect` por linha,
 * "Atribuir" e "Ver todas".
 */
const {
  getTodayOverviewMock,
  saveMyDayPreferencesMock,
  assignUnownedCompanyMock,
  listUsersMock,
  navigateMock,
} = vi.hoisted(() => ({
  getTodayOverviewMock: vi.fn(),
  saveMyDayPreferencesMock: vi.fn(),
  assignUnownedCompanyMock: vi.fn(),
  listUsersMock: vi.fn(),
  navigateMock: vi.fn(),
}));

vi.mock("@tanstack/react-router", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@tanstack/react-router")>();
  return { ...actual, useNavigate: () => navigateMock };
});

/** CRM-AUD: o Meu Dia lê a sessão (permissões) — aqui, um perfil que escreve. */
vi.mock("../../shell/useSession.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../shell/useSession.js")>();
  return {
    ...actual,
    useUsuarioDaSessao: () => ({
      user: {
        id: "u1",
        name: "U",
        email: "u@x",
        role: "member",
        phone: null,
        jobTitle: null,
        capabilities: ["business.write", "reports.view"],
      },
      loading: false,
      erro: null,
    }),
  };
});

vi.mock("../../api/today.js", () => ({
  getTodayOverview: getTodayOverviewMock,
  getDigestPreferences: vi.fn().mockResolvedValue({
    digestEnabled: false,
    digestChannel: null,
    channelAvailability: { email: true },
  }),
  saveDigestPreferences: vi.fn(),
  saveMyDayPreferences: saveMyDayPreferencesMock,
  generateDailyBriefing: vi.fn(),
}));

vi.mock("../../api/companies.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../api/companies.js")>();
  return { ...actual, assignUnownedCompany: assignUnownedCompanyMock };
});

vi.mock("../../api/users-teams.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../api/users-teams.js")>();
  return { ...actual, listUsers: listUsersMock };
});

const { TodayPage } = await import("./TodayPage.js");

type Block = NonNullable<TodayOverviewDto["pending"]["contasSemDono"]>;

function conta(n: number): Block["itens"][number] {
  return {
    id: `c${n}`,
    name: `Conta ${n}`,
    createdAt: "2026-11-16T12:00:00.000Z",
    origin: n === 1 ? "Indicação" : null,
  };
}

function bloco(total: number, overrides: Partial<Block> = {}): Block {
  return {
    total,
    itens: Array.from({ length: Math.min(5, total) }, (_, i) => conta(i + 1)),
    podeAtribuir: true,
    ...overrides,
  };
}

/** Meu Dia mínimo: tudo vazio, só o que interessa à central de pendências. */
function overview(contasSemDono?: Block, extra: Partial<TodayOverviewDto> = {}): TodayOverviewDto {
  return {
    role: {
      userId: "u1",
      isManager: false,
      profileSlug: "executivo-comercial",
      teamMemberCount: 0,
    },
    preferences: { hiddenBlocks: [] },
    pending: {
      approvals: [],
      aiRecommendations: [],
      overdueTasks: [],
      overdueClosings: [],
      waitingCommunications: [],
      pendingOpportunityMessages: [],
      ambiguousLeads: [],
      ...(contasSemDono ? { contasSemDono } : {}),
    },
    commercial: {
      pipelineOwned: { value: 0, trend: "neutro", sparkline: [], currency: "BRL", funnel: [] },
      avgResponseTimeHours: { value: 0, trend: "neutro", sparkline: [] },
      aiRecommendationApprovalRate: { value: 0, trend: "neutro", sparkline: [] },
      stakeholderCoverage: { coveredCount: 0, totalCount: 0 },
      generatedAt: "2026-11-16T09:00:00.000Z",
      originDistribution: [],
      monthTarget: null,
    },
    briefing: {
      lines: [],
      status: "sem_briefing",
      generatedAt: null,
      runId: null,
      errorMessage: null,
    },
    focus: { opportunities: [], accountsAtRisk: [], riskSeriesIncomplete: false },
    personalTargets: [],
    agenda: { meetings: [], calendarEvents: [], tasks: [] },
    team: null,
    blockErrors: {},
    generatedAt: "2026-11-16T09:00:00.000Z",
    ...extra,
  };
}

function user(id: string, name: string) {
  return { id, name, email: `${id}@x.test`, role: "member", status: "ativo" };
}

async function renderPage() {
  renderWithPageChrome(<TodayPage />);
  await waitFor(() => expect(screen.getByText("Central de pendências")).toBeInTheDocument());
}

/**
 * A grade dos contadores: o pai do botão "Aprovações". Achada pelo texto: `getByRole` na tela
 * inteira calcula papel e nome acessível de cada elemento do Meu Dia (~0,6–1 s por chamada no
 * jsdom) e estourava o prazo do teste no runner.
 */
function counterGrid(): HTMLElement {
  return screen.getByText("Aprovações").closest("button")!.parentElement as HTMLElement;
}

/** O 8º contador, por papel e nome, procurado só dentro da grade. */
function contadorSemDono(): HTMLElement {
  return within(counterGrid()).getByRole("button", { name: /Contas sem responsável/ });
}

describe("TodayPage — contador e painel de contas sem responsável", () => {
  beforeEach(() => {
    navigateMock.mockReset();
    saveMyDayPreferencesMock.mockReset().mockResolvedValue({ hiddenBlocks: [] });
    assignUnownedCompanyMock.mockReset().mockResolvedValue({});
    listUsersMock
      .mockReset()
      .mockResolvedValue([user("u-ana", "Ana Vendas"), user("u-bruno", "Bruno Vendas")]);
    getTodayOverviewMock.mockReset().mockResolvedValue(overview(bloco(12)));
  });

  it("sem `queue` (chave ausente): 7 contadores, grade de sempre e nenhum 'Contas sem responsável'", async () => {
    getTodayOverviewMock.mockResolvedValue(overview());
    await renderPage();

    const grid = counterGrid();
    expect(grid.children).toHaveLength(7);
    expect(grid.className).toContain("md:grid-cols-7");
    expect(grid.className).not.toContain("xl:grid-cols-8");
    expect(
      screen.queryByRole("button", { name: /Contas sem responsável/ }),
    ).not.toBeInTheDocument();
  });

  it("com `queue`: 8 contadores, duas linhas no tablet (md:grid-cols-4) e 8 em xl", async () => {
    await renderPage();

    const grid = counterGrid();
    expect(grid.children).toHaveLength(8);
    expect(grid.className).toContain("md:grid-cols-4");
    expect(grid.className).toContain("xl:grid-cols-8");
    expect(grid.className).not.toContain("md:grid-cols-7");
    const contador = contadorSemDono();
    expect(contador).toHaveTextContent("12");
    expect(contador).toBeEnabled();
    expect(contador).toHaveAttribute("aria-expanded", "false");
    // O 8º entra na contagem da central.
    expect(screen.getByText("12 itens esperam por você")).toBeInTheDocument();
    // Com 8 a conta fecha em pares: o 7º contador não ocupa mais as duas colunas do celular.
    expect(screen.getByRole("button", { name: /Pré-vendas/ }).className).not.toContain(
      "col-span-2",
    );
  });

  it("zero contas: o contador fica desabilitado, como os outros", async () => {
    getTodayOverviewMock.mockResolvedValue(overview(bloco(0)));
    await renderPage();

    expect(contadorSemDono()).toBeDisabled();
  });

  it("abre o painel com 5 contas (não 12), origem na linha e 'Ver todas (12)' leva à lista filtrada", async () => {
    const userEv = userEvent.setup();
    await renderPage();

    await userEv.click(contadorSemDono());

    const painel = document.getElementById("pendencias-painel-contas-sem-dono")!;
    expect(contadorSemDono()).toHaveAttribute("aria-expanded", "true");
    expect(within(painel).getAllByRole("listitem")).toHaveLength(5);
    expect(within(painel).getByText("Conta 1")).toBeInTheDocument();
    expect(within(painel).getByText(/Indicação/)).toBeInTheDocument();
    expect(within(painel).queryByText("Conta 6")).not.toBeInTheDocument();
    // Um seletor de responsável e um "Atribuir" por linha.
    expect(within(painel).getAllByRole("combobox")).toHaveLength(5);
    expect(within(painel).getAllByRole("button", { name: /^Atribuir a conta/ })).toHaveLength(5);

    await userEv.click(within(painel).getByRole("button", { name: "Ver todas (12)" }));
    expect(navigateMock).toHaveBeenCalledWith({ to: "/app/companies", search: { semDono: true } });
  });

  it("atribuir chama a rota certa, a conta sai, o total cai 1 e o aviso é anunciado (aria-live) — sem tela de carregamento", async () => {
    const userEv = userEvent.setup();
    getTodayOverviewMock
      .mockResolvedValueOnce(overview(bloco(12)))
      // Releitura em segundo plano depois do sucesso: o servidor já sem a Conta 1.
      .mockResolvedValue(overview(bloco(11, { itens: [2, 3, 4, 5, 6].map(conta) })));
    await renderPage();
    await userEv.click(contadorSemDono());
    const painel = document.getElementById("pendencias-painel-contas-sem-dono")!;

    const atribuir = within(painel).getByRole("button", { name: "Atribuir a conta Conta 1" });
    expect(atribuir).toBeDisabled();
    await waitFor(() =>
      expect(within(painel).getByLabelText("Responsável pela conta Conta 1")).toBeEnabled(),
    );
    await userEv.selectOptions(
      within(painel).getByLabelText("Responsável pela conta Conta 1"),
      "u-ana",
    );
    expect(atribuir).toBeEnabled();
    await userEv.click(atribuir);

    expect(assignUnownedCompanyMock).toHaveBeenCalledWith("c1", { ownerUserId: "u-ana" });
    await waitFor(() => expect(within(painel).queryByText("Conta 1")).not.toBeInTheDocument());
    expect(contadorSemDono()).toHaveTextContent("11");
    expect(within(painel).getByText(/Conta 1 atribuída a Ana Vendas/)).toBeInTheDocument();
    expect(painel.querySelector("[aria-live='polite']")).toHaveTextContent(
      "Conta 1 atribuída a Ana Vendas",
    );
    // Nunca caiu no esqueleto de carregamento: o painel e a central ficaram montados.
    expect(screen.getByText("Central de pendências")).toBeInTheDocument();
    // A releitura repôs a 5ª linha.
    await waitFor(() => expect(within(painel).getByText("Conta 6")).toBeInTheDocument());
  });

  it("409: diz que a conta já tem responsável e recarrega o bloco", async () => {
    const userEv = userEvent.setup();
    assignUnownedCompanyMock.mockRejectedValue(new ApiError(409, "já tem responsável"));
    await renderPage();
    await userEv.click(contadorSemDono());
    const painel = document.getElementById("pendencias-painel-contas-sem-dono")!;
    await waitFor(() =>
      expect(within(painel).getByLabelText("Responsável pela conta Conta 2")).toBeEnabled(),
    );
    await userEv.selectOptions(
      within(painel).getByLabelText("Responsável pela conta Conta 2"),
      "u-bruno",
    );
    const before = getTodayOverviewMock.mock.calls.length;

    await userEv.click(within(painel).getByRole("button", { name: "Atribuir a conta Conta 2" }));

    expect(await within(painel).findByText(/Conta 2 já tem responsável/)).toBeInTheDocument();
    await waitFor(() => expect(getTodayOverviewMock.mock.calls.length).toBeGreaterThan(before));
  });

  it("403: mostra a recusa e mantém a conta na fila", async () => {
    const userEv = userEvent.setup();
    assignUnownedCompanyMock.mockRejectedValue(new ApiError(403, "Forbidden"));
    await renderPage();
    await userEv.click(contadorSemDono());
    const painel = document.getElementById("pendencias-painel-contas-sem-dono")!;
    await waitFor(() =>
      expect(within(painel).getByLabelText("Responsável pela conta Conta 1")).toBeEnabled(),
    );
    await userEv.selectOptions(
      within(painel).getByLabelText("Responsável pela conta Conta 1"),
      "u-ana",
    );

    await userEv.click(within(painel).getByRole("button", { name: "Atribuir a conta Conta 1" }));

    expect(await within(painel).findByText(/não tem permissão para atribuir/)).toBeInTheDocument();
    expect(within(painel).getByText("Conta 1")).toBeInTheDocument();
    expect(contadorSemDono()).toHaveTextContent("12");
  });

  it("modo leitura (`podeAtribuir: false`): vê a fila, Select e 'Atribuir' desabilitados COM o motivo", async () => {
    const userEv = userEvent.setup();
    getTodayOverviewMock.mockResolvedValue(overview(bloco(3, { podeAtribuir: false })));
    await renderPage();
    await userEv.click(contadorSemDono());
    const painel = document.getElementById("pendencias-painel-contas-sem-dono")!;

    const select = within(painel).getByLabelText("Responsável pela conta Conta 1");
    const button = within(painel).getByRole("button", { name: "Atribuir a conta Conta 1" });
    expect(select).toBeDisabled();
    expect(button).toBeDisabled();
    expect(button).toHaveAttribute("title", expect.stringContaining("exige permissão"));
    expect(select).toHaveAttribute("title", expect.stringContaining("exige permissão"));
    expect(assignUnownedCompanyMock).not.toHaveBeenCalled();
  });

  it("usuários ainda carregando: o seletor fica desabilitado até a lista chegar", async () => {
    const userEv = userEvent.setup();
    const gate = { release: (_value: unknown[]) => undefined } as {
      release: (value: unknown[]) => void;
    };
    listUsersMock
      .mockReset()
      .mockReturnValue(new Promise<unknown[]>((resolve) => (gate.release = resolve)));
    await renderPage();
    await userEv.click(contadorSemDono());
    const painel = document.getElementById("pendencias-painel-contas-sem-dono")!;

    expect(within(painel).getByLabelText("Responsável pela conta Conta 1")).toBeDisabled();
    gate.release([user("u-ana", "Ana Vendas")]);
    await waitFor(() =>
      expect(within(painel).getByLabelText("Responsável pela conta Conta 1")).toBeEnabled(),
    );
  });

  it("erro do bloco: banner próprio, contador sem número ('—') e desabilitado; os outros 7 seguem", async () => {
    getTodayOverviewMock.mockResolvedValue(
      overview(undefined, {
        blockErrors: {
          contas_sem_dono:
            "Não foi possível carregar as contas sem responsável. O resto da tela continua atualizado.",
        },
      }),
    );
    await renderPage();

    expect(
      screen.getByText(/Não foi possível carregar as contas sem responsável/),
    ).toBeInTheDocument();
    const contador = contadorSemDono();
    expect(contador).toBeDisabled();
    expect(contador).toHaveTextContent("—");
    expect(counterGrid().children).toHaveLength(8);
  });

  it("ocultável: a caixa existe só para quem atende a fila, e desmarcar some com o contador (7 de volta)", async () => {
    const userEv = userEvent.setup();
    await renderPage();

    await userEv.click(screen.getByRole("button", { name: "Personalizar blocos" }));
    const checkbox = screen.getByRole("checkbox", { name: "Contas sem responsável" });
    expect(checkbox).toBeChecked();
    await userEv.click(checkbox);

    await waitFor(() => expect(saveMyDayPreferencesMock).toHaveBeenCalled());
    expect(saveMyDayPreferencesMock.mock.calls[0]![0]).toEqual(["contas_sem_dono"]);
    await waitFor(() => expect(counterGrid().children).toHaveLength(7));
    expect(
      screen.queryByRole("button", { name: /Contas sem responsável/ }),
    ).not.toBeInTheDocument();
    expect(counterGrid().className).toContain("md:grid-cols-7");
    // Oculto não esconde a caixa: dá para ligar de novo.
    expect(screen.getByRole("checkbox", { name: "Contas sem responsável" })).not.toBeChecked();
  });

  it("sem `queue` a personalização não oferece o bloco", async () => {
    const userEv = userEvent.setup();
    getTodayOverviewMock.mockResolvedValue(overview());
    await renderPage();

    await userEv.click(screen.getByRole("button", { name: "Personalizar blocos" }));
    expect(
      screen.queryByRole("checkbox", { name: "Contas sem responsável" }),
    ).not.toBeInTheDocument();
    expect(screen.getByRole("checkbox", { name: "Painel comercial" })).toBeInTheDocument();
  });

  it("`computeTodayGridSpans` não depende do 8º contador: a linha 3/4 segue igual", () => {
    expect(
      computeTodayGridSpans({ comercial: true, briefing: true, metas: true, agenda: true }),
    ).toEqual({
      funnelClassName: "lg:col-span-4",
      originClassName: "lg:col-span-4",
      briefingClassName: "lg:col-span-4",
      metasClassName: "lg:col-span-3",
      agendaClassName: "lg:col-span-3",
    });
  });
});
