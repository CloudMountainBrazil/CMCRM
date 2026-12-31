import { createHash, randomUUID } from "node:crypto";
import { sql } from "kysely";
import { afterAll, describe, expect, it } from "vitest";
import { scrubSubjectFreeText, withTenant } from "db";
import { LeadsService } from "../../src/modules/leads/leads.service.js";
import { OpportunitiesService } from "../../src/modules/opportunities/opportunities.service.js";
import type { Aviso } from "../../src/modules/radar/fonte.js";
import type { Perfil } from "../../src/modules/radar/qualification.js";
import { RadarService } from "../../src/modules/radar/radar.service.js";
import { parecidosComLead } from "../../src/modules/radar/semelhantes.js";
import type { InboxDto } from "../../src/modules/radar/supplier-inlet.js";
import { SupplierService } from "../../src/modules/radar/supplier.service.js";
import {
  closeTestDbConnections,
  createSyntheticOrg,
  createSyntheticUser,
  deleteSyntheticOrg,
  getAppDb,
  getMigratorDb,
} from "../helpers/test-db.js";

/** L13: número diferente não cria o segundo lead calado. Dados inventados. */
const db = getAppDb();
const orgs: string[] = [];
afterAll(async () => {
  for (const id of orgs) await deleteSyntheticOrg(id);
  await closeTestDbConnections();
});
const leads = new LeadsService(
  db,
  new OpportunitiesService(db, {} as never, {} as never),
  {} as never,
);
const radar = new RadarService(db, leads);
const fornecedores = new SupplierService(db, leads);

const CNPJ = "05816630000152";
const OBJETO = "Pavimentação de ruas no bairro das Flores";
const PRAZO = "2030-03-01T14:00:00-03:00";
const licitacao = (extra: Record<string, unknown> = {}) => ({
  orgao: "Secretaria de Obras",
  cnpj: CNPJ,
  numero: "9",
  ano: 2030,
  objeto: OBJETO,
  valor: 700000,
  prazo: "2030-03-01",
  ...extra,
});

async function cenario() {
  const org = await createSyntheticOrg("l13");
  orgs.push(org.id);
  const email = `dona-${randomUUID()}@l13.test`;
  const dona = await createSyntheticUser(org, email, "org_admin");
  const ctx = { organizationId: org.id, actorUserId: dona.id };
  const digitar = (bid: Record<string, unknown>, distinctFrom?: string[]) =>
    leads.create(
      ctx,
      { origin: "manual", channelHandle: randomUUID(), bid: bid as never, distinctFrom },
      email,
    );
  const profile: Perfil = {
    terms: ["pavimentação"],
    exclude: [],
    ufs: ["PB"],
    modalities: [6],
    minHours: 24,
    automatic: true,
    ownerId: dona.id,
  };
  const publicar = async () => {
    await radar.save(ctx, profile, true, 0);
    const aviso: Aviso = {
      referencia: "11111111000111-1-000001/2030",
      orgao: "Secretaria de Obras",
      cnpj: CNPJ,
      processo: "OBR-2030/00001",
      numero: "555",
      ano: 2030,
      objeto: OBJETO,
      uf: "PB",
      modalidade: 6,
      situacao: "divulgada",
      atualizadoEm: "2029-12-29T12:00:00.000Z",
      encerramento: PRAZO,
      abertura: null,
      sessao: null,
      fuso: "-03:00",
      orcamento: { situacao: "informado", valor: 700000 },
      itens: [
        {
          numero: 1,
          descricao: "pavimentação",
          orcamento: { situacao: "informado", valor: 700000 },
        },
      ],
      arquivos: [],
      link: "https://exemplo.invalid/1",
    };
    return withTenant(db, ctx, (t) =>
      radar.ingest(
        t,
        org.id,
        "pncp",
        { profile: { ...profile, modalities: [0, 6] }, revision: 1 },
        aviso,
      ),
    );
  };
  const contar = async (tabela: string) =>
    Number(
      (
        await sql<{ n: string }>`select count(*) as n from ${sql.table(tabela)}
          where organization_id = ${org.id}`.execute(getMigratorDb())
      ).rows[0]!.n,
    );
  return { org, ctx, email, dona, digitar, publicar, contar };
}

const recusa = async (p: Promise<unknown>) => {
  const e = (await p.then(
    () => null,
    (x: unknown) => x,
  )) as { getResponse(): { code: string; candidates: { bidId: string }[] } } | null;
  expect(e).not.toBeNull();
  return e!.getResponse();
};

