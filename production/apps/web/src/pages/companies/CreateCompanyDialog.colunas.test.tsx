import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";

vi.mock("../../shell/useSession.js", async (original) => ({
  ...(await original<object>()),
  useShellData: () => ({ user: { id: "u1", role: "org_admin", capabilities: [] } }),
}));
vi.mock("../../shared/ComEscrita.js", () => ({
  ComEscrita: ({ children }: { children: unknown }) => <>{children}</>,
  usePodeEscrever: () => true,
}));

const { CreateCompanyDialog } = await import("./CreateCompanyDialog.js");

describe("popup de Empresa em tela grande", () => {
  it("os campos curtos ocupam uma coluna cada, para caber 3 a 4 por linha", async () => {
    render(<CreateCompanyDialog onCreated={() => undefined} />);
    await userEvent.click(screen.getByRole("button", { name: /Empresa/ }));
    for (const rotulo of [
      "Nome",
      "Razão social (opcional)",
      "Apelido / nome fantasia (opcional)",
      "Domínio (opcional)",
      "Setor",
      "Status do relacionamento (opcional)",
    ]) {
      const campo = screen.getByText(rotulo, { selector: "label" }).parentElement;
      expect(campo?.getAttribute("data-largura"), rotulo).toBe("medio");
    }
  });
});
