import { randomUUID } from "node:crypto";
import { fileURLToPath } from "node:url";
import path from "node:path";
import { config } from "dotenv";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { createDb, createPool, type Database } from "db";
import type { Kysely } from "kysely";
import { processReadAiMeetingActivity } from "../src/activities.js";

/**
 * Fase 10 do doc 14 (D34, §4.3 item 48, migration 0065) — prova real (Postgres de teste,
 * RLS real, `processReadAiMeetingActivity` chamada de verdade, não mock) de que o match por
 * `calendarEventId` roda ANTES do domínio de e-mail e vence quando os dois sinais discordam.
 * Mesmo template de `daily-digest-sweep.spec.ts` (carrega `packages/db/.env.test`, cria/apaga
 * organização sintética por teste).
 *
 * Os dois testes fixam `hasDualAnalysis=true` de propósito (uma reunião interna já
 * `processada` na janela de ±24h) — o mesmo artifício que `apps/api/test/integration/
 * readai-match.spec.ts` já usa para o match manual: evita disparar `triggerMeetingAgentRun`
 * de verdade (Temporal + worker reais rodando em `cmcrm-dev-01`, chamariam IA real por engano
 * neste teste, que só quer provar QUAL critério de match venceu, não o pipeline de IA
 * inteiro — esse já está coberto noutro lugar).
 */
const here = path.dirname(fileURLToPath(import.meta.url));
config({ path: path.resolve(here, "../../../packages/db/.env.test"), quiet: true });

if (!process.env.APP_DATABASE_URL?.includes(`:${process.env.CMCRM_TEST_PG_PORT ?? "5546"}/`)) {
  throw new Error(
    "APP_DATABASE_URL não aponta para o banco de TESTE (porta 5546) — abortando (mesma guarda de apps/api/test/setup.ts).",
  );
}

let migratorDb: Kysely<Database>;
const createdOrgIds: string[] = [];

beforeAll(() => {
  migratorDb = createDb(createPool(process.env.MIGRATOR_DATABASE_URL!, 2));
});

afterEach(async () => {
  while (createdOrgIds.length > 0) {
    const id = createdOrgIds.pop()!;
    await migratorDb.deleteFrom("organizations").where("id", "=", id).execute();
  }
});

afterAll(async () => {
  await migratorDb.destroy();
});

interface Fixture {
  orgId: string;
  companyDomainId: string;
  opportunityDomainId: string;
  companyCalendarId: string;
  opportunityCalendarId: string;
}

/**
 * Duas empresas/oportunidades distintas na MESMA organização: uma alcançável só por domínio
 * de e-mail (`empresa-dominio-*.test`), outra alcançável só por vínculo de calendário
 * (`calendar_events.opportunity_id`) — permite provar que, quando os dois sinais apontam para
 * lugares DIFERENTES, o calendário vence.
 */
async function seedFixture(namePrefix: string): Promise<Fixture> {
  const orgId = randomUUID();
  const slug = `${namePrefix}-${orgId.slice(0, 8)}`;
  await migratorDb
    .insertInto("organizations")
    .values({ id: orgId, name: `${namePrefix} (teste Fase 10)`, slug })
    .execute();
  createdOrgIds.push(orgId);

  const pipeline = await migratorDb
    .insertInto("pipelines")
    .values({ organization_id: orgId, name: "Pipeline de teste (Fase 10)", is_default: true })
    .returning(["id"])
    .executeTakeFirstOrThrow();
  const stage = await migratorDb
    .insertInto("stages")
    .values({
      organization_id: orgId,
      pipeline_id: pipeline.id,
      key: "negociacao",
      name: "Negociação",
      stage_order: 1,
      type: "aberta",
    })
    .returning(["id"])
    .executeTakeFirstOrThrow();

  const companyDomain = await migratorDb
    .insertInto("companies")
    .values({ organization_id: orgId, name: "Empresa via domínio", domain: `${slug}-dominio.test` })
    .returning(["id"])
    .executeTakeFirstOrThrow();
  const opportunityDomain = await migratorDb
    .insertInto("opportunities")
    .values({
      organization_id: orgId,
      name: "Oportunidade via domínio",
      company_id: companyDomain.id,
      pipeline_id: pipeline.id,
      stage_id: stage.id,
      value: "10000",
    })
    .returning(["id"])
    .executeTakeFirstOrThrow();

  const companyCalendar = await migratorDb
    .insertInto("companies")
    .values({ organization_id: orgId, name: "Empresa via calendário" })
    .returning(["id"])
    .executeTakeFirstOrThrow();
  const opportunityCalendar = await migratorDb
    .insertInto("opportunities")
    .values({
      organization_id: orgId,
      name: "Oportunidade via calendário",
      company_id: companyCalendar.id,
      pipeline_id: pipeline.id,
      stage_id: stage.id,
      value: "20000",
    })
    .returning(["id"])
    .executeTakeFirstOrThrow();

  return {
    orgId,
    companyDomainId: companyDomain.id,
    opportunityDomainId: opportunityDomain.id,
    companyCalendarId: companyCalendar.id,
    opportunityCalendarId: opportunityCalendar.id,
  };
}

