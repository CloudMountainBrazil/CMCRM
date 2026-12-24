import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { AcoesDoUsuario } from "./AcoesDoUsuario.js";

vi.mock("../../shell/useSession.js", () => ({
  useShellData: () => ({ user: { role: "org_admin" } }),
}));

describe("liberação temporária com o CMIaM no ar", () => {
  it("fica desabilitada e diz o motivo, antes de abrir qualquer popup", async () => {
    render(
      <AcoesDoUsuario
        user={{ id: "u1", name: "Pessoa", status: "ativo", linkedToCmiam: true } as never}
        users={[]}
        teams={[]}
        accessProfiles={[]}
        cmiamUrl="https://cmiam.example.test"
        liberacaoIndisponivel
        onDone={() => undefined}
      />,
    );
    await userEvent.click(screen.getByRole("button", { name: "Ações do usuário Pessoa" }));
    const item = await screen.findByRole("menuitem", { name: /só com o CMIaM fora do ar/ });
    expect(item).toHaveAttribute("aria-disabled", "true");
  });
});
