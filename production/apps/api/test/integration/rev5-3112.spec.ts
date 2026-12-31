import { createHash, randomBytes, randomUUID } from "node:crypto";
import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { sql } from "kysely";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  cifrarMensagensAntigas,
  cifrarTexto,
  conferirChaveDeMensagens,
  contarEmClaro,
  criarTrabalhoDeTexto,
  decifrarTexto,
  linhaExportavel,
  repetirTrabalhoDeTexto,
  rodarTrabalhoDeTexto,
  scrubAndCheck,
  TEXTO_ILEGIVEL,
  withTenant,
} from "db";
import { LeadsService } from "../../src/modules/leads/leads.service.js";
import { OpportunitiesService } from "../../src/modules/opportunities/opportunities.service.js";
import { AtendimentoTitularService } from "../../src/modules/privacy/atendimento-titular.service.js";
import { PrivacyService } from "../../src/modules/privacy/privacy.service.js";
import { textoLimpo, type InboxDto } from "../../src/modules/radar/supplier-inlet.js";
import { SupplierService } from "../../src/modules/radar/supplier.service.js";
import { contemPalavras, MAXIMO_DE_PALAVRAS } from "../../src/modules/shared/contem-palavras.js";
import { TeamInboxService } from "../../src/modules/team-inbox/team-inbox.service.js";
import { runRetentionSweep } from "../../../../infra/temporal/src/privacy/retention-sweep.js";
import {
  closeTestDbConnections,
  createSyntheticCompany,
  createSyntheticOpportunity,
  createSyntheticOrg,
  createSyntheticPerson,
  createSyntheticPipelineStage,
  createSyntheticUser,
  deleteSyntheticOrg,
  getAppDb,
  getMigratorDb,
  tenantOf,
  type SyntheticOrg,
  type SyntheticUser,
} from "../helpers/test-db.js";

/** CMCRM-FECHAREV5: revisão 5. Dado fictício. */
const migrator = getMigratorDb();
const db = getAppDb();
const opps = new OpportunitiesService(db, {} as never, {} as never);
const leads = new LeadsService(db, opps, {} as never);
const fornecedores = new SupplierService(db, leads);
const atendimento = new AtendimentoTitularService(db);
const CNPJ = "05816630000152";
const orgs: SyntheticOrg[] = [];
let org: SyntheticOrg;
let admin: SyntheticUser;
let vendedor: SyntheticUser;
let colega: SyntheticUser;
let perfil: string;
let empresa: string;
let etapa: Awaited<ReturnType<typeof createSyntheticPipelineStage>>;

const um = async <T>(q: { execute(d: typeof migrator): Promise<{ rows: T[] }> }) =>
  (await q.execute(migrator)).rows[0]!;
const rodar = (q: { execute(d: typeof migrator): Promise<unknown> }) => q.execute(migrator);
const de = (u: SyntheticUser) => tenantOf(org, u);
const endereco = (o: SyntheticOrg) => `portais-${o.id.slice(0, 8)}@exemplo.test`;

async function novaOrg(nome: string) {
  const o = await createSyntheticOrg(nome);
  orgs.push(o);
  const a = await createSyntheticUser(o, `a-${randomUUID()}@exemplo.invalid`, "org_admin");
  await fornecedores.save(tenantOf(o, a), {
    address: endereco(o),
    domains: ["portal.test"],
    enabled: true,
  } as InboxDto);
  return { o, a };
}

beforeAll(async () => {
  ({ o: org, a: admin } = await novaOrg("rev5"));
  ({ id: perfil } = await um(
    sql<{ id: string }>`insert into permission_profiles
        (organization_id, slug, name, capabilities, is_system, data_scope)
      values (${org.id}, 'executivo-comercial', 'Executivo', '["business.write"]', false, 'own')
      returning id`,
  ));
  const executivo = async () => {
    const u = await createSyntheticUser(org, `v-${randomUUID()}@exemplo.invalid`, "member");
    await rodar(sql`update users set permission_profile_id = ${perfil} where id = ${u.id}`);
    return u;
  };
  vendedor = await executivo();
  colega = await executivo();
  empresa = await createSyntheticCompany(org, "Órgão Inventado da Caixa");
  await rodar(sql`update companies set tax_id = ${CNPJ}, owner_user_id = ${vendedor.id}
      where id = ${empresa}`);
  etapa = await createSyntheticPipelineStage(org);
}, 60_000);
afterAll(async () => {
  for (const o of orgs) await deleteSyntheticOrg(o.id);
  await closeTestDbConnections();
});

