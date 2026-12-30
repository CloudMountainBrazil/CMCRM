import { createHash, createHmac, randomUUID } from "node:crypto";
import { sql } from "kysely";
import { afterAll, describe, expect, it } from "vitest";
import { withTenant } from "db";
import { LeadsService } from "../../src/modules/leads/leads.service.js";
import { OpportunitiesService } from "../../src/modules/opportunities/opportunities.service.js";
import { abrirEnvelope, InboxDto } from "../../src/modules/radar/supplier-inlet.js";
import { SupplierService } from "../../src/modules/radar/supplier.service.js";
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

/** Caixa exclusiva de fornecedores (L10). Banco e antivírus (clamd) de verdade; mensagens inventadas. */
const db = getAppDb();
const orgs: SyntheticOrg[] = [];
afterAll(async () => {
  for (const o of orgs) await deleteSyntheticOrg(o.id);
  await closeTestDbConnections();
});
const opps = new OpportunitiesService(db, {} as never, {} as never);
const leads = new LeadsService(db, opps, {} as never);
const svc = new SupplierService(db, leads);

const CNPJ = "05816630000152";
const EICAR = Buffer.from(
  "X5O!P%@AP[4\\PZX54(P^)7CC)7}$" + "EICAR-STANDARD-ANTIVIRUS-TEST-FILE!$H+H*",
).toString("base64");
const PRAZO = "2030-03-01T14:00:00-03:00";

async function cenario() {
  const org = await createSyntheticOrg("l10");
  orgs.push(org);
  const admin = await createSyntheticUser(org, `adm-${randomUUID()}@l10.test`, "org_admin");
  const perfil = await getMigratorDb()
    .insertInto("permission_profiles")
    .values({
      organization_id: org.id,
      slug: "executivo-comercial",
      name: "Executivo",
      job_role: null,
      capabilities: JSON.stringify(["business.write"]),
      is_system: false,
      data_scope: "own",
    })
    .returning("id")
    .executeTakeFirstOrThrow();
  const vendedor = async () => {
    const u = await createSyntheticUser(org, `v-${randomUUID()}@l10.test`, "member");
    await getMigratorDb()
      .updateTable("users")
      .set({ permission_profile_id: perfil.id })
      .where("id", "=", u.id)
      .execute();
    return u;
  };
  const de = (u: SyntheticUser) => ({ organizationId: org.id, actorUserId: u.id });
  const address = `portais-${org.id.slice(0, 8)}@exemplo.test`;
  await svc.save(de(admin), { address, domains: ["portal.test"], enabled: true } as InboxDto);
  const { key } = await svc.newKey(de(admin));
  const conta = async (dono: SyntheticUser, cnpj = CNPJ) =>
    (
      await getMigratorDb()
        .insertInto("companies")
        .values({
          organization_id: org.id,
          name: "Secretaria Inventada",
          tax_id: cnpj,
          owner_user_id: dono.id,
        })
        .returning("id")
        .executeTakeFirstOrThrow()
    ).id;
  const envelope = (
    muda: Record<string, unknown> = {},
    campos: Record<string, unknown> = {},
    anexos: string[] = [],
  ) => {
    const fields = {
      cnpj: CNPJ,
      process: "12/2030",
      lot: "1",
      kind: "convite",
      revision: "1",
      title: "Aquisição inventada de equipamentos",
      deadline: PRAZO,
      number: "90001",
      ...campos,
    };
    return {
      recipient: address,
      domain: "portal.test",
      senderDomain: "portal.test",
      messageHash: createHash("sha256")
        .update(JSON.stringify([fields, muda, anexos]))
        .digest("hex"),
      fields,
      attachments: anexos,
      ...muda,
    };
  };
  const receber = (...a: Parameters<typeof envelope>) => svc.receive(org.id, envelope(...a));
  const contar = async (tabela: string, onde = sql`true`) =>
    Number(
      (
        await sql<{
          n: string;
        }>`select count(*) as n from ${sql.table(tabela)} where organization_id = ${org.id} and ${onde}`.execute(
          getMigratorDb(),
        )
      ).rows[0]!.n,
    );
  const fila = async (u: SyntheticUser) => (await svc.list(de(u))).items;
  return { org, admin, vendedor, de, address, key, conta, envelope, receber, contar, fila };
}

