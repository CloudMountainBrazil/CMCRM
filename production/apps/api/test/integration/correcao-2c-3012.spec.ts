import { withTenant } from "db";
import { ConfigModule } from "@nestjs/config";
import { EventEmitterModule } from "@nestjs/event-emitter";
import { Test } from "@nestjs/testing";
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { DbModule } from "../../src/db/db.module.js";
import { AiAnalysisThreadsService } from "../../src/modules/ai-analysis/ai-analysis-threads.service.js";
import { AiAnalysisService } from "../../src/modules/ai-analysis/ai-analysis.service.js";
import { CopilotService } from "../../src/modules/copilot/copilot.service.js";
import { PresalesService } from "../../src/modules/presales/presales.service.js";
import { MODOS_DE_ORIENTACAO } from "../../src/modules/presales/presales-sheet.js";
import {
  assignProfileBySlug,
  closeTestDbConnections,
  createSyntheticCompany,
  createSyntheticOpportunity,
  createSyntheticOrg,
  createSyntheticPipelineStage,
  createSyntheticUser,
  deleteSyntheticOrg,
  getAppDb,
  getMigratorDb,
  tenantOf,
  type SyntheticOrg,
  type SyntheticUser,
} from "../helpers/test-db.js";

/** Correção 30/12, etapa 2C. A contraparte CMPCP é substituída: nada sai do processo. */
const OCULTO = "[oculto: cita conta que saiu da sua carteira]";

