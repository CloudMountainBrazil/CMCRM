import { fileURLToPath } from "node:url";
import path from "node:path";
import { config } from "dotenv";
import { sql, type Kysely, type Transaction } from "kysely";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createDb, createPool, criarTrabalhoDeTexto, withTenant, type Database } from "db";
import {
  closeTestDbConnections,
  createSyntheticOrg,
  createSyntheticPerson,
  getAppDb,
  getMigratorDb,
  tenantOf,
  type SyntheticOrg,
} from "../../../apps/api/test/helpers/test-db.js";
import { rodarLimpezaDeTexto } from "../src/privacy/erasure-text-run.js";

/** 0184 sem máscara: quem oculta é a retenção, depois da troca, e só o de cadastro eliminado. */
const here = path.dirname(fileURLToPath(import.meta.url));
config({ path: path.resolve(here, "../../../packages/db/.env.test"), quiet: true });
const migrator = getMigratorDb();
let retention: Kysely<Database>;
beforeAll(() => {
  retention = createDb(createPool(process.env.RETENTION_DATABASE_URL!, 2));
});
afterAll(async () => {
  await retention.destroy();
  await closeTestDbConnections();
}, 60_000);

const novaOrg = () => createSyntheticOrg("marca");
const comoPrograma = <T>(o: SyntheticOrg, f: (trx: Transaction<Database>) => Promise<T>) =>
  withTenant(getAppDb(), tenantOf(o), f);
const tarefaCom = async (o: SyntheticOrg, title: string) =>
  (
    await sql<{ id: string }>`insert into tasks (organization_id, title)
      values (${o.id}, ${title}) returning id`.execute(migrator)
  ).rows[0]!.id;
const tarefa = (o: SyntheticOrg) => tarefaCom(o, "valor antigo");
const mudar = (id: string) => sql`update tasks set title = 'valor novo' where id = ${id}`;
const anonimizar = (trx: Transaction<Database>, p: string) =>
  sql`update people set anonymized_at = now() where id = ${p}`.execute(trx);
const ocultadas = async (id: string) =>
  Number(
    (
      await sql<{ n: string }>`select count(*)::text n from audit_log
        where entity_id::text = ${id} and changes::text ~ 'ocultado|\\[oculto\\]'`.execute(migrator)
    ).rows[0]!.n,
  );

const linhas = async (org: string, id: string) =>
  (
    await sql<{ c: string }>`select changes::text c from audit_log
      where organization_id = ${org} and entity_id::text = ${id} order by chain_seq`.execute(
      migrator,
    )
  ).rows.map((r) => r.c);
const cadeia = (o: SyntheticOrg) =>
  comoPrograma(o, async (trx) => {
    const r = await sql<{ ok: boolean }>`select ok from audit_chain_verify()`.execute(trx);
    expect(r.rows[0]!.ok).toBe(true);
  });
const rodar = (o: SyntheticOrg, jobId: string) =>
  rodarLimpezaDeTexto(
    getAppDb(),
    () => retention,
    { organizationId: o.id, jobId },
    () => {},
  );

describe("a ocultação é só a do papel de retenção, depois da troca", () => {
  it("LEGITIMO: oculta o que cita o titular; o alheio sai inteiro; outra empresa não é tocada", async () => {
    const o = await novaOrg();
    const outra = await novaOrg();
    const nome = "Beltrana Ficticia";
    const p = await createSyntheticPerson(o, nome, []);
    const dele = await tarefaCom(o, `Ligar para ${nome}.`);
    const alheia = await tarefa(o);
    const vizinha = await tarefaCom(outra, `Ligar para ${nome}.`);
    await cadeia(o);
    const jobId = await comoPrograma(o, async (trx) => {
      const j = await criarTrabalhoDeTexto(trx, o.id, {
        kind: "pessoa",
        subjectId: p,
        actorUserId: null,
        ids: { names: [nome] },
        purga: { entityIds: [p] },
      });
      await anonimizar(trx, p);
      await sql`update people set name = 'anonimizado' where id = ${p}`.execute(trx);
      await mudar(alheia).execute(trx);
      return j;
    });
    expect((await rodar(o, jobId as string)).status).toBe("concluido");
    expect((await linhas(o.id, dele)).join()).not.toContain(nome);
    expect((await linhas(o.id, p)).join()).not.toContain(nome);
    expect((await linhas(o.id, alheia)).at(-1)).toContain("valor novo");
    expect((await linhas(o.id, alheia)).at(-1)).toContain("valor antigo");
    expect((await linhas(outra.id, vizinha)).join()).toContain(nome);
    await cadeia(o);
    await cadeia(outra);
  }, 60_000);

  it("FORJADO: trabalho gravado pela conta não manda ocultar o que não é de cadastro eliminado", async () => {
    const o = await novaOrg();
    const alheia = await tarefa(o);
    const vivo = await createSyntheticPerson(o, "Fulano Vivo", []);
    const descartavel = await createSyntheticPerson(o, "Descartavel Ficticia", []);
    for (const [sujeito, apagar] of [
      [vivo, false],
      [descartavel, true],
    ] as const) {
      const jobId = (await comoPrograma(o, async (trx) => {
        if (apagar) await anonimizar(trx, sujeito);
        return criarTrabalhoDeTexto(trx, o.id, {
          kind: "pessoa",
          subjectId: sujeito,
          actorUserId: null,
          ids: { names: ["Ninguem Aqui"] },
          purga: {
            entityIds: [sujeito, alheia],
            localUserIds: [alheia],
            externalIds: ["valor antigo"],
          },
        });
      })) as string;
      await rodar(o, jobId);
      expect(await ocultadas(alheia)).toBe(0);
    }
    await cadeia(o);
  }, 60_000);
});
