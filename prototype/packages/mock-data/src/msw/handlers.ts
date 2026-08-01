import { HttpResponse, http } from "msw";
import { listScenarios, resolveSnapshot } from "../scenarios";
import { getActiveScenarioId } from "../storage";

function currentSnapshot() {
  return resolveSnapshot(getActiveScenarioId());
}

function notFound(message: string) {
  return HttpResponse.json({ message }, { status: 404 });
}

export const handlers = [
  http.get("*/api/scenario", () => {
    const activeId = getActiveScenarioId();
    return HttpResponse.json({
      active: activeId,
      scenarios: listScenarios().map(({ id, number, label, description }) => ({ id, number, label, description })),
    });
  }),

  http.get("*/api/organization", () => HttpResponse.json(currentSnapshot().organization)),
  http.get("*/api/teams", () => HttpResponse.json(currentSnapshot().teams)),
  http.get("*/api/users", () => HttpResponse.json(currentSnapshot().users)),
  http.get("*/api/users/me", () => {
    const snapshot = currentSnapshot();
    const user = snapshot.users.find((candidate) => candidate.id === snapshot.session.currentUserId);
    return HttpResponse.json({ user, session: snapshot.session });
  }),
  http.get("*/api/economic-groups", () => HttpResponse.json(currentSnapshot().economicGroups)),

  http.get("*/api/companies", () => HttpResponse.json(currentSnapshot().companies)),
  http.get("*/api/companies/:id", ({ params }) => {
    const company = currentSnapshot().companies.find((candidate) => candidate.id === params.id);
    return company ? HttpResponse.json(company) : notFound(`Empresa ${params.id} não encontrada`);
  }),

  http.get("*/api/people", () => HttpResponse.json(currentSnapshot().people)),
  http.get("*/api/people/:id", ({ params }) => {
    const person = currentSnapshot().people.find((candidate) => candidate.id === params.id);
    return person ? HttpResponse.json(person) : notFound(`Pessoa ${params.id} não encontrada`);
  }),

  http.get("*/api/pipelines", () => HttpResponse.json(currentSnapshot().pipelines)),

  http.get("*/api/opportunities", () => HttpResponse.json(currentSnapshot().opportunities)),
  http.get("*/api/opportunities/:id", ({ params }) => {
    const opportunity = currentSnapshot().opportunities.find((candidate) => candidate.id === params.id);
    return opportunity ? HttpResponse.json(opportunity) : notFound(`Oportunidade ${params.id} não encontrada`);
  }),

  http.get("*/api/leads", () => HttpResponse.json(currentSnapshot().leads)),
  http.get("*/api/communications", () => HttpResponse.json(currentSnapshot().communications)),
  http.get("*/api/communication-messages", () => HttpResponse.json(currentSnapshot().threadMessages)),
  http.get("*/api/meetings", () => HttpResponse.json(currentSnapshot().meetings)),
  http.get("*/api/tasks", () => HttpResponse.json(currentSnapshot().tasks)),
  http.get("*/api/recommendations", () => HttpResponse.json(currentSnapshot().recommendations)),
  http.get("*/api/today-metrics", () => HttpResponse.json(currentSnapshot().todayMetrics)),
  http.get("*/api/agents", () => HttpResponse.json(currentSnapshot().agents)),
  http.get("*/api/integrations", () => HttpResponse.json(currentSnapshot().integrations)),
  http.get("*/api/whatsapp-numbers", () => HttpResponse.json(currentSnapshot().whatsappNumbers)),
  http.get("*/api/subscription", () => HttpResponse.json(currentSnapshot().subscription)),
  http.get("*/api/access-profiles", () => HttpResponse.json(currentSnapshot().accessProfiles)),
  http.get("*/api/ai/availability", () => HttpResponse.json(currentSnapshot().aiAvailability)),
  http.get("*/api/ai/budget", () => HttpResponse.json(currentSnapshot().aiBudget)),
  http.get("*/api/ai/agent-monthly-costs", () => HttpResponse.json(currentSnapshot().agentMonthlyCosts)),
  http.get("*/api/ai/agents/communication", () => HttpResponse.json(currentSnapshot().communicationAgentDetail)),
  http.get("*/api/approvals", () => HttpResponse.json(currentSnapshot().approvals)),
  http.get("*/api/sync-status", () => HttpResponse.json(currentSnapshot().syncStatus)),
  http.get("*/api/products", () => HttpResponse.json(currentSnapshot().products)),
  http.get("*/api/proposals", () => HttpResponse.json(currentSnapshot().proposals)),
];