function receber(
  processo: string,
  extra: Record<string, unknown> = {},
  body?: string,
  o: SyntheticOrg = org,
) {
  const fields = {
    cnpj: CNPJ,
    process: processo,
    lot: "1",
    kind: "convite",
    revision: "1",
    title: `Compra inventada ${processo}`,
    deadline: "2030-03-01T14:00:00-03:00",
    ...extra,
  };
  return fornecedores.receive(o.id, {
    recipient: endereco(o),
    domain: "portal.test",
    senderDomain: "portal.test",
    messageHash: createHash("sha256").update(JSON.stringify(fields)).digest("hex"),
    fields,
    attachments: [],
    body,
  });
}

const doProcesso = async (processo: string, kind: string, revision = 1) =>
  (await fornecedores.list(de(vendedor))).items.find(
    (e) => e.process === processo && e.kind === kind && e.revision === revision,
  );

const oportunidade = async (dono: SyntheticUser = vendedor) => {
  const id = await createSyntheticOpportunity(org, empresa, etapa, `Negócio ${randomUUID()}`);
  await rodar(sql`update opportunities set owner_user_id = ${dono.id} where id = ${id}`);
  return id;
};

const envelhecer = async (processo: string) => {
  await rodar(sql`update supplier_events set created_at = now() - interval '40 days',
      decided_at = case when decided_at is null then null else now() - interval '40 days' end
    where proposal->>'process' = ${processo}`);
};
const reter = async (tipo = "supplier_events", o: SyntheticOrg = org) => {
  await rodar(sql`insert into data_retention_policies (organization_id, data_type, retention_days, enabled)
    values (${o.id}, ${tipo}, 30, true) on conflict do nothing`);
  const r = await runRetentionSweep({ db, storageRoot: tmpdir(), organizationId: o.id });
  expect(r.errors).toEqual([]);
};

/** Leads e oportunidades distintas em que a licitação deste processo foi parar. */
const destinosDe = async (processo: string) => {
  const { rows } = await sql<{ id: string }>`
    with b as (select id from bids where process = ${processo} and organization_id = ${org.id})
    select lead_id::text as id from bid_leads where bid_id in (select id from b)
    union
    select opportunity_id::text from supplier_events
     where bid_id in (select id from b) and lead_id is null and opportunity_id is not null`.execute(
    migrator,
  );
  return rows.map((r) => r.id);
};

const permutar = <T>(itens: T[]): T[][] =>
  itens.length < 2
    ? [itens]
    : itens.flatMap((x, i) =>
        permutar([...itens.slice(0, i), ...itens.slice(i + 1)]).map((r) => [x, ...r]),
      );

