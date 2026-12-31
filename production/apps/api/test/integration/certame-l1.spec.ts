import { randomUUID } from "node:crypto";
import { sql, type Transaction } from "kysely";
import { Client } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  cifrarTexto,
  decifrarTexto,
  registrarCertame,
  scrubSubjectFreeText,
  withTenant,
  type CertameInformado,
  type Database,
} from "db";
import {
  closeTestDbConnections,
  createSyntheticOrg,
  createSyntheticUser,
  deleteSyntheticOrg,
  getAppDb,
  getMigratorDb,
  type SyntheticOrg,
  type SyntheticUser,
} from "../helpers/test-db.js";

/**
 * Porte L1 (dono, 30/12/2026: "não criar leads duplicados"). A trava é do BANCO: identidade do
 * certame por organização, várias origens, um vínculo certame-lead e dúvida na semelhança parcial.
 */
const db = getAppDb();
let a: SyntheticOrg;
let b: SyntheticOrg;
let ana: SyntheticUser;
let bia: SyntheticUser;
let caio: SyntheticUser;

beforeAll(async () => {
  a = await createSyntheticOrg("l1-a");
  b = await createSyntheticOrg("l1-b");
  ana = await createSyntheticUser(a, `ana-${randomUUID()}@l1.test`, "org_admin");
  bia = await createSyntheticUser(a, `bia-${randomUUID()}@l1.test`);
  caio = await createSyntheticUser(a, `caio-${randomUUID()}@l1.test`);
});

afterAll(async () => {
  await deleteSyntheticOrg(a.id);
  await deleteSyntheticOrg(b.id);
  await closeTestDbConnections();
});

const na = <T>(
  org: SyntheticOrg,
  fn: (trx: Transaction<Database>) => Promise<T>,
  ator?: SyntheticUser,
) => withTenant(db, { organizationId: org.id, actorUserId: ator?.id }, fn);

let serie = 0;
/** Cada caso usa o seu órgão, processo e número: os testes não se enxergam. */
const certame = (extra: Partial<CertameInformado> = {}): CertameInformado => {
  serie++;
  return {
    orgao: `Prefeitura Municipal de São Teste ${serie}`,
    processo: `00123.000${100 + serie}/2026`,
    numero: `00${serie}/2026`,
    ano: 2026,
    fonte: "pncp",
    referencia: randomUUID(),
    ...extra,
  };
};

/** O mesmo certame como outra fonte o escreve. */
const noEstado = (c: CertameInformado): CertameInformado => ({
  ...c,
  orgao: c.orgao.toUpperCase().replace("Ã", "A"),
  processo: `123000${(c.processo ?? "").slice(9, 12)}`,
  numero: String(Number((c.numero ?? "").split("/")[0])),
  fonte: "rs",
  referencia: randomUUID(),
});

const registrar = (c: CertameInformado, org = a) =>
  na(org, (trx) => registrarCertame(trx, org.id, c));

const novoLead = async (org = a) =>
  (
    await getMigratorDb()
      .insertInto("leads")
      .values({ organization_id: org.id, origin: "site" })
      .returning("id")
      .executeTakeFirstOrThrow()
  ).id;

const vincular = (bidId: string, leadId: string, org = a) =>
  na(org, (trx) =>
    trx
      .insertInto("bid_leads")
      .values({ organization_id: org.id, bid_id: bidId, lead_id: leadId })
      .execute(),
  );

const contar = async (tabela: "bids" | "bid_origins" | "bid_leads", bidId: string) =>
  Number(
    (
      await sql<{ n: string }>`select count(*) as n from ${sql.table(tabela)}
        where ${sql.ref(tabela === "bids" ? "id" : "bid_id")} = ${bidId}`.execute(getMigratorDb())
    ).rows[0]!.n,
  );

