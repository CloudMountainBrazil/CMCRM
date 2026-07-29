import { describe, expect, it } from "vitest";
import { ADMIN_ROUTES, ALL_SHELL_ROUTES, APP_ROUTES, SETUP_ROUTES } from "./config";

describe("route config (doc 05 §5)", () => {
  it("has no duplicate paths across setup/app/admin routes", () => {
    const paths = [...SETUP_ROUTES, ...ALL_SHELL_ROUTES].map((route) => route.path);
    expect(new Set(paths).size).toBe(paths.length);
  });

  it("keeps every setup route under /setup", () => {
    for (const route of SETUP_ROUTES) {
      expect(route.path.startsWith("/setup")).toBe(true);
    }
  });

  it("keeps every app/admin route under /app", () => {
    for (const route of ALL_SHELL_ROUTES) {
      expect(route.path.startsWith("/app")).toBe(true);
    }
  });

  it("keeps admin routes nested under /app/admin", () => {
    for (const route of ADMIN_ROUTES) {
      expect(route.path.startsWith("/app/admin")).toBe(true);
    }
  });

  it("covers close to the ~50 rotas mínimas do protótipo (login + setup + app + admin)", () => {
    const total = 1 + SETUP_ROUTES.length + APP_ROUTES.length + ADMIN_ROUTES.length;
    expect(total).toBeGreaterThanOrEqual(45);
  });
});