describe("M2: em qualquer ordem, um só lead ou oportunidade", () => {
  const PASSOS = ["convite", "documentos", "status", "retencao", "convite2"] as const;

  async function sequencia(
    processo: string,
    ordem: readonly (typeof PASSOS)[number][],
    modo: "lead" | "direto" | "direto-encerrada",
  ) {
    const aprovar = async (kind: string, revision: number, direto: boolean) => {
      const e = await doProcesso(processo, kind, revision);
      if (!e) return; // superado por revisão mais nova: não está mais na fila
      const alvo = direto && !e.leadId && !e.opportunityId ? await oportunidade() : undefined;
      await fornecedores.decide(de(vendedor), e.id, true, alvo);
      if (alvo && modo === "direto-encerrada")
        await rodar(sql`update opportunities set status = 'perdida' where id = ${alvo}`);
    };
    for (const passo of ordem) {
      if (passo === "retencao") {
        await envelhecer(processo);
        await reter();
        await reter("radar_entries");
      } else if (passo === "convite" || passo === "convite2") {
        const revision = passo === "convite" ? 1 : 2;
        await receber(processo, { revision: String(revision) }, `Corpo ${passo}`);
        await aprovar("convite", revision, false);
      } else {
        await receber(processo, { kind: passo }, `Corpo ${passo}`);
        await aprovar(passo, 1, modo !== "lead");
      }
    }
  }

  for (const modo of ["lead", "direto", "direto-encerrada"] as const) {
    it(`${modo}: as 120 ordens geradas`, async () => {
      const erradas: string[] = [];
      for (const [i, ordem] of permutar([...PASSOS]).entries()) {
        const processo = `${modo.length}${i}/2030`;
        await sequencia(processo, ordem, modo);
        const onde = await destinosDe(processo);
        if (onde.length !== 1) erradas.push(`${ordem.join(">")}: ${onde.length}`);
      }
      expect(erradas).toEqual([]);
    }, 400_000);
  }

  it("registrada numa oportunidade, lead à mão da mesma compra é recusado, antes e depois da retenção", async () => {
    await receber("900/2030", { kind: "documentos" });
    const e = (await doProcesso("900/2030", "documentos"))!;
    await fornecedores.decide(de(vendedor), e.id, true, await oportunidade());
    const aMao = () =>
      leads.create(
        de(vendedor),
        {
          origin: "manual",
          channelHandle: "telefone",
          ownerUserId: vendedor.id,
          bid: {
            orgao: "Órgão Inventado da Caixa",
            cnpj: CNPJ,
            processo: "900/2030",
            ano: 2030,
          },
        },
        vendedor.email,
      );
    await expect(aMao()).rejects.toThrow(/já está registrada numa oportunidade|mesma licitação/);
    await envelhecer("900/2030");
    await reter();
    await expect(aMao()).rejects.toThrow(/já está registrada numa oportunidade|mesma licitação/);
    expect(await destinosDe("900/2030")).toHaveLength(1);
  });

  it("duas pessoas ao mesmo tempo: convite e lead à mão não criam dois", async () => {
    await receber("901/2030");
    const e = (await doProcesso("901/2030", "convite"))!;
    await Promise.allSettled([
      fornecedores.decide(de(vendedor), e.id, true),
      leads.create(
        de(vendedor),
        {
          origin: "manual",
          channelHandle: "telefone",
          ownerUserId: vendedor.id,
          bid: {
            orgao: "Órgão Inventado da Caixa",
            cnpj: CNPJ,
            processo: "901/2030",
            ano: 2030,
          },
        },
        vendedor.email,
      ),
    ]);
    expect(await destinosDe("901/2030")).toHaveLength(1);
  });
});

