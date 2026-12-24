import { readdirSync, readFileSync, statSync } from "node:fs";
import { randomUUID } from "node:crypto";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { sql } from "kysely";
import { afterAll, describe, expect, it } from "vitest";
import { createDb, createPool, RETENTION_DATA_TYPES, withTenant } from "db";
import { purgeSubjectAuditTrail } from "../../../../infra/temporal/src/privacy/retention-sweep.js";
import { PrivacyService } from "../../src/modules/privacy/privacy.service.js";
import { eraseUserAccount } from "../../src/modules/users-teams/erase-user.js";
import {
  closeTestDbConnections,
  createSyntheticCompany,
  createSyntheticOrg,
  createSyntheticPerson,
  createSyntheticUser,
  deleteSyntheticOrg,
  getAppDb,
  getMigratorDb,
  tenantOf,
} from "../helpers/test-db.js";

/**
 * NINGUÉM APAGA TRILHA (dono, 29/09 e 14/12/2026): a eliminação do titular oculta o dado pessoal
 * e mantém a linha. Titulares fictícios (`.invalid`).
 */
const migrator = getMigratorDb();
const retention = createDb(createPool(process.env.RETENTION_DATABASE_URL!, 2));
const orgs: string[] = [];

afterAll(async () => {
  for (const id of orgs) await deleteSyntheticOrg(id);
  await retention.destroy();
  await closeTestDbConnections();
});

async function linhas(org: string) {
  const r = await sql<{
    id: string;
    actor: string | null;
    quem_quando_o_que: string;
    texto: string;
  }>`select id::text, actor_user_id::text as actor,
            concat_ws('|', created_at, action, entity_table, entity_id) as quem_quando_o_que,
            changes::text as texto
       from audit_log where organization_id = ${org} order by id`.execute(migrator);
  return r.rows;
}

async function cadeiaOk(org: string): Promise<boolean> {
  return withTenant(getAppDb(), { organizationId: org }, async (trx) => {
    const r = await sql<{ ok: boolean }>`select ok from audit_chain_verify()`.execute(trx);
    return r.rows[0]!.ok;
  });
}

/** Aplica a ocultação como o worker faz, medindo a trilha antes e depois dela. */
function temporalReal(medidas: Array<{ antes: string[]; depois: string[]; mudadas: number }>) {
  return {
    purgeSubjectAudit: async (organizationId: string, entityIds: string[]) => {
      const antes = await linhas(organizationId);
      const r = await purgeSubjectAuditTrail({ retentionDb: retention, organizationId, entityIds });
      const depois = await linhas(organizationId);
      medidas.push({
        antes: antes.map((l) => l.quem_quando_o_que),
        depois: depois.map((l) => l.quem_quando_o_que),
        mudadas: r.auditEntriesAnonymized,
      });
      return r;
    },
    recordErasure: async () => ({ seq: 1, appended: true }),
  };
}

const NOME = "Titular Trilha Perene";
const EMAIL = "titular.trilha@exemplo.invalid";
const FONE = "+55 11 98888-7777";
const CPF = "123.456.789-09";
const DO_TITULAR =
  /titular trilha perene|titular\.trilha@|98888-?7777|123\.456\.789-09|12345678909/i;

