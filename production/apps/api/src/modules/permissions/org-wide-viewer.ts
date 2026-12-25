import type { Transaction } from "kysely";
import type { Database } from "db";
import { resolveOpportunityScopeCondition, resolveOpportunityViewer } from "./opportunity-scope.js";

/** Mesmo critério de `OpportunitiesService.viewerHasScopeRestriction`, dentro da transação. */
export async function resolveOrgWideViewer(trx: Transaction<Database>, email: string) {
  const viewer = await resolveOpportunityViewer(trx, email);
  const restricted = (await resolveOpportunityScopeCondition(trx, viewer)) !== null;
  return { userId: viewer.userId, restricted };
}