describe("M3: o texto da mensagem de fornecedor", () => {
  const gravado = (processo: string) =>
    um(
      sql<{ id: string; body: string | null; chave: string | null }>`select id,
          proposal->>'body' as body, proposal->>'bodyKey' as chave
        from supplier_events where proposal->>'process' = ${processo}`,
    );

  it("entra cifrado, sai legível na fila e na exportação, e a retenção tira o texto do que fica", async () => {
    await receber("910/2030", {}, "Segredo inventado do convite");
    const no = await gravado("910/2030");
    expect(no.body).not.toContain("Segredo");
    expect(no.chave).toBeTruthy();
    expect(decifrarTexto(org.id, "supplier_events.body", no.id, no.body, no.chave)).toBe(
      "Segredo inventado do convite",
    );
    const e = (await doProcesso("910/2030", "convite"))!;
    expect(e.body).toBe("Segredo inventado do convite");
    const linha = await um(
      sql<Record<string, unknown>>`select * from supplier_events where id = ${no.id}`,
    );
    expect(JSON.stringify(linhaExportavel("supplier_events", linha))).toContain(
      "Segredo inventado",
    );
    await fornecedores.decide(de(vendedor), e.id, true);
    await envelhecer("910/2030");
    await reter();
    expect(await gravado("910/2030")).toMatchObject({ body: null, chave: null });
  });

  it("texto antigo em claro é contado e cifrado uma vez", async () => {
    await receber("911/2030", {}, "x");
    await rodar(sql`update supplier_events set proposal = (proposal - 'bodyKey')
        || '{"body":"antigo em claro"}'::jsonb where proposal->>'process' = '911/2030'`);
    expect((await contarEmClaro(db, org.id))["supplier_events.body"]).toBe(1);
    await cifrarMensagensAntigas(db, org.id);
    expect((await contarEmClaro(db, org.id))["supplier_events.body"]).toBe(0);
    expect(await cifrarMensagensAntigas(db, org.id)).toBe(0);
    expect((await doProcesso("911/2030", "convite"))!.body).toBe("antigo em claro");
  });

  it("o esquecimento acha o nome dentro do texto cifrado e grava cifrado", async () => {
    await receber("912/2030", {}, "Falar com Berenice Inventada amanhã");
    const r = await withTenant(db, de(admin), (trx) =>
      scrubAndCheck(trx, org.id, { names: ["Berenice Inventada"], emails: [], phones: [] }),
    );
    expect(r.ilegiveis).toEqual([]);
    expect(r.restam).toEqual([]);
    const no = await gravado("912/2030");
    expect(no.chave).toBeTruthy();
    expect(no.body).not.toContain("Falar");
    expect((await doProcesso("912/2030", "convite"))!.body).not.toContain("Berenice");
  });
});

