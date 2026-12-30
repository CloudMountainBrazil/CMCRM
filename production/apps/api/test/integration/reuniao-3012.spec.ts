import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ConfigService } from "@nestjs/config";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { resolveCmsaasApiKey } from "db";
import { comTeto } from "../../../../packages/ai-gateway/test/cmsaas-substituto.js";
import { AiRunsService } from "../../src/modules/ai-runs/ai-runs.service.js";
import { DocumentsService } from "../../src/modules/documents/documents.service.js";
import { montarSugestoes, prazoDoTrecho } from "../../src/modules/meetings/meeting-actions.js";
import { MeetingRecordService } from "../../src/modules/meetings/meeting-record.service.js";
import { MeetingsService } from "../../src/modules/meetings/meetings.service.js";
import { TasksService } from "../../src/modules/tasks/tasks.service.js";
import {
  assignProfileBySlug,
  closeTestDbConnections,
  createSyntheticOrg,
  createSyntheticUser,
  deleteSyntheticOrg,
  getAppDb,
  getMigratorDb,
  tenantOf,
  type SyntheticOrg,
  type SyntheticUser,
} from "../helpers/test-db.js";

vi.mock("db", async (original) => ({
  ...(await original<typeof import("db")>()),
  resolveCmsaasApiKey: vi.fn(),
}));

const ATA = [
  "Ana envia a proposta revisada até 15/01.",
  "O cliente vai mandar a lista de usuários.",
  "A apresentação técnica já foi feita.",
  "Bruno agenda a visita na semana que vem.",
].join(" ");

/** O que a IA SUBSTITUTA responde: inclui trecho inventado, que tem de ser descartado. */
const RESPOSTA = {
  acoes: [
    {
      acao: "Enviar proposta revisada",
      tipo: "nossa",
      trecho: "Ana envia a proposta revisada até 15/01",
      responsavel: "Ana",
      prazo_dito: "até 15/01",
    },
    {
      acao: "Mandar lista de usuários",
      tipo: "cliente",
      trecho: "O cliente vai mandar a lista de usuários",
    },
    {
      acao: "Apresentação técnica",
      tipo: "cumprida",
      trecho: "A apresentação técnica já foi feita",
    },
    {
      acao: "Agendar visita",
      tipo: "nossa",
      trecho: "Bruno agenda a visita na semana que vem",
      responsavel: "Bruno",
      prazo_dito: "semana que vem",
    },
    { acao: "Dar desconto", tipo: "nossa", trecho: "daremos 40% de desconto" },
  ],
};

describe("R4-3-005: regras das sugestões", () => {
  const reuniao = new Date("2026-12-30T13:00:00Z");
  it("prazo só de data escrita e única", () => {
    expect(prazoDoTrecho("enviar até 15/01", reuniao)).toBe("2027-01-15");
    expect(prazoDoTrecho("enviar em 3 de março de 2027", reuniao)).toBe("2027-03-03");
    expect(prazoDoTrecho("na semana que vem", reuniao)).toBeNull();
    expect(prazoDoTrecho("entre 10/01 e 20/01", reuniao)).toBeNull();
    expect(prazoDoTrecho("31/02", reuniao)).toBeNull();
  });
  it("sem trecho no texto não há sugestão; repetida não entra duas vezes", () => {
    const itens = montarSugestoes(
      { acoes: [...RESPOSTA.acoes, RESPOSTA.acoes[0]] },
      [{ rotulo: "Texto", texto: ATA }],
      [],
      reuniao,
    );
    expect(itens.map((i) => i.tipo)).toEqual(["nossa", "cliente", "cumprida", "nossa"]);
    expect(itens[3]!.prazo).toBeNull();
  });
});

