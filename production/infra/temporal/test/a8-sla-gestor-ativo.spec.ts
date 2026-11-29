import { randomUUID } from "node:crypto";
import { fileURLToPath } from "node:url";
import path from "node:path";
import { config } from "dotenv";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { createDb, createPool, type Database } from "db";
import type { Kysely } from "kysely";
import { runSlaSweep } from "../src/activities.js";

/**
 * A8 / AUD-CMCRM-004 (dono, 28/11/2026): a varredura de SLA só reatribui ao gestor da equipe se ele
 * estiver ATIVO. Gestor inativo, removido ou com convite pendente: a oportunidade vai para a fila
 * sem dono (owner NULL), não fica com o dono atual. Mesmo template de `sla-sweep-deleted-opportunity.spec.ts`.
 */
const here = path.dirname(fileURLToPath(import.meta.url));
config({ path: path.resolve(here, "../../../packages/db/.env.test"), quiet: true });

if (!process.env.APP_DATABASE_URL?.includes(`:${process.env.CMCRM_TEST_PG_PORT ?? "5546"}/`)) {
  throw new Error("APP_DATABASE_URL não aponta para o banco de TESTE (porta 5546) — abortando.");
}

let db: Kysely<Database>;
const orgs: string[] = [];
beforeAll(() => {
  db = createDb(createPool(process.env.MIGRATOR_DATABASE_URL!, 2));
});
afterEach(async () => {
  while (orgs.length) await db.deleteFrom("organizations").where("id", "=", orgs.pop()!).execute();
});
afterAll(async () => {
  await db.destroy();
});

const HA_30_DIAS = new Date(Date.now() - 30 * 86_400_000).toISOString();

async function cenario(statusDoGestor: string) {
  const orgId = randomUUID();
  await db.insertInto("organizations").values({ id: orgId, name: "A8 sla", slug: `a8-${orgId.slice(0, 8)}` }).execute();
  orgs.push(orgId);
  const u = (email: string, status = "ativo") =>
    db.insertInto("users").values({ organization_id: orgId, email, name: email, role: "member", status } as never).returning(["id"]).executeTakeFirstOrThrow();
  const gestor = await u("gestor@a8.test", statusDoGestor);
  const dono = await u("dono@a8.test");
  const team = await db.insertInto("teams").values({ organization_id: orgId, name: "Equipe A8", manager_user_id: gestor.id }).returning(["id"]).executeTakeFirstOrThrow();
  await db.updateTable("users").set({ team_id: team.id }).where("id", "=", dono.id).execute();
  const pipeline = await db.insertInto("pipelines").values({ organization_id: orgId, name: "P A8", is_default: true }).returning(["id"]).executeTakeFirstOrThrow();
  const stage = await db.insertInto("stages").values({ organization_id: orgId, pipeline_id: pipeline.id, key: "negociacao", name: "Negociação", stage_order: 1, type: "aberta" }).returning(["id"]).executeTakeFirstOrThrow();
  const company = await db.insertInto("companies").values({ organization_id: orgId, name: "Empresa A8" }).returning(["id"]).executeTakeFirstOrThrow();
  const opp = await db.insertInto("opportunities").values({
    organization_id: orgId, name: "Opp parada A8", company_id: company.id, pipeline_id: pipeline.id, stage_id: stage.id,
    value: "1000", owner_user_id: dono.id, last_contact_at: HA_30_DIAS,
  }).returning(["id"]).executeTakeFirstOrThrow();
  return { orgId, gestor, dono, oppId: opp.id };
}
const donoDe = async (id: string) => (await db.selectFrom("opportunities").select("owner_user_id").where("id", "=", id).executeTakeFirstOrThrow()).owner_user_id;

describe("A8 AUD-CMCRM-004: varredura de SLA e gestor não ativo", () => {
  it("gestor ATIVO: reatribui ao gestor (comportamento de sempre)", async () => {
    const c = await cenario("ativo");
    await runSlaSweep();
    expect(await donoDe(c.oppId)).toBe(c.gestor.id);
    const ev = await db.selectFrom("sla_events").select(["new_owner_user_id"]).where("opportunity_id", "=", c.oppId).where("kind", "=", "reatribuicao").execute();
    // `runSlaSweep` varre todas as organizações: outro arquivo de teste rodando em paralelo pode
    // varrer esta antes do UPDATE assentar e duplicar o evento — o que importa é o destino.
    expect(ev.length).toBeGreaterThan(0);
    expect(new Set(ev.map((e) => e.new_owner_user_id))).toEqual(new Set([c.gestor.id]));
  });

  for (const status of ["inativo", "removido", "convite-pendente"]) {
    it(`gestor ${status}: oportunidade vai para a fila sem dono (owner NULL), não fica com o dono atual, e não notifica o gestor`, async () => {
      const c = await cenario(status);
      await runSlaSweep();
      expect(await donoDe(c.oppId)).toBeNull();
      const ev = await db.selectFrom("sla_events").select(["new_owner_user_id", "previous_owner_user_id"]).where("opportunity_id", "=", c.oppId).where("kind", "=", "reatribuicao").execute();
      expect(ev.length).toBeGreaterThan(0);
      for (const e of ev) expect(e).toEqual({ new_owner_user_id: null, previous_owner_user_id: c.dono.id });
      const notif = await db.selectFrom("notifications").select("id").where("user_id", "=", c.gestor.id).execute();
      expect(notif).toHaveLength(0);
      // segunda varredura não repete nem reatribui de novo
      await runSlaSweep();
      expect(await donoDe(c.oppId)).toBeNull();
    });
  }
});
