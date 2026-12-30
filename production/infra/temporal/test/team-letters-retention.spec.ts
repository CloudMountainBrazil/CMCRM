import { randomUUID } from "node:crypto";
import { fileURLToPath } from "node:url";
import path from "node:path";
import { config } from "dotenv";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createDb, createPool, type Database } from "db";
import { sql, type Kysely } from "kysely";
import { runRetentionSweep } from "../src/privacy/retention-sweep.js";

/** R11-04: mensagens da equipe são categoria própria, inativa até o administrador ligar. */
const here = path.dirname(fileURLToPath(import.meta.url));
config({ path: path.resolve(here, "../../../packages/db/.env.test"), quiet: true });
if (!process.env.APP_DATABASE_URL?.includes(`:${process.env.CMCRM_TEST_PG_PORT ?? "5546"}/`)) {
  throw new Error("APP_DATABASE_URL não aponta para o banco de TESTE — abortando.");
}

let migrator: Kysely<Database>;
let app: Kysely<Database>;
const orgs: string[] = [];

beforeAll(() => {
  migrator = createDb(createPool(process.env.MIGRATOR_DATABASE_URL!, 2));
  app = createDb(createPool(process.env.APP_DATABASE_URL!, 2));
});
afterAll(async () => {
  for (const id of orgs) await migrator.deleteFrom("organizations").where("id", "=", id).execute();
  await migrator.destroy();
  await app.destroy();
});

async function novaOrg(): Promise<{ org: string; contar: () => Promise<number> }> {
  const org = randomUUID();
  orgs.push(org);
  await migrator
    .insertInto("organizations")
    .values({ id: org, name: "L11 (teste)", slug: `l11r-${org.slice(0, 8)}` })
    .execute();
  const [a, b] = [randomUUID(), randomUUID()];
  for (const id of [a, b]) {
    const email = `${id}@teste.local`;
    await sql`insert into users (id, organization_id, email, name)
      values (${id}, ${org}, ${email}, 'Teste')`.execute(migrator);
  }
  // O envelope não é aberto pela varredura: um valor qualquer basta.
  for (const idade of ["40 days", "1 day"]) {
    await sql`insert into team_letters
      (organization_id, sender, recipient, request_id, envelope, cifra_chave, sent_at)
      values (${org}, ${a}, ${b}, ${randomUUID()}, 'x', 'x', now() - ${idade}::interval)`.execute(
      migrator,
    );
  }
  const contar = async () =>
    (
      await sql<{ n: number }>`select count(*)::int as n from team_letters
        where organization_id = ${org}`.execute(migrator)
    ).rows[0]!.n;
  return { org, contar };
}

const politica = (org: string, enabled: boolean) =>
  sql`insert into data_retention_policies (organization_id, data_type, retention_days, enabled)
    values (${org}, 'team_letters', 30, ${enabled})`.execute(migrator);

describe("retenção das mensagens da equipe", () => {
  it("só apaga o vencido da organização que ligou o prazo, pelo papel da aplicação", async () => {
    const ligada = await novaOrg();
    const desligada = await novaOrg();
    await politica(ligada.org, true);
    await politica(desligada.org, false);
    for (const org of [ligada.org, desligada.org]) {
      const r = await runRetentionSweep({
        db: app,
        storageRoot: "/nonexistent",
        organizationId: org,
      });
      expect(r.errors).toEqual([]);
    }
    expect(await ligada.contar()).toBe(1);
    expect(await desligada.contar()).toBe(2);
  });
});
