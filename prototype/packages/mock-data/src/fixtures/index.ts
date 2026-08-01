import type { Snapshot } from "../types";
import { accessProfiles, organization, subscription, teams, users } from "./organization";
import { economicGroups, companies } from "./companies";
import { people } from "./people";
import { pipelines } from "./pipeline";
import { opportunities } from "./opportunities";
import { leads } from "./leads";
import { communications } from "./communications";
import { communicationMessages } from "./communicationMessages";
import { meetings } from "./meetings";
import { tasks } from "./tasks";
import { recommendations } from "./recommendations";
import { todayMetrics } from "./todayMetrics";
import { agents, agentMonthlyCosts, communicationAgentDetail, integrations, whatsappNumbers, aiBudget } from "./agents";
import { approvals } from "./approvals";
import { session, syncStatus, aiAvailability } from "./session";
import { products } from "./products";
import { proposals } from "./proposals";

export * from "./organization";
export * from "./companies";
export * from "./people";
export * from "./pipeline";
export * from "./opportunities";
export * from "./leads";
export * from "./communications";
export * from "./communicationMessages";
export * from "./meetings";
export * from "./tasks";
export * from "./recommendations";
export * from "./todayMetrics";
export * from "./agents";
export * from "./approvals";
export * from "./session";
export * from "./products";
export * from "./proposals";

/** Snapshot base do cenário "operação saudável" — ponto de partida de todos os cenários. */
export const baseSnapshot: Snapshot = {
  organization,
  teams,
  users,
  economicGroups,
  companies,
  people,
  pipelines,
  opportunities,
  leads,
  communications,
  threadMessages: communicationMessages,
  meetings,
  tasks,
  recommendations,
  todayMetrics,
  agents,
  integrations,
  whatsappNumbers,
  subscription,
  accessProfiles,
  aiAvailability,
  aiBudget,
  agentMonthlyCosts,
  communicationAgentDetail,
  approvals,
  session,
  syncStatus,
  products,
  proposals,
};

/** Cópia estrutural profunda do snapshot base — cada cenário parte de uma cópia própria, nunca mutando o original. */
export function cloneBaseSnapshot(): Snapshot {
  return structuredClone(baseSnapshot);
}