describe("M4: registro ilegível", () => {
  const estragar = (id: string) =>
    rodar(
      sql`update team_letters set envelope = ${randomBytes(60).toString("base64")} where id = ${id}`,
    );
  const carta = async (de_: SyntheticUser, para: SyntheticUser, texto: string) => {
    const caixa = new TeamInboxService(db);
    await caixa.send(de(de_), { peer: para.id, requestId: randomUUID(), text: texto } as never);
    return (
      await um(
        sql<{ id: string }>`select id from team_letters where organization_id = ${org.id}
          order by seq desc limit 1`,
      )
    ).id;
  };

  let estragada: string;

  it("fica marcado na conversa e no arquivo, não derruba os outros e o pedido segue aberto", async () => {
    const ruim = await carta(vendedor, colega, "primeira inventada");
    await carta(vendedor, colega, "segunda inventada");
    await estragar(ruim);
    estragada = ruim;
    const caixa = new TeamInboxService(db);
    const lidas = await caixa.find(de(vendedor), { peer: colega.id } as never);
    expect(lidas.rows.map((l) => l.text).sort()).toEqual(
      [TEXTO_ILEGIVEL, "segunda inventada"].sort(),
    );

    const privacidade = new PrivacyService(db, {} as never);
    const pedido = await privacidade.createDataSubjectRequest(de(admin), {
      kind: "acesso",
      subjectType: "usuario",
      subjectId: vendedor.id,
    });
    const arquivo = await atendimento.preparar(de(admin), pedido.id);
    expect(arquivo.conteudo).toContain("segunda inventada");
    expect(arquivo.conteudo).toContain("registro ilegível");
    expect(arquivo.avisos.join(" ")).toContain("1 mensagem(ns) suas não puderam ser abertas");
    const entregue = await atendimento.entregar(de(admin), pedido.id, {
      forma: "email",
      resposta: "Arquivo entregue ao titular.",
    } as never);
    expect(entregue.status).toBe("pendente");

    // A instalação não fica bloqueada por uma linha estragada.
    await expect(conferirChaveDeMensagens(db, org.id)).resolves.toBeGreaterThan(0);

    const ilegiveis: Record<string, number> = {};
    const linha = await um(
      sql<Record<string, unknown>>`select * from team_letters where id = ${ruim}`,
    );
    const saida = linhaExportavel("team_letters", linha, ilegiveis);
    expect(saida.envelope).toBe(linha.envelope);
    expect(saida.cifra_chave).toBe(linha.cifra_chave);
    expect(ilegiveis).toEqual({ team_letters: 1 });
  });

  it("o esquecimento troca o que abre e não conclui enquanto houver o que não abre", async () => {
    await receber("920/2030", {}, "Ligar para Gervásio Inventado");
    const ids = { names: ["Gervásio Inventado"], emails: [], phones: [] };
    const r = await withTenant(db, de(admin), (trx) => scrubAndCheck(trx, org.id, ids));
    expect(r.ilegiveis).toEqual([{ lugar: "Mensagens da equipe", vezes: 1 }]);
    expect((await doProcesso("920/2030", "convite"))!.body).not.toContain("Gervásio");

    const jobId = await withTenant(db, de(admin), (trx) =>
      criarTrabalhoDeTexto(trx, org.id, {
        kind: "pessoa",
        subjectId: randomUUID(),
        actorUserId: admin.id,
        ids,
      }),
    );
    const parado = await rodarTrabalhoDeTexto(db, org.id, jobId);
    expect(parado!.status).toBe("incompleto");
    expect(parado!.ilegiveis).toEqual([{ lugar: "Mensagens da equipe", vezes: 1 }]);

    // A chave volta (aqui: a linha estragada passa a ser legível) e a troca conclui.
    const volta = cifrarTexto(org.id, "team_letters.envelope", estragada, "texto recuperado");
    await rodar(sql`update team_letters set envelope = ${volta.valor}, cifra_chave = ${volta.chave}
        where id = ${estragada}`);
    await withTenant(db, de(admin), (trx) => repetirTrabalhoDeTexto(trx, jobId));
    expect((await rodarTrabalhoDeTexto(db, org.id, jobId))!.status).toBe("concluido");
  });

  it("pelo pedido do titular: a trilha sai no pedido e 'Continuar a troca' conclui pela API", async () => {
    const ruim = await carta(colega, vendedor, "terceira inventada");
    await estragar(ruim);
    const pessoa = await createSyntheticPerson(org, "Doralice Inventada", ["dora@exemplo.invalid"]);
    await receber("921/2030", {}, "Ligar para Doralice Inventada amanhã");
    const ocultadas: string[][] = [];
    const temporal = {
      purgeSubjectAudit: async (_o: string, ids: string[]) => {
        ocultadas.push(ids);
        return { auditEntriesDeleted: 0 };
      },
      recordErasure: async () => undefined,
    };
    const privacidade = new PrivacyService(db, temporal as never);
    const pedido = await privacidade.createDataSubjectRequest(de(admin), {
      kind: "esquecimento",
      subjectType: "pessoa",
      subjectId: pessoa,
    });
    const feito = await privacidade.executeForgetRequest(de(admin), pedido.id);
    expect(feito.status).toBe("pendente");
    expect(JSON.stringify(feito.result)).toContain("ilegível");
    expect((await doProcesso("921/2030", "convite"))!.body).not.toContain("Doralice");
    expect(ocultadas).toEqual([[pessoa]]);

    // O trabalho já aparece parado, com o que não abriu, sem esperar ninguém.
    const [troca] = await privacidade.listarTrocas(de(admin));
    expect(troca).toMatchObject({ status: "incompleto", parado: true });
    expect(troca!.ilegiveis).toEqual([{ lugar: "Mensagens da equipe", vezes: 1 }]);

    // Continuar com o registro ainda estragado não conclui; dois cliques juntos não quebram.
    expect((await privacidade.continuarTroca(de(admin), troca!.id))!.status).toBe("incompleto");

    const volta = cifrarTexto(
      org.id,
      "team_letters.envelope",
      ruim,
      "Falar com Doralice Inventada",
    );
    await rodar(sql`update team_letters set envelope = ${volta.valor}, cifra_chave = ${volta.chave}
        where id = ${ruim}`);
    await Promise.all([
      privacidade.continuarTroca(de(admin), troca!.id),
      privacidade.continuarTroca(de(admin), troca!.id).catch(() => null),
    ]);
    const fim = await um(sql<{ status: string; result: unknown }>`
        select status, result from data_subject_requests where id = ${pedido.id}`);
    expect(fim.status).toBe("concluido");
    const linha = await um(sql<{ envelope: string; cifra_chave: string }>`
        select envelope, cifra_chave from team_letters where id = ${ruim}`);
    expect(
      decifrarTexto(org.id, "team_letters.envelope", ruim, linha.envelope, linha.cifra_chave),
    ).not.toContain("Doralice");
    // Revisão 6: cada volta da troca oculta a trilha de novo, só com o id do titular.
    expect(ocultadas.length).toBeGreaterThan(1);
    for (const ids of ocultadas) expect(ids).toEqual([pessoa]);
    await rodar(sql`delete from team_letters where id = ${ruim}`);
  });
});

