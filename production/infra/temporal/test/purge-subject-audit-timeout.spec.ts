import { describe, expect, it, vi } from "vitest";

const opcoes = vi.hoisted(() => new Map<string, { startToCloseTimeout?: unknown }>());
vi.mock("@temporalio/workflow", async (original) => ({
  ...(await original<object>()),
  proxyActivities: (o: { startToCloseTimeout?: unknown }) =>
    new Proxy({}, { get: (_alvo, nome: string) => (opcoes.set(nome, o), async () => undefined) }),
}));

await import("../src/workflows.js");

describe("ocultação da trilha no esquecimento", () => {
  it("tem tempo de terminar numa trilha grande (medido: 4 min com 148 mil linhas)", () => {
    // Com 2 minutos, o Temporal abria tentativas sobrepostas e o pedido acabava em erro 500.
    expect(opcoes.get("purgeSubjectAuditActivity")?.startToCloseTimeout).toBe("30 minutes");
  });
});
