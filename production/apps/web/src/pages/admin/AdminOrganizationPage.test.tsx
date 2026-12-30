import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";

const api = vi.hoisted(() => ({
  getMyOrganization: vi.fn(),
  updateOrganizationName: vi.fn(),
  getPlatformOperationsStatus: vi.fn(),
  getAiGovernanceStatus: vi.fn(),
  useShellData: vi.fn(),
}));

vi.mock("../../api/organizations.js", async (original) => ({
  ...(await original<typeof import("../../api/organizations.js")>()),
  getMyOrganization: api.getMyOrganization,
  updateOrganizationName: api.updateOrganizationName,
}));
vi.mock("../../api/platform-operations.js", async (original) => ({
  ...(await original<typeof import("../../api/platform-operations.js")>()),
  getPlatformOperationsStatus: api.getPlatformOperationsStatus,
}));
vi.mock("../../api/billing.js", async (original) => ({
  ...(await original<typeof import("../../api/billing.js")>()),
  getAiGovernanceStatus: api.getAiGovernanceStatus,
}));
vi.mock("../../shell/useSession.js", () => ({ useShellData: api.useShellData }));
vi.mock("@tanstack/react-router", () => ({ useNavigate: () => vi.fn() }));
vi.mock("./AdminLayout.js", () => ({
  AdminLayout: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
}));

const { AdminOrganizationPage } = await import("./AdminOrganizationPage.js");

function comPapel(role: "org_admin" | "member") {
  api.useShellData.mockReturnValue({
    organization: { id: "o1", name: "CMCRM Demo" },
    user: { id: "u1", name: "Fulano", email: "f@x.test", role },
  });
}

/** Renomear a organização (07/12/2026): campo editável só para o Administrador da Organização. */
describe("AdminOrganizationPage — nome da organização", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    api.getPlatformOperationsStatus.mockResolvedValue(null);
    api.getAiGovernanceStatus.mockResolvedValue(null);
    api.getMyOrganization.mockResolvedValue({
      id: "o1",
      name: "CMCRM Demo",
      slug: "cmcrm-demo-1",
      emailSignatureTemplate: null,
      timezone: "America/Sao_Paulo",
    });
  });

  it("administrador renomeia e o nome novo aparece na hora", async () => {
    comPapel("org_admin");
    api.updateOrganizationName.mockResolvedValue({
      id: "o1",
      name: "CloudMountain",
      slug: "cmcrm-demo-1",
    });
    render(<AdminOrganizationPage />);

    const campo = await screen.findByTestId("organization-name-input");
    expect(campo).toHaveValue("CMCRM Demo");
    fireEvent.change(campo, { target: { value: "  CloudMountain  " } });
    fireEvent.click(screen.getByTestId("organization-name-save"));

    await waitFor(() =>
      expect(api.updateOrganizationName).toHaveBeenCalledWith({ name: "CloudMountain" }),
    );
    expect(await screen.findByText("Nome salvo.")).toBeInTheDocument();
    expect(screen.getByTestId("organization-name-input")).toHaveValue("CloudMountain");
  });

  it("não oferece assinatura de e-mail: o CMCRM não escreve e-mail", async () => {
    comPapel("org_admin");
    render(<AdminOrganizationPage />);
    await screen.findByTestId("organization-name-input");
    expect(screen.queryByText(/Assinatura de e-mail/)).toBeNull();
  });

  it("quem não é administrador não vê o campo editável", async () => {
    comPapel("member");
    render(<AdminOrganizationPage />);

    expect(await screen.findByTestId("organization-name-readonly")).toHaveTextContent("CMCRM Demo");
    expect(screen.queryByTestId("organization-name-input")).toBeNull();
    expect(screen.queryByTestId("organization-name-save")).toBeNull();
  });

  it("recusa vazio, só espaços e nome longo demais, sem chamar a API", async () => {
    comPapel("org_admin");
    render(<AdminOrganizationPage />);
    const campo = await screen.findByTestId("organization-name-input");
    const salvar = screen.getByTestId("organization-name-save");

    fireEvent.change(campo, { target: { value: "" } });
    fireEvent.click(salvar);
    expect(await screen.findByText("Informe o nome da organização.")).toBeInTheDocument();

    fireEvent.change(campo, { target: { value: "     " } });
    fireEvent.click(salvar);
    expect(screen.getByText("Informe o nome da organização.")).toBeInTheDocument();

    // O campo trava em 120 pelo `maxLength`; o jsdom não corta valor atribuído por script,
    // então 121 caracteres exercitam a checagem do próprio handler.
    fireEvent.change(campo, { target: { value: "x".repeat(121) } });
    fireEvent.click(salvar);
    expect(await screen.findByText(/no máximo 120 caracteres/)).toBeInTheDocument();

    expect(api.updateOrganizationName).not.toHaveBeenCalled();
  });
});

describe("AdminOrganizationPage — falha de carga", () => {
  it("não deixa salvar o que não carregou e oferece tentar de novo", async () => {
    vi.clearAllMocks();
    comPapel("org_admin");
    api.getPlatformOperationsStatus.mockResolvedValue(null);
    api.getAiGovernanceStatus.mockResolvedValue(null);
    api.getMyOrganization.mockRejectedValue(new Error("falhou"));
    render(<AdminOrganizationPage />);

    expect(await screen.findByRole("button", { name: "Tentar de novo" })).toBeInTheDocument();
    expect(screen.queryByTestId("organization-name-save")).not.toBeInTheDocument();
  });
});