describe("M1: casar por palavra ou e-mail inteiro", () => {
  const tarefa = (titulo: string) =>
    rodar(sql`insert into tasks (organization_id, title) values (${org.id}, ${titulo})`);
  const arquivoDe = async (pessoa: string) => {
    const pedido = await new PrivacyService(db, {} as never).createDataSubjectRequest(de(admin), {
      kind: "acesso",
      subjectType: "pessoa",
      subjectId: pessoa,
    });
    return atendimento.preparar(de(admin), pedido.id);
  };

  it("'Lia Prates' não leva o que é de 'Amalia Prates' nem de outro e-mail", async () => {
    const lia = await createSyntheticPerson(org, "Lia Prates", ["lia@exemplo.invalid"]);
    for (const t of [
      "Ligar para Lia Prates",
      "Escrever a lia@exemplo.invalid.",
      "Ligar para Amalia Prates",
      "Lia Pratesi confirmou",
      "Escrever a amalia@exemplo.invalid",
      "Escrever a lia@exemplo.invalid.br",
    ])
      await tarefa(t);
    const { conteudo } = await arquivoDe(lia);
    expect(conteudo).toContain("Ligar para Lia Prates");
    expect(conteudo).toContain("Escrever a lia@exemplo.invalid.");
    for (const alheio of ["Amalia Prates", "Pratesi", "amalia@", "invalid.br"])
      expect(conteudo).not.toContain(alheio);
  });

  for (const [onde, criar] of [
    [
      "lead",
      () =>
        rodar(sql`insert into leads (organization_id, origin, channel_handle, contact_name)
        values (${org.id}, 'manual', 'outro@exemplo.invalid', 'Nair lead Quintela')`),
    ],
    [
      "lead",
      () =>
        rodar(sql`insert into leads (organization_id, origin, channel_handle, contact_name)
        values (${org.id}, 'manual', 'outra@exemplo.invalid', 'Olga Homonima')`),
    ],
    ["usuario", () => rodar(sql`update users set name = 'Olga Homonima' where id = ${colega.id}`)],
  ] as const) {
    it(`homônimo em ${onde}: o nome sozinho não basta`, async () => {
      const nome = "Olga Homonima";
      const pessoa = await createSyntheticPerson(org, nome, [`${randomUUID()}@exemplo.invalid`]);
      await rodar(sql`update people set anonymized_at = now() where organization_id = ${org.id}
          and name = ${nome} and id <> ${pessoa}`);
      await rodar(sql`update leads set anonymized_at = now() where organization_id = ${org.id}
          and contact_name = ${nome}`);
      await rodar(
        sql`update users set name = 'Outro Nome' where organization_id = ${org.id} and name = ${nome}`,
      );
      await criar();
      await tarefa(`Visitar ${nome}`);
      const r = await arquivoDe(pessoa);
      if (onde === "usuario" || r.avisos.join(" ").includes("mesmo nome")) {
        expect(r.conteudo).not.toContain(`Visitar ${nome}`);
        expect(r.avisos.join(" ")).toContain("mesmo nome");
      } else expect(r.conteudo).toContain(`Visitar ${nome}`);
    });
  }
});

