import { setupServer } from "msw/node";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import type { Company } from "../types";
import { setActiveScenarioId } from "../storage";
import { handlers } from "./handlers";

const server = setupServer(...handlers);

// "warn" em vez de "error": nesta versão do msw (2.15.0), a estratégia "error"
// lança uma exceção interna ao tentar reportar uma requisição sem handler
// (bug da lib, não do nosso código) — "warn" ainda falha o teste (a
// requisição real cai em ECONNREFUSED), só sem o crash confuso.
beforeAll(() => server.listen({ onUnhandledRequest: "warn" }));
afterEach(() => {
  server.resetHandlers();
  setActiveScenarioId("operacao-saudavel");
});
afterAll(() => server.close());

describe("handlers MSW — /api/*", () => {
  it("GET /api/organization devolve a organização do cenário ativo", async () => {
    const response = await fetch("http://localhost/api/organization");
    expect(response.status).toBe(200);
    const body = (await response.json()) as { displayName: string };
    expect(body.displayName).toBe("CloudMountain Solutions Brasil");
  });

  it("GET /api/companies reflete o cenário ativo no momento da requisição", async () => {
    setActiveScenarioId("sem-registros");
    const empty = (await (await fetch("http://localhost/api/companies")).json()) as Company[];
    expect(empty).toHaveLength(0);

    setActiveScenarioId("operacao-saudavel");
    const populated = (await (await fetch("http://localhost/api/companies")).json()) as Company[];
    expect(populated.length).toBeGreaterThan(0);
  });

  it("GET /api/companies/:id devolve 404 para id inexistente", async () => {
    const response = await fetch("http://localhost/api/companies/nao-existe");
    expect(response.status).toBe(404);
  });

  it("GET /api/companies/:id devolve a empresa correta", async () => {
    const response = await fetch("http://localhost/api/companies/company-atlas-engenharia");
    expect(response.status).toBe(200);
    const body = (await response.json()) as Company;
    expect(body.name).toBe("Atlas Engenharia");
  });

  it("GET /api/scenario lista os 16 cenários e informa o ativo", async () => {
    setActiveScenarioId("usuario-gestor");
    const response = await fetch("http://localhost/api/scenario");
    const body = (await response.json()) as { active: string; scenarios: unknown[] };
    expect(body.active).toBe("usuario-gestor");
    expect(body.scenarios).toHaveLength(16);
  });

  it("GET /api/users/me devolve o usuário e a sessão coerentes com o cenário de usuário", async () => {
    setActiveScenarioId("usuario-visualizador");
    const response = await fetch("http://localhost/api/users/me");
    const body = (await response.json()) as { user?: { name: string }; session: { role: string } };
    expect(body.session.role).toBe("visualizador");
    expect(body.user?.name).toBe("Camila Alves");
  });

  it("GET /api/tasks, /api/recommendations e /api/today-metrics refletem o cenário ativo (Fase 6 — Meu Dia)", async () => {
    const tasksResponse = await fetch("http://localhost/api/tasks");
    expect(tasksResponse.status).toBe(200);
    const tasks = (await tasksResponse.json()) as Array<{ status: string }>;
    expect(tasks.length).toBe(9);

    const recsResponse = await fetch("http://localhost/api/recommendations");
    const recommendations = (await recsResponse.json()) as unknown[];
    expect(recommendations.length).toBe(5);

    const metricsResponse = await fetch("http://localhost/api/today-metrics");
    const metrics = (await metricsResponse.json()) as { pipelineOwned: { value: number } };
    expect(metrics.pipelineOwned.value).toBe(1_480_000);

    setActiveScenarioId("dia-concluido");
    const emptyRecs = (await (await fetch("http://localhost/api/recommendations")).json()) as unknown[];
    expect(emptyRecs).toHaveLength(0);
    const doneTasks = (await (await fetch("http://localhost/api/tasks")).json()) as Array<{ status: string }>;
    expect(doneTasks.every((task) => task.status === "concluida")).toBe(true);
  });
});
