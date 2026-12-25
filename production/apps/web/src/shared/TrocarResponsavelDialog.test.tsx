import { beforeAll, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { podeTrocarResponsavel, type ShellUser } from "../shell/useSession.js";

const assign = vi.fn((id: string, ownerUserId: string) => Promise.resolve({ id, ownerUserId }));
vi.mock("../api/opportunities.js", () => ({
  assignUnassignedOpportunity: (...a: [string, string]) => assign(...a),
}));
vi.mock("../api/users-teams.js", () => ({
  listUsers: () => Promise.resolve([{ id: "u2", name: "Bia", status: "ativo" }]),
}));

const { TrocarResponsavelDialog } = await import("./TrocarResponsavelDialog.js");

beforeAll(() => {
  globalThis.ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
});

describe("Trocar responsável", () => {
  it("troca vários de uma vez e pula quem já é da pessoa escolhida", async () => {
    const onTrocado = vi.fn();
    render(
      <TrocarResponsavelDialog
        negocios={[
          { id: "a", name: "A", ownerUserId: "u1" },
          { id: "b", name: "B", ownerUserId: "u2" },
          { id: "c", name: "C", ownerUserId: null },
        ]}
        trigger={<button type="button">Abrir</button>}
        onTrocado={onTrocado}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Abrir" }));
    await screen.findByRole("option", { name: "Bia" });
    fireEvent.change(screen.getByLabelText("Novo responsável"), { target: { value: "u2" } });
    fireEvent.click(screen.getByRole("button", { name: "Trocar" }));
    await waitFor(() => expect(onTrocado).toHaveBeenCalled());
    expect(assign.mock.calls).toEqual([
      ["a", "u2"],
      ["c", "u2"],
    ]);
  });

  it("Executivo troca só o que é dele ou o que está sem ninguém", () => {
    const exec = { id: "u1", role: "member", profileSlug: "executivo-comercial" } as ShellUser;
    expect(podeTrocarResponsavel(exec, { ownerUserId: "u1" })).toBe(true);
    expect(podeTrocarResponsavel(exec, { ownerUserId: null })).toBe(true);
    expect(podeTrocarResponsavel(exec, { ownerUserId: "u9" })).toBe(false);
    const gestor = { ...exec, profileSlug: "gestor-comercial" } as ShellUser;
    expect(podeTrocarResponsavel(gestor, { ownerUserId: "u9" })).toBe(true);
    const preVendas = { ...exec, profileSlug: "pre-vendas" } as ShellUser;
    expect(podeTrocarResponsavel(preVendas, { ownerUserId: "u1" })).toBe(false);
  });
});