/** Reunião interna já `processada` para a oportunidade dada — hasDualAnalysis=true, evita disparar o agente real. */
async function seedProcessedInternalMeeting(orgId: string, opportunityId: string): Promise<void> {
  await migratorDb
    .insertInto("meetings")
    .values({
      organization_id: orgId,
      title: "Reunião processada pelo pipeline interno (fixture Fase 10)",
      kind: "externa",
      record_kind: "reuniao",
      opportunity_id: opportunityId,
      scheduled_at: new Date().toISOString(),
      status: "processada",
      briefing_summary: "Resumo interno já gerado (fixture).",
    })
    .execute();
}

describe("processReadAiMeetingActivity — matching por calendário antes de domínio (Fase 10, D34)", () => {
  it("calendarEventId vinculado a uma oportunidade vence, mesmo com domínio apontando para OUTRA oportunidade", async () => {
    const fx = await seedFixture("fase10-calendario-vence");
    await seedProcessedInternalMeeting(fx.orgId, fx.opportunityCalendarId);

    const externalId = "readai-cal-evt-vence";
    await migratorDb
      .insertInto("calendar_events")
      .values({
        organization_id: fx.orgId,
        owner_user_id: (
          await migratorDb
            .insertInto("users")
            .values({
              organization_id: fx.orgId,
              email: `dono@${fx.orgId.slice(0, 8)}.test`,
              name: "Dono do evento",
              role: "org_admin",
              is_master_email: true,
            })
            .returning(["id"])
            .executeTakeFirstOrThrow()
        ).id,
        source: "manual",
        title: "Reunião real com o cliente",
        starts_at: new Date().toISOString(),
        ends_at: new Date(Date.now() + 60 * 60 * 1000).toISOString(),
        timezone: "America/Sao_Paulo",
        external_id: externalId,
        company_id: fx.companyCalendarId,
        opportunity_id: fx.opportunityCalendarId,
      })
      .execute();

    const readaiMeeting = await migratorDb
      .insertInto("readai_meetings")
      .values({
        organization_id: fx.orgId,
        external_meeting_id: "readai-ext-vence",
        calendar_event_id: externalId,
        summary: "Cliente confirmou interesse.",
        participants: JSON.stringify([
          // domínio da empresa ERRADA de propósito — se o domínio decidisse, casaria aqui.
          {
            name: "Contato via domínio",
            email: `contato@fase10-calendario-vence-${fx.orgId.slice(0, 8)}-dominio.test`,
          },
        ]),
      })
      .returning(["id"])
      .executeTakeFirstOrThrow();

    const result = await processReadAiMeetingActivity({
      organizationId: fx.orgId,
      readaiMeetingId: readaiMeeting.id,
    });

    expect(result.status).toBe("associada");
    expect(result.opportunityId).toBe(fx.opportunityCalendarId);
    expect(result.hasDualAnalysis).toBe(true);

    const row = await migratorDb
      .selectFrom("readai_meetings")
      .select([
        "match_method as matchMethod",
        "company_id as companyId",
        "opportunity_id as opportunityId",
      ])
      .where("id", "=", readaiMeeting.id)
      .executeTakeFirstOrThrow();
    expect(row.matchMethod).toBe("automatico_evento_calendario");
    expect(row.opportunityId).toBe(fx.opportunityCalendarId);
    expect(row.companyId).toBe(fx.companyCalendarId);
  });

  it("sem calendarEventId vinculado: cai no fallback de domínio único + oportunidade aberta única", async () => {
    const fx = await seedFixture("fase10-fallback-dominio");
    await seedProcessedInternalMeeting(fx.orgId, fx.opportunityDomainId);

    const companyDomainRow = await migratorDb
      .selectFrom("companies")
      .select(["domain"])
      .where("id", "=", fx.companyDomainId)
      .executeTakeFirstOrThrow();

    const readaiMeeting = await migratorDb
      .insertInto("readai_meetings")
      .values({
        organization_id: fx.orgId,
        external_meeting_id: "readai-ext-fallback",
        // calendarEventId ausente (nunca chegou no payload, ou o Read.ai não achou o evento).
        summary: "Reunião sem evento de calendário associado.",
        participants: JSON.stringify([
          { name: "Contato real", email: `contato@${companyDomainRow.domain}` },
        ]),
      })
      .returning(["id"])
      .executeTakeFirstOrThrow();

    const result = await processReadAiMeetingActivity({
      organizationId: fx.orgId,
      readaiMeetingId: readaiMeeting.id,
    });

    expect(result.status).toBe("associada");
    expect(result.opportunityId).toBe(fx.opportunityDomainId);
    expect(result.hasDualAnalysis).toBe(true);

    const row = await migratorDb
      .selectFrom("readai_meetings")
      .select(["match_method as matchMethod"])
      .where("id", "=", readaiMeeting.id)
      .executeTakeFirstOrThrow();
    expect(row.matchMethod).toBe("automatico_dominio_e_oportunidade_unica");
  });

  it("calendarEventId ambíguo (2 calendar_events com o MESMO external_id, oportunidades DIFERENTES): nenhum match automático, nunca first-wins arbitrário", async () => {
    const fx = await seedFixture("fase10-calendario-ambiguo");
    // Nenhuma reunião interna pré-existente aqui de propósito: se o passo 1 (ou o passo 2)
    // casasse por engano, isso dispararia o agente real — o teste também prova, por
    // omissão, que o vínculo ambíguo não gera NENHUM disparo.

    const owner = await migratorDb
      .insertInto("users")
      .values({
        organization_id: fx.orgId,
        email: `dono@${fx.orgId.slice(0, 8)}.test`,
        name: "Dono dos eventos",
        role: "org_admin",
        is_master_email: true,
      })
      .returning(["id"])
      .executeTakeFirstOrThrow();

    const externalId = "readai-cal-evt-ambiguo";
    // Mesmo external_id, vinculado a DUAS oportunidades diferentes (ex.: dois participantes
    // da mesma reunião, cada um sincronizando o mesmo evento pela própria conexão pessoal, e
    // vinculando-o a oportunidades diferentes por engano).
    await migratorDb
      .insertInto("calendar_events")
      .values([
        {
          organization_id: fx.orgId,
          owner_user_id: owner.id,
          source: "manual",
          title: "Cópia 1 do evento (vinculada à oportunidade via calendário)",
          starts_at: new Date().toISOString(),
          ends_at: new Date(Date.now() + 60 * 60 * 1000).toISOString(),
          timezone: "America/Sao_Paulo",
          external_id: externalId,
          company_id: fx.companyCalendarId,
          opportunity_id: fx.opportunityCalendarId,
        },
        {
          organization_id: fx.orgId,
          owner_user_id: owner.id,
          source: "manual",
          title: "Cópia 2 do MESMO evento (vinculada à oportunidade via domínio)",
          starts_at: new Date().toISOString(),
          ends_at: new Date(Date.now() + 60 * 60 * 1000).toISOString(),
          timezone: "America/Sao_Paulo",
          external_id: externalId,
          company_id: fx.companyDomainId,
          opportunity_id: fx.opportunityDomainId,
        },
      ])
      .execute();

    const readaiMeeting = await migratorDb
      .insertInto("readai_meetings")
      .values({
        organization_id: fx.orgId,
        external_meeting_id: "readai-ext-ambiguo",
        calendar_event_id: externalId,
        summary: "Reunião com vínculo de calendário ambíguo.",
        // domínio de webmail público de propósito: garante que o fallback de domínio
        // (passo 2) TAMBÉM não resolve, isolando o teste no comportamento do passo 1.
        participants: JSON.stringify([{ name: "Participante externo", email: "alguem@gmail.com" }]),
      })
      .returning(["id"])
      .executeTakeFirstOrThrow();

    const result = await processReadAiMeetingActivity({
      organizationId: fx.orgId,
      readaiMeetingId: readaiMeeting.id,
    });

    expect(result.status).toBe("nao_associada");

    const row = await migratorDb
      .selectFrom("readai_meetings")
      .select(["status", "match_method as matchMethod", "opportunity_id as opportunityId"])
      .where("id", "=", readaiMeeting.id)
      .executeTakeFirstOrThrow();
    expect(row.status).toBe("nao_associada");
    expect(row.matchMethod).toBeNull();
    expect(row.opportunityId).toBeNull();
  });
});
