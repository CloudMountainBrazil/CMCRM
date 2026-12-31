import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { sql } from "kysely";
import { appendErasure, readErasuresSince, type ErasureLedgerConfig } from "db";
import { afterAll, describe, expect, it } from "vitest";
import { runRetentionSweep } from "../../../../infra/temporal/src/privacy/retention-sweep.js";
import { AtendimentoTitularService } from "../../src/modules/privacy/atendimento-titular.service.js";
import { reapplyErasures } from "../../src/modules/privacy/erasure-reapply.js";
import { PrivacyService } from "../../src/modules/privacy/privacy.service.js";
import {
  closeTestDbConnections,
  createSyntheticOrg,
  createSyntheticPerson,
  createSyntheticUser,
  deleteSyntheticOrg,
  getAppDb,
  getMigratorDb,
  tenantOf,
} from "../helpers/test-db.js";

/** Privacidade que faltou no L13. Só dado inventado, no banco descartável de teste. */
const migrator = getMigratorDb();
const orgs: string[] = [];
const livro = mkdtempSync(path.join(tmpdir(), "telafix-livro-"));
afterAll(async () => {
  for (const id of orgs) await deleteSyntheticOrg(id);
  await closeTestDbConnections();
  rmSync(livro, { recursive: true, force: true });
});

const NOME = "Titular Inventada Telafix";
const EMAIL = "telafix.titular@exemplo.invalid";

async function mundo(rotulo: string) {
  const org = await createSyntheticOrg(rotulo);
  orgs.push(org.id);
  const admin = await createSyntheticUser(org, `admin@${rotulo}.invalid`, "org_admin");
  return { org, admin, tenant: tenantOf(org, admin) };
}

async function reuniao(org: string, autor: string, participantes: string[], idade = "1 day") {
  const entreAspas = participantes.map((p) => `"${p}"`);
  const nomes = `{${entreAspas.join(",")}}`;
  await sql`insert into meetings
    (organization_id, title, scheduled_at, attendee_names, notes_text, created_by_user_id)
    values (${org}, 'Visita inventada', now() - ${idade}::interval, ${nomes}::text[],
      'ATA-DA-REUNIAO combinada', ${autor})`.execute(migrator);
}

describe("reuniões no arquivo do titular", () => {
  it("a pessoa leva data e título sem a ata; o usuário leva o que registrou", async () => {
    const m = await mundo("telafix-reunioes");
    const pessoa = await createSyntheticPerson(m.org, NOME, [EMAIL]);
    await reuniao(m.org.id, m.admin.id, [NOME.toUpperCase(), "Outra Gente"]);
    const privacidade = new PrivacyService(getAppDb(), {} as never);
    const atendimento = new AtendimentoTitularService(getAppDb());
    const arquivo = async (subjectType: "pessoa" | "usuario", subjectId: string) => {
      const pedido = await privacidade.createDataSubjectRequest(m.tenant, {
        kind: "acesso",
        subjectType,
        subjectId,
      });
      return atendimento.preparar(m.tenant, pedido.id);
    };
    const daPessoa = await arquivo("pessoa", pessoa);
    expect(daPessoa.conteudo).toContain("Visita inventada");
    expect(daPessoa.conteudo).not.toContain("ATA-DA-REUNIAO");
    expect((await arquivo("usuario", m.admin.id)).conteudo).toContain("ATA-DA-REUNIAO");
    // Homônimo: não dá para saber quem esteve; não entra e a tela avisa.
    await createSyntheticPerson(m.org, NOME, []);
    const comHomonimo = await arquivo("pessoa", pessoa);
    expect(comHomonimo.conteudo).not.toContain("Visita inventada");
    expect(comHomonimo.avisos.join(" ")).toContain("mesmo nome");
  });
});

describe("ocultações reaplicadas sobre dado restaurado", () => {
  it("ensaio: o dado volta como estava e o livro fora do banco o elimina de novo", async () => {
    const m = await mundo("telafix-restore");
    const cfg: ErasureLedgerConfig = { dir: livro, hmacKey: "chave-de-ensaio" };
    const registrar = (i: { organizationId: string; subjectId: string; origin?: string }) =>
      appendErasure(cfg, {
        org: i.organizationId,
        tipo: "pessoa",
        id: i.subjectId,
        origem: i.origin === "reaplicacao" ? "reaplicacao" : "eliminacao",
      });
    const purgas: string[][] = [];
    const portas = {
      purgeSubjectAudit: async (_o: string, ids: string[]) => {
        purgas.push(ids);
        return { auditEntriesDeleted: 0 };
      },
      recordErasure: registrar,
    };
    const privacy = new PrivacyService(getAppDb(), portas as never);
    const pessoa = await createSyntheticPerson(m.org, NOME, [EMAIL]);
    await reuniao(m.org.id, m.admin.id, [NOME]);
    const antes = new Date(Date.now() - 1000);
    const pedido = await privacy.createDataSubjectRequest(m.tenant, {
      kind: "esquecimento",
      subjectType: "pessoa",
      subjectId: pessoa,
    });
    await privacy.executeForgetRequest(m.tenant, pedido.id);
    const situacao = async () =>
      (
        await sql<{ nome: string; emails: string[]; participantes: string[] }>`
          select p.name as nome, p.emails, m.attendee_names as participantes
            from people p join meetings m on m.organization_id = p.organization_id
           where p.id = ${pessoa}`.execute(migrator)
      ).rows[0]!;
    expect((await situacao()).nome).not.toBe(NOME);

    // "Restauração": os valores de antes voltam ao banco descartável. Nenhuma cópia é feita.
    await sql`update people set name = ${NOME}, emails = array[${EMAIL}], anonymized_at = null
      where id = ${pessoa}`.execute(migrator);
    await sql`update meetings set attendee_names = array[${NOME}]
      where organization_id = ${m.org.id}`.execute(migrator);

    const deps = {
      db: getAppDb(),
      privacy,
      ports: {
        readLedger: (desde: Date) => readErasuresSince(cfg, desde),
        purgeAudit: portas.purgeSubjectAudit,
        record: registrar,
      },
    };
    const feito = await reapplyErasures(deps, antes);
    expect(feito.reapplied).toBe(1);
    const depois = await situacao();
    expect(JSON.stringify(depois)).not.toContain(NOME);
    expect(JSON.stringify(depois)).not.toContain(EMAIL);
    expect((await reapplyErasures(deps, antes)).reapplied).toBe(0);
    expect(purgas).toHaveLength(2);
  });
});

