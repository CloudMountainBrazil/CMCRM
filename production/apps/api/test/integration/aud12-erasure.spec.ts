import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { sql } from "kysely";
import { afterAll, describe, expect, it } from "vitest";
import {
  appendErasure,
  createDb,
  createPool,
  readErasuresSince,
  verifyErasureLedger,
  withTenant,
  type ErasureLedgerConfig,
} from "db";
import { PrivacyService } from "../../src/modules/privacy/privacy.service.js";
import { reapplyErasures, type ReapplyPorts } from "../../src/modules/privacy/erasure-reapply.js";
import {
  closeTestDbConnections,
  createSyntheticCompany,
  createSyntheticOpportunity,
  createSyntheticPipelineStage,
  createSyntheticOrg,
  createSyntheticPerson,
  createSyntheticUser,
  deleteSyntheticOrg,
  getAppDb,
  getMigratorDb,
  tenantOf,
  type SyntheticOrg,
} from "../helpers/test-db.js";

/**
 * AUD12 — (1) varredura do texto livre na eliminação do titular; (2) livro-razão fora do banco,
 * integridade e reaplicação depois de restore de dump. Titulares fictícios (`.invalid`).
 */
const migrator = getMigratorDb();
const dirs: string[] = [];
const orgs: string[] = [];
const tmp = () => {
  const d = mkdtempSync(path.join(tmpdir(), "aud12-"));
  dirs.push(d);
  return d;
};

afterAll(async () => {
  for (const id of orgs) await deleteSyntheticOrg(id);
  await closeTestDbConnections();
  for (const d of dirs) rmSync(d, { recursive: true, force: true });
});

/** O teste de restore usa pg_dump/pg_restore do contêiner do Postgres de teste; sem docker ele não roda. */
const DOCKER = process.env.CMCRM_DOCKER_BIN ?? "/usr/bin/docker";

function temDocker(): boolean {
  try {
    execFileSync(
      DOCKER,
      ["exec", process.env.CMCRM_TEST_PG_CONTAINER ?? "cmcrm-test-postgres", "true"],
      { stdio: "ignore" },
    );
    return true;
  } catch {
    return false;
  }
}

const EMAIL = "titular.aud12@exemplo.invalid";
const PHONE = "+55 11 98888-7777";
const NOME = "Titular Aud Doze";
const OUTRO_EMAIL = "outra.pessoa@exemplo.invalid";
const OUTRO_NOME = "Fulana Terceira";
const OUTRO_FONE = "21 97777-6666";
const TEXTO =
  `Falar com ${NOME} (${EMAIL}, tel ${PHONE}) sobre o contrato. ` +
  `Segunda opção: ${OUTRO_NOME} <${OUTRO_EMAIL}> ${OUTRO_FONE}. ` +
  `Outro endereço parecido: x${EMAIL} e ${EMAIL}.br ficam; ${EMAIL}. no fim; ` +
  `só "Titular" e "Doze" soltos ficam. RESTO-DO-TEXTO-FICA.`;

interface World {
  org: SyntheticOrg;
  personId: string;
  companyId: string;
  oppId: string;
}

async function world(label: string): Promise<World> {
  const org = await createSyntheticOrg(label);
  orgs.push(org.id);
  const companyId = await createSyntheticCompany(org, "Empresa AUD12");
  const personId = await createSyntheticPerson(org, NOME, [EMAIL]);
  await migrator
    .updateTable("people")
    .set({ phones: [PHONE] })
    .where("id", "=", personId)
    .execute();
  const ps = await createSyntheticPipelineStage(org);
  const oppId = await createSyntheticOpportunity(org, companyId, ps, "Op AUD12");
  await migrator
    .insertInto("company_products")
    .values({ organization_id: org.id, company_id: companyId, estimated_price: "1", notes: TEXTO })
    .execute();
  await migrator
    .insertInto("opportunity_products")
    .values({ organization_id: org.id, opportunity_id: oppId, estimated_price: "1", notes: TEXTO })
    .execute();
  await migrator
    .insertInto("account_objections")
    .values({
      organization_id: org.id,
      company_id: companyId,
      source_type: "manual",
      text: TEXTO,
    } as never)
    .execute();
  return { org, personId, companyId, oppId };
}

