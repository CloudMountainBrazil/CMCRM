import { randomUUID } from "node:crypto";
import { fileURLToPath } from "node:url";
import path from "node:path";
import { config } from "dotenv";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { createDb, createPool, withTenant, type Database } from "db";
import { sql, type Kysely } from "kysely";

/**
 * CRM-CADEIA (migration 0158): trilha de auditoria encadeada por organização. Cobre a sequência, a
 * gravação simultânea, a verificação (`audit_chain_verify`), a detecção de adulteração/remoção e as
 * duas mudanças legítimas (retenção por idade e anonimização do titular), que deixam lápide/marca.
 */
const here = path.dirname(fileURLToPath(import.meta.url));
config({ path: path.resolve(here, "../../../packages/db/.env.test"), quiet: true });
if (!process.env.APP_DATABASE_URL?.includes(`:${process.env.CMCRM_TEST_PG_PORT ?? "5546"}/`)) {
  throw new Error("APP_DATABASE_URL não aponta para o banco de TESTE — abortando.");
}

let migrator: Kysely<Database>;
let retention: Kysely<Database>;
let app: Kysely<Database>;
const orgs: string[] = [];
/** O INSERT da própria organização já gera 1 linha de auditoria (cobertura 0154): a cadeia nasce com ela. */
const BASE = 1;

beforeAll(() => {
  migrator = createDb(createPool(process.env.MIGRATOR_DATABASE_URL!, 2));
  retention = createDb(createPool(process.env.RETENTION_DATABASE_URL!, 2));
  app = createDb(createPool(process.env.APP_DATABASE_URL!, 30));
});
afterEach(async () => {
  while (orgs.length > 0) {
    await migrator.deleteFrom("organizations").where("id", "=", orgs.pop()!).execute();
  }
});
afterAll(async () => {
  await migrator.destroy();
  await retention.destroy();
  await app.destroy();
});

async function novaOrg(): Promise<string> {
  const orgId = randomUUID();
  await migrator
    .insertInto("organizations")
    .values({ id: orgId, name: "CADEIA (teste)", slug: `cadeia-${orgId.slice(0, 8)}` })
    .execute();
  orgs.push(orgId);
  return orgId;
}

async function gravar(orgId: string, idade = "0 seconds", changes = '{"old":null,"new":{"a":1}}') {
  const r = await withTenant(app, { organizationId: orgId }, (trx) =>
    sql<{ id: string }>`
      insert into audit_log (organization_id, action, entity_table, entity_id, changes, created_at)
      values (${orgId}, 'insert', 'opportunities', ${randomUUID()}, ${changes}::jsonb, now() - ${idade}::interval)
      returning id`.execute(trx),
  );
  return r.rows[0]!.id;
}

interface Verificacao {
  ok: boolean;
  checked: string;
  head_seq: string;
  head_hash: string;
  first_broken_seq: string | null;
  reason: string | null;
  tombstones: string;
  amended: string;
  legacy_rows: string;
}
async function verificar(orgId: string): Promise<Verificacao> {
  return withTenant(app, { organizationId: orgId }, async (trx) => {
    const r = await sql<Verificacao>`select * from audit_chain_verify()`.execute(trx);
    return r.rows[0]!;
  });
}

/**
 * Simula quem tem a conta dona do banco: desliga a guarda, mexe e religa NA MESMA TRANSAÇÃO — o DDL do
 * Postgres é transacional, então nenhuma outra sessão (outro spec em paralelo no mesmo banco) vê a guarda
 * desligada. Nunca a aplicação.
 */
async function comoDono(trigger: string, stmt: ReturnType<typeof sql>) {
  await migrator.transaction().execute(async (trx) => {
    await sql.raw(`alter table audit_log disable trigger ${trigger}`).execute(trx);
    await stmt.execute(trx);
    await sql.raw(`alter table audit_log enable trigger ${trigger}`).execute(trx);
  });
}

