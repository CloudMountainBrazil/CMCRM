import { sql } from "kysely";
import { afterAll, describe, expect, it } from "vitest";
import { applyValueTrailScrub, createDb, createPool, scrubSubjectFreeText, withTenant } from "db";
import { PrivacyService } from "../../src/modules/privacy/privacy.service.js";
import {
  closeTestDbConnections,
  createSyntheticCompany,
  createSyntheticOpportunity,
  createSyntheticPipelineStage,
  createSyntheticOrg,
  createSyntheticPerson,
  deleteSyntheticOrg,
  getAppDb,
  getMigratorDb,
  tenantOf,
} from "../helpers/test-db.js";

/**
 * AUD14 — a eliminação do titular também limpa o texto livre que o AUD12 deixou fora
 * (activities, tasks, opportunities, economic_groups, economic_group_key_people, people,
 * companies, opportunity_value_trail) e o nome no pedido; a auditoria omite o VALOR dessas colunas.
 * Titular fictício (`.invalid`).
 */
const migrator = getMigratorDb();
const retention = createDb(createPool(process.env.RETENTION_DATABASE_URL!, 2));
const orgs: string[] = [];

afterAll(async () => {
  for (const id of orgs) await deleteSyntheticOrg(id);
  await retention.destroy();
  await closeTestDbConnections();
});

const EMAIL = "titular.aud14@exemplo.invalid";
const PHONE = "+55 11 95555-4444";
const NOME = "Titular Aud Catorze";
const OUTRO_EMAIL = "terceira.pessoa@exemplo.invalid";
const OUTRO_NOME = "Beltrana Terceira";
const OUTRO_FONE = "21 96666-3333";
const TEXTO =
  `Ligar para ${NOME} (${EMAIL}, tel ${PHONE}). ` +
  `Alternativa: ${OUTRO_NOME} <${OUTRO_EMAIL}> ${OUTRO_FONE}. RESTO-FICA.`;

/** Aplica a fila como o worker faz (role de retenção), no lugar do Temporal. */
function fakeTemporal() {
  return {
    // O que o activity do worker faz: aplica a fila e oculta a trilha do titular por entity_id
    // (a linha da própria pessoa em `people` é dado do titular; a purga real é testada no worker).
    purgeSubjectAudit: async (organizationId: string, entityIds: string[]) => {
      const r = await withTenant(retention, { organizationId }, async (trx) => {
        const n = await applyValueTrailScrub(trx, organizationId);
        const d =
          await sql`select audit_log_subject_mask(${entityIds}::uuid[], '{}', '{}', ${entityIds}::text[], '{}', '{privacy.subject_purge}')`.execute(
            trx,
          );
        return { n, d: Number(d.numAffectedRows ?? 0) };
      });
      return { auditEntriesDeleted: r.d, valueTrailScrubbed: r.n };
    },
    recordErasure: async () => ({ seq: 1, appended: true }),
  };
}

async function montar(label: string) {
  const org = await createSyntheticOrg(label);
  orgs.push(org.id);
  const o = org.id;
  const companyId = await createSyntheticCompany(org, "Empresa AUD14");
  const personId = await createSyntheticPerson(org, NOME, [EMAIL]);
  await migrator
    .updateTable("people")
    .set({ phones: [PHONE] })
    .where("id", "=", personId)
    .execute();
  const outraId = await createSyntheticPerson(org, OUTRO_NOME, [OUTRO_EMAIL]);
  await migrator.updateTable("people").set({ notes: TEXTO }).where("id", "=", outraId).execute();
  await sql`update companies set last_interaction_summary = ${TEXTO} where id = ${companyId}`.execute(
    migrator,
  );
  const ps = await createSyntheticPipelineStage(org);
  const oppId = await createSyntheticOpportunity(org, companyId, ps, "Op AUD14");
  await sql`update opportunities set description = ${TEXTO} where id = ${oppId}`.execute(migrator);
  await sql`insert into activities (organization_id, kind, subject, notes) values (${o}, 'note', 'a', ${TEXTO})`.execute(
    migrator,
  );
  await sql`insert into tasks (organization_id, title, description) values (${o}, 't', ${TEXTO})`.execute(
    migrator,
  );
  const g = await sql<{
    id: string;
  }>`insert into economic_groups (organization_id, name, notes) values (${o}, 'G', ${TEXTO}) returning id`.execute(
    migrator,
  );
  const gid = g.rows[0]!.id;
  await sql`insert into economic_group_key_people (organization_id, economic_group_id, person_id, note) values (${o}, ${gid}, ${outraId}, ${TEXTO})`.execute(
    migrator,
  );
  await sql`insert into opportunity_value_trail (organization_id, opportunity_id, new_value, source, note) values (${o}, ${oppId}, 10, 'vendedor', ${TEXTO})`.execute(
    migrator,
  );
  await sql`insert into data_subject_requests (organization_id, kind, subject_type, subject_id, subject_label, status) values (${o}, 'esquecimento', 'pessoa', ${personId}, ${NOME}, 'pendente')`.execute(
    migrator,
  );
  return { org, personId, outraId };
}

