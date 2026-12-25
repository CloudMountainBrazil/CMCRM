import { randomUUID } from "node:crypto";
import { sql } from "kysely";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { OTHER_PLACES, scrubSubjectFreeText, withTenant } from "db";
import { PrivacyService } from "../../src/modules/privacy/privacy.service.js";
import { PreviaService } from "../../src/modules/privacy/previa.service.js";
import {
  closeTestDbConnections,
  createSyntheticOrg,
  createSyntheticPerson,
  deleteSyntheticOrg,
  getAppDb,
  getMigratorDb,
  tenantOf,
  type SyntheticOrg,
} from "../helpers/test-db.js";

/** Cada coluna de texto que cita o titular: troca, conta, homônimo e segunda execução. */
const NOME = "Mariana Quinze Lugares";
const EMAIL = "mariana.aud15@exemplo.invalid";
const TEXTO = `Falar com ${NOME} <${EMAIL}>.\nRESTO-FICA`;
const migrator = getMigratorDb();
const orgs: string[] = [];

afterAll(async () => {
  for (const id of orgs) await deleteSyntheticOrg(id);
  await closeTestDbConnections();
});

async function novaOrg(): Promise<SyntheticOrg> {
  const org = await createSyntheticOrg("aud15");
  orgs.push(org.id);
  return org;
}

/** Linha mínima só para a coluna sob teste: sem FK nem gatilho (réplica), o resto é enchimento. */
async function semear(org: string, table: string, column: string, texto: string): Promise<void> {
  const cols = (
    await sql<{ n: string; t: string; obrig: boolean; checks: string | null }>`
      select column_name as n, data_type as t,
        (is_nullable = 'NO' and column_default is null) as obrig,
        (select string_agg(pg_get_constraintdef(oid), ' ') from pg_constraint
          where conrelid = ${table}::regclass and contype = 'c'
            and pg_get_constraintdef(oid) ~ ('\\m' || column_name || '\\M')) as checks
      from information_schema.columns where table_schema = 'public' and table_name = ${table}
    `.execute(migrator)
  ).rows;
  const row: Record<string, unknown> = {};
  for (const c of cols) {
    if (c.n === column) {
      row[c.n] = c.t === "jsonb" ? { itens: [{ texto }] } : c.t === "ARRAY" ? [texto] : texto;
    } else if (c.n === "organization_id") row[c.n] = org;
    else if (c.obrig) {
      const permitido = /'([^']*)'::/.exec(c.checks ?? "")?.[1];
      row[c.n] =
        permitido ??
        (c.t === "uuid"
          ? randomUUID()
          : c.t === "jsonb"
            ? {}
            : c.t === "ARRAY"
              ? []
              : c.t === "boolean"
                ? false
                : /int|numeric|double|real/.test(c.t)
                  ? 1
                  : /timestamp|date/.test(c.t)
                    ? "2026-01-01"
                    : `x${randomUUID().slice(0, 8)}`);
    }
  }
  const names = sql.join(Object.keys(row).map((n) => sql.ref(n)));
  await migrator.transaction().execute(async (trx) => {
    await sql`set local session_replication_role = replica`.execute(trx);
    await sql`insert into ${sql.table(table)} (${names}) select ${names}
      from jsonb_populate_record(null::${sql.table(table)}, ${JSON.stringify(row)}::jsonb)`.execute(
      trx,
    );
  });
}

async function ler(org: string, table: string, column: string): Promise<string> {
  const r = await sql<{ v: string }>`select to_jsonb(${sql.ref(column)})::text as v
    from ${sql.table(table)} where organization_id = ${org} and ${sql.ref(column)} is not null`.execute(
    migrator,
  );
  return r.rows.map((x) => x.v).join(" ");
}

const trocados = OTHER_PLACES.filter((p) => p.write !== "aviso");

describe("AUD15 — esquecimento alcança o texto restante", () => {
  let org: SyntheticOrg;
  beforeAll(async () => {
    org = await novaOrg();
  });

  it.each(trocados.map((p) => [`${p.table}.${p.column}`, p] as const))(
    "%s: troca só a identificação",
    async (chave, p) => {
      await semear(org.id, p.table, p.column, TEXTO);
      const report = await withTenant(getAppDb(), tenantOf(org), (trx) =>
        scrubSubjectFreeText(trx, org.id, { names: [NOME], emails: [EMAIL] }),
      );
      expect(report[chave]).toBe(1);
      const depois = await ler(org.id, p.table, p.column);
      expect(depois).not.toContain("Quinze");
      expect(depois).not.toContain(EMAIL);
      expect(depois).toContain("RESTO-FICA");
    },
  );

  it("segunda execução não troca nada", async () => {
    const report = await withTenant(getAppDb(), tenantOf(org), (trx) =>
      scrubSubjectFreeText(trx, org.id, { names: [NOME], emails: [EMAIL] }),
    );
    expect(Object.values(report).reduce((a, b) => a + b, 0)).toBe(0);
  });

  it("prévia e resultado dizem onde e quantas vezes; primeiro nome sozinho vira aviso", async () => {
    const o = await novaOrg();
    const id = await createSyntheticPerson(o, NOME, [EMAIL]);
    await semear(o.id, "tasks", "title", `Ligar para ${NOME} e ${NOME}`);
    await semear(o.id, "activities", "subject", "Mariana pediu retorno");
    const pedido = await sql<{ id: string }>`
      insert into data_subject_requests (organization_id, kind, subject_type, subject_id, subject_label, status)
      values (${o.id}, 'esquecimento', 'pessoa', ${id}, 'x', 'pendente') returning id`.execute(
      migrator,
    );
    const previa = await new PreviaService(getAppDb()).esquecimento(
      tenantOf(o),
      pedido.rows[0]!.id,
    );
    expect(previa.anonimiza).toContainEqual({ item: "Citações em Tarefas", quantidade: 2 });
    expect(previa.podeFicar.join(" ")).toContain("Atividades: 1 registro com o primeiro nome");
    const service = new PrivacyService(getAppDb(), {} as never);
    const r = await withTenant(getAppDb(), tenantOf(o), (trx) => service.anonymizePerson(trx, id));
    expect(r.trocas).toContainEqual({ lugar: "Tarefas", vezes: 2 });
    expect(JSON.stringify(r)).not.toContain("Mariana");
    expect(await ler(o.id, "activities", "subject")).toContain("Mariana");
  });

  it("homônimo: o nome não é trocado às cegas, o e-mail sai e a tela avisa", async () => {
    const o = await novaOrg();
    const id = await createSyntheticPerson(o, NOME, [EMAIL]);
    await createSyntheticPerson(o, NOME, ["outra@exemplo.invalid"]);
    await semear(o.id, "tasks", "title", TEXTO);
    const service = new PrivacyService(getAppDb(), {} as never);
    const r = await withTenant(getAppDb(), tenantOf(o), (trx) => service.anonymizePerson(trx, id));
    const depois = await ler(o.id, "tasks", "title");
    expect(depois).toContain(NOME);
    expect(depois).not.toContain(EMAIL);
    expect(r.podeFicar.join(" ")).toContain("há outro cadastro com o mesmo nome");
  });
});
