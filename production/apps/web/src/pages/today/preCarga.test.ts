import { describe, expect, it, vi } from "vitest";

const getTodayOverview = vi.fn();
vi.mock("../../api/today.js", () => ({ getTodayOverview: () => getTodayOverview() }));

import { anteciparMeuDia, buscarMeuDia } from "./preCarga.js";

describe("pré-carga do Meu Dia", () => {
  it("o pedido antecipado serve a primeira busca e só ela", async () => {
    getTodayOverview.mockResolvedValueOnce("antecipado").mockResolvedValueOnce("novo");
    anteciparMeuDia();
    await expect(buscarMeuDia()).resolves.toBe("antecipado");
    await expect(buscarMeuDia()).resolves.toBe("novo");
  });

  it("pedido velho é descartado", async () => {
    vi.useFakeTimers();
    getTodayOverview.mockResolvedValueOnce("velho").mockResolvedValueOnce("novo");
    anteciparMeuDia();
    vi.advanceTimersByTime(10_001);
    await expect(buscarMeuDia()).resolves.toBe("novo");
    vi.useRealTimers();
  });
});