describe("certame: um só, venha de onde vier", () => {
  it("duas origens, escritas de formas diferentes, deixam um certame e um lead", async () => {
    const c = certame();
    const pncp = await registrar(c);
    const rs = await registrar(noEstado(c));
    expect(rs).toEqual({ bidId: pncp.bidId, novo: false, temDuvida: false });
    expect(await contar("bid_origins", pncp.bidId)).toBe(2);
    await vincular(pncp.bidId, await novoLead());
    await expect(vincular(rs.bidId, await novoLead())).rejects.toThrow(/bid_leads_bid_uidx/);
    // Releitura da mesma publicação, retificada: continua no mesmo certame.
    expect((await registrar({ ...c, numero: "999" })).bidId).toBe(pncp.bidId);
  });

  it("gravação simultânea das duas fontes deixa um só", async () => {
    for (let volta = 0; volta < 5; volta++) {
      const c = certame();
      const segura = (x: CertameInformado) =>
        na(a, async (trx) => {
          const r = await registrarCertame(trx, a.id, x);
          await sql`select pg_sleep(0.1)`.execute(trx);
          return r;
        });
      const rs = await Promise.all([segura(c), segura(noEstado(c)), segura(noEstado(c))]);
      expect(new Set(rs.map((r) => r.bidId)).size).toBe(1);
      expect(rs.filter((r) => r.novo)).toHaveLength(1);
    }
  });

  it("quem escreve direto na tabela, sem passar pela função, é barrado pelo banco", async () => {
    const c = certame({ cnpjDoOrgao: "12.345.678/0001-90" });
    await registrar(c);
    const inserir = (agencyTaxId: string | null) =>
      na(a, (trx) =>
        trx
          .insertInto("bids")
          .values({
            organization_id: a.id,
            agency_name: c.orgao,
            agency_tax_id: agencyTaxId,
            process: noEstado(c).processo!,
            number: noEstado(c).numero!,
            year: 2026,
          })
          .execute(),
      );
    await expect(inserir("12345678000190")).rejects.toThrow(/certame já cadastrado/);
    // Fonte sem CNPJ e com o mesmo nome também é o mesmo certame.
    await expect(inserir(null)).rejects.toThrow(/certame já cadastrado/);
  });

  it("órgãos homônimos com CNPJ diferente são dois certames", async () => {
    const c = certame({ cnpjDoOrgao: "11111111000111" });
    const um = await registrar(c);
    const outro = await registrar({
      ...c,
      cnpjDoOrgao: "22222222000122",
      referencia: "outro-cnpj",
    });
    expect(outro.bidId).not.toBe(um.bidId);
  });

  it("mesmo processo e número em órgãos com CNPJ diferente não trava; sem CNPJ vira dúvida", async () => {
    const c = certame({ cnpjDoOrgao: "33333333000133" });
    await registrar(c);
    const vizinho = { ...c, orgao: "Prefeitura Vizinha", referencia: "v-1" };
    expect(await registrar({ ...vizinho, cnpjDoOrgao: "44444444000144" })).toMatchObject({
      temDuvida: false,
    });
    const semCnpj = { ...vizinho, orgao: "Câmara Vizinha", cnpjDoOrgao: null, referencia: "v-2" };
    expect(await registrar(semCnpj)).toMatchObject({ novo: true, temDuvida: true });
  });

  it("semelhança parcial vira dúvida e não deixa nascer o segundo lead até alguém decidir", async () => {
    const c = certame();
    const um = await registrar(c);
    await vincular(um.bidId, await novoLead());
    // Sem número de processo: não se funde nem passa calado.
    const parcial = await registrar({ ...c, processo: null, fonte: "manual", referencia: "m-1" });
    expect(parcial).toMatchObject({ novo: true, temDuvida: true });
    const segundo = await novoLead();
    await expect(vincular(parcial.bidId, segundo)).rejects.toThrow(/pode ser a mesma licitação/);
    await na(a, (trx) =>
      trx
        .updateTable("bid_doubts")
        .set({ state: "diferente", decided_by: ana.id, decided_at: new Date() })
        .where("bid_id", "=", parcial.bidId)
        .execute(),
    );
    await vincular(parcial.bidId, segundo);
  });

  it("dois vínculos ao mesmo tempo, em certames que podem ser o mesmo: só um passa", async () => {
    const c = certame();
    const um = await registrar(c);
    const parcial = await registrar({ ...c, processo: "outro-9", referencia: "p-9" });
    const leads = [await novoLead(), await novoLead()];
    const r = await Promise.allSettled([
      vincular(um.bidId, leads[0]!),
      vincular(parcial.bidId, leads[1]!),
    ]);
    expect(r.filter((x) => x.status === "fulfilled")).toHaveLength(1);
  });

  it("lead próprio de um lote só com justificativa e autor", async () => {
    const { bidId } = await registrar(certame());
    const lote = await na(a, (trx) =>
      trx
        .insertInto("bid_lots")
        .values({ organization_id: a.id, bid_id: bidId, lot: "02" })
        .returning("id")
        .executeTakeFirstOrThrow(),
    );
    const leadId = await novoLead();
    const separar = (motivo: string | null) =>
      na(a, (trx) =>
        trx
          .insertInto("bid_leads")
          .values({
            organization_id: a.id,
            bid_id: bidId,
            lot_id: lote.id,
            lead_id: leadId,
            separation_reason: motivo,
            separated_by: motivo === null ? null : ana.id,
          })
          .execute(),
      );
    await expect(separar(null)).rejects.toThrow(/check constraint/);
    await separar("equipes diferentes");
  });
});