describe("trilha: eliminação oculta, nunca apaga", () => {
  it("pessoa: mesma contagem, nada do titular na trilha, reaplicar não muda, cadeia íntegra", async () => {
    const org = await createSyntheticOrg("trilha-p");
    orgs.push(org.id);
    const personId = await createSyntheticPerson(org, NOME, [EMAIL]);
    await migrator
      .updateTable("people")
      .set({ phones: [FONE], notes: `CPF ${CPF}` })
      .where("id", "=", personId)
      .execute();
    const empresa = await createSyntheticCompany(org, "Empresa que fica");
    // texto livre de OUTRO registro citando o titular
    const semPontuacao = CPF.replace(/\D/g, "");
    const citacao = ["Falar com", NOME, "fone (11) 98888-7777, CPF", CPF, "ou", semPontuacao].join(
      " ",
    );
    await sql`update companies set last_interaction_summary = ${citacao} where id = ${empresa}`.execute(
      migrator,
    );
    await sql`insert into data_subject_requests (organization_id, kind, subject_type, subject_id, subject_label, status)
              values (${org.id}, 'acesso', 'pessoa', ${personId}, ${NOME}, 'pendente')`.execute(
      migrator,
    );
    expect((await linhas(org.id)).filter((l) => DO_TITULAR.test(l.texto)).length).toBeGreaterThan(
      0,
    );

    const medidas: Array<{ antes: string[]; depois: string[]; mudadas: number }> = [];
    const temporal = temporalReal(medidas);
    const privacy = new PrivacyService(getAppDb(), temporal as never);
    await privacy.anonymizeContact(tenantOf(org), "pessoa", personId);

    const [m] = medidas;
    expect(m!.mudadas).toBeGreaterThan(0);
    // tudo o que existia continua, com quando/ação/objeto iguais; a única linha a mais é a da própria ocultação
    expect(m!.depois).toHaveLength(m!.antes.length + 1);
    expect(m!.depois).toEqual(expect.arrayContaining(m!.antes));
    const fim = await linhas(org.id);
    expect(fim.filter((l) => DO_TITULAR.test(l.texto)).map((l) => l.quem_quando_o_que)).toEqual([]);
    expect(fim.some((l) => l.texto.includes("Empresa que fica"))).toBe(true);

    await temporal.purgeSubjectAudit(org.id, [personId]);
    expect(medidas.at(-1)!.mudadas).toBe(0);
    expect(await linhas(org.id)).toEqual(fim);
    expect(await cadeiaOk(org.id)).toBe(true);
  });

  it("usuário: o autor vira um pseudônimo estável; apagar a linha de users não zera o autor", async () => {
    const org = await createSyntheticOrg("trilha-u");
    orgs.push(org.id);
    const email = `autor.trilha.${randomUUID().slice(0, 8)}@exemplo.invalid`;
    const user = await createSyntheticUser(org, email);
    for (const nome of ["Um", "Dois"]) {
      await withTenant(getAppDb(), tenantOf(org, user), (trx) =>
        trx.insertInto("companies").values({ organization_id: org.id, name: nome }).execute(),
      );
    }
    const antes = await linhas(org.id);
    expect(antes.filter((l) => l.actor === user.id).length).toBeGreaterThanOrEqual(2);

    await withTenant(getAppDb(), { organizationId: org.id }, (trx) =>
      eraseUserAccount(trx, {
        organizationId: org.id,
        userId: user.id,
        actorUserId: null,
        replacementManagerId: null,
      }),
    );
    const meio = await linhas(org.id);
    const purga = () =>
      purgeSubjectAuditTrail({
        retentionDb: retention,
        organizationId: org.id,
        entityIds: [user.id],
        localUserIds: [user.id],
      });
    await purga();
    const fim = await linhas(org.id);
    expect(fim).toHaveLength(meio.length + 1);
    expect(fim.filter((l) => l.actor === user.id)).toEqual([]);
    expect(fim.filter((l) => l.texto.includes(email))).toEqual([]);
    const autores = antes
      .filter((l) => l.actor === user.id)
      .map((l) => fim.find((f) => f.id === l.id)!.actor);
    expect(new Set(autores).size).toBe(1);
    expect(autores[0]).toMatch(/^[0-9a-f-]{36}$/);

    expect((await purga()).auditEntriesAnonymized).toBe(0);
    expect(await linhas(org.id)).toEqual(fim);
    await sql`delete from users where id = ${user.id}`.execute(migrator).catch(() => undefined);
    // a cascata da organização gera linhas novas; as antigas ficam idênticas, com o autor
    await deleteSyntheticOrg(org.id);
    expect(await linhas(org.id)).toEqual(expect.arrayContaining(fim));
  });

  it("o banco recusa DELETE, TRUNCATE e UPDATE direto; não há função que apague; retenção não oferece", async () => {
    const org = await createSyntheticOrg("trilha-g");
    orgs.push(org.id);
    await createSyntheticPerson(org, "Alguem Qualquer", []);
    for (const db of [migrator, retention]) {
      await expect(
        withTenant(db, { organizationId: org.id }, (trx) =>
          sql`delete from audit_log where organization_id = ${org.id}`.execute(trx),
        ),
      ).rejects.toThrow(/imutavel|permission denied/);
      await expect(
        withTenant(db, { organizationId: org.id }, (trx) =>
          sql`update audit_log set changes = '{}' where organization_id = ${org.id}`.execute(trx),
        ),
      ).rejects.toThrow(/imutavel|permission denied/);
    }
    await expect(sql`truncate audit_log`.execute(migrator)).rejects.toThrow(
      /TRUNCATE nao e permitido/,
    );
    const f = await sql<{ proname: string }>`
      select proname from pg_proc where prosrc ~* '(delete\\s+from|truncate)\\s+(public\\.)?audit_log\\M'`.execute(
      migrator,
    );
    expect(f.rows).toEqual([]);
    expect(RETENTION_DATA_TYPES.map((t) => t.key)).not.toContain("audit_log");
  });

  it("os registros do CMIaM (contingência e eventos P07) não têm DELETE (0166)", async () => {
    const r = await sql<{ papel: string; tabela: string; pode: boolean }>`
      select papel, tabela, has_table_privilege(papel, tabela, 'DELETE') as pode
        from unnest(array['cmcrm_app', 'cmcrm_retention']) as papel,
             unnest(array['iam_contingency_event', 'iam_event_outbox']) as tabela`.execute(
      migrator,
    );
    expect(r.rows.filter((l) => l.pode)).toEqual([]);
    expect(r.rows).toHaveLength(4);
  });

  it("nenhum código do produto apaga, trunca ou desarma a trilha", () => {
    const raiz = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../../..");
    const proibido = [
      /delete\s+from\s+(only\s+)?"?(public\.)?audit_log\b/i,
      /deleteFrom\(\s*["'`]audit_log\b/,
      /truncate\s+(table\s+)?"?audit_log\b/i,
      /disable\s+trigger\s+audit_log/i,
    ];
    const achados: string[] = [];
    const varrer = (dir: string) => {
      for (const nome of readdirSync(dir)) {
        if (
          ["node_modules", "dist", "test", "tests", "e2e", "migrations", "coverage"].includes(nome)
        ) {
          continue;
        }
        const alvo = path.join(dir, nome);
        if (statSync(alvo).isDirectory()) varrer(alvo);
        else if (/\.(ts|tsx|js|mjs|sql|sh|py)$/.test(nome) && !/\.(spec|test)\./.test(nome)) {
          const texto = readFileSync(alvo, "utf8");
          if (proibido.some((p) => p.test(texto))) achados.push(path.relative(raiz, alvo));
        }
      }
    };
    for (const d of ["apps", "packages", "infra"]) varrer(path.join(raiz, d));
    expect(achados).toEqual([]);
  });
});