describe("baixos", () => {
  it("B1: emoji partido no corte não faz o servidor reenviar para sempre", async () => {
    const bruto = "a".repeat(19_999) + "😀 fim";
    const limpo = textoLimpo(bruto)!;
    expect(limpo.endsWith("\uFFFD")).toBe(true);
    await expect(receber("930/2030", {}, limpo)).resolves.toMatchObject({ received: true });
    await expect(receber("931/2030", {}, textoLimpo("solto \uD83D aqui"))).resolves.toMatchObject({
      received: true,
    });
  });

  it("B2: a busca tem teto de palavras", () => {
    const q = Array.from({ length: 500 }, (_, i) => `p${i}`).join(" ");
    const c = contemPalavras(q, sql`name`).compile(migrator);
    expect(c.parameters).toHaveLength(MAXIMO_DE_PALAVRAS);
  });

  it("B3: empresa de outra carteira não vai junto no lead", async () => {
    // Dono da conta sem permissão de venda: o evento vai à triagem, e o gestor passa a outro.
    const semVenda = await createSyntheticUser(org, `s-${randomUUID()}@exemplo.invalid`, "member");
    const { id: leitor } = await um(
      sql<{ id: string }>`insert into permission_profiles
          (organization_id, slug, name, capabilities, is_system, data_scope)
        values (${org.id}, 'visualizador-rev5', 'Leitor', '[]', false, 'own') returning id`,
    );
    await rodar(sql`update users set permission_profile_id = ${leitor} where id = ${semVenda.id}`);
    await rodar(sql`update companies set owner_user_id = ${semVenda.id} where id = ${empresa}`);
    await receber("940/2030");
    const e = (await fornecedores.list(de(admin))).items.find((x) => x.process === "940/2030")!;
    await fornecedores.assign(de(admin), e.id, vendedor.id);
    const { leadId } = await fornecedores.decide(de(vendedor), e.id, true);
    const lead = await um(
      sql<{ c: string | null }>`select converted_company_id as c from leads where id = ${leadId}`,
    );
    expect(lead.c).toBeNull();
    await rodar(sql`update companies set owner_user_id = ${vendedor.id} where id = ${empresa}`);
  });
});

describe("não provados: isolamento no apagar e fila com duas instâncias", () => {
  it("a retenção de uma organização não apaga nada da outra, nem com DELETE direto", async () => {
    const { o: outra } = await novaOrg("rev5b");
    const semear = async (o: SyntheticOrg) => {
      const bid = await um(
        sql<{ id: string }>`insert into bids (organization_id, agency_name, year, process)
          values (${o.id}, 'Órgão', 2030, ${randomUUID()}) returning id`,
      );
      await rodar(sql`insert into radar_entries (organization_id, bid_id, control, notice,
          fingerprint, evidence, classification, profile_revision, checked_at)
        values (${o.id}, ${bid.id}, ${randomUUID()}, '{}', 'f', '{}', 'arquivo', 1,
          now() - interval '40 days')`);
      await rodar(sql`insert into radar_pending (organization_id, source, external_ref, raw, partial, created_at)
        values (${o.id}, 'pncp', ${randomUUID()}, '{}', '{}', now() - interval '40 days')`).catch(
        () => undefined,
      );
      await rodar(sql`insert into supplier_isolated (organization_id, message_hash, reason, domain, created_at)
        values (${o.id}, ${randomUUID()}, 'formato', 'x', now() - interval '40 days')`);
    };
    const contar = async (o: SyntheticOrg) =>
      um(
        sql<{ e: number; i: number }>`select
          (select count(*)::int from radar_entries where organization_id = ${o.id}) as e,
          (select count(*)::int from supplier_isolated where organization_id = ${o.id}) as i`,
      );
    await semear(org);
    await semear(outra);
    const antes = await contar(outra);
    await withTenant(db, { organizationId: org.id }, async (trx) => {
      for (const t of ["radar_entries", "supplier_isolated", "supplier_events"]) {
        const r =
          await sql`delete from ${sql.table(t)} where organization_id = ${outra.id}`.execute(trx);
        expect(Number(r.numAffectedRows ?? 0)).toBe(0);
      }
    });
    await reter("radar_entries");
    await reter("supplier_events");
    expect(await contar(outra)).toEqual(antes);
  });

  it("duas varreduras ao mesmo tempo esvaziam a fila sem erro", async () => {
    const raiz = await mkdtemp(path.join(tmpdir(), "rev5-fila-"));
    try {
      await mkdir(path.join(raiz, org.id), { recursive: true });
      for (let i = 0; i < 40; i++) {
        const chave = `fila/${i}.bin`;
        await mkdir(path.join(raiz, org.id, "fila"), { recursive: true });
        await writeFile(path.join(raiz, org.id, chave), "x");
        await rodar(sql`insert into retention_file_queue (organization_id, storage_key)
          values (${org.id}, ${chave})`);
      }
      const rodadas = await Promise.all(
        [1, 2].map(() => runRetentionSweep({ db, storageRoot: raiz, organizationId: org.id })),
      );
      expect(rodadas.flatMap((r) => r.errors)).toEqual([]);
      const resto = await um(
        sql<{
          n: number;
        }>`select count(*)::int as n from retention_file_queue where organization_id = ${org.id}`,
      );
      expect(resto.n).toBe(0);
    } finally {
      await rm(raiz, { recursive: true, force: true });
    }
  });
});