async function textos(db: ReturnType<typeof getMigratorDb>, orgId: string): Promise<string[]> {
  const r = await sql<{ t: string }>`
    select notes as t from company_products where organization_id = ${orgId}
    union all select notes from opportunity_products where organization_id = ${orgId}
    union all select text from account_objections where organization_id = ${orgId}`.execute(db);
  return r.rows.map((x) => x.t);
}

function fakeTemporal(cfg: ErasureLedgerConfig) {
  return {
    purgeSubjectAudit: async () => ({ auditEntriesDeleted: 0 }),
    recordErasure: async (i: {
      organizationId: string;
      kind: "pessoa" | "lead" | "usuario";
      subjectId: string;
      requestId?: string | null;
      origin?: "eliminacao" | "reaplicacao";
    }) =>
      appendErasure(cfg, {
        org: i.organizationId,
        tipo: i.kind,
        id: i.subjectId,
        origem: i.origin ?? "eliminacao",
        pedido: i.requestId ?? null,
      }),
  };
}

describe("AUD12 item 1 — varredura do texto livre", () => {
  it("tira só o e-mail, o telefone e o nome COMPLETO do titular; o resto e a outra pessoa ficam", async () => {
    const w = await world("aud12-texto");
    const cfg: ErasureLedgerConfig = { dir: tmp(), hmacKey: "chave-de-teste" };
    const svc = new PrivacyService(getAppDb(), fakeTemporal(cfg) as never);
    await svc.anonymizeContact(tenantOf(w.org), "pessoa", w.personId);

    const rows = await textos(migrator, w.org.id);
    expect(rows).toHaveLength(3);
    for (const t of rows) {
      expect(t).not.toMatch(/(?<![\w.%+-])titular\.aud12@exemplo\.invalid(?![\w%+-]|\.\w)/i);
      expect(t).not.toContain("98888-7777");
      expect(t).not.toContain(NOME);
      // outra pessoa e resto intactos
      expect(t).toContain(OUTRO_NOME);
      expect(t).toContain(OUTRO_EMAIL);
      expect(t).toContain(OUTRO_FONE);
      expect(t).toContain("RESTO-DO-TEXTO-FICA");
      expect(t).toContain("[removido]");
      // e-mails parecidos (outro local-part, outro domínio) NÃO são o do titular
      expect(t).toContain(`x${EMAIL}`);
      expect(t).toContain(`${EMAIL}.br`);
      // nome de uma palavra só não é procurado
      expect(t).toContain('"Titular" e "Doze" soltos');
    }
    // contagem por SQL (e-mail exato, telefone, nome completo): 0
    const c = await sql<{ n: string }>`
      select count(*)::text n from (
        select notes t from company_products where organization_id = ${w.org.id}
        union all select notes from opportunity_products where organization_id = ${w.org.id}) x
      where t ~* '(?<![[:alnum:]._%+-])titular\.aud12@exemplo\.invalid(?![[:alnum:]_%+-]|\.[[:alnum:]])'
         or t like '%98888-7777%' or t like ${"%" + NOME + "%"}`.execute(migrator);
    expect(c.rows[0]!.n).toBe("0");
  });

  it("não toca texto de OUTRA organização", async () => {
    const a = await world("aud12-org-a");
    const b = await world("aud12-org-b");
    const cfg: ErasureLedgerConfig = { dir: tmp() };
    await new PrivacyService(getAppDb(), fakeTemporal(cfg) as never).anonymizeContact(
      tenantOf(a.org),
      "pessoa",
      a.personId,
    );
    for (const t of await textos(migrator, b.org.id)) expect(t).toBe(TEXTO);
  });
});

