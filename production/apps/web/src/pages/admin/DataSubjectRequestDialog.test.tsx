import { beforeAll, describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

const { criar, listUsers } = vi.hoisted(() => ({
  criar: vi.fn().mockResolvedValue({}),
  listUsers: vi
    .fn()
    .mockResolvedValue([{ id: "u1", name: "Fulana Teste", email: "fulana@exemplo.invalid" }]),
}));

vi.mock("../../api/privacy.js", () => ({ createDataSubjectRequest: criar }));
vi.mock("../../api/people.js", () => ({ listPeople: vi.fn().mockResolvedValue([]) }));
vi.mock("../../api/users-teams.js", () => ({ listUsers }));

const { RegisterDataSubjectRequestDialog } = await import("./DataSubjectRequestDialog.js");

async function escolher(rotulo: string, opcao: RegExp) {
  await userEvent.click(screen.getByLabelText(rotulo));
  await userEvent.click(await screen.findByRole("option", { name: opcao }));
}

// O Select (Radix) usa APIs que o jsdom não tem.
beforeAll(() => {
  Element.prototype.hasPointerCapture ??= () => false;
  Element.prototype.scrollIntoView ??= () => undefined;
});

describe("R5-03: pedido de titular que é usuário", () => {
  it("registra acesso de um usuário e não oferece esquecimento por aqui", async () => {
    render(<RegisterDataSubjectRequestDialog onDone={() => undefined} />);
    await userEvent.click(screen.getByRole("button", { name: "Registrar pedido de titular" }));
    await escolher("Quem é o titular", /Usuário da empresa/);
    await escolher("Usuário", /Fulana Teste \(fulana@exemplo\.invalid\)/);
    // Só a projeção completa traz o e-mail e quem já saiu da empresa.
    expect(listUsers).toHaveBeenCalledWith({ includeInactive: true });
    await escolher("Tipo de pedido", /Esquecimento/);
    expect(screen.getByText(/feita na tela de Usuários/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Registrar pedido" })).toBeDisabled();
    await escolher("Tipo de pedido", /Acesso aos dados/);
    await userEvent.click(screen.getByRole("button", { name: "Registrar pedido" }));
    expect(criar).toHaveBeenCalledWith({
      kind: "acesso",
      subjectType: "usuario",
      subjectId: "u1",
    });
  });
});