describe("CRM-CADEIA — trilha encadeada", () => {
  it("(a) organização nova: sequência 1..n, cada linha aponta para o hash da anterior", async () => {
    const orgId = await novaOrg();
    for (let i = 0; i < 4; i++) await gravar(orgId);
    const linhas = await sql<{ chain_seq: string; prev_hash: Buffer; row_hash: Buffer }>`
      select chain_seq::text, prev_hash, row_hash from audit_log
       where organization_id = ${orgId} order by chain_seq`.execute(migrator);
    expect(linhas.rows.map((l) => l.chain_seq)).toEqual(["1", "2", "3", "4", "5"]);
    for (let i = 1; i < 5; i++) {
      expect(linhas.rows[i]!.prev_hash.equals(linhas.rows[i - 1]!.row_hash)).toBe(true);
    }
    const v = await verificar(orgId);
    expect(v).toMatchObject({ ok: true, checked: "5", head_seq: "5", tombstones: "0" });
    expect(v.head_hash).toBe(linhas.rows[4]!.row_hash.toString("hex"));
  });

  it("(b) 30 gravações simultâneas na mesma organização não quebram a cadeia", async () => {
    const orgId = await novaOrg();
    await Promise.all(Array.from({ length: 30 }, () => gravar(orgId)));
    const v = await verificar(orgId);
    expect(v).toMatchObject({ ok: true, checked: String(BASE + 30), head_seq: String(BASE + 30) });
    const distintos = await sql<{ n: string }>`
      select count(distinct chain_seq)::text n from audit_log where organization_id = ${orgId}`.execute(
      migrator,
    );
    expect(distintos.rows[0]!.n).toBe(String(BASE + 30));
  });

  it("(c) organizações diferentes têm cadeias independentes", async () => {
    const a = await novaOrg();
    const b = await novaOrg();
    await Promise.all([gravar(a), gravar(b), gravar(a), gravar(b), gravar(a)]);
    expect(await verificar(a)).toMatchObject({ ok: true, checked: String(BASE + 3) });
    expect(await verificar(b)).toMatchObject({ ok: true, checked: String(BASE + 2) });
  });

  it("(d) a aplicação não consegue apagar nem alterar linha da cadeia", async () => {
    const orgId = await novaOrg();
    const id = await gravar(orgId);
    await expect(
      withTenant(app, { organizationId: orgId }, (trx) =>
        sql`delete from audit_log where id = ${id}`.execute(trx),
      ),
    ).rejects.toThrow();
    await expect(
      withTenant(app, { organizationId: orgId }, (trx) =>
        sql`update audit_log set row_hash = '\\x00' where id = ${id}`.execute(trx),
      ),
    ).rejects.toThrow();
    await expect(
      withTenant(retention, { organizationId: orgId }, (trx) =>
        sql`update audit_log set row_hash = '\\x00' where id = ${id}`.execute(trx),
      ),
    ).rejects.toThrow(/so pode alterar a coluna changes|permission denied/);
    expect((await verificar(orgId)).ok).toBe(true);
  });

  it("(e) conteúdo trocado (quem tem a conta dona) é detectado", async () => {
    const orgId = await novaOrg();
    await gravar(orgId);
    const alvo = await gravar(orgId);
    await gravar(orgId);
    await comoDono(
      "audit_log_guard_update",
      sql`update audit_log set action = 'adulterada' where id = ${alvo}`,
    );
    const v = await verificar(orgId);
    expect(v.ok).toBe(false);
    expect(v.first_broken_seq).toBe(String(BASE + 2));
    expect(v.reason).toMatch(/conteudo/);
  });

  it("(f) linha apagada no meio, sem lápide, é detectada como lacuna", async () => {
    const orgId = await novaOrg();
    await gravar(orgId);
    const alvo = await gravar(orgId);
    await gravar(orgId);
    await comoDono("audit_log_guard_delete", sql`delete from audit_log where id = ${alvo}`);
    const v = await verificar(orgId);
    expect(v.ok).toBe(false);
    expect(v.reason).toMatch(/ausente/);
    expect(v.first_broken_seq).toBe(String(BASE + 3));
  });

  it("(g) cauda apagada (a última linha) é detectada pela cabeça da cadeia", async () => {
    const orgId = await novaOrg();
    await gravar(orgId);
    const ultima = await gravar(orgId);
    await comoDono("audit_log_guard_delete", sql`delete from audit_log where id = ${ultima}`);
    const v = await verificar(orgId);
    expect(v.ok).toBe(false);
    expect(v.reason).toMatch(/cauda/);
  });

  it("(h) retenção por idade deixa lápide e a cadeia continua íntegra", async () => {
    const orgId = await novaOrg();
    await gravar(orgId, "40 days");
    await gravar(orgId, "30 days");
    await gravar(orgId);
    await gravar(orgId);
    // lápide de expurgo ANTIGO (antes da 0168): só o dono da função ainda executa
    const n = await withTenant(migrator, { organizationId: orgId }, async (trx) => {
      const r = await sql<{ n: string }>`
        select audit_log_retention_purge(now() - interval '10 days')::text as n`.execute(trx);
      return Number(r.rows[0]!.n);
    });
    expect(n).toBe(2);
    expect(await verificar(orgId)).toMatchObject({
      ok: true,
      checked: String(BASE + 4),
      tombstones: "2",
    });
    // depois da lápide a cadeia segue crescendo
    await gravar(orgId);
    expect(await verificar(orgId)).toMatchObject({
      ok: true,
      checked: String(BASE + 5),
      head_seq: String(BASE + 5),
    });
  });

  it("(i) anonimização do titular (UPDATE de changes pela retenção) marca a linha e não quebra", async () => {
    const orgId = await novaOrg();
    const id = await gravar(orgId);
    await gravar(orgId);
    await withTenant(retention, { organizationId: orgId }, (trx) =>
      sql`update audit_log set changes = '{"old":null,"new":{"a":"anon"}}'::jsonb where id = ${id}`.execute(
        trx,
      ),
    );
    expect(await verificar(orgId)).toMatchObject({
      ok: true,
      amended: "1",
      checked: String(BASE + 2),
    });
  });

  it("(j) usuário apagado (FK anula actor_user_id) marca a linha e não quebra", async () => {
    const orgId = await novaOrg();
    const userId = randomUUID();
    const email = "ator-" + userId.slice(0, 8) + "@exemplo.test";
    await sql`insert into users (id, organization_id, name, email) values (${userId}, ${orgId}, 'Ator', ${email})`.execute(
      migrator,
    );
    await withTenant(app, { organizationId: orgId }, (trx) =>
      sql`insert into audit_log (organization_id, actor_user_id, action, entity_table, entity_id, changes)
          values (${orgId}, ${userId}, 'insert', 'opportunities', ${randomUUID()}, '{}'::jsonb)`.execute(
        trx,
      ),
    );
    await gravar(orgId);
    await sql`delete from users where id = ${userId}`.execute(migrator);
    const v = await verificar(orgId);
    expect(v).toMatchObject({ ok: true, amended: "1" });
  });

  it("(k) linha anterior à cadeia (sem chain_seq) fica como está, é contada e não quebra a verificação", async () => {
    const orgId = await novaOrg();
    // linha "antiga": cadeia desligada só para fabricar a situação pré-migration
    await comoDono(
      "audit_log_chain",
      sql`
      insert into audit_log (organization_id, action, entity_table, entity_id, changes)
      values (${orgId}, 'insert', 'opportunities', ${randomUUID()}, '{}'::jsonb)`,
    );
    const antes = await sql<{ n: string }>`
      select count(*)::text n from audit_log where organization_id = ${orgId} and chain_seq is null`.execute(
      migrator,
    );
    expect(antes.rows[0]!.n).toBe("1");
    await gravar(orgId);
    const v = await verificar(orgId);
    expect(v).toMatchObject({ ok: true, checked: String(BASE + 1), legacy_rows: "1" });
  });
});