describe("etapa 2C: carteira nos textos de IA, anexos e campos comerciais", () => {
  let org: SyntheticOrg;
  let vendedor: SyntheticUser;
  let outro: SyntheticUser;
  let admin: SyntheticUser;
  let alfa: string;
  let negocio: string;
  let negocioBeta: string;
  const db = () => getMigratorDb();
  const ctx = (u: SyntheticUser) => tenantOf(org, u);
  const analises = new AiAnalysisService(getAppDb(), {} as never, {} as never);
  const conversas = new AiAnalysisThreadsService(getAppDb(), {} as never, {} as never);
  const copiloto = new CopilotService(getAppDb(), {} as never, {} as never);
  const patches: Array<{ corpo: { opportunity: Record<string, unknown> } }> = [];
  const envio = new PresalesService(
    getAppDb(),
    {
      entregarDemanda: async () => undefined,
    } as never,
    { emit: () => true } as never,
    {} as never,
    {} as never,
  );
  Object.assign(envio, {
    status: async () => ({ integrado: true, motivo: null }),
    resolverPairId: async () => "par-de-teste",
  });

  const salvas: Record<"alfa" | "beta" | "total", string> = { alfa: "", beta: "", total: "" };
  let conversaCopiloto: string;
  let conversaAnalise: string;

  beforeAll(async () => {
    await Test.createTestingModule({
      imports: [ConfigModule.forRoot({ isGlobal: true }), EventEmitterModule.forRoot(), DbModule],
    }).compile();
    org = await createSyntheticOrg("etapa2c");
    vendedor = await createSyntheticUser(org, "vendedor@e2c.test", "member");
    outro = await createSyntheticUser(org, "outro@e2c.test", "member");
    admin = await createSyntheticUser(org, "admin@e2c.test", "org_admin");
    for (const u of [vendedor, outro]) await assignProfileBySlug(org, u.id, "executivo-comercial");
    const stage = await createSyntheticPipelineStage(org);
    alfa = await createSyntheticCompany(org, "Alfa Metalurgia Ltda");
    const beta = await createSyntheticCompany(org, "Beta Alimentos");
    negocio = await createSyntheticOpportunity(org, alfa, stage, "Rede da fábrica");
    negocioBeta = await createSyntheticOpportunity(org, beta, stage, "Nuvem Beta");
    for (const [tabela, id] of [
      ["companies", alfa],
      ["opportunities", negocio],
      ["companies", beta],
      ["opportunities", negocioBeta],
    ] as const) {
      await db()
        .updateTable(tabela)
        .set({ owner_user_id: vendedor.id })
        .where("id", "=", id)
        .execute();
    }

    for (const [chave, resumo] of [
      ["alfa", "A Alfa Metalurgia parou há 12 dias"],
      ["beta", "Beta Alimentos avança"],
      ["total", "Sua carteira soma R$ 900 mil"],
    ] as const) {
      salvas[chave] = (
        await db()
          .insertInto("ai_saved_analyses")
          .values({
            organization_id: org.id,
            created_by_user_id: vendedor.id,
            name: chave,
            prompt: "como estão as contas?",
            summary: resumo,
            blocks: "[]",
          })
          .returning("id")
          .executeTakeFirstOrThrow()
      ).id;
    }
    conversaCopiloto = (
      await db()
        .insertInto("copilot_conversations")
        .values({
          organization_id: org.id,
          user_id: vendedor.id,
          title: "Situação da Alfa Metalurgia",
        })
        .returning("id")
        .executeTakeFirstOrThrow()
    ).id;
    conversaAnalise = (
      await db()
        .insertInto("ai_analysis_threads")
        .values({ organization_id: org.id, created_by_user_id: vendedor.id, title: "Contas" })
        .returning("id")
        .executeTakeFirstOrThrow()
    ).id;
    for (const [role, content] of [
      ["assistant", "O negócio Rede da fábrica vale R$ 500 mil"],
      ["assistant", "Beta Alimentos tem 1 negócio aberto"],
    ] as const) {
      await db()
        .insertInto("copilot_messages")
        .values({ organization_id: org.id, conversation_id: conversaCopiloto, role, content })
        .execute();
      await db()
        .insertInto("ai_analysis_turns")
        .values({ organization_id: org.id, thread_id: conversaAnalise, role, content })
        .execute();
    }
  });

  afterAll(async () => {
    await deleteSyntheticOrg(org.id);
    await closeTestDbConnections();
  });

  const nomes = async () =>
    (await analises.list(ctx(vendedor), vendedor.email)).map((a) => a.name).sort();
  const textos = async () => ({
    copiloto: (
      await copiloto.getConversation(ctx(vendedor), vendedor.email, conversaCopiloto)
    ).messages.map((m) => m.content),
    analise: (await conversas.get(ctx(vendedor), vendedor.email, conversaAnalise)).turns.map(
      (t) => t.content,
    ),
  });

  const ficha = {
    title: "Projeto",
    vertical: "",
    description: "Escopo",
    deadline: "2030-01-01",
    proposal_validity_date: "2030-02-01",
    ai_orientation_mode: MODOS_DE_ORIENTACAO[0],
  };
  const arquivos: Array<{ id: string; sha: string }> = [];
  const enviar = async (selecao: Record<string, unknown>) =>
    envio.criarDemanda(ctx(vendedor), vendedor.email, negocioBeta, {
      sheet: ficha as never,
      clientRequestId: randomUUID(),
      baseSequence: await quantas(),
      ...selecao,
    });
  const escolha = (...i: number[]) => ({
    documentIds: i.map((n) => arquivos[n]!.id),
    documentHashes: Object.fromEntries(i.map((n) => [arquivos[n]!.id, arquivos[n]!.sha])),
  });
  const quantas = async () =>
    (
      await db()
        .selectFrom("presales_demands")
        .select("id")
        .where("organization_id", "=", org.id)
        .execute()
    ).length;
  const envelope = async (id: string) =>
    (
      await db()
        .selectFrom("presales_demands")
        .select("envelope")
        .where("id", "=", id)
        .executeTakeFirstOrThrow()
    ).envelope as { opportunity: Record<string, unknown>; documents: unknown[] };

  it("R4-3-008: três arquivos, vão dois; o terceiro não atravessa nem como texto", async () => {
    const vertical = await db()
      .insertInto("verticals")
      .values({ organization_id: org.id, name: "Varejo", name_key: "varejo" })
      .returning("id")
      .executeTakeFirstOrThrow();
    await db()
      .updateTable("opportunities")
      .set({ vertical_id: vertical.id, value: 0, risks: [], probability: 0 })
      .where("id", "=", negocioBeta)
      .execute();
    for (const n of [1, 2, 3]) {
      const sha = String(n).repeat(64);
      const { id } = await db()
        .insertInto("documents")
        .values({
          organization_id: org.id,
          opportunity_id: negocioBeta,
          file_name: `arquivo-${n}.pdf`,
          storage_key: `teste/${randomUUID()}`,
          declared_mime_type: "application/pdf",
          size_bytes: 10,
          checksum_sha256: sha,
          status: "processado",
          scan_verdict: "clean",
          uploaded_by_user_id: vendedor.id,
        })
        .returning("id")
        .executeTakeFirstOrThrow();
      await db()
        .insertInto("document_chunks")
        .values({
          organization_id: org.id,
          document_id: id,
          chunk_index: 0,
          page: 1,
          start_offset: 0,
          end_offset: 10,
          text: `segredo-do-arquivo-${n}`,
          embedding_model: "nenhum",
          embedding: `[${new Array(1536).fill(0).join(",")}]`,
        })
        .execute();
      arquivos.push({ id, sha });
    }

    const r = await enviar(escolha(0, 1));
    const corpo = await envelope(r.id);
    expect(corpo.documents).toHaveLength(2);
    expect(JSON.stringify(corpo)).not.toContain("segredo-do-arquivo-3");
    expect(JSON.stringify(corpo)).not.toContain("arquivo-3");
    // R2-01: zero e lista vazia viajam; margem ausente não vira zero.
    expect(corpo.opportunity).toMatchObject({ value: 0, probability: 0, risks: [] });
    expect(corpo.opportunity).not.toHaveProperty("margin_percent");
  });

  it("R4-3-008: lista vazia = zero arquivos; omitida, inválida ou trocada bloqueia", async () => {
    const vazia = await enviar({ documentIds: [] });
    expect((await envelope(vazia.id)).documents).toEqual([]);
    const antes = await quantas();
    await expect(enviar({})).rejects.toThrow("não veio no pedido");
    await expect(enviar({ documentIds: [randomUUID()] })).rejects.toThrow("não está disponível");
    await expect(enviar({ documentIds: [arquivos[0]!.id] })).rejects.toThrow("sem conferência");
    const conferido = escolha(0);
    await db()
      .updateTable("documents")
      .set({ checksum_sha256: "f".repeat(64) })
      .where("id", "=", arquivos[0]!.id)
      .execute();
    await expect(enviar(conferido)).rejects.toThrow("alterado");
    await db()
      .updateTable("documents")
      .set({ scan_verdict: "infected" })
      .where("id", "=", arquivos[1]!.id)
      .execute();
    await expect(enviar(escolha(1))).rejects.toThrow("antivírus");
    // Em análise, antes do veredito, o arquivo não vai ao CMPCP.
    await db()
      .updateTable("documents")
      .set({ status: "processando", scan_verdict: null })
      .where("id", "=", arquivos[2]!.id)
      .execute();
    await expect(enviar(escolha(2))).rejects.toThrow("aguardando a verificação do antivírus");
    await db()
      .updateTable("documents")
      .set({ uploaded_by_user_id: outro.id })
      .where("id", "=", arquivos[2]!.id)
      .execute();
    await expect(enviar(escolha(2))).rejects.toThrow("não está disponível");
    expect(await quantas()).toBe(antes);
  });

  /** O aviso entra na fila na transação do ato: o teste lê o que ficou gravado. */
  async function avisarMudanca(oportunidadeId: string, nota: string) {
    const fila = () =>
      getMigratorDb()
        .selectFrom("presales_update_sends")
        .select(["id", "demand_id as demandId", "body as corpo"])
        .where("organization_id", "=", org.id)
        .where("kind", "=", "atualizacao")
        .where("done_at", "is", null);
    await withTenant(getAppDb(), ctx(vendedor), (trx) =>
      envio.avisarMudancaDaOportunidade(trx, org.id, vendedor.email, oportunidadeId, nota),
    );
    const novos = await fila().execute();
    patches.push(...(novos as never[]));
    await getMigratorDb()
      .updateTable("presales_update_sends")
      .set({ done_at: new Date().toISOString() })
      .where("organization_id", "=", org.id)
      .where("done_at", "is", null)
      .execute();
  }

  it("R2-03: a atualização devolve a margem informada no envio; sem margem, não inventa", async () => {
    const com = await enviar({ documentIds: [], marginPercent: 0 });
    const sem = await enviar({ documentIds: [] });
    await db()
      .updateTable("presales_demands")
      .set({ delivery_status: "entregue" })
      .where("id", "in", [com.id, sem.id])
      .execute();
    await avisarMudanca(negocioBeta, "etapa");
    // A demanda ainda não entregue também recebe (espera a própria na fila): só estas duas.
    const margens = patches
      .filter((p) => [com.id, sem.id].includes((p as unknown as { demandId: string }).demandId))
      .map((p) => p.corpo.opportunity.margin_percent);
    expect(margens.filter((m) => m === 0)).toHaveLength(1);
    expect(margens.filter((m) => m === undefined)).toHaveLength(1);
  });

  it("R5-02: antes da troca o autor lê tudo", async () => {
    expect(await nomes()).toEqual(["alfa", "beta", "total"]);
    expect(JSON.stringify(await textos())).not.toContain("oculto");
  });

  it("R5-02: depois da troca, o que é da conta perdida (e o total antigo) some", async () => {
    for (const [tabela, id] of [
      ["companies", alfa],
      ["opportunities", negocio],
    ] as const) {
      await db()
        .updateTable(tabela)
        .set({ owner_user_id: outro.id })
        .where("id", "=", id)
        .execute();
    }
    expect(await nomes()).toEqual(["beta"]);
    for (const id of [salvas.alfa, salvas.total]) {
      await expect(analises.getSaved(ctx(vendedor), vendedor.email, id)).rejects.toThrow(
        "não encontrada",
      );
    }
    expect((await analises.getSaved(ctx(vendedor), vendedor.email, salvas.beta)).name).toBe("beta");
    const esperado = [OCULTO, "Beta Alimentos tem 1 negócio aberto"];
    expect(await textos()).toEqual({ copiloto: esperado, analise: esperado });
    expect((await copiloto.listConversations(ctx(vendedor), vendedor.email))[0]!.title).toBe(
      OCULTO,
    );
    // quem vê a organização segue lendo
    expect((await analises.getSaved(ctx(admin), admin.email, salvas.alfa)).name).toBe("alfa");
  });
});