const COLUNAS = [
  ["activities", "notes"],
  ["tasks", "description"],
  ["opportunities", "description"],
  ["economic_groups", "notes"],
  ["economic_group_key_people", "note"],
  ["people", "notes"],
  ["companies", "last_interaction_summary"],
  ["opportunity_value_trail", "note"],
] as const;

async function textosDe(orgId: string): Promise<Array<[string, string]>> {
  const out: Array<[string, string]> = [];
  for (const [t, c] of COLUNAS) {
    const r = await sql<{
      v: string | null;
    }>`select ${sql.ref(c)} as v from ${sql.table(t)} where organization_id = ${orgId} and ${sql.ref(c)} is not null`.execute(
      migrator,
    );
    for (const x of r.rows) out.push([`${t}.${c}`, x.v!]);
  }
  return out;
}

const TITULAR = /titular\.aud14@exemplo\.invalid|95555-4444|Titular Aud Catorze/i;

describe("AUD14 — texto livre na eliminação do titular", () => {
  it("0 e-mail, 0 telefone, 0 nome completo em todas as colunas, no audit_log e no pedido; o outro dado fica", async () => {
    const w = await montar("aud14-a");
    // antes: o texto está lá e a auditoria já NÃO guarda o valor (trigger omite)
    expect((await textosDe(w.org.id)).filter(([, t]) => TITULAR.test(t))).toHaveLength(8);
    // o ledger só guarda o titular na linha DELE (`people`: nome e e-mail do cadastro); nenhuma coluna de texto livre
    const aud0 = await sql<{
      t: string;
    }>`select distinct entity_table t from audit_log where organization_id = ${w.org.id} and changes::text ~* ${TITULAR.source}`.execute(
      migrator,
    );
    expect(aud0.rows.map((r) => r.t)).toEqual(["people"]);

    const svc = new PrivacyService(getAppDb(), fakeTemporal() as never);
    await svc.anonymizeContact(tenantOf(w.org), "pessoa", w.personId);

    const depois = await textosDe(w.org.id);
    expect(depois.length).toBeGreaterThanOrEqual(8);
    const cols = new Set<string>();
    for (const [col, t] of depois) {
      expect(t, col).not.toMatch(TITULAR);
      if (t.includes("RESTO-FICA")) {
        cols.add(col);
        expect(t, col).toContain(OUTRO_NOME);
        expect(t, col).toContain(OUTRO_EMAIL);
        expect(t, col).toContain(OUTRO_FONE);
        expect(t, col).toContain("[removido]");
      }
    }
    expect([...cols].sort()).toEqual(COLUNAS.map(([t, c]) => `${t}.${c}`).sort());

    // audit_log da organização inteira: nada do titular, e o texto livre vai como "[omitido]"
    const aud = await sql<{
      n: string;
    }>`select count(*)::text n from audit_log where organization_id = ${w.org.id} and changes::text ~* ${TITULAR.source}`.execute(
      migrator,
    );
    expect(aud.rows[0]!.n).toBe("0");
    const vazou = await sql<{
      n: string;
    }>`select count(*)::text n from audit_log where organization_id = ${w.org.id} and changes::text like '%RESTO-FICA%'`.execute(
      migrator,
    );
    expect(vazou.rows[0]!.n).toBe("0");
    // o fato continua: quem/quando/id/operação, e as demais colunas
    const fato = await sql<{
      a: string;
      subj: string;
      n: string;
    }>`select action a, changes->'new'->>'subject' subj, changes->'new'->>'notes' n from audit_log where organization_id = ${w.org.id} and entity_table = 'activities' order by action asc limit 1`.execute(
      migrator,
    );
    expect(fato.rows[0]).toMatchObject({ a: "insert", subj: "a", n: "[omitido]" });

    // pedido: sem o nome
    const dsr = await sql<{
      l: string;
    }>`select subject_label l from data_subject_requests where organization_id = ${w.org.id} order by created_at`.execute(
      migrator,
    );
    expect(dsr.rows.map((r) => r.l).join("|")).not.toMatch(/Titular/);
    // fila esvaziada pelo worker
    const fila = await sql<{
      n: string;
    }>`select count(*)::text n from erasure_value_trail_scrub where organization_id = ${w.org.id}`.execute(
      migrator,
    );
    expect(fila.rows[0]!.n).toBe("0");
  });

  it("concluir pelo pedido (executeForgetRequest) troca o nome por [removido]", async () => {
    const w = await montar("aud14-b");
    const req = await sql<{
      id: string;
    }>`select id from data_subject_requests where organization_id = ${w.org.id}`.execute(migrator);
    const svc = new PrivacyService(getAppDb(), fakeTemporal() as never);
    await svc.executeForgetRequest(tenantOf(w.org), req.rows[0]!.id);
    const r = await sql<{
      l: string;
      s: string;
    }>`select subject_label l, status s from data_subject_requests where id = ${req.rows[0]!.id}`.execute(
      migrator,
    );
    expect(r.rows[0]).toEqual({ l: "[removido]", s: "concluido" });
    for (const [col, t] of await textosDe(w.org.id)) expect(t, col).not.toMatch(TITULAR);
  });

  it("não toca outra organização; app não tem UPDATE em value_trail; só retenção altera note", async () => {
    const a = await montar("aud14-c");
    const b = await montar("aud14-d");
    await new PrivacyService(getAppDb(), fakeTemporal() as never).anonymizeContact(
      tenantOf(a.org),
      "pessoa",
      a.personId,
    );
    for (const [col, t] of await textosDe(b.org.id)) expect(t, col).toBe(TEXTO);

    const priv = await sql<{
      app: boolean;
      ret: boolean;
      retId: boolean;
    }>`select has_column_privilege('cmcrm_app','opportunity_value_trail','note','UPDATE') app, has_column_privilege('cmcrm_retention','opportunity_value_trail','note','UPDATE') ret, has_column_privilege('cmcrm_retention','opportunity_value_trail','new_value','UPDATE') "retId"`.execute(
      migrator,
    );
    expect(priv.rows[0]).toEqual({ app: false, ret: true, retId: false });
  });

  it("N-CRM-F01: telefone com DDD entre parênteses não deixa '(' nem ')' órfão", async () => {
    const org = await createSyntheticOrg("aud14-ddd");
    orgs.push(org.id);
    const casos: Array<[string, string]> = [
      ["fone (11) 98765-4321. Segue", "fone [removido]. Segue"],
      ["fone (11 98765-4321) fim", "fone [removido] fim"],
      ["fone 11 98765-4321 fim", "fone [removido] fim"],
      ["fone +55 (11) 98765-4321 fim", "fone [removido] fim"],
      ["fone +55 11 98765-4321 fim", "fone [removido] fim"],
      ["(obs: ligar) fone (11) 98765-4321", "(obs: ligar) fone [removido]"],
    ];
    for (const [antes, esperado] of casos) {
      await sql`update companies set last_interaction_summary = null where organization_id = ${org.id}`.execute(
        migrator,
      );
      const companyId = await createSyntheticCompany(org, "Empresa DDD");
      await sql`update companies set last_interaction_summary = ${antes} where id = ${companyId}`.execute(
        migrator,
      );
      await scrubSubjectFreeText(migrator, org.id, { phones: ["+55 11 98765-4321"] });
      const r = await sql<{
        v: string;
      }>`select last_interaction_summary v from companies where id = ${companyId}`.execute(
        migrator,
      );
      expect(r.rows[0]!.v, antes).toBe(esperado);
    }
  });
});