describe("R4-3-005: registro, arquivo, sugestão e tarefa da reunião", () => {
  let org: SyntheticOrg;
  let ana: SyntheticUser;
  let outro: SyntheticUser;
  let root: string;
  let registro: MeetingRecordService;
  let documentos: DocumentsService;
  let reuniao: string;
  let chamadas = 0;
  const ctx = (u: SyntheticUser) => tenantOf(org, u);
  const db = () => getMigratorDb();

  beforeAll(async () => {
    vi.mocked(resolveCmsaasApiKey).mockResolvedValue({ apiKey: "chave-de-teste" } as never);
    vi.stubGlobal(
      "fetch",
      comTeto(() => {
        chamadas += 1;
        return new Response(
          JSON.stringify({ success: true, text: JSON.stringify(RESPOSTA), billed_cost_usd: 0.01 }),
          { status: 200 },
        );
      }),
    );
    org = await createSyntheticOrg("reuniao");
    ana = await createSyntheticUser(org, "ana@reuniao.test", "member");
    outro = await createSyntheticUser(org, "outro@reuniao.test", "member");
    for (const u of [ana, outro]) await assignProfileBySlug(org, u.id, "executivo-comercial");
    await db().updateTable("users").set({ name: "Ana Souza" }).where("id", "=", ana.id).execute();
    await db()
      .updateTable("organizations")
      .set({ ai_monthly_budget_usd: "10" })
      .where("id", "=", org.id)
      .execute();
    root = mkdtempSync(join(tmpdir(), "cmcrm-reuniao-"));
    process.env.FILESYSTEM_STORAGE_ROOT = root;
    const meetings = new MeetingsService(getAppDb(), {} as never, {} as never, {} as never);
    documentos = new DocumentsService(
      getAppDb(),
      {} as never,
      {} as never,
      { startProcessing: async () => undefined } as never,
      {} as never,
    );
    const aiRuns = new AiRunsService(getAppDb());
    const tarefas = new TasksService(getAppDb(), {} as never, {} as never, {} as never, aiRuns);
    registro = new MeetingRecordService(
      getAppDb(),
      meetings,
      documentos,
      tarefas,
      new ConfigService({ CMSAAS_BASE_URL: "https://cmsaas.substituto" }),
    );
    reuniao = (
      await meetings.create(ctx(ana), ana.email, {
        title: "Alinhamento",
        kind: "interna",
        scheduledAt: "2026-12-30T13:00:00Z",
      })
    ).id;
  });

  afterAll(async () => {
    vi.unstubAllGlobals();
    await deleteSyntheticOrg(org.id);
    await closeTestDbConnections();
    rmSync(root, { recursive: true, force: true });
  });

  it("salva situação, resultado e texto sem chamar a IA, e a trilha não guarda o texto", async () => {
    const salvo = await registro.save(ctx(ana), ana.email, reuniao, {
      situation: "realizada",
      outcome: "Cliente pediu revisão",
      notesText: ATA,
    });
    expect(salvo).toMatchObject({ situation: "realizada", notesText: ATA, hasText: true });
    expect(chamadas).toBe(0);
    const trilha = await db()
      .selectFrom("audit_log")
      .select("changes")
      .where("entity_table", "=", "meetings")
      .where("entity_id", "=", reuniao)
      .execute();
    expect(trilha.length).toBeGreaterThan(1);
    expect(JSON.stringify(trilha)).not.toContain("proposta revisada");
    expect(JSON.stringify(trilha)).not.toContain("pediu revisão");
  });

  it("quem não vê a reunião não lê, não salva, não anexa, não analisa nem confirma", async () => {
    const c = ctx(outro);
    await expect(registro.get(c, outro.email, reuniao)).rejects.toThrow(/não encontrada/);
    await expect(registro.save(c, outro.email, reuniao, { outcome: "x" })).rejects.toThrow(
      /não encontrada/,
    );
    await expect(registro.attach(c, outro.email, reuniao, [])).rejects.toThrow(/não encontrada/);
    await expect(registro.analyze(c, outro.email, reuniao)).rejects.toThrow(/não encontrada/);
    await expect(
      registro.confirm(c, outro.email, reuniao, { items: [{ suggestionId: "a", title: "b" }] }),
    ).rejects.toThrow(/não encontrada/);
    expect(chamadas).toBe(0);
  });

  it("arquivo só vira texto depois de lido e limpo, e segue o acesso da reunião", async () => {
    const data = Buffer.from("Carla revisa o contrato.");
    const com = await registro.attach(ctx(ana), ana.email, reuniao, [
      { fileName: "ata.txt", declaredMimeType: "text/plain", data },
    ]);
    expect(com.files).toMatchObject([{ fileName: "ata.txt", status: "processando" }]);
    const arquivo = com.files[0]!.id;
    await expect(documentos.findById(ctx(outro), outro.email, arquivo)).rejects.toThrow();
    // Quem enviou, sem acesso à reunião, também deixa de ver o arquivo.
    await db()
      .updateTable("documents")
      .set({ uploaded_by_user_id: outro.id })
      .where("id", "=", arquivo)
      .execute();
    await expect(documentos.findById(ctx(outro), outro.email, arquivo)).rejects.toThrow();
    await db()
      .updateTable("documents")
      .set({ uploaded_by_user_id: ana.id })
      .where("id", "=", arquivo)
      .execute();
    expect((await documentos.findById(ctx(ana), ana.email, arquivo)).id).toBe(arquivo);

    // Download: só depois do antivírus, com o nome certo, e nunca para quem não vê a reunião.
    await expect(documentos.download(ctx(ana), ana.email, arquivo)).rejects.toThrow(
      /antivírus|verifica/i,
    );
    await db()
      .updateTable("documents")
      .set({ status: "processado", scan_verdict: "clean" })
      .where("id", "=", arquivo)
      .execute();
    const baixado = await documentos.download(ctx(ana), ana.email, arquivo);
    expect(baixado.fileName).toBe("ata.txt");
    expect(baixado.data.toString()).toBe(data.toString());
    await expect(documentos.download(ctx(outro), outro.email, arquivo)).rejects.toThrow();
  });

  it("sugere com trecho; só o que é nosso vira tarefa, e repetir não duplica", async () => {
    const analisado = await registro.analyze(ctx(ana), ana.email, reuniao);
    expect(chamadas).toBe(1);
    const itens = analisado.analysis!.items;
    expect(itens.map((i) => i.tipo)).toEqual(["nossa", "cliente", "cumprida", "nossa"]);
    expect(itens[0]).toMatchObject({ responsavelUserId: ana.id, prazo: "2027-01-15" });
    expect(itens[3]).toMatchObject({
      responsavelUserId: null,
      prazo: null,
      prazoDito: "semana que vem",
    });
    expect(analisado.tasks).toEqual([]);

    await expect(
      registro.confirm(ctx(ana), ana.email, reuniao, {
        items: [{ suggestionId: itens[1]!.id, title: "Promessa do cliente" }],
      }),
    ).rejects.toThrow(/não vira tarefa/);

    const escolha = { items: [{ suggestionId: itens[0]!.id, title: "Enviar proposta" }] };
    await Promise.all([
      registro.confirm(ctx(ana), ana.email, reuniao, escolha),
      registro.confirm(ctx(ana), ana.email, reuniao, escolha),
    ]);
    // Analisar de novo e confirmar com outro título continua sendo a mesma ação.
    await registro.analyze(ctx(ana), ana.email, reuniao);
    const fim = await registro.confirm(ctx(ana), ana.email, reuniao, {
      items: [{ suggestionId: itens[0]!.id, title: "Mandar a proposta nova" }],
    });
    expect(fim.tasks).toHaveLength(1);
    expect(fim.tasks[0]).toMatchObject({ title: "Enviar proposta", dueAt: null });
  });

  it("reunião arquivada não recebe mudança", async () => {
    await db()
      .updateTable("meetings")
      .set({ archived_at: new Date().toISOString() })
      .where("id", "=", reuniao)
      .execute();
    await expect(registro.save(ctx(ana), ana.email, reuniao, { outcome: "x" })).rejects.toThrow(
      /arquivada/,
    );
    await expect(registro.analyze(ctx(ana), ana.email, reuniao)).rejects.toThrow(/arquivada/);
  });
});