describe("AUD12 item 2 — livro-razão fora do banco", () => {
  it("só ids, encadeado, idempotente na eliminação, rotaciona e detecta linha adulterada", async () => {
    const cfg: ErasureLedgerConfig = { dir: tmp(), hmacKey: "k1", maxSegmentBytes: 400 };
    const org = randomUUID();
    const ids = [randomUUID(), randomUUID(), randomUUID(), randomUUID()];
    for (const id of ids)
      await appendErasure(cfg, {
        org,
        tipo: "pessoa",
        id,
        origem: "eliminacao",
        pedido: randomUUID(),
      });
    const rep = await appendErasure(cfg, {
      org,
      tipo: "pessoa",
      id: ids[0]!,
      origem: "eliminacao",
    });
    expect(rep.appended).toBe(false);

    const files = readdirSync(cfg.dir)
      .filter((f) => f.endsWith(".jsonl"))
      .sort();
    expect(files.length).toBeGreaterThan(1); // rotação
    const v = await verifyErasureLedger(cfg);
    expect(v.ok).toBe(true);
    expect(v.entries).toHaveLength(4);
    expect(Object.keys(v.entries[0]!).sort()).toEqual([
      "hash",
      "id",
      "org",
      "origem",
      "pedido",
      "prev",
      "seq",
      "tipo",
      "ts",
    ]);

    // adulterar uma linha do meio (muda o id) → detectado
    const f = path.join(cfg.dir, files[0]!);
    const original = readFileSync(f, "utf8");
    writeFileSync(f, original.replace(ids[0]!, randomUUID()));
    const bad = await verifyErasureLedger(cfg);
    expect(bad.ok).toBe(false);
    expect(bad.error?.reason).toMatch(/hash/);
    await expect(
      appendErasure(cfg, { org, tipo: "lead", id: randomUUID(), origem: "eliminacao" }),
    ).rejects.toThrow(/inválido/);
    await expect(readErasuresSince(cfg, new Date(0))).rejects.toThrow(/inválido/);

    // apagar a primeira linha de um segmento do meio → encadeamento quebrado
    writeFileSync(f, original);
    expect((await verifyErasureLedger(cfg)).ok).toBe(true);
    const f2 = path.join(cfg.dir, files[1]!);
    const l2 = readFileSync(f2, "utf8").split("\n").filter(Boolean);
    writeFileSync(f2, l2.slice(1).join("\n") + (l2.length > 1 ? "\n" : ""));
    expect((await verifyErasureLedger(cfg)).ok).toBe(false);
  });

  it("chave diferente (livro refeito sem a chave) não confere", async () => {
    const dir = tmp();
    const org = randomUUID();
    await appendErasure(
      { dir, hmacKey: "chave-certa" },
      { org, tipo: "lead", id: randomUUID(), origem: "eliminacao" },
    );
    expect((await verifyErasureLedger({ dir, hmacKey: "chave-certa" })).ok).toBe(true);
    expect((await verifyErasureLedger({ dir, hmacKey: "outra" })).ok).toBe(false);
  });

  it.skipIf(!temDocker())(
    "reaplica depois de um restore de dump (pg_dump/pg_restore reais) e é idempotente",
    async () => {
      const container = process.env.CMCRM_TEST_PG_CONTAINER ?? "cmcrm-test-postgres";
      const w = await world("aud12-restore");
      const user = await createSyntheticUser(w.org, "usuario.aud12@exemplo.invalid", "member");
      const cfg: ErasureLedgerConfig = { dir: tmp(), hmacKey: "k-restore" };
      const T = tmp();
      const dumpFile = path.join(T, "pre.dump");

      // 1) dump ANTERIOR à eliminação
      const dump = execFileSync(
        DOCKER,
        ["exec", container, "pg_dump", "-Fc", "-U", "cmcrm_migrator", "cmcrm_test"],
        { maxBuffer: 1 << 29 },
      );
      writeFileSync(dumpFile, dump);
      const dumpAt = new Date();
      await new Promise((r) => setTimeout(r, 1100));

      // 2) eliminações (pessoa + usuário) no banco vivo → livro fora do banco
      const svc = new PrivacyService(getAppDb(), fakeTemporal(cfg) as never);
      await svc.anonymizeContact(tenantOf(w.org), "pessoa", w.personId);
      const { eraseUserAccount } = await import("../../src/modules/users-teams/erase-user.js");
      await withTenant(getAppDb(), { organizationId: w.org.id }, (trx) =>
        eraseUserAccount(trx, {
          organizationId: w.org.id,
          userId: user.id,
          actorUserId: null,
          replacementManagerId: null,
        }),
      );
      await fakeTemporal(cfg).recordErasure({
        organizationId: w.org.id,
        kind: "usuario",
        subjectId: user.id,
      });

      // 3) restore do dump antigo num banco novo: o titular VOLTA
      const scratch = `aud12_restore_${randomUUID().slice(0, 8)}`;
      const psql = (db: string, q: string) =>
        execFileSync(DOCKER, [
          "exec",
          container,
          "psql",
          "-U",
          "cmcrm_migrator",
          "-d",
          db,
          "-Atc",
          q,
        ])
          .toString()
          .trim();
      psql("cmcrm_test", `create database ${scratch}`);
      let restored: ReturnType<typeof createDb> | undefined;
      try {
        execFileSync(
          DOCKER,
          [
            "exec",
            "-i",
            container,
            "pg_restore",
            "-U",
            "cmcrm_migrator",
            "-d",
            scratch,
            "--no-owner",
            "--exit-on-error",
          ],
          { input: dump, maxBuffer: 1 << 29 },
        );
        expect(
          psql(scratch, `select anonymized_at is null from people where id='${w.personId}'`),
        ).toBe("t");
        expect(psql(scratch, `select status from users where id='${user.id}'`)).not.toBe(
          "removido",
        );
        expect(
          psql(
            scratch,
            `select count(*) from company_products where organization_id='${w.org.id}' and notes like '%${EMAIL}%'`,
          ),
        ).toBe("1");

        const url = process.env.APP_DATABASE_URL!.replace(/\/[^/?]+(\?|$)/, `/${scratch}$1`);
        restored = createDb(createPool(url, 3));
        const ports: ReapplyPorts = {
          readLedger: async (since) => readErasuresSince(cfg, since),
          purgeAudit: async () => ({}),
          record: async (i) =>
            appendErasure(cfg, {
              org: i.organizationId,
              tipo: i.kind,
              id: i.subjectId,
              origem: i.origin,
              pedido: i.requestId,
            }),
        };
        const privacy = new PrivacyService(restored, fakeTemporal(cfg) as never);

        // simulação não muda nada
        const sim = await reapplyErasures({ db: restored, privacy, ports }, dumpAt, {
          dryRun: true,
        });
        expect(sim.items.map((i) => i.desfecho)).toEqual(["reaplicada", "reaplicada"]);
        expect(
          psql(scratch, `select anonymized_at is null from people where id='${w.personId}'`),
        ).toBe("t");

        // 4) o comando: titular volta a estar eliminado
        const r1 = await reapplyErasures({ db: restored, privacy, ports }, dumpAt);
        expect(r1.reapplied).toBe(2);
        expect(
          psql(scratch, `select anonymized_at is not null from people where id='${w.personId}'`),
        ).toBe("t");
        expect(psql(scratch, `select status from users where id='${user.id}'`)).toBe("removido");
        expect(
          psql(
            scratch,
            `select count(*) from company_products where organization_id='${w.org.id}' and (notes ~* '(?<![[:alnum:]._%+-])titular\\.aud12@exemplo\\.invalid(?![[:alnum:]_%+-]|\\.[[:alnum:]])' or notes like '%98888-7777%' or notes like '%${NOME}%')`,
          ),
        ).toBe("0");
        expect(
          psql(
            scratch,
            `select count(*) from company_products where organization_id='${w.org.id}' and notes like '%${OUTRO_EMAIL}%'`,
          ),
        ).toBe("1");

        // 5) idempotente: rodar de novo não muda nada e não grava no livro
        const antes = (await verifyErasureLedger(cfg)).entries.length;
        const r2 = await reapplyErasures({ db: restored, privacy, ports }, dumpAt);
        expect(r2.reapplied).toBe(0);
        expect(r2.items.every((i) => i.desfecho === "ja-eliminado")).toBe(true);
        const depois = await verifyErasureLedger(cfg);
        expect(depois.entries).toHaveLength(antes);
        // o que reaplicou ficou registrado (origem reaplicacao, só ids)
        expect(depois.entries.filter((e) => e.origem === "reaplicacao")).toHaveLength(2);
      } finally {
        await restored?.destroy();
        psql("cmcrm_test", `drop database if exists ${scratch} with (force)`);
      }
    },
    240_000,
  );
});