describe("certame: organizações e permissão", () => {
  it("o mesmo certame em outra organização não espera nem se junta", async () => {
    const c = certame();
    let soltar!: () => void;
    const porta = new Promise<void>((ok) => (soltar = ok));
    let pronto!: () => void;
    const travada = new Promise<void>((ok) => (pronto = ok));
    const emA = na(a, async (trx) => {
      const r = await registrarCertame(trx, a.id, c);
      pronto();
      await porta;
      return r;
    });
    await travada;
    const emB = await registrar(c, b); // com a transação de A ainda aberta
    soltar();
    expect((await emA).bidId).not.toBe(emB.bidId);
    expect(emB).toMatchObject({ novo: true, temDuvida: false });
    // Lead de outra organização não entra no vínculo (a chave estrangeira sozinha deixaria).
    await expect(vincular(emB.bidId, await novoLead(a), b)).rejects.toThrow(/lead não encontrado/);
    const vistos = await na(b, (trx) => trx.selectFrom("bids").select("organization_id").execute());
    expect(new Set(vistos.map((v) => v.organization_id))).toEqual(new Set([b.id]));
  });

  it("sem organização a aplicação não vê; papel sem concessão nem lê", async () => {
    await registrar(certame());
    expect(await db.selectFrom("bids").select("id").execute()).toEqual([]);
    for (const url of [process.env.RETENTION_DATABASE_URL, process.env.IAM_ADMIN_DATABASE_URL]) {
      const c = new Client({ connectionString: url });
      await c.connect();
      try {
        for (const consulta of [
          "select 1 from bids",
          "select 1 from bid_leads",
          "select 1 from radar_entries",
          "select 1 from supplier_events",
          "select 1 from team_letters",
        ]) {
          await expect(c.query(consulta)).rejects.toThrow(/permission denied/);
        }
      } finally {
        await c.end();
      }
    }
  });

  it("mensagem e revisão: só quem participa lê; a ocultação do titular alcança sem abrir", async () => {
    const texto = JSON.stringify({ texto: "ligar para titular@l1.test amanhã" });
    const cartaId = randomUUID();
    const { valor, chave } = cifrarTexto(a.id, "team_letters.envelope", cartaId, texto);
    await na(
      a,
      (trx) =>
        trx
          .insertInto("team_letters")
          .values({
            id: cartaId,
            organization_id: a.id,
            sender: ana.id,
            recipient: bia.id,
            request_id: randomUUID(),
            envelope: valor,
            cifra_chave: chave,
          })
          .execute(),
      ana,
    );
    const doc = await getMigratorDb()
      .insertInto("documents")
      .values({
        organization_id: a.id,
        file_name: "edital.pdf",
        storage_key: randomUUID(),
        declared_mime_type: "application/pdf",
        detected_mime_type: null,
        size_bytes: 1,
        checksum_sha256: null,
        scan_verdict: null,
        num_pages: null,
        num_chunks: null,
        embedded_chunks: null,
        error_message: null,
        uploaded_by_user_id: bia.id,
        company_id: null,
        opportunity_id: null,
      })
      .returning("id")
      .executeTakeFirstOrThrow();
    await na(
      a,
      (trx) =>
        trx
          .insertInto("document_reviews")
          .values({
            organization_id: a.id,
            document_id: doc.id,
            author_id: bia.id,
            checksum: "x",
            version: 1,
            edits: JSON.stringify({ contato: "titular@l1.test" }),
          })
          .execute(),
      bia,
    );
    const ve = (quem: SyntheticUser, tabela: "team_letters" | "document_reviews") =>
      na(a, (trx) => trx.selectFrom(tabela).select("id").execute(), quem);
    expect(await ve(bia, "team_letters")).toHaveLength(1);
    expect(await ve(caio, "team_letters")).toHaveLength(0);
    expect(await ve(ana, "document_reviews")).toHaveLength(0);

    await na(
      a,
      async (trx) => {
        const r = await scrubSubjectFreeText(trx, a.id, { emails: ["titular@l1.test"] });
        expect(r["team_letters.envelope"]).toBe(1);
        expect(r["document_reviews.edits"]).toBe(1);
        // A varredura não deixa a permissão ligada para o resto da transação.
        expect(await trx.selectFrom("team_letters").select("id").execute()).toHaveLength(1);
        const { rows } = await sql<{ v: string }>`
          select current_setting('app.privacy_operation', true) as v`.execute(trx);
        expect(rows[0]!.v).toBe("");
      },
      ana,
    );
    const m = await getMigratorDb()
      .selectFrom("team_letters")
      .select(["id", "envelope", "cifra_chave"])
      .where("organization_id", "=", a.id)
      .executeTakeFirstOrThrow();
    expect(
      decifrarTexto(a.id, "team_letters.envelope", m.id, m.envelope, m.cifra_chave),
    ).not.toContain("titular@l1.test");
    const trilha = await sql<{ n: string }>`
      select count(*) as n from audit_log
       where organization_id = ${a.id} and entity_table = 'team_letters'
         and changes::text like ${"%" + valor + "%"}`.execute(getMigratorDb());
    expect(Number(trilha.rows[0]!.n)).toBe(0);
  });
});
