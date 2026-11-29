import { randomUUID } from "node:crypto";
import { fileURLToPath } from "node:url";
import path from "node:path";
import { config } from "dotenv";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { createDb, createPool, type Database } from "db";
import type { Kysely } from "kysely";
import { runSlaSweep } from "../src/activities.js";

/**
 * U-CRMA-23 (QA F2, D-EXCLUIR-OPORTUNIDADE, dono 08/11/2026): oportunidade excluída
 * (lógica, `deleted_at`, migration 0105) some de toda leitura — inclusive da varredura de
 * SLA (`runSlaSweep`, `infra/temporal/src/activities.ts`), que antes deste conserto lia
 * `opportunities` sem filtrar `deleted_at`, gerando `sla_events`/notificação de SLA para uma
 * oportunidade que o dono já mandou sumir das telas. Mesmo template de
 * `expire-stuck-ai-runs.spec.ts`/`readai-calendar-match.spec.ts`: Postgres de teste real
 * (porta 5546), organização sintética criada e apagada por teste.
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

const TEN_DAYS_AGO = new Date(Date.now() - 10 * 86_400_000).toISOString();

interface Fixture {
  orgId: string;
  deletedOpportunityId: string;
  liveOpportunityId: string;
}

/**
 * Duas oportunidades PARADAS há 10 dias (acima do limite padrão de alerta, 7 dias — ver
 * `FALLBACK_ALERT_THRESHOLD_DAYS`), na mesma organização: uma excluída (`deleted_at`
 * preenchido) e uma viva, para provar que o filtro novo é específico da excluída, não um
 * efeito colateral que silenciaria o alerta para todo mundo.
 */
async function seedFixture(namePrefix: string): Promise<Fixture> {
  const orgId = randomUUID();
  const slug = `${namePrefix}-${orgId.slice(0, 8)}`;
  await migratorDb
    .insertInto("organizations")
    .values({ id: orgId, name: `${namePrefix} (teste U-CRMA-23)`, slug })
    .execute();
  createdOrgIds.push(orgId);

  const pipeline = await migratorDb
    .insertInto("pipelines")
    .values({ organization_id: orgId, name: "Pipeline de teste (U-CRMA-23)", is_default: true })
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
  const company = await migratorDb
    .insertInto("companies")
    .values({ organization_id: orgId, name: "Empresa de teste (U-CRMA-23)" })
    .returning(["id"])
    .executeTakeFirstOrThrow();

  const deletedOpportunity = await migratorDb
    .insertInto("opportunities")
    .values({
      organization_id: orgId,
      name: "Oportunidade excluída (U-CRMA-23)",
      company_id: company.id,
      pipeline_id: pipeline.id,
      stage_id: stage.id,
      value: "10000",
      last_contact_at: TEN_DAYS_AGO,
      deleted_at: new Date().toISOString(),
    })
    .returning(["id"])
    .executeTakeFirstOrThrow();

  const liveOpportunity = await migratorDb
    .insertInto("opportunities")
    .values({
      organization_id: orgId,
      name: "Oportunidade viva (U-CRMA-23)",
      company_id: company.id,
      pipeline_id: pipeline.id,
      stage_id: stage.id,
      value: "20000",
      last_contact_at: TEN_DAYS_AGO,
    })
    .returning(["id"])
    .executeTakeFirstOrThrow();

  return { orgId, deletedOpportunityId: deletedOpportunity.id, liveOpportunityId: liveOpportunity.id };
}

async function slaEventsFor(opportunityId: string) {
  return migratorDb
    .selectFrom("sla_events")
    .select(["id", "kind"])
    .where("opportunity_id", "=", opportunityId)
    .execute();
}

describe("runSlaSweep exclui oportunidade logicamente excluída (U-CRMA-23)", () => {
  it("oportunidade excluída e parada não gera sla_events, mas a oportunidade viva e igualmente parada gera", async () => {
    const fixture = await seedFixture("sla-sweep-excluida");

    await runSlaSweep();

    const deletedEvents = await slaEventsFor(fixture.deletedOpportunityId);
    expect(deletedEvents).toHaveLength(0);

    const liveEvents = await slaEventsFor(fixture.liveOpportunityId);
    expect(liveEvents.length).toBeGreaterThanOrEqual(1);
    expect(liveEvents.some((e) => e.kind === "alerta_sla")).toBe(true);
  });
});