describe("origem e organização antes do conteúdo", () => {
  const assinar = (org: string, key: string, corpo: string, quando = Date.now()) => {
    const stamp = String(Math.floor(quando / 1000));
    return [
      Buffer.from(corpo),
      stamp,
      createHmac("sha256", Buffer.from(key, "hex"))
        .update(`${org}.${stamp}.${corpo}`)
        .digest("hex"),
    ] as const;
  };

  it("só a assinatura da própria organização abre o envelope", async () => {
    const a = await cenario();
    const b = await cenario();
    const chaveA = await svc.connectorKey(a.org.id);
    const corpo = JSON.stringify(a.envelope());
    expect(abrirEnvelope(a.org.id, chaveA, ...assinar(a.org.id, a.key, corpo)).recipient).toBe(
      a.address,
    );
    const recusas = [
      assinar(a.org.id, b.key, corpo),
      assinar(b.org.id, a.key, corpo),
      assinar(a.org.id, a.key, corpo, Date.now() - 3_600_000),
    ];
    for (const r of recusas)
      expect(() => abrirEnvelope(a.org.id, chaveA, ...r)).toThrow("Unauthorized");
    // Corpo ilegível sem assinatura não chega a ser lido.
    expect(() => abrirEnvelope(a.org.id, chaveA, ...assinar(a.org.id, b.key, "{"))).toThrow(
      "Unauthorized",
    );
    // A chave não sai na trilha.
    const trilha = await sql<{ t: string }>`select changes::text as t from audit_log
      where organization_id = ${a.org.id} and entity_table = 'supplier_inbox'`.execute(
      getMigratorDb(),
    );
    expect(trilha.rows.length).toBeGreaterThan(0);
    const guardada = await getMigratorDb()
      .selectFrom("supplier_inbox")
      .select("connector_key_encrypted as k")
      .where("organization_id", "=", a.org.id)
      .executeTakeFirstOrThrow();
    for (const segredo of [guardada.k!, a.key])
      expect(trilha.rows.some((r) => r.t.includes(segredo))).toBe(false);
  });

  it("remetente falso, portal desconhecido, outra caixa e fora do formato ficam isolados, sem conteúdo", async () => {
    const t = await cenario();
    expect(await t.receber({ senderDomain: "golpe.test" })).toMatchObject({
      isolated: "origem-nao-autenticada",
    });
    expect(await t.receber({ domain: "" })).toMatchObject({ isolated: "origem-nao-autenticada" });
    expect(await t.receber({ domain: "outro.test", senderDomain: "outro.test" })).toMatchObject({
      isolated: "dominio-desconhecido",
    });
    expect(await t.receber({ recipient: "outra@exemplo.test" })).toMatchObject({
      isolated: "destinatario",
    });
    expect(await t.receber({}, { cnpj: "11111111111111" })).toMatchObject({ isolated: "formato" });
    expect(await t.receber({}, { corpo: "texto livre" })).toMatchObject({ isolated: "formato" });
    expect(await t.contar("supplier_events")).toBe(0);
    expect(await t.contar("bids")).toBe(0);
    // Reentrega do isolado não repete o registro.
    await t.receber({ senderDomain: "golpe.test" });
    expect(await t.contar("supplier_isolated")).toBe(6);
  });

  it("anexo com o vírus de teste é recusado; anexo limpo passa e não é guardado", async () => {
    const t = await cenario();
    expect(await t.receber({}, {}, [EICAR])).toMatchObject({ isolated: "anexo-infectado" });
    expect(await t.contar("supplier_events")).toBe(0);
    expect(await t.receber({}, {}, [Buffer.from("planilha limpa").toString("base64")])).toEqual({
      received: true,
      duplicate: false,
    });
    expect(await t.contar("documents")).toBe(0);
  });

  it("antivírus fora do ar não deixa entrar: a mensagem volta depois e entra uma vez", async () => {
    const t = await cenario();
    const porta = process.env.CLAMAV_PORT;
    process.env.CLAMAV_PORT = "1";
    const anexo = [Buffer.from("limpo").toString("base64")];
    await expect(t.receber({}, {}, anexo)).rejects.toThrow("Antivírus");
    expect(await t.contar("supplier_events")).toBe(0);
    process.env.CLAMAV_PORT = porta ?? "";
    await t.receber({}, {}, anexo);
    expect(await t.contar("supplier_events")).toBe(1);
  });
});

