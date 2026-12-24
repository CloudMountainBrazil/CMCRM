import { afterEach, describe, expect, it, vi } from "vitest";

describe("catálogo de padrões (dados de exemplo)", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.resetModules();
  });

  it.each([
    [true, true],
    [false, false],
  ])(
    "DEV=%s: rota /app/patterns registrada = %s",
    async (dev, existe) => {
      vi.stubEnv("DEV", dev);
      vi.resetModules();
      const { router } = await import("./router.js");
      expect(Object.keys(router.routesByPath).includes("/app/patterns")).toBe(existe);
    },
    60_000,
  );
});
