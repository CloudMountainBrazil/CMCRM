import { describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { OwnerSelect, type OwnerOption } from "./OwnerSelect.js";

const USERS: OwnerOption[] = [
  { id: "u1", name: "Ana Souza", status: "ativo" },
  { id: "u2", name: "Bruno Lima", status: "ativo" },
];

describe("OwnerSelect", () => {
  it("mostra o dono atual selecionado", () => {
    render(<OwnerSelect aria-label="Dono" value="u2" onChange={vi.fn()} users={USERS} />);
    expect(screen.getByRole("combobox", { name: "Dono" })).toHaveValue("u2");
  });

  it('com `allowUnassigned` e valor nulo, "Sem responsável" é a opção selecionada', () => {
    render(
      <OwnerSelect
        aria-label="Dono"
        value={null}
        onChange={vi.fn()}
        users={USERS}
        allowUnassigned
      />,
    );
    const select = screen.getByRole("combobox", { name: "Dono" });
    expect(select).toHaveValue("");
    expect(screen.getByRole("option", { name: "Sem responsável" })).toBeInTheDocument();
  });

  it('escolher "Sem responsável" devolve `null`; escolher alguém devolve o id', async () => {
    const onChange = vi.fn();
    render(
      <OwnerSelect
        aria-label="Dono"
        value="u1"
        onChange={onChange}
        users={USERS}
        allowUnassigned
      />,
    );
    const select = screen.getByRole("combobox", { name: "Dono" });
    await userEvent.selectOptions(select, "Sem responsável");
    expect(onChange).toHaveBeenLastCalledWith(null);
    await userEvent.selectOptions(select, "Bruno Lima");
    expect(onChange).toHaveBeenLastCalledWith("u2");
  });

  it('sem `allowUnassigned` não oferece "Sem responsável"; o item vazio é só um placeholder', () => {
    render(<OwnerSelect aria-label="Dono" value={null} onChange={vi.fn()} users={USERS} />);
    expect(screen.queryByRole("option", { name: "Sem responsável" })).not.toBeInTheDocument();
    expect(screen.getByRole("option", { name: "Escolher responsável…" })).toBeInTheDocument();
  });

  it("dono inativo (fora da lista de ativos) aparece selecionado e desabilitado como “Fulano (inativo)”", () => {
    render(
      <OwnerSelect
        aria-label="Dono"
        value="u9"
        onChange={vi.fn()}
        users={USERS}
        currentOwner={{ id: "u9", name: "Fulano" }}
        allowUnassigned
      />,
    );
    expect(screen.getByRole("combobox", { name: "Dono" })).toHaveValue("u9");
    const inativo = screen.getByRole("option", { name: "Fulano (inativo)" });
    expect(inativo).toBeDisabled();
  });

  it("usuário com status diferente de ativo na lista também fica desabilitado", () => {
    render(
      <OwnerSelect
        aria-label="Dono"
        value={null}
        onChange={vi.fn()}
        users={[...USERS, { id: "u3", name: "Carla Dias", status: "inativo" }]}
        allowUnassigned
      />,
    );
    expect(screen.getByText("Carla Dias (inativo)")).toBeDisabled();
  });

  it("bloqueado: desabilita, expõe o motivo em `title` e na descrição acessível", () => {
    render(
      <OwnerSelect
        aria-label="Dono"
        value="u1"
        onChange={vi.fn()}
        users={USERS}
        disabled
        disabledReason="Sem permissão para trocar o responsável."
      />,
    );
    const select = screen.getByRole("combobox", { name: "Dono" });
    expect(select).toBeDisabled();
    expect(select).toHaveAttribute("title", "Sem permissão para trocar o responsável.");
    expect(select).toHaveAccessibleDescription("Sem permissão para trocar o responsável.");
  });

  it("habilitado não carrega motivo nenhum", () => {
    render(
      <OwnerSelect
        aria-label="Dono"
        value="u1"
        onChange={vi.fn()}
        users={USERS}
        disabledReason="não deve aparecer"
      />,
    );
    const select = screen.getByRole("combobox", { name: "Dono" });
    expect(select).toBeEnabled();
    expect(select).not.toHaveAttribute("title");
  });
});
