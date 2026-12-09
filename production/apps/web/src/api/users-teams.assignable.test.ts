import { beforeEach, describe, expect, it, vi } from "vitest";

const apiGet = vi.fn();
vi.mock("./client.js", () => ({ apiGet, apiPost: vi.fn(), apiPatch: vi.fn(), apiDelete: vi.fn() }));

/**
 * A8 / AUD-CMCRM-004: o seletor de dono pede `?assignable=true` (só ativos); o GET genérico e a
 * listagem administrativa (convites, inativos) seguem exatamente como eram.
 */
describe("listUsers", () => {
  beforeEach(() => {
    apiGet.mockReset();
    apiGet.mockResolvedValue([]);
  });

  it("assignable pede só os atribuíveis", async () => {
    const { listUsers } = await import("./users-teams.js");
    await listUsers({ assignable: true });
    expect(apiGet).toHaveBeenCalledWith("/users?assignable=true");
  });

  it("sem opção, o GET genérico não muda (telas que veem convites)", async () => {
    const { listUsers } = await import("./users-teams.js");
    await listUsers();
    expect(apiGet).toHaveBeenCalledWith("/users");
  });

  it("includeInactive segue a listagem administrativa", async () => {
    const { listUsers } = await import("./users-teams.js");
    await listUsers({ includeInactive: true });
    expect(apiGet).toHaveBeenCalledWith("/users?includeInactive=true");
  });

  it("eligibleOwner (CRM-VIDEO5/D9) pede só ativos com perfil comercial — seletor de dono de oportunidade", async () => {
    const { listUsers } = await import("./users-teams.js");
    await listUsers({ eligibleOwner: true });
    expect(apiGet).toHaveBeenCalledWith("/users?eligibleOwner=true");
  });
});
