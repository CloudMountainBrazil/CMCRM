import { createHash, randomBytes } from "node:crypto";
import { aplicarChaveCmpexDaLicenca } from "db";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { CmpexInboundService } from "../../src/modules/cmpex/cmpex-inbound.service.js";
import { CmpexOutboxDrainerService } from "../../src/modules/cmpex/cmpex-outbox-drainer.service.js";
import type { VerifiedCmpexPair } from "../../src/modules/cmpex/cmpex-pair-key-verifier.service.js";
import {
  closeTestDbConnections,
  createSyntheticCompany,
  createSyntheticOrg,
  deleteSyntheticOrg,
  getAppDb,
  getMigratorDb,
  type SyntheticOrg,
} from "../helpers/test-db.js";

/**
 * CMPEX F7, K1-CRM-B — entrega do outbox (drenador) e porta `external/cmpex/v1` (leitura por cursor,
 * retrato, vínculo 1:N). O CMPEX é um SIMULADOR LOCAL (função `fetch` injetada): isto não é
 * homologação — o par `cmpex` ainda não existe no CMSaaS e o CMPEX não confirmou a rota.
 */
const PAR = { pairId: "par-sim-1", customerId: "c1", sides: {} } as unknown as VerifiedCmpexPair;
const CHAVE_DE_SAIDA = "chave-de-saida-simulada";
const sha = (b: Buffer | Uint8Array) => createHash("sha256").update(b).digest("hex");

interface Recebido {
  url: string;
  idem: string;
  chave: string;
  corpoSha: string;
  revisao: string;
  oportunidade: string;
  redirect: RequestRedirect | undefined;
}

// Chave de cifra dos segredos de integração só para este processo de teste.
process.env.INTEGRATIONS_TOKEN_ENCRYPTION_KEY ??= randomBytes(32).toString("base64");

