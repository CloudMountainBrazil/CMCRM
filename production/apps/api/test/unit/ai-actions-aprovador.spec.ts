import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { AccountObjectionsService } from "../../src/modules/account-objections/account-objections.service.js";
import { AiActionExecutorService } from "../../src/modules/ai-action-execution/ai-action-executor.service.js";
import { AiActionsService } from "../../src/modules/ai-actions/ai-actions.service.js";
import { AiRunsService } from "../../src/modules/ai-runs/ai-runs.service.js";
import { LeadsService } from "../../src/modules/leads/leads.service.js";
import { OpportunitiesService } from "../../src/modules/opportunities/opportunities.service.js";
import { PeopleService } from "../../src/modules/people/people.service.js";
import { TasksService } from "../../src/modules/tasks/tasks.service.js";
import {
  assignProfileBySlug,
  closeTestDbConnections,
  createSyntheticCompany,
  createSyntheticOpportunity,
  createSyntheticOrg,
  createSyntheticPipelineStage,
  createSyntheticTeam,
  createSyntheticUser,
  getAppDb,
  getMigratorDb,
  tenantOf,
} from "../helpers/test-db.js";

/** Quem aprova a ação de IA continua vendo e desfazendo; o contato nasce com essa pessoa. */
const opportunities = () => new OpportunitiesService(getAppDb(), null as never, null as never);

function actions(): AiActionsService {
  const opps = opportunities();
  return new AiActionsService(
    getAppDb(),
    opps,
    new LeadsService(getAppDb(), opps, null as never),
    new TasksService(getAppDb(), null as never, null as never, null as never, null as never),
    null as never,
    null as never,
  );
}

function executor(): AiActionExecutorService {
  return new AiActionExecutorService(
    getAppDb(),
    new AiRunsService(getAppDb()),
    null as never,
    null as never,
    opportunities(),
    null as never,
    new PeopleService(getAppDb(), null as never),
    new AccountObjectionsService(getAppDb()),
    null as never,
  );
}

describe.each(["executivo-comercial", "pre-vendas", "gestor-comercial"])(
  "ação de IA aprovada (%s)",
  (profile) => {
    let org: Awaited<ReturnType<typeof createSyntheticOrg>>;
    let approver: Awaited<ReturnType<typeof createSyntheticUser>>;
    let outsider: Awaited<ReturnType<typeof createSyntheticUser>>;
    const entries: Record<string, { id: string; entityId: string }> = {};

    beforeAll(async () => {
      org = await createSyntheticOrg(`aprova-${profile}`);
      approver = await createSyntheticUser(org, `aprova@${profile}.ia.test`, "member");
      outsider = await createSyntheticUser(org, `fora@${profile}.ia.test`, "member");
      await assignProfileBySlug(org, approver.id, profile);
      await assignProfileBySlug(org, outsider.id, profile);
      if (profile === "gestor-comercial") {
        const teamId = await createSyntheticTeam(org, "Equipe", approver.id);
        await getMigratorDb()
          .updateTable("users")
          .set({ team_id: teamId })
          .where("id", "=", approver.id)
          .execute();
      }
      const stage = await createSyntheticPipelineStage(org);
      const companyId = await createSyntheticCompany(org, "Conta");
      await getMigratorDb()
        .updateTable("companies")
        .set({ owner_user_id: approver.id })
        .where("id", "=", companyId)
        .execute();
      const opportunityId = await createSyntheticOpportunity(org, companyId, stage, "Negócio");
      await getMigratorDb()
        .updateTable("opportunities")
        .set({ owner_user_id: approver.id })
        .where("id", "=", opportunityId)
        .execute();
      const result = await executor().execute(
        {
          tenantContext: tenantOf(org, approver),
          viewerEmail: approver.email,
          approvalId: null,
          relatedLeadId: null,
          relatedOpportunityId: opportunityId,
          relatedCompanyId: companyId,
          performedByUserId: approver.id,
        },
        null as never,
        "sync_meeting_to_crm",
        { newContacts: [{ name: "João" }], objections: [{ text: "Preço alto" }] },
      );
      expect(result.status).toBe("executado");
      const rows = await getMigratorDb()
        .selectFrom("ai_action_undo_log")
        .select(["id", "entity_table as entityTable", "entity_id as entityId"])
        .where("organization_id", "=", org.id)
        .execute();
      for (const row of rows) entries[row.entityTable] = row;
    });

    afterAll(async () => {
      await getMigratorDb().deleteFrom("organizations").where("id", "=", org.id).execute();
    });

    const listed = async (user: typeof approver) =>
      (await actions().listUndoable(tenantOf(org, user), user.email)).map((r) => r.id);

    it("o contato nasce com quem aprovou", async () => {
      const person = await getMigratorDb()
        .selectFrom("people")
        .select(["owner_user_id as ownerUserId"])
        .where("id", "=", entries.people!.entityId)
        .executeTakeFirstOrThrow();
      expect(person.ownerUserId).toBe(approver.id);
    });

    it.each(["people", "account_objections"])(
      "%s: quem não tem acesso não vê nem desfaz; quem aprovou vê e desfaz",
      async (table) => {
        const { id } = entries[table]!;
        expect(await listed(outsider)).not.toContain(id);
        await expect(
          actions().undo(tenantOf(org, outsider), outsider.email, id, outsider.id),
        ).rejects.toMatchObject({ status: 404 });
        expect(await listed(approver)).toContain(id);
        const undone = await actions().undo(
          tenantOf(org, approver),
          approver.email,
          id,
          approver.id,
        );
        expect(undone.undoneAt).toBeTruthy();
      },
    );
  },
);

describe("contato antigo, criado sem responsável", () => {
  afterAll(closeTestDbConnections);

  it("quem aprovou (gestor) ainda vê", async () => {
    const org = await createSyntheticOrg("aprova-antigo");
    const manager = await createSyntheticUser(org, "gestor@antigo.ia.test", "member");
    await assignProfileBySlug(org, manager.id, "gestor-comercial");
    const person = await getMigratorDb()
      .insertInto("people")
      .values({ organization_id: org.id, name: "Antigo" })
      .returning(["id"])
      .executeTakeFirstOrThrow();
    const entry = await getMigratorDb()
      .insertInto("ai_action_undo_log")
      .values({
        organization_id: org.id,
        ai_run_id: null,
        approval_id: null,
        action_type: "teste",
        entity_table: "people",
        entity_id: person.id,
        undo_payload: JSON.stringify({ personId: person.id }),
        performed_by_user_id: manager.id,
      })
      .returning(["id"])
      .executeTakeFirstOrThrow();
    const ids = (await actions().listUndoable(tenantOf(org, manager), manager.email)).map(
      (r) => r.id,
    );
    expect(ids).toContain(entry.id);
    await getMigratorDb().deleteFrom("organizations").where("id", "=", org.id).execute();
  });
});
