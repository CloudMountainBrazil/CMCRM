import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { AiActionsService } from "../../src/modules/ai-actions/ai-actions.service.js";
import { LeadsService } from "../../src/modules/leads/leads.service.js";
import { OpportunitiesService } from "../../src/modules/opportunities/opportunities.service.js";
import { TasksService } from "../../src/modules/tasks/tasks.service.js";
import {
  assignProfileBySlug,
  closeTestDbConnections,
  createSyntheticCompany,
  createSyntheticOpportunity,
  createSyntheticOrg,
  createSyntheticPerson,
  createSyntheticPipelineStage,
  createSyntheticTask,
  createSyntheticTeam,
  createSyntheticUser,
  getAppDb,
  getMigratorDb,
  tenantOf,
} from "../helpers/test-db.js";

/** "Ações da IA recentes": o vendedor só vê e só desfaz o que a lista do registro já mostra. */
function build(): AiActionsService {
  const opportunities = new OpportunitiesService(getAppDb(), null as never, null as never);
  const leads = new LeadsService(getAppDb(), opportunities, null as never);
  const tasks = new TasksService(
    getAppDb(),
    null as never,
    null as never,
    null as never,
    null as never,
  );
  return new AiActionsService(
    getAppDb(),
    opportunities,
    leads,
    tasks,
    null as never,
    null as never,
  );
}

type Org = Awaited<ReturnType<typeof createSyntheticOrg>>;
type User = Awaited<ReturnType<typeof createSyntheticUser>>;

const TYPES = [
  "tasks",
  "opportunities",
  "leads",
  "people",
  "account_objections",
  "entity_merges",
  "tipo_novo",
] as const;
type Type = (typeof TYPES)[number];

const PROFILES = ["executivo-comercial", "pre-vendas", "gestor-comercial"];

describe.each(PROFILES)("AiActionsService — recorte por carteira (%s)", (profile) => {
  let org: Org;
  let admin: User;
  let seller: User;
  const own = {} as Record<Type, string>;
  const other = {} as Record<Type, string>;

  async function log(entityTable: string, entityId: string): Promise<string> {
    const row = await getMigratorDb()
      .insertInto("ai_action_undo_log")
      .values({
        organization_id: org.id,
        ai_run_id: null,
        approval_id: null,
        action_type: "teste",
        entity_table: entityTable,
        entity_id: entityId,
        undo_payload: JSON.stringify({}),
        performed_by_user_id: admin.id,
      })
      .returning(["id"])
      .executeTakeFirstOrThrow();
    return row.id;
  }

  async function seed(user: User, into: Record<Type, string>, suffix: string) {
    const db = getMigratorDb();
    const stage = await createSyntheticPipelineStage(org);
    const companyId = await createSyntheticCompany(org, `Conta ${suffix}`);
    await db
      .updateTable("companies")
      .set({ owner_user_id: user.id })
      .where("id", "=", companyId)
      .execute();
    const taskId = await createSyntheticTask(org, {
      title: `Tarefa ${suffix}`,
      assigneeUserId: user.id,
    });
    const opportunityId = await createSyntheticOpportunity(org, companyId, stage, suffix);
    await db
      .updateTable("opportunities")
      .set({ owner_user_id: user.id })
      .where("id", "=", opportunityId)
      .execute();
    const lead = await db
      .insertInto("leads")
      .values({ organization_id: org.id, contact_name: suffix, owner_user_id: user.id })
      .returning(["id"])
      .executeTakeFirstOrThrow();
    const personId = await createSyntheticPerson(org, `Pessoa ${suffix}`);
    await db
      .updateTable("people")
      .set({ owner_user_id: user.id })
      .where("id", "=", personId)
      .execute();
    const objection = await db
      .insertInto("account_objections")
      .values({
        organization_id: org.id,
        company_id: companyId,
        opportunity_id: null,
        source_type: "reuniao",
        text: suffix,
        status: "aberta",
      })
      .returning(["id"])
      .executeTakeFirstOrThrow();
    const ids: Record<Type, string> = {
      tasks: taskId,
      opportunities: opportunityId,
      leads: lead.id,
      people: personId,
      account_objections: objection.id,
      entity_merges: personId,
      tipo_novo: personId,
    };
    for (const type of TYPES) into[type] = await log(type, ids[type]);
  }

  beforeAll(async () => {
    org = await createSyntheticOrg(`acoes-${profile}`);
    admin = await createSyntheticUser(org, `admin@${profile}.acoes.test`, "org_admin");
    seller = await createSyntheticUser(org, `vendedor@${profile}.acoes.test`, "member");
    const colleague = await createSyntheticUser(org, `colega@${profile}.acoes.test`, "member");
    await assignProfileBySlug(org, seller.id, profile);
    if (profile === "gestor-comercial") {
      const teamId = await createSyntheticTeam(org, "Equipe", seller.id);
      await getMigratorDb()
        .updateTable("users")
        .set({ team_id: teamId })
        .where("id", "=", seller.id)
        .execute();
    }
    await seed(seller, own, "do vendedor");
    await seed(colleague, other, "do colega");
  });

  afterAll(async () => {
    await getMigratorDb().deleteFrom("organizations").where("id", "=", org.id).execute();
    if (profile === PROFILES.at(-1)) await closeTestDbConnections();
  });

  it.each(TYPES)("%s: lista do vendedor x da administradora", async (type) => {
    const service = build();
    const sellerIds = (await service.listUndoable(tenantOf(org, seller), seller.email)).map(
      (r) => r.id,
    );
    const adminIds = (await service.listUndoable(tenantOf(org, admin), admin.email)).map(
      (r) => r.id,
    );
    expect(sellerIds).not.toContain(other[type]);
    expect(sellerIds.includes(own[type])).toBe(type !== "entity_merges" && type !== "tipo_novo");
    expect(adminIds).toEqual(expect.arrayContaining([own[type], other[type]]));
  });

  it.each(TYPES)("%s: desfazer ação alheia é 'não encontrado' e nada é gravado", async (type) => {
    await expect(
      build().undo(tenantOf(org, seller), seller.email, other[type], seller.id),
    ).rejects.toMatchObject({ status: 404 });
    const row = await getMigratorDb()
      .selectFrom("ai_action_undo_log")
      .select(["undone_at as undoneAt"])
      .where("id", "=", other[type])
      .executeTakeFirstOrThrow();
    expect(row.undoneAt).toBeNull();
  });

  it("o vendedor desfaz a própria objeção", async () => {
    const result = await build().undo(
      tenantOf(org, seller),
      seller.email,
      own.account_objections,
      seller.id,
    );
    expect(result.undoneAt).toBeTruthy();
  });
});