describe("células do mapa: prazo das conversas e arquivo do titular que é lead", () => {
  it("o prazo apaga a mensagem antiga de equipe e de oportunidade, e a nova fica", async () => {
    const { o, a } = await novaOrg("rev5-prazo");
    const par = await createSyntheticUser(o, `p-${randomUUID()}@exemplo.invalid`, "org_admin");
    const caixa = new TeamInboxService(db);
    for (const text of ["antiga inventada", "nova inventada"])
      await caixa.send(tenantOf(o, a), { peer: par.id, requestId: randomUUID(), text } as never);
    await rodar(sql`update team_letters set sent_at = now() - interval '90 days'
        where organization_id = ${o.id}
          and seq = (select min(seq) from team_letters where organization_id = ${o.id})`);
    const conta = await createSyntheticCompany(o, "Conta Inventada do Prazo");
    const funil = await createSyntheticPipelineStage(o);
    const negocio = await createSyntheticOpportunity(o, conta, funil, { ownerUserId: a.id });
    const { id: fio } = await um(sql<{ id: string }>`insert into opportunity_message_threads
        (organization_id, opportunity_id) values (${o.id}, ${negocio}) returning id`);
    for (const dias of [90, 0])
      await rodar(sql`insert into opportunity_messages (organization_id, thread_id, opportunity_id,
          sender_side, sender_display_name, body, created_at)
        values (${o.id}, ${fio}, ${negocio}, 'comercial', 'Autor Inventado', 'texto inventado',
          now() - make_interval(days => ${dias}))`);

    await reter("team_letters", o);
    await reter("opportunity_messages", o);
    for (const tabela of ["team_letters", "opportunity_messages"]) {
      const { n } = await um(sql<{ n: number }>`select count(*)::int as n
          from ${sql.table(tabela)} where organization_id = ${o.id}`);
      expect([tabela, n]).toEqual([tabela, 1]);
    }
  });

  it("o arquivo do lead traz o que o portal disse do certame dele, sem o de outro lead", async () => {
    await receber("940/2030", {}, "Corpo inventado do 940");
    const convite = await um(sql<{ id: string }>`select id from supplier_events
        where organization_id = ${org.id} and proposal->>'process' = '940/2030'`);
    const { dono } = await um(sql<{ dono: string }>`select c.owner_user_id as dono
        from companies c where c.id = ${empresa}`);
    await fornecedores.decide(de(dono === colega.id ? colega : vendedor), convite.id, "approve");
    const { lead_id } = await um(sql<{ lead_id: string }>`
        select lead_id from supplier_events where id = ${convite.id}`);
    const privacidade = new PrivacyService(db, {} as never);
    const pedido = await privacidade.createDataSubjectRequest(de(admin), {
      kind: "acesso",
      subjectType: "lead",
      subjectId: lead_id,
    });
    const arquivo = JSON.stringify(await atendimento.preparar(de(admin), pedido.id));
    expect(arquivo).toContain("Compra inventada 940/2030");
    expect(arquivo).not.toContain("921/2030");
  });
});
