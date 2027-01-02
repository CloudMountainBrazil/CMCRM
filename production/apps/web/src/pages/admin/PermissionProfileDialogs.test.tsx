import { describe, expect, it, vi } from "vitest";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { CapabilityDto, PermissionProfileDto } from "../../api/users-teams.js";

const { createMock, updateMock } = vi.hoisted(() => ({ createMock: vi.fn(), updateMock: vi.fn() }));

vi.mock("../../api/users-teams.js", () => ({
  createPermissionProfile: createMock,
  updatePermissionProfile: updateMock,
  deletePermissionProfile: vi.fn(),
}));

import {
  CreateProfileDialog,
  EditProfileDialog,
  groupByCategory,
  NEW_PROFILE_NOTICE,
} from "./PermissionProfileDialogs.js";

const EMPRESAS = "Empresas, pessoas e oportunidades";

/** Mesma ordem do catálogo da API (B1): as duas novas vêm ao fim, longe de `business.write`. */
const CATALOG: CapabilityDto[] = [
  {
    key: "business.write",
    label: "Criar e editar dados comerciais",
    category: EMPRESAS,
    description: "d1",
  },
  {
    key: "reports.view",
    label: "Ver relatórios e analytics",
    category: "Relatórios",
    description: "d2",
  },
  {
    key: "sales_targets.write",
    label: "Definir metas de venda",
    category: "Relatórios",
    description: "d3",
  },
  {
    key: "approvals.decide",
    label: "Decidir aprovações",
    category: "Aprovações",
    description: "d4",
  },
  {
    key: "approvals.decide.exception",
    label: "Decidir aprovações de exceção",
    category: "Aprovações",
    description: "d5",
  },
  {
    key: "ai.governance",
    label: "Governar a IA",
    category: "Inteligência artificial",
    description: "d6",
  },
  {
    key: "companies.owner.queue",
    label: "Atender a fila de contas sem responsável",
    category: EMPRESAS,
    description: "Ver e atender a fila de contas sem responsável.",
  },
  {
    key: "companies.owner.reassign",
    label: "Trocar o responsável de uma conta",
    category: EMPRESAS,
    description: "Trocar ou limpar o responsável de uma conta que já tem responsável.",
  },
];

const PROFILE: PermissionProfileDto = {
  id: "p1",
  name: "Gestor",
  slug: "gestor",
  isSystem: true,
  userCount: 2,
  capabilities: ["business.write", "companies.owner.reassign"],
} as PermissionProfileDto;

describe("matriz de permissões do perfil (Obra 1 / F4)", () => {
  it("agrupa as 8 capacidades por categoria, juntando as 3 de Empresas", () => {
    const groups = groupByCategory(CATALOG);
    expect(groups.map(([category]) => category)).toEqual([
      EMPRESAS,
      "Relatórios",
      "Aprovações",
      "Inteligência artificial",
    ]);
    expect(groups[0]![1].map((c) => c.key)).toEqual([
      "business.write",
      "companies.owner.queue",
      "companies.owner.reassign",
    ]);
    expect(groups.flatMap(([, items]) => items)).toHaveLength(8);
  });

  it("na criação mostra as 2 caixas novas, o aviso, e grava as marcadas", async () => {
    const user = userEvent.setup();
    createMock.mockReset().mockResolvedValue({});
    render(<CreateProfileDialog capabilities={CATALOG} onDone={vi.fn()} />);

    await user.click(screen.getByRole("button", { name: "+ Novo perfil" }));
    const dialog = await screen.findByRole("dialog");

    expect(within(dialog).getAllByRole("checkbox")).toHaveLength(8);
    expect(within(dialog).getByText(NEW_PROFILE_NOTICE)).toBeTruthy();
    const empresas = within(dialog).getByRole("region", { name: EMPRESAS });
    expect(within(empresas).getAllByRole("checkbox")).toHaveLength(3);

    await user.type(within(dialog).getByLabelText("Nome"), "Novo perfil");
    await user.click(within(dialog).getByLabelText("Trocar o responsável de uma conta"));
    await user.click(within(dialog).getByLabelText("Atender a fila de contas sem responsável"));
    await user.click(within(dialog).getByRole("button", { name: "Criar perfil" }));

    expect(createMock).toHaveBeenCalledWith(
      {
        name: "Novo perfil",
        capabilities: ["companies.owner.reassign", "companies.owner.queue"],
      },
      expect.any(String),
    );
  });

  it("na edição mostra o estado atual das 2 caixas e grava a mudança", async () => {
    const user = userEvent.setup();
    updateMock.mockReset().mockResolvedValue({});
    render(<EditProfileDialog profile={PROFILE} capabilities={CATALOG} onDone={vi.fn()} />);

    await user.click(screen.getByRole("button", { name: "Editar permissões" }));
    const dialog = await screen.findByRole("dialog");

    const reassign = within(dialog).getByLabelText(
      "Trocar o responsável de uma conta",
    ) as HTMLInputElement;
    const queue = within(dialog).getByLabelText(
      "Atender a fila de contas sem responsável",
    ) as HTMLInputElement;
    expect(reassign.checked).toBe(true);
    expect(queue.checked).toBe(false);
    expect(within(dialog).getByText(NEW_PROFILE_NOTICE)).toBeTruthy();

    await user.click(reassign);
    await user.click(queue);
    await user.click(within(dialog).getByRole("button", { name: "Salvar permissões" }));

    expect(updateMock).toHaveBeenCalledWith("p1", {
      name: "Gestor",
      capabilities: ["business.write", "companies.owner.queue"],
    });
  });
});
