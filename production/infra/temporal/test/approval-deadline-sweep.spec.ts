import { randomUUID } from "node:crypto";
import { fileURLToPath } from "node:url";
import path from "node:path";
import { config } from "dotenv";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { createDb, createPool, type Database } from "db";
import type { Kysely } from "kysely";
import { runApprovalDeadlineSweep } from "../src/approvals/approval-deadline-sweep.js";

/**
 * S-CRM-04 (dono, 06/12/2026) — aprovação de desconto vencida ESCALA ao administrador (aviso no
 * sino + `escalated_at`) e NÃO expira sozinha. Banco de teste real, relógio injetado (`now`),
 * mesma guarda de porta de `daily-digest-sweep.spec.ts`.
 */
const here = path.dirname(fileURLToPath(import.meta.url));
config({ path: path.resolve(here, "../../../packages/db/.env.test"), quiet: true });

if (!process.env.APP_DATABASE_URL?.includes(`:${process.env.CMCRM_TEST_PG_PORT ?? "5546"}/`)) {
  throw new Error("APP_DATABASE_URL não aponta para o banco de TESTE — abortando.");
}

let migratorDb: Kysely<Database>;
let appDb: Kysely<Database>;
const createdOrgIds: string[] = [];

beforeAll(() => {
  migratorDb = createDb(createPool(process.env.MIGRATOR_DATABASE_URL!, 2));
  appDb = createDb(createPool(process.env.APP_DATABASE_URL!, 2));
});

afterEach(async () => {
  while (createdOrgIds.length > 0) {
    await migratorDb.deleteFrom("organizations").where("id", "=", createdOrgIds.pop()!).execute();
  }
});

afterAll(async () => {
  await migratorDb.destroy();
  await appDb.destroy();
});

async function seedOrg(): Promise<{ orgId: string; adminId: string; memberId: string }> {
  const orgId = randomUUID();
  const slug = `prazo-${orgId.slice(0, 8)}`;
  await migratorDb.insertInto("organizations").values({ id: orgId, name: "Prazo (teste)", slug }).execute();
  const admin = await migratorDb
    .insertInto("users")
    .values({ organization_id: orgId, email: `admin@${slug}.test`, name: "Admin", role: "org_admin", is_master_email: false })
    .returning(["id"])
    .executeTakeFirstOrThrow();
  const member = await migratorDb
    .insertInto("users")
    .values({ organization_id: orgId, email: `membro@${slug}.test`, name: "Membro", role: "member", is_master_email: false })
    .returning(["id"])
    .executeTakeFirstOrThrow();
  createdOrgIds.push(orgId);
  return { orgId, adminId: admin.id, memberId: member.id };
}

async function seedApproval(orgId: string, requesterId: string, deadlineAt: Date | null, status = "pendente") {
  const row = await migratorDb
    .insertInto("approvals")
    .values({
      organization_id: orgId,
      category: "comerciais",
      subject: "Desconto acima do limite — Proposta v1",
      requested_by_user_id: requesterId,
      status,
      deadline_at: deadlineAt ? deadlineAt.toISOString() : null,
    })
    .returning(["id"])
    .executeTakeFirstOrThrow();
  return row.id;
}

const NOW = new Date("2026-12-07T12:00:00Z");

describe("S-CRM-04: varredura do prazo das aprovações", () => {
  it("vencida sem escalonamento: avisa o administrador, marca escalated_at e segue pendente", async () => {
    const { orgId, adminId, memberId } = await seedOrg();
    const approvalId = await seedApproval(orgId, memberId, new Date("2026-12-06T12:00:00Z"));

    const result = await runApprovalDeadlineSweep(appDb, [orgId], NOW);
    expect(result.escalated).toBe(1);
    expect(result.errors).toEqual([]);

    const approval = await migratorDb
      .selectFrom("approvals")
      .select(["status", "escalated_at"])
      .where("id", "=", approvalId)
      .executeTakeFirstOrThrow();
    expect(approval.status).toBe("pendente"); // não expira sozinha
    expect(new Date(approval.escalated_at!).toISOString()).toBe(NOW.toISOString());

    const notes = await migratorDb
      .selectFrom("notifications")
      .select(["user_id", "kind", "route"])
      .where("source_id", "=", approvalId)
      .execute();
    expect(notes).toEqual([{ user_id: adminId, kind: "aprovacao_escalada", route: "/app/approvals" }]);
  });

  it("segunda rodada não repete aviso nem muda escalated_at", async () => {
    const { orgId, memberId } = await seedOrg();
    const approvalId = await seedApproval(orgId, memberId, new Date("2026-12-06T12:00:00Z"));
    await runApprovalDeadlineSweep(appDb, [orgId], NOW);
    const again = await runApprovalDeadlineSweep(appDb, [orgId], new Date("2026-12-07T18:00:00Z"));
    expect(again.escalated).toBe(0);

    const notes = await migratorDb.selectFrom("notifications").select("id").where("source_id", "=", approvalId).execute();
    expect(notes).toHaveLength(1);
    const approval = await migratorDb.selectFrom("approvals").select("escalated_at").where("id", "=", approvalId).executeTakeFirstOrThrow();
    expect(new Date(approval.escalated_at!).toISOString()).toBe(NOW.toISOString());
  });

  it("no prazo, sem prazo e já decidida não escalam", async () => {
    const { orgId, memberId } = await seedOrg();
    const noPrazo = await seedApproval(orgId, memberId, new Date("2026-12-08T12:00:00Z"));
    const semPrazo = await seedApproval(orgId, memberId, null);
    const decidida = await seedApproval(orgId, memberId, new Date("2026-12-01T12:00:00Z"), "aprovada");

    const result = await runApprovalDeadlineSweep(appDb, [orgId], NOW);
    expect(result.escalated).toBe(0);
    const rows = await migratorDb
      .selectFrom("approvals")
      .select(["id", "escalated_at"])
      .where("id", "in", [noPrazo, semPrazo, decidida])
      .execute();
    expect(rows.every((row) => row.escalated_at === null)).toBe(true);
  });
});
