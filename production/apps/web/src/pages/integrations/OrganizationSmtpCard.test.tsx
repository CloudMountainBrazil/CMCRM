import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";

const api = vi.hoisted(() => ({
  getCustomEmailOrgConnection: vi.fn(),
  saveCustomEmailOrgConnection: vi.fn(),
  testCustomEmailOrgConnection: vi.fn(),
  disconnectCustomEmailOrgConnection: vi.fn(),
}));
vi.mock("../../api/integrations.js", () => api);

const { OrganizationSmtpCard } = await import("./OrganizationSmtpCard.js");

describe("Servidor de envio da organização (R1-05)", () => {
  it("troca sem mandar senha em branco, testa e não fala em IMAP", async () => {
    api.getCustomEmailOrgConnection.mockResolvedValue({
      status: "conectado",
      username: "avisos@exemplo.test",
      smtpHost: "smtp.exemplo.test",
      smtpPort: 465,
      smtpUseTls: true,
      errorMessage: null,
    });
    api.saveCustomEmailOrgConnection.mockResolvedValue({});
    api.testCustomEmailOrgConnection.mockResolvedValue({ enviadoPara: "adm@exemplo.test" });
    render(<OrganizationSmtpCard />);

    await userEvent.click(await screen.findByRole("button", { name: "Enviar teste" }));
    expect(await screen.findByRole("status")).toHaveTextContent("adm@exemplo.test");

    await userEvent.click(screen.getByRole("button", { name: "Trocar" }));
    expect(screen.queryByText(/IMAP/)).toBeNull();
    await userEvent.click(screen.getByRole("button", { name: "Testar e salvar" }));
    expect(api.saveCustomEmailOrgConnection).toHaveBeenCalledWith({
      smtpHost: "smtp.exemplo.test",
      smtpPort: 465,
      smtpUseTls: true,
      username: "avisos@exemplo.test",
      password: undefined,
    });
  });
});