describe("distribuição e sem duplicar", () => {
  it("vai sozinho ao dono da conta; reentrega não duplica evento, aviso nem certame", async () => {
    const t = await cenario();
    const v = await t.vendedor();
    const outro = await t.vendedor();
    await t.conta(v);
    await Promise.all([t.receber(), t.receber()]);
    expect(await t.receber()).toEqual({ received: true, duplicate: true });
    expect(await t.contar("supplier_events")).toBe(1);
    expect(await t.contar("bids")).toBe(1);
    expect(await t.contar("notifications", sql`source_table = 'supplier_events'`)).toBe(1);
    const [e] = await t.fila(v);
    expect(e).toMatchObject({ mine: true, triage: null, domain: "portal.test", lot: "1" });
    expect(Object.keys(e!)).not.toContain("reference");
    expect(await t.fila(outro)).toEqual([]);
    await expect(svc.decide(t.de(outro), e!.id, true)).rejects.toThrow("Not Found");
    await expect(svc.list(t.de(outro))).resolves.toMatchObject({ canTriage: false });
  });

  it("o dono da oportunidade do certame vem antes do dono da conta", async () => {
    const t = await cenario();
    const daConta = await t.vendedor();
    const doLead = await t.vendedor();
    await t.conta(daConta);
    await t.receber();
    const [e] = await t.fila(daConta);
    await svc.decide(t.de(daConta), e!.id, true);
    await getMigratorDb()
      .updateTable("leads")
      .set({ owner_user_id: doLead.id })
      .where("organization_id", "=", t.org.id)
      .execute();
    await t.receber({}, { kind: "prazo", revision: "2", deadline: "2030-03-10T14:00:00-03:00" });
    expect(await t.fila(daConta)).toEqual([]);
    expect((await t.fila(doLead))[0]).toMatchObject({ kind: "prazo", mine: true });
  });

  it("convite confirmado cria um lead e uma tarefa; dois cliques não repetem", async () => {
    const t = await cenario();
    const v = await t.vendedor();
    await t.conta(v);
    await t.receber();
    const [e] = await t.fila(v);
    expect(await t.contar("leads")).toBe(0);
    await Promise.allSettled([svc.decide(t.de(v), e!.id, true), svc.decide(t.de(v), e!.id, true)]);
    expect(await t.contar("leads")).toBe(1);
    expect(await t.contar("tasks")).toBe(1);
  });

  it("a licitação que já tem lead à mão não ganha um segundo pelo e-mail do portal", async () => {
    const t = await cenario();
    const v = await t.vendedor();
    await t.conta(v);
    await leads.create(
      t.de(v),
      {
        origin: "manual",
        channelHandle: "telefone",
        ownerUserId: v.id,
        bid: { orgao: "Secretaria", cnpj: CNPJ, processo: "12/2030", numero: "90001", ano: 2030 },
      },
      v.email,
    );
    await t.receber();
    const [e] = await t.fila(v);
    expect(e!.leadId).toBeTruthy();
    await svc.decide(t.de(v), e!.id, true);
    expect(await t.contar("leads")).toBe(1);
    expect(await t.contar("bids")).toBe(1);
  });

  it("sem o número do edital, o parecido vai à triagem e não cria o segundo lead", async () => {
    const t = await cenario();
    const v = await t.vendedor();
    await t.conta(v);
    await leads.create(
      t.de(v),
      {
        origin: "manual",
        channelHandle: "telefone",
        ownerUserId: v.id,
        bid: { orgao: "Secretaria", cnpj: CNPJ, processo: "12/2030", numero: "90001", ano: 2030 },
      },
      v.email,
    );
    await t.receber({}, { number: undefined });
    const [e] = await t.fila(t.admin);
    expect(e).toMatchObject({ triage: "parecida", ownerName: null });
    expect(await t.fila(v)).toEqual([]);
    await svc.assign(t.de(t.admin), e!.id, v.id);
    await expect(svc.decide(t.de(v), e!.id, true)).rejects.toMatchObject({
      response: { code: "BID_SIMILAR" },
    });
    expect(await t.contar("leads")).toBe(1);
  });

  it("duas contas com o mesmo CNPJ vão à triagem; o gestor atribui uma vez", async () => {
    const t = await cenario();
    const v = await t.vendedor();
    await t.conta(v);
    await t.conta(t.admin);
    await t.receber();
    const [e] = await t.fila(t.admin);
    expect(e).toMatchObject({ triage: "contas" });
    expect(await t.fila(v)).toEqual([]);
    await expect(svc.assign(t.de(v), e!.id, v.id)).rejects.toThrow("triagem");
    await svc.assign(t.de(t.admin), e!.id, v.id);
    expect((await t.fila(v))[0]).toMatchObject({ mine: true, triage: null });
    await expect(svc.assign(t.de(t.admin), e!.id, v.id)).rejects.toThrow("mudou");
  });

  it("versão nova substitui a pendente; antiga não volta; mesma versão diferente é isolada", async () => {
    const t = await cenario();
    await t.conta(t.admin);
    await t.receber({}, { revision: "2" });
    expect(await t.receber({}, { revision: "1" })).toMatchObject({ obsolete: true });
    expect(await t.receber({}, { revision: "2", title: "Outro conteúdo" })).toMatchObject({
      isolated: "versao-divergente",
    });
    await t.receber({}, { revision: "3" });
    const fila = await t.fila(t.admin);
    expect(fila).toHaveLength(1);
    expect(fila[0]).toMatchObject({ revision: 3 });
  });

  it("queda no meio não deixa metade; a reentrega completa uma vez", async () => {
    const t = await cenario();
    await t.conta(t.admin);
    await sql`create function l10_queda() returns trigger language plpgsql as $$ begin raise exception 'queda'; end $$`.execute(
      getMigratorDb(),
    );
    // O aviso é o último passo: cair nele é cair depois do certame e do evento.
    await sql`create trigger l10_queda before insert on notifications for each row
      when (new.source_table = 'supplier_events') execute function l10_queda()`.execute(
      getMigratorDb(),
    );
    try {
      await expect(t.receber()).rejects.toThrow("queda");
      for (const tabela of ["supplier_events", "bids", "bid_origins"])
        expect(await t.contar(tabela)).toBe(0);
    } finally {
      await sql`drop trigger l10_queda on notifications`.execute(getMigratorDb());
      await sql`drop function l10_queda()`.execute(getMigratorDb());
    }
    await t.receber();
    expect(await t.contar("supplier_events")).toBe(1);
    expect(await t.contar("notifications", sql`source_table = 'supplier_events'`)).toBe(1);
  });

  it("outra organização não vê nem decide; caixa não aceita endereço de pessoa; comum não configura", async () => {
    const a = await cenario();
    const b = await cenario();
    await a.conta(a.admin);
    await a.receber();
    const [e] = await a.fila(a.admin);
    expect(await b.fila(b.admin)).toEqual([]);
    await expect(svc.decide(b.de(b.admin), e!.id, false)).rejects.toThrow("Not Found");
    await expect(
      svc.save(a.de(a.admin), {
        address: a.admin.email,
        domains: ["portal.test"],
        enabled: true,
      } as InboxDto),
    ).rejects.toThrow("exclusivo");
    const v = await a.vendedor();
    await expect(svc.inbox(a.de(v))).rejects.toThrow("Forbidden");
    await expect(svc.newKey(a.de(v))).rejects.toThrow("Forbidden");
    // O leitor direto do banco, na organização B, não alcança nada de A.
    const vazado = await withTenant(db, b.de(b.admin), (trx) =>
      trx.selectFrom("supplier_events").select("id").execute(),
    );
    expect(vazado).toEqual([]);
  });
});