describe("retenção de Radar, fornecedores e revisões", () => {
  it("nada sai com a política desligada; ligada, sai só o vencido e sem lead", async () => {
    const m = await mundo("telafix-retencao");
    const org = m.org.id;
    const certame = async () =>
      (
        await sql<{ id: string }>`insert into bids (organization_id, agency_name, year, process)
          values (${org}, 'Órgão inventado', 2030, ${randomUUID()}) returning id`.execute(migrator)
      ).rows[0]!.id;
    const edital = async (idade: string, comLead: boolean) => {
      const bid = await certame();
      const entry = (
        await sql<{ id: string }>`insert into radar_entries (organization_id, bid_id, control,
            notice, evidence, fingerprint, classification, profile_revision, checked_at)
          values (${org}, ${bid}, ${randomUUID()}, '{}', '{}', 'f', 'radar', 1,
            now() - ${idade}::interval) returning id`.execute(migrator)
      ).rows[0]!.id;
      await sql`insert into radar_versions (organization_id, entry_id, sequence, notice, evidence)
        values (${org}, ${entry}, 1, '{}', '{}')`.execute(migrator);
      if (comLead) {
        const lead = (
          await sql<{ id: string }>`insert into leads (organization_id, origin, channel_handle)
            values (${org}, 'licitacao', 'x') returning id`.execute(migrator)
        ).rows[0]!.id;
        await sql`insert into bid_leads (organization_id, bid_id, lead_id)
          values (${org}, ${bid}, ${lead})`.execute(migrator);
      }
    };
    await edital("40 days", false);
    await edital("40 days", true);
    await edital("1 day", false);
    for (const [chave, estado, idade] of [
      ["decidido", "rejected", "40 days"],
      ["pendente", "pending", "40 days"],
      ["recente", "rejected", "1 day"],
    ] as const) {
      await sql`insert into supplier_events
          (organization_id, dedupe, fingerprint, proposal, state, created_at)
        values (${org}, ${chave}, 'f', '{}', ${estado}, now() - ${idade}::interval)`.execute(
        migrator,
      );
    }
    for (const idade of ["40 days", "1 day"]) {
      const doc = (
        await sql<{ id: string }>`insert into documents
            (organization_id, file_name, storage_key, declared_mime_type, size_bytes)
          values (${org}, 'a.pdf', ${randomUUID()}, 'application/pdf', 1) returning id`.execute(
          migrator,
        )
      ).rows[0]!.id;
      await sql`insert into document_reviews
          (document_id, organization_id, author_id, checksum, version, edits, saved_at)
        values (${doc}, ${org}, ${m.admin.id}, 'c', 1, '{}', now() - ${idade}::interval)`.execute(
        migrator,
      );
    }
    const restam = async () =>
      (
        await sql<Record<string, number>>`select
          (select count(*)::int from radar_entries where organization_id = ${org}) as editais,
          (select count(*)::int from supplier_events where organization_id = ${org}) as eventos,
          (select count(*)::int from document_reviews where organization_id = ${org}) as revisoes,
          (select count(*)::int from documents where organization_id = ${org}) as documentos`.execute(
          migrator,
        )
      ).rows[0]!;
    const varrer = () =>
      runRetentionSweep({ db: getAppDb(), storageRoot: "/nonexistent", organizationId: org });

    const tipos = ["radar_entries", "supplier_events", "document_reviews"];
    const catalogo = await new PrivacyService(getAppDb(), {} as never).listRetentionPolicies(
      m.tenant,
    );
    for (const tipo of tipos) {
      expect(catalogo.find((c) => c.dataType === tipo)).toMatchObject({
        enabled: false,
        retentionDays: null,
        defaultDays: null,
      });
    }
    await varrer();
    expect(await restam()).toEqual({ editais: 3, eventos: 3, revisoes: 2, documentos: 2 });
    for (const tipo of tipos) {
      await sql`insert into data_retention_policies
        (organization_id, data_type, retention_days, enabled)
        values (${org}, ${tipo}, 30, true)`.execute(migrator);
    }
    expect((await varrer()).errors).toEqual([]);
    expect(await restam()).toEqual({ editais: 2, eventos: 2, revisoes: 1, documentos: 2 });
  });
});
