import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { AiActionExecutorService } from "../../src/modules/ai-action-execution/ai-action-executor.service.js";
import { AiActionsService } from "../../src/modules/ai-actions/ai-actions.service.js";
import { AiRunsService } from "../../src/modules/ai-runs/ai-runs.service.js";
import { CommunicationsService } from "../../src/modules/communications/communications.service.js";
import { LeadsService } from "../../src/modules/leads/leads.service.js";
import { OpportunitiesService } from "../../src/modules/opportunities/opportunities.service.js";
import { PeopleService } from "../../src/modules/people/people.service.js";
import { TasksService } from "../../src/modules/tasks/tasks.service.js";
import {
  assignProfileBySlug,
  closeTestDbConnections,
  createSyntheticCompany,
  createSyntheticOrg,
  createSyntheticPerson,
  createSyntheticTeam,
  createSyntheticUser,
  getAppDb,
  getMigratorDb,
  linkSyntheticCompanyPerson,
  tenantOf,
} from "../helpers/test-db.js";

/**
 * Matriz do desfazer: quem aprovou a mudança da IA num contato continua listando, vendo e
 * desfazendo essa ação; outra pessoa do mesmo perfil, sem alcance, recebe "não encontrado".
 */
const opportunities = () => new OpportunitiesService(getAppDb(), null as never, null as never);
const people = () => new PeopleService(getAppDb(), null as never);

function actions(): AiActionsService {
  const opps = opportunities();
  return new AiActionsService(
    getAppDb(),
    opps,
    new LeadsService(getAppDb(), opps, null as never),
    new TasksService(getAppDb(), null as never, null as never, null as never, null as never),
    people(),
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
    new CommunicationsService(getAppDb(), null as never, opportunities(), people(), null as never),
    people(),
    null as never,
    null as never,
  );
}

type Org = Awaited<ReturnType<typeof createSyntheticOrg>>;
type User = Awaited<ReturnType<typeof createSyntheticUser>>;

/** Organização com quem aprova, outra pessoa do mesmo perfil e a resposta de um e-mail aprovada. */
async function approve(
  profile: string,
  situation: "sem-responsavel" | "dele" | "outra-equipe" | "remetente-novo",
) {
  const org: Org = await createSyntheticOrg(`matriz-${situation}`);
  const domain = `${org.id}.ia.test`;
  const approver: User = await createSyntheticUser(org, `aprova@${domain}`, "member");
  const other: User = await createSyntheticUser(org, `outra@${domain}`, "member");
  const third: User = await createSyntheticUser(org, `dono@${domain}`, "member");
  const db = getMigratorDb();
  for (const user of [approver, other]) {
    await assignProfileBySlug(org, user.id, profile);
    if (profile === "gestor-comercial") {
      const teamId = await createSyntheticTeam(org, `Equipe ${user.email}`, user.id);
      await db.updateTable("users").set({ team_id: teamId }).where("id", "=", user.id).execute();
    }
  }
  const thirdTeam = await createSyntheticTeam(org, "Outra equipe", third.id);
  await db.updateTable("users").set({ team_id: thirdTeam }).where("id", "=", third.id).execute();
  const companyId = await createSyntheticCompany(org, "Conta");
  await db
    .updateTable("companies")
    .set({ owner_user_id: approver.id })
    .where("id", "=", companyId)
    .execute();
  const email = "ana@cliente.test";
  await db
    .insertInto("communications")
    .values({
      organization_id: org.id,
      contact_name: "Ana",
      contact_email: email,
      company_id: companyId,
      assignee_user_id: approver.id,
      created_by_user_id: approver.id,
    })
    .execute();
  if (situation !== "remetente-novo") {
    const personId = await createSyntheticPerson(org, "Ana", [email]);
    const owner = { "sem-responsavel": null, dele: approver.id, "outra-equipe": third.id }[
      situation
    ];
    await db
      .updateTable("people")
      .set({ owner_user_id: owner, title: "Analista" })
      .where("id", "=", personId)
      .execute();
    await linkSyntheticCompanyPerson(org, companyId, personId);
  }
  const result = await executor().execute(
    {
      tenantContext: tenantOf(org, approver),
      viewerEmail: approver.email,
      approvalId: null,
      relatedLeadId: null,
      relatedOpportunityId: null,
      relatedCompanyId: companyId,
      performedByUserId: approver.id,
    },
    null as never,
    "draft_communication_reply",
    { body: "Resposta", contactUpdate: { email, name: "Ana", field: "title", value: "Diretora" } },
  );
  expect(result.status).toBe("executado");
  const entry = await db
    .selectFrom("ai_action_undo_log")
    .select(["id", "entity_id as entityId"])
    .where("organization_id", "=", org.id)
    .where("entity_table", "=", "people")
    .executeTakeFirstOrThrow();
  return { org, approver, other, entry };
}

type Case = Awaited<ReturnType<typeof approve>>;

const list = async (c: Case, user: User, entityId?: string) =>
  (
    await actions().listUndoable(
      tenantOf(c.org, user),
      user.email,
      entityId ? { entityTable: "people", entityId } : {},
    )
  ).map((r) => r.id);
const undo = (c: Case, user: User) =>
  actions().undo(tenantOf(c.org, user), user.email, c.entry.id, user.id);
const person = (c: Case) =>
  getMigratorDb()
    .selectFrom("people")
    .select(["title", "owner_user_id as ownerUserId"])
    .where("id", "=", c.entry.entityId)
    .executeTakeFirst();
const drop = (c: Case) =>
  getMigratorDb().deleteFrom("organizations").where("id", "=", c.org.id).execute();

afterAll(closeTestDbConnections);

const PROFILES = ["executivo-comercial", "pre-vendas", "gestor-comercial"];

describe.each(PROFILES)("cargo mudado pela IA (%s)", (profile) => {
  describe.each(["sem-responsavel", "dele", "outra-equipe"] as const)("contato %s", (situation) => {
    let c: Case;
    beforeAll(async () => {
      c = await approve(profile, situation);
    });
    afterAll(async () => {
      await drop(c);
    });

    it("listar", async () => {
      expect(await list(c, c.other)).not.toContain(c.entry.id);
      expect(await list(c, c.approver)).toContain(c.entry.id);
    });

    it("ver", async () => {
      expect(await list(c, c.other, c.entry.entityId)).toEqual([]);
      expect(await list(c, c.approver, c.entry.entityId)).toEqual([c.entry.id]);
    });

    it("desfazer", async () => {
      await expect(undo(c, c.other)).rejects.toMatchObject({ status: 404 });
      expect((await person(c))?.title).toBe("Diretora");
      await undo(c, c.approver);
      expect((await person(c))?.title).toBe("Analista");
    });
  });

  describe("contato criado de remetente desconhecido", () => {
    let c: Case;
    beforeAll(async () => {
      c = await approve(profile, "remetente-novo");
    });
    afterAll(async () => {
      await drop(c);
    });

    it("nasce com quem aprovou; só essa pessoa lista, vê e desfaz", async () => {
      expect((await person(c))?.ownerUserId).toBe(c.approver.id);
      expect(await list(c, c.other)).not.toContain(c.entry.id);
      expect(await list(c, c.other, c.entry.entityId)).toEqual([]);
      await expect(undo(c, c.other)).rejects.toMatchObject({ status: 404 });
      expect(await list(c, c.approver)).toContain(c.entry.id);
      expect(await list(c, c.approver, c.entry.entityId)).toEqual([c.entry.id]);
      await undo(c, c.approver);
      expect(await person(c)).toBeUndefined();
    });
  });
});