describe("lead digitado", () => {
  it("número diferente, mesmo órgão, objeto, valor e data: avisa antes de gravar", async () => {
    const t = await cenario();
    await t.digitar(licitacao());
    const r = await recusa(t.digitar(licitacao({ numero: "043/2030" })));
    expect(r.code).toBe("BID_SIMILAR");
    expect(await t.contar("leads")).toBe(1);
    // A pessoa decide: são outras, grava; nada foi juntado.
    await t.digitar(
      licitacao({ numero: "043/2030" }),
      r.candidates.map((c) => c.bidId),
    );
    expect(await t.contar("leads")).toBe(2);
  });

  it("claramente distinta passa sem pergunta", async () => {
    const t = await cenario();
    await t.digitar(licitacao());
    await t.digitar(
      licitacao({ numero: "10", objeto: "Aquisição de veículos para a frota", valor: 90000 }),
    );
    await t.digitar(licitacao({ numero: "11", orgao: "Fundo de Saúde", cnpj: "22222222000122" }));
    expect(await t.contar("leads")).toBe(3);
  });

  it("publicada no Radar antes: quem digita é avisado", async () => {
    const t = await cenario();
    expect((await t.publicar())?.lead).toBe("criado");
    expect((await recusa(t.digitar(licitacao()))).code).toBe("BID_SIMILAR");
    expect(await t.contar("leads")).toBe(1);
  });

  it("digitada antes: a publicação fica retida para uma pessoa", async () => {
    const t = await cenario();
    await t.digitar(licitacao());
    expect((await t.publicar())?.lead).toBe("retido-por-duvida");
    expect(await t.contar("leads")).toBe(1);
  });
});

describe("o que foi informado não vira cópia solta", () => {
  it("o esquecimento troca o nome também em bids.informed, e a trilha não guarda o texto", async () => {
    const t = await cenario();
    await t.digitar(licitacao({ objeto: `${OBJETO}, falar com Rosalva Quintanilha` }));
    await withTenant(db, t.ctx, (trx) =>
      scrubSubjectFreeText(trx, t.org.id, { names: ["Rosalva Quintanilha"] }),
    );
    const r = await sql<{ t: string }>`select informed::text as t from bids
      where organization_id = ${t.org.id}`.execute(getMigratorDb());
    expect(r.rows[0]!.t).not.toContain("Rosalva");
    const trilha = await sql<{ t: string }>`select changes::text as t from audit_log
      where organization_id = ${t.org.id} and entity_table = 'bids'`.execute(getMigratorDb());
    expect(trilha.rows.some((x) => x.t.includes("Rosalva"))).toBe(false);
  });
});

describe("arquivo e e-mail de fornecedor", () => {
  it("rascunho por arquivo parecido com um lead é apontado antes de virar oportunidade", async () => {
    const t = await cenario();
    await t.digitar(licitacao());
    const olhar = (objeto: string, saoOutras: string[] = []) =>
      withTenant(db, t.ctx, (trx) =>
        parecidosComLead(
          trx,
          t.org.id,
          {
            orgao: "Secretaria de Obras",
            cnpj: CNPJ,
            ano: 2030,
            objeto,
            valor: 700000,
            prazo: "2030-03-01",
          },
          saoOutras,
        ),
      );
    const achados = await olhar(OBJETO);
    expect(achados).toHaveLength(1);
    expect(await olhar(OBJETO, [achados[0]!.bidId])).toHaveLength(0);
    expect(await olhar("Contratação de vigilância armada")).toHaveLength(0);
  });

  it("evento do portal com outro número vai à triagem e não cria o segundo lead", async () => {
    const t = await cenario();
    await t.publicar();
    const address = `portais-${t.org.id.slice(0, 8)}@exemplo.test`;
    await fornecedores.save(t.ctx, {
      address,
      domains: ["portal.test"],
      enabled: true,
    } as InboxDto);
    const fields = {
      cnpj: CNPJ,
      process: "99/2030",
      lot: "1",
      kind: "convite",
      revision: "1",
      title: OBJETO,
      deadline: PRAZO,
      number: "90001",
      agency: "Secretaria de Obras",
    };
    await fornecedores.receive(t.org.id, {
      recipient: address,
      domain: "portal.test",
      senderDomain: "portal.test",
      messageHash: createHash("sha256").update(JSON.stringify(fields)).digest("hex"),
      fields,
      attachments: [],
    } as never);
    const [evento] = (await fornecedores.list(t.ctx)).items;
    expect(evento).toMatchObject({ triage: "parecida", leadId: null });
    expect(await t.contar("leads")).toBe(1);
  });
});