describe("CMPEX F7 — entrega do outbox e porta de máquina (simulador local do CMPEX)", () => {
  let org: SyntheticOrg;
  let outra: SyntheticOrg;
  let companyId: string;
  let pipelineId: string;
  const etapa = { a1: "", a2: "", ganha: "" };
  const db = () => getMigratorDb();
  let recebidos: Recebido[] = [];
  let resposta: (r: Recebido) => number = (_r) => 200;
  let drenador: CmpexOutboxDrainerService;
  let porta: CmpexInboundService;

  async function montar(o: SyntheticOrg, nome: string) {
    const company = await createSyntheticCompany(o, nome, { taxId: "98765432000100" });
    const p = await db()
      .insertInto("pipelines")
      .values({ organization_id: o.id, name: "F", is_default: true })
      .returning("id")
      .executeTakeFirstOrThrow();
    const ids: string[] = [];
    let ordem = 1;
    for (const tipo of ["aberta", "aberta", "ganha"] as const) {
      const s = await db()
        .insertInto("stages")
        .values({
          organization_id: o.id,
          pipeline_id: p.id,
          key: `${tipo}${ordem}`,
          name: `E${ordem}`,
          stage_order: ordem++,
          type: tipo,
        })
        .returning("id")
        .executeTakeFirstOrThrow();
      ids.push(s.id);
    }
    await db()
      .insertInto("integration_settings")
      .values({
        organization_id: o.id,
        integration_key: "cmpex",
        enabled: true,
        config: JSON.stringify({
          pairId: PAR.pairId,
          eventsUrl: "https://cmpex.sim.example.net",
        }),
      })
      .execute();
    return { company, pipeline: p.id, ids };
  }

  async function oportunidade(
    o: SyntheticOrg,
    c: string,
    p: string,
    stage: string,
    nome: string,
  ): Promise<string> {
    const r = await db()
      .insertInto("opportunities")
      .values({
        organization_id: o.id,
        name: nome,
        company_id: c,
        pipeline_id: p,
        stage_id: stage,
        value: "100",
        expected_close_date: "2026-12-30",
      })
      .returning("id")
      .executeTakeFirstOrThrow();
    return r.id;
  }

  const mover = (o: SyntheticOrg, op: string, stage: string, extra: Record<string, unknown> = {}) =>
    db()
      .updateTable("opportunities")
      .set({ stage_id: stage, ...extra } as never)
      .where("id", "=", op)
      .execute();

  beforeAll(async () => {
    org = await createSyntheticOrg("cmpex-entrega");
    outra = await createSyntheticOrg("cmpex-entrega-b");
    const m = await montar(org, "Cliente A");
    companyId = m.company;
    pipelineId = m.pipeline;
    [etapa.a1, etapa.a2, etapa.ganha] = m.ids as [string, string, string];
    await montar(outra, "Cliente B");
    // A4: a chave de saída vem da licença assinada do CMSaaS (campo pair_key_cmpex), simulada aqui.
    await aplicarChaveCmpexDaLicenca(getMigratorDb(), { pair_key_cmpex: CHAVE_DE_SAIDA });
    drenador = new CmpexOutboxDrainerService(getAppDb());
    drenador.fetchImpl = async (url, init) => {
      const corpo = Buffer.from(init.body as Uint8Array);
      const env = JSON.parse(corpo.toString("utf8")) as {
        dados: { revisao: string; oportunidade: string };
      };
      const h = init.headers as Record<string, string>;
      const r: Recebido = {
        url,
        idem: h["Idempotency-Key"] ?? "",
        chave: h["X-Pair-Key"] ?? "",
        corpoSha: sha(corpo),
        revisao: env.dados.revisao,
        oportunidade: env.dados.oportunidade,
        redirect: init.redirect,
      };
      recebidos.push(r);
      const status = resposta(r);
      // Recibo do CMPEX (A3): 2xx com `protocolo`.
      return status >= 200 && status < 300
        ? new Response(JSON.stringify({ protocolo: `CMPEX-${r.revisao}-${r.idem.slice(0, 8)}` }), {
            status,
            headers: { "Content-Type": "application/json" },
          })
        : new Response(null, { status });
    };
    porta = new CmpexInboundService(getAppDb());
  }, 60000);

  afterAll(async () => {
    await deleteSyntheticOrg(org.id);
    await deleteSyntheticOrg(outra.id);
    await closeTestDbConnections();
  });

  // `revision` e `attempts` são `bigint`: o driver entrega texto.
  const estado = async (op: string) =>
    (
      await db()
        .selectFrom("cmpex_outbox")
        .select(["revision", "state", "attempts", "last_error_code", "payload_sha256", "event_id"])
        .where("opportunity_id", "=", op)
        .orderBy("revision")
        .execute()
    ).map((l) => ({ ...l, revision: Number(l.revision), attempts: Number(l.attempts) }));

  it("entrega os MESMOS bytes, com Idempotency-Key = event_id, chave de saída em cabeçalho e sem seguir redirecionamento", async () => {
    recebidos = [];
    resposta = () => 200;
    const op = await oportunidade(org, companyId, pipelineId, etapa.a1, "Entrega simples");
    await mover(org, op, etapa.a2);
    const antes = await estado(op);
    const r = await drenador.drainOrganization(org.id);
    expect(r).toMatchObject({ sent: 1, retried: 0, rejected: 0 });
    expect(recebidos).toHaveLength(1);
    expect(recebidos[0]).toMatchObject({
      // A3: POST {endereço do par}/api/external/cmcrm/v1/eventos
      url: "https://cmpex.sim.example.net/api/external/cmcrm/v1/eventos",
      chave: CHAVE_DE_SAIDA,
      redirect: "manual",
      idem: antes[0]?.event_id,
    });
    expect(recebidos[0]?.corpoSha).toBe(antes[0]?.payload_sha256);
    expect((await estado(op))[0]).toMatchObject({ state: "sent" });
    // O recibo guarda o protocolo do CMPEX e nada mais do corpo da resposta.
    const recibo = await db()
      .selectFrom("cmpex_outbox")
      .select("receipt")
      .where("opportunity_id", "=", op)
      .executeTakeFirstOrThrow();
    expect(recibo.receipt).toEqual({
      status: "accepted",
      protocolo: `CMPEX-1-${antes[0]?.event_id.slice(0, 8)}`,
    });
  });

  it("falha transitória (503) repete com espera crescente e reenvia os mesmos bytes; sem eco da resposta", async () => {
    recebidos = [];
    resposta = () => 503;
    const op = await oportunidade(org, companyId, pipelineId, etapa.a1, "Retry");
    await mover(org, op, etapa.a2);
    const t0 = new Date();
    expect(await drenador.drainOrganization(org.id, t0)).toMatchObject({ retried: 1, sent: 0 });
    expect((await estado(op))[0]).toMatchObject({
      state: "pending",
      attempts: 1,
      last_error_code: "http_503",
    });
    // antes de vencer a espera, nada é tentado
    expect(await drenador.drainOrganization(org.id, new Date(t0.getTime() + 1000))).toMatchObject({
      retried: 0,
      sent: 0,
    });
    resposta = () => 200;
    const depois = new Date(t0.getTime() + 10 * 60_000);
    expect(await drenador.drainOrganization(org.id, depois)).toMatchObject({ sent: 1 });
    expect(recebidos).toHaveLength(2);
    expect(recebidos[0]?.corpoSha).toBe(recebidos[1]?.corpoSha);
  });

  it("rejeição permanente trava SÓ aquela oportunidade (contiguidade); a retomada é explícita e a ordem é preservada", async () => {
    recebidos = [];
    const travada = await oportunidade(org, companyId, pipelineId, etapa.a1, "Travada");
    const livre = await oportunidade(org, companyId, pipelineId, etapa.a1, "Livre");
    await mover(org, travada, etapa.a2); // rev 1
    await mover(org, travada, etapa.a1, { value: "555" }); // rev 2 (etapa) + 3 (valor)
    await mover(org, livre, etapa.a2);
    resposta = (r) => (r.oportunidade === travada ? 422 : 200);
    const r1 = await drenador.drainOrganization(org.id);
    expect(r1).toMatchObject({ sent: 1, rejected: 1 });
    expect((await estado(travada)).map((e) => e.state)).toEqual(["rejected", "pending", "pending"]);
    expect((await estado(livre))[0]?.state).toBe("sent");
    // rodadas seguintes não passam por cima da rejeitada
    recebidos = [];
    expect(
      await drenador.drainOrganization(org.id, new Date(Date.now() + 3_600_000)),
    ).toMatchObject({ sent: 0, rejected: 0 });
    expect(recebidos).toHaveLength(0);

    const rejeitada = await db()
      .selectFrom("cmpex_outbox")
      .select("id")
      .where("opportunity_id", "=", travada)
      .where("revision", "=", "1")
      .executeTakeFirstOrThrow();
    resposta = () => 200;
    expect(await drenador.retomar(org.id, rejeitada.id)).toEqual({ retomados: 1 });
    await drenador.drainOrganization(org.id, new Date(Date.now() + 3_600_000));
    expect((await estado(travada)).map((e) => e.state)).toEqual(["sent", "sent", "sent"]);
    expect(recebidos.filter((x) => x.oportunidade === travada).map((x) => x.revisao)).toEqual([
      "1",
      "2",
      "3",
    ]);
    // retomar o que não está rejeitado/pausado não faz nada
    expect(await drenador.retomar(org.id, rejeitada.id)).toBeNull();
  });

  it("redirecionamento não é seguido e conta como falha repetível; 401 é repetível; credencial ausente não tenta", async () => {
    recebidos = [];
    const op = await oportunidade(org, companyId, pipelineId, etapa.a1, "Redirect");
    await mover(org, op, etapa.a2);
    resposta = () => 302;
    await drenador.drainOrganization(org.id);
    expect((await estado(op))[0]).toMatchObject({ state: "pending", last_error_code: "redirect" });
    resposta = () => 401;
    await drenador.drainOrganization(org.id, new Date(Date.now() + 3_600_000));
    expect((await estado(op))[0]).toMatchObject({ state: "pending", last_error_code: "http_401" });
    // A4: par revogado (a licença deixou de trazer pair_key_cmpex) apaga a chave; nada é tentado.
    expect(await aplicarChaveCmpexDaLicenca(db(), {})).toMatchObject({ estado: "removida" });
    recebidos = [];
    expect(
      await drenador.drainOrganization(org.id, new Date(Date.now() + 7_200_000)),
    ).toMatchObject({ sent: 0, retried: 0 });
    expect(recebidos).toHaveLength(0);
    expect(
      await aplicarChaveCmpexDaLicenca(db(), { pair_key_cmpex: CHAVE_DE_SAIDA }),
    ).toMatchObject({ estado: "recebida" });
  });

  it("GET outbox: cursor por seq, replay dos mesmos bytes e isolamento por organização (RLS)", async () => {
    const opB = await oportunidade(
      outra,
      (
        await db()
          .selectFrom("companies")
          .select("id")
          .where("organization_id", "=", outra.id)
          .executeTakeFirstOrThrow()
      ).id,
      (
        await db()
          .selectFrom("pipelines")
          .select("id")
          .where("organization_id", "=", outra.id)
          .executeTakeFirstOrThrow()
      ).id,
      (
        await db()
          .selectFrom("stages")
          .select("id")
          .where("organization_id", "=", outra.id)
          .where("key", "=", "aberta1")
          .executeTakeFirstOrThrow()
      ).id,
      "Da B",
    );
    await db().updateTable("opportunities").set({ value: "1" }).where("id", "=", opB).execute();
    const p1 = await porta.lerOutbox(org.id, { limit: "2" });
    const c1 = p1.corpo as {
      items: Array<{
        seq: string;
        payload_base64: string;
        payload_sha256: string;
        event_type: string;
      }>;
      next_after: string;
    };
    expect(p1.status).toBe(200);
    expect(c1.items).toHaveLength(2);
    for (const i of c1.items)
      expect(sha(Buffer.from(i.payload_base64, "base64"))).toBe(i.payload_sha256);
    const p2 = (await porta.lerOutbox(org.id, { after: c1.next_after, limit: "200" }))
      .corpo as typeof c1;
    expect(Number(p2.items[0]?.seq)).toBeGreaterThan(Number(c1.next_after));
    const todos = [...c1.items, ...p2.items];
    expect(new Set(todos.map((i) => i.seq)).size).toBe(todos.length);
    // nenhum item da organização B aparece na leitura da A
    const deB = await db()
      .selectFrom("cmpex_outbox")
      .select("event_id")
      .where("organization_id", "=", outra.id)
      .execute();
    expect(deB.length).toBeGreaterThan(0);
    const vistos = (await porta.lerOutbox(org.id, { limit: "200" })).corpo as typeof c1;
    expect(
      vistos.items.every(
        (i) => !deB.some((b) => (i as unknown as { event_id: string }).event_id === b.event_id),
      ),
    ).toBe(true);
    expect((await porta.lerOutbox(org.id, { after: "abc" })).status).toBe(400);
    expect((await porta.lerOutbox(org.id, { limit: "0" })).status).toBe(400);
  });

  it("GET oportunidade: lista branca de campos, revisão vigente e IDOR (id de outra organização = 404)", async () => {
    const op = await oportunidade(org, companyId, pipelineId, etapa.a1, "Retrato");
    await mover(org, op, etapa.a2);
    const r = await porta.retrato(org.id, op);
    expect(r.status).toBe(200);
    const corpo = r.corpo as Record<string, unknown>;
    expect(Object.keys(corpo).sort()).toEqual(
      [
        "cliente",
        "documento",
        "dono",
        "etapa",
        "etapa_nome",
        "etapa_tipo",
        "moeda",
        "oportunidade",
        "oportunidade_origem",
        "organizacao",
        "pais",
        "projetos",
        "revisao",
        "situacao",
        "tipo",
        "valor",
      ].sort(),
    );
    expect(corpo.revisao).toBe("1");
    expect(corpo.documento).toBe("98765432000100");
    expect((await porta.retrato(outra.id, op)).status).toBe(404);
    expect((await porta.retrato(org.id, "nao-e-uuid")).status).toBe(404);
  });

  it("organização: uniforme 403 para inexistente, de outra organização e fora do par; várias exigem o cabeçalho", async () => {
    const naoPareada = await porta.resolverOrganizacao({ ...PAR, pairId: "outro-par" }, undefined);
    expect(naoPareada.ok).toBe(false);
    const inexistente = await porta.resolverOrganizacao(
      PAR,
      "00000000-0000-4000-8000-000000000000",
    );
    const deOutroPar = await porta.resolverOrganizacao({ ...PAR, pairId: "outro-par" }, org.id);
    for (const x of [naoPareada, inexistente, deOutroPar]) {
      expect(x.ok).toBe(false);
      if (!x.ok)
        expect(x.resposta).toEqual({
          status: 403,
          corpo: { error: "organization_not_enabled", message: expect.any(String) },
        });
    }
    const semCabecalho = await porta.resolverOrganizacao(PAR, undefined);
    expect(semCabecalho.ok).toBe(false);
    if (!semCabecalho.ok) expect(semCabecalho.resposta.status).toBe(409);
    const com = await porta.resolverOrganizacao(PAR, org.id);
    expect(com).toEqual({ ok: true, organizationId: org.id });
    // desligada = não alcançável
    await db()
      .updateTable("integration_settings")
      .set({ enabled: false })
      .where("organization_id", "=", outra.id)
      .execute();
    const unica = await porta.resolverOrganizacao(PAR, undefined);
    expect(unica).toMatchObject({ ok: true });
    await db()
      .updateTable("integration_settings")
      .set({ enabled: true })
      .where("organization_id", "=", outra.id)
      .execute();
  });

  it("vínculo 1:N: só venda ganha; idempotente; 2º desdobramento coexiste; outro projeto no mesmo desdobramento e ref repetida = 409", async () => {
    const op = await oportunidade(org, companyId, pipelineId, etapa.a1, "Vínculo");
    const aberta = await porta.vincularProjeto(org.id, PAR, op, "LOTE-A", {
      cmpex_project_ref: "PRJ-1",
    });
    expect(aberta.status).toBe(409);
    expect((aberta.corpo as { error: string }).error).toBe("opportunity_not_won");
    await db()
      .updateTable("opportunities")
      .set({ stage_id: etapa.ganha, status: "ganha" })
      .where("id", "=", op)
      .execute();
    const a = await porta.vincularProjeto(org.id, PAR, op, "LOTE-A", {
      cmpex_project_ref: "PRJ-1",
    });
    expect(a).toMatchObject({ status: 201, corpo: { replayed: false, projeto: "PRJ-1" } });
    expect(
      await porta.vincularProjeto(org.id, PAR, op, "LOTE-A", { cmpex_project_ref: "PRJ-1" }),
    ).toMatchObject({ status: 200, corpo: { replayed: true } });
    expect(
      (await porta.vincularProjeto(org.id, PAR, op, "LOTE-A", { cmpex_project_ref: "PRJ-9" }))
        .status,
    ).toBe(409);
    expect(
      (await porta.vincularProjeto(org.id, PAR, op, "LOTE-B", { cmpex_project_ref: "PRJ-1" }))
        .status,
    ).toBe(409);
    expect(
      (await porta.vincularProjeto(org.id, PAR, op, "LOTE-B", { cmpex_project_ref: "PRJ-2" }))
        .status,
    ).toBe(201);
    expect(
      (await porta.vincularProjeto(org.id, PAR, op, "  ", { cmpex_project_ref: "X" })).status,
    ).toBe(400);
    expect((await porta.vincularProjeto(org.id, PAR, op, "LOTE-C", {})).status).toBe(400);
    expect(
      (await porta.vincularProjeto(outra.id, PAR, op, "LOTE-Z", { cmpex_project_ref: "PRJ-Z" }))
        .status,
    ).toBe(404);
    const r = (await porta.retrato(org.id, op)).corpo as {
      projetos: Array<{ desdobramento: string; projeto: string }>;
    };
    expect(r.projetos).toEqual([
      { desdobramento: "LOTE-A", projeto: "PRJ-1" },
      { desdobramento: "LOTE-B", projeto: "PRJ-2" },
    ]);
  });
});
