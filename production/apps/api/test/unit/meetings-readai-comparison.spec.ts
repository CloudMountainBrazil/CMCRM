import { randomUUID } from "node:crypto";
import { afterAll, describe, expect, it } from "vitest";
import { MeetingsService } from "../../src/modules/meetings/meetings.service.js";
import {
  closeTestDbConnections,
  createSyntheticCompany,
  createSyntheticOrg,
  createSyntheticUser,
  deleteSyntheticOrg,
  getAppDb,
  getMigratorDb,
  tenantOf,
} from "../helpers/test-db.js";

/**
 * doc 14 Fase 7 — `GET /meetings/:id/readai-comparison`. `MeetingsService` tem várias
 * dependências reais (companies/opportunities/temporal client) — como `getReadaiComparison`
 * não toca nenhuma delas (só `findById`, que também não), o mesmo atalho de teste já
 * documentado em `tasks-bulk-action.spec.ts` (passar `null` para dependências não exercitadas)
 * se aplica aqui.
 */
describe("MeetingsService.getReadaiComparison — dupla análise real (doc 14 Fase 7)", () => {
  afterAll(async () => {
    await closeTestDbConnections();
  });

  it("reunião com dupla análise: devolve as duas análises lado a lado", async () => {
    const org = await createSyntheticOrg("fase07-dual-analysis-ok");
    const admin = await createSyntheticUser(org, "admin@fase07-dual-analysis-ok.test", "org_admin");
    const companyId = await createSyntheticCompany(org, "Empresa teste dupla análise");

    const meeting = await getMigratorDb()
      .insertInto("meetings")
      .values({
        organization_id: org.id,
        title: "Reunião com Read.ai",
        company_id: companyId,
        scheduled_at: new Date().toISOString(),
        status: "processada",
        briefing_summary: "Resumo real gerado pelo CMCRM",
        briefing_action_items: ["Enviar proposta", "Agendar follow-up"],
      })
      .returning(["id"])
      .executeTakeFirstOrThrow();

    await getMigratorDb()
      .insertInto("readai_meetings")
      .values({
        organization_id: org.id,
        external_meeting_id: randomUUID(),
        meeting_id: meeting.id,
        company_id: companyId,
        status: "associada",
        summary: "Resumo real gerado pelo Read.ai",
        action_items: JSON.stringify(["Follow-up em 3 dias"]),
        participants: JSON.stringify(["Fulano", "Beltrano"]),
        topics: JSON.stringify(["Preço", "Prazo"]),
        has_dual_analysis: true,
      })
      .execute();

    const meetings = new MeetingsService(getAppDb(), null as never, null as never, null as never);
    const result = await meetings.getReadaiComparison(
      tenantOf(org, admin),
      admin.email,
      meeting.id,
    );
    expect(result.cmcrm.summary).toBe("Resumo real gerado pelo CMCRM");
    expect(result.cmcrm.actionItems).toEqual(["Enviar proposta", "Agendar follow-up"]);
    expect(result.readai.summary).toBe("Resumo real gerado pelo Read.ai");
    expect(result.readai.actionItems).toEqual(["Follow-up em 3 dias"]);
    expect(result.readai.participants).toEqual(["Fulano", "Beltrano"]);

    await deleteSyntheticOrg(org.id);
  });

  it("reunião sem dupla análise: 404 honesto, nunca um objeto vazio fingindo que tem", async () => {
    const org = await createSyntheticOrg("fase07-dual-analysis-none");
    const admin = await createSyntheticUser(
      org,
      "admin@fase07-dual-analysis-none.test",
      "org_admin",
    );

    const meeting = await getMigratorDb()
      .insertInto("meetings")
      .values({
        organization_id: org.id,
        title: "Reunião só do CMCRM",
        scheduled_at: new Date().toISOString(),
        status: "processada",
        briefing_summary: "Resumo só do CMCRM",
      })
      .returning(["id"])
      .executeTakeFirstOrThrow();

    const meetings = new MeetingsService(getAppDb(), null as never, null as never, null as never);
    await expect(
      meetings.getReadaiComparison(tenantOf(org, admin), admin.email, meeting.id),
    ).rejects.toMatchObject({ status: 404 });

    await deleteSyntheticOrg(org.id);
  });
});
