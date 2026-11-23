import { describe, expect, it } from "vitest";
import { render, screen } from "@testing-library/react";
import { CmiamAdminMenuItem } from "./CmiamAdminMenuItem.js";

const URL_CMIAM = "https://cmiam.dev.cloudmountain.lan:9442/admin?look=cmcrm";

describe("CmiamAdminMenuItem (F5 do CMIaM)", () => {
  it("aparece em modo gerido para administrador, com o href vindo da configuração", () => {
    render(<CmiamAdminMenuItem role="org_admin" url={URL_CMIAM} />);
    const link = screen.getByRole("link", { name: /Usuários e Acessos/ });
    expect(screen.getByText("Usuários e Acessos")).toBeInTheDocument();
    expect(screen.queryByText(/\(CMIaM\)/)).toBeNull();
    expect(link).toHaveAttribute("href", URL_CMIAM);
    expect(link).toHaveAttribute("target", "_blank");
    expect(link.getAttribute("rel")).toContain("noopener");
  });

  it("usa a URL recebida, não um endereço fixo", () => {
    render(
      <CmiamAdminMenuItem role="org_admin" url="https://iam.cliente.example/admin?look=cmcrm" />,
    );
    expect(screen.getByRole("link")).toHaveAttribute(
      "href",
      "https://iam.cliente.example/admin?look=cmcrm",
    );
  });

  it("some fora do modo gerido (sem URL)", () => {
    render(<CmiamAdminMenuItem role="org_admin" url={null} />);
    expect(screen.queryByRole("link")).toBeNull();
  });

  it("some para quem não é administrador, mesmo com URL", () => {
    render(<CmiamAdminMenuItem role="member" url={URL_CMIAM} />);
    expect(screen.queryByRole("link")).toBeNull();
  });

  it("some sem sessão (papel desconhecido)", () => {
    render(<CmiamAdminMenuItem role={null} url={URL_CMIAM} />);
    expect(screen.queryByRole("link")).toBeNull();
  });
});
