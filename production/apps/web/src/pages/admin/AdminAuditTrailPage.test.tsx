import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { collectRenderedText, findRawIdentifiers } from "../../shared/assertNoRawIdentifiers.js";

const { listAuditLogMock } = vi.hoisted(() => ({
  listAuditLogMock: vi.fn(),
}));

vi.mock("../../api/audit.js", () => ({
  listAuditLog: listAuditLogMock,
}));

/** `AdminLayout` real precisa do contexto do shell só para o cabeçalho — mesmo passthrough de
 * `AdminSystemHealthPage.test.tsx`/`AdminDuplicatesPage.test.tsx`. */
vi.mock("./AdminLayout.js", () => ({
  AdminLayout: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
}));

const { ENTITY_TABLE_LABEL, ACTION_LABEL, ACAO_GENERICA, ACTION_OPTIONS, rotuloDaAcao } =
  await import("./AdminAuditTrailPage.js");
const { AdminAuditTrailPage } = await import("./AdminAuditTrailPage.js");

/** Lido em build-time pelo Vite (`?raw`), não em runtime do Node — por isso não precisa de
 * `node:fs`/`node:path`/`process`, que o `tsconfig.app.json` do app (código de navegador) não tipa. */
const migrationFiles = import.meta.glob<string>("../../../../../packages/db/migrations/*.ts", {
  eager: true,
  import: "default",
  query: "?raw",
});

const AUDIT_FUNCTION = "audit_log_capture";
const TRIGGER_MARKER = "create trigger";
const LOOP_MARKER = "for (const table of ";
/** Janela generosa: a maior distância real entre `create trigger` e `execute function` nas
 * migrations de hoje é bem menor que isto — existe só para não varrer o arquivo inteiro. */
const WINDOW = 300;

/** Nome da tabela logo depois do `on` dentro da janela de UM `create trigger` — regex curta e
 * sem alternância/quantificador aberto, não tem como ter custo super-linear. */
function tableAfterOn(window: string): string | null {
  return /\bon\s+(\w+)/.exec(window)?.[1] ?? null;
}

/** `create trigger X after ... on TABELA ... execute function audit_log_capture*()` — forma
 * direta, usada pela maioria das migrations (`0016`, `0028`, `0088`...). */
function inlineAuditTables(src: string): string[] {
  const found: string[] = [];
  let from = 0;
  for (;;) {
    const start = src.indexOf(TRIGGER_MARKER, from);
    if (start === -1) break;
    from = start + TRIGGER_MARKER.length;
    const window = src.slice(start, start + WINDOW);
    if (!window.includes(AUDIT_FUNCTION)) continue;
    const table = tableAfterOn(window);
    if (table) found.push(table);
  }
  return found;
}

/** `for (const table of ARRAY) { create trigger ... on ${sql.raw(table)} ... }` — forma
 * templada por array, só em `0013`/`0015`: resolve `ARRAY` para os literais que ela contém. */
function loopAuditTables(src: string): string[] {
  const found: string[] = [];
  let from = 0;
  for (;;) {
    const start = src.indexOf(LOOP_MARKER, from);
    if (start === -1) break;
    const arrayNameStart = start + LOOP_MARKER.length;
    const arrayNameEnd = src.indexOf(")", arrayNameStart);
    from = arrayNameEnd + 1;
    const body = src.slice(arrayNameEnd, arrayNameEnd + WINDOW);
    if (!body.includes(AUDIT_FUNCTION) || !body.includes("${sql.raw(table)}")) continue;
    const arrayName = src.slice(arrayNameStart, arrayNameEnd);
    const arrayDef = new RegExp(`const\\s+${arrayName}\\s*=\\s*\\[([^\\]]*)\\]`).exec(src);
    const arrayBody = arrayDef?.[1];
    if (arrayBody === undefined) continue;
    for (const item of arrayBody.matchAll(/"(\w+)"/g)) {
      const table = item[1];
      if (table) found.push(table);
    }
  }
  return found;
}

/**
 * CMCRM-009 (QA F4, reteste R3, 10/11/2026) — mesma varredura usada para montar
 * `ENTITY_TABLE_OPTIONS`, repetida aqui como teste para não depender de alguém lembrar de
 * repeti-la à mão na próxima migration nova: toda tabela anexada a `audit_log_capture*` (direto
 * ou via `for (const table of ARRAY)` como em `0013`/`0015`) PRECISA ter uma entrada em
 * `ENTITY_TABLE_LABEL`, porque é exatamente esse valor — `tg_table_name`, gravado em
 * `audit_log.entity_table` — que a coluna "Registro"/"Tabela" da Trilha mostra.
 */
function auditedTablesFromMigrations(): Set<string> {
  const tables = new Set<string>();
  for (const src of Object.values(migrationFiles)) {
    for (const table of [...inlineAuditTables(src), ...loopAuditTables(src)]) {
      tables.add(table);
    }
  }
  return tables;
}

describe("ENTITY_TABLE_LABEL x triggers de auditoria reais (CMCRM-009, reteste R3)", () => {
  it("o filtro de tabelas não repete nenhuma tabela (junção de ramos)", async () => {
    const { ENTITY_TABLE_OPTIONS } = await import("./AdminAuditTrailPage.js");
    const valores = ENTITY_TABLE_OPTIONS.map((o) => o.value);
    expect(valores.filter((v, i) => valores.indexOf(v) !== i)).toEqual([]);
  });

  it("toda tabela que algum trigger audit_log_capture* grava tem rótulo pt-BR", () => {
    const audited = auditedTablesFromMigrations();
    // A varredura precisa achar pelo menos as tabelas do trigger genérico original — se isso
    // cair a zero, a regex parou de casar com o formato real das migrations, e o teste
    // passaria vazio por engano (falso positivo), não por cobertura real.
    expect(audited.size).toBeGreaterThan(30);

    const semRotulo = [...audited].filter((table) => !(table in ENTITY_TABLE_LABEL));
    expect(semRotulo, `tabela(s) sem rótulo: ${JSON.stringify(semRotulo)}`).toEqual([]);
  });
});

describe("Trilha de auditoria — nenhuma chave aparece crua (CMCRM-009, reteste R3)", () => {
  function entry(entityTable: string) {
    return {
      id: "11111111-1111-1111-1111-111111111111",
      actorUserId: null,
      actorUserName: "Ana Souza",
      action: "insert",
      entityTable,
      entityId: "22222222-2222-2222-2222-222222222222",
      changes: { old: null, new: { nome: "x" } },
      createdAt: "2026-11-10T10:00:00.000Z",
    };
  }

  it("tabela sem rótulo cai no genérico, nunca aparece crua", async () => {
    listAuditLogMock.mockResolvedValue({
      items: [entry("uma_tabela_nova_sem_rotulo")],
      page: 1,
      pageSize: 50,
      total: 1,
    });

    render(<AdminAuditTrailPage />);

    await waitFor(() => expect(screen.getByText("Registro do sistema")).toBeInTheDocument());
    expect(screen.queryByText("uma_tabela_nova_sem_rotulo")).not.toBeInTheDocument();
  });

  it("tabela nova desta rodada (copilot_messages) aparece traduzida, não crua", async () => {
    listAuditLogMock.mockResolvedValue({
      items: [entry("copilot_messages")],
      page: 1,
      pageSize: 50,
      total: 1,
    });

    render(<AdminAuditTrailPage />);

    await waitFor(() =>
      expect(screen.getAllByText("Mensagem do assistente")[0]).toBeInTheDocument(),
    );
    expect(screen.queryByText("copilot_messages")).not.toBeInTheDocument();
  });
});

/**
 * CMCRM-009 (QA F4, reteste R4, quinta rodada) — a coluna "Tabela" já tinha guarda (describe
 * acima); "O que mudou" não tinha nenhuma, e foi onde os quatro achados desta rodada
 * apareceram: nome de coluna cru (`updated_at`, `archived_at`, `password_changed_at`,
 * `stage_id`), papel cru (`org_admin`) e, dentro do diff de tabelas de IA, nome de ferramenta
 * interna (`list_opportunity_activities`, `query_pipeline_snapshot`) e chave de gráfico
 * (`topConcentration`). `findRawIdentifiers` (`shared/assertNoRawIdentifiers.ts`) é a MESMA
 * guarda usada em `AutonomyMeasurement.test.tsx` — varre a FORMA do identificador técnico, não
 * uma lista de nomes, porque é exatamente tratar "por amostra" que fez esta ser a quinta
 * rodada do mesmo defeito.
 */
describe('Trilha de auditoria — coluna "O que mudou" sem identificador técnico cru (CMCRM-009, reteste R4)', () => {
  let nextId = 0;

  function diffEntry(
    entityTable: string,
    before: Record<string, unknown>,
    after: Record<string, unknown>,
  ) {
    nextId += 1;
    return {
      id: `3333333${nextId}-3333-3333-3333-333333333333`,
      actorUserId: "44444444-4444-4444-4444-444444444444",
      actorUserName: "Ana Souza",
      action: "update",
      entityTable,
      entityId: "55555555-5555-5555-5555-555555555555",
      changes: { old: before, new: after },
      createdAt: "2026-11-10T10:00:00.000Z",
    };
  }

  it("papel org_admin aparece traduzido, nunca cru (achado real users.role)", async () => {
    listAuditLogMock.mockResolvedValue({
      items: [diffEntry("users", { role: "member" }, { role: "org_admin" })],
      page: 1,
      pageSize: 50,
      total: 1,
    });

    render(<AdminAuditTrailPage />);

    await waitFor(() =>
      expect(screen.getByText(/Administrador da Organização/)).toBeInTheDocument(),
    );
    expect(screen.queryByText(/org_admin/)).not.toBeInTheDocument();
  });

  it("nomes de coluna crus relatados nesta rodada saem traduzidos (updated_at/archived_at/password_changed_at/stage_id)", async () => {
    listAuditLogMock.mockResolvedValue({
      items: [
        diffEntry(
          "users",
          { archived_at: null, password_changed_at: "2026-01-01T00:00:00.000Z" },
          {
            archived_at: "2026-02-01T00:00:00.000Z",
            password_changed_at: "2026-02-01T00:00:00.000Z",
          },
        ),
        diffEntry("opportunities", { stage_id: "aaa" }, { stage_id: "bbb" }),
      ],
      page: 1,
      pageSize: 50,
      total: 2,
    });

    const { container } = render(<AdminAuditTrailPage />);

    await waitFor(() => expect(screen.getAllByText(/campo\(s\) alterado/)).toHaveLength(2));
    expect(screen.getByText(/Arquivado em/)).toBeInTheDocument();
    expect(screen.getByText(/Etapa:/)).toBeInTheDocument();
    expect(findRawIdentifiers(collectRenderedText(container))).toEqual([]);
  });

  it("conteúdo de IA (tool_trace/content de copilot_messages, blocks de ai_saved_analyses) nunca expõe nome de ferramenta ou chave de gráfico", async () => {
    listAuditLogMock.mockResolvedValue({
      items: [
        diffEntry(
          "copilot_messages",
          { content: "pergunta anterior", tool_trace: null },
          {
            content: "Rodei list_opportunity_activities e query_pipeline_snapshot para responder.",
            tool_trace: {
              calls: [{ name: "list_opportunity_activities" }, { name: "query_pipeline_snapshot" }],
            },
          },
        ),
        diffEntry(
          "ai_saved_analyses",
          { blocks: [] },
          { blocks: [{ type: "pie", data: { topConcentration: 0.82 } }] },
        ),
      ],
      page: 1,
      pageSize: 50,
      total: 2,
    });

    const { container } = render(<AdminAuditTrailPage />);

    await waitFor(() => expect(screen.getAllByText(/campo\(s\) alterado/)).toHaveLength(2));
    expect(screen.queryByText(/list_opportunity_activities/)).not.toBeInTheDocument();
    expect(screen.queryByText(/query_pipeline_snapshot/)).not.toBeInTheDocument();
    expect(screen.queryByText(/topConcentration/)).not.toBeInTheDocument();
    expect(findRawIdentifiers(collectRenderedText(container))).toEqual([]);
  });

  it("campo sem entrada no mapa cai no rótulo genérico, nunca na chave crua (fallback estrutural)", async () => {
    listAuditLogMock.mockResolvedValue({
      items: [
        diffEntry(
          "economic_groups",
          { um_campo_novo_nunca_mapeado: "x" },
          { um_campo_novo_nunca_mapeado: "y" },
        ),
      ],
      page: 1,
      pageSize: 50,
      total: 1,
    });

    render(<AdminAuditTrailPage />);

    // Sem rótulo é coluna técnica: "Dado interno", nunca o nome da coluna (25/12/2026).
    await waitFor(() => expect(screen.getByText(/Dado interno: x → y/)).toBeInTheDocument());
    expect(screen.queryByText(/Outro campo/)).not.toBeInTheDocument();
    expect(screen.queryByText(/um_campo_novo_nunca_mapeado/)).not.toBeInTheDocument();
  });

  it("GUARDA: nenhum identificador técnico (snake_case ou camelCase) sobra no texto renderizado de toda a Trilha", async () => {
    listAuditLogMock.mockResolvedValue({
      items: [
        diffEntry(
          "users",
          { role: "member", password_changed_at: null },
          { role: "org_admin", password_changed_at: "2026-02-01T00:00:00.000Z" },
        ),
        diffEntry(
          "opportunities",
          { stage_id: "aaa", archived_at: null },
          { stage_id: "bbb", archived_at: "2026-02-01T00:00:00.000Z" },
        ),
        diffEntry(
          "copilot_messages",
          { content: "x", tool_trace: null },
          {
            content: "chamei query_pipeline_snapshot",
            tool_trace: { tool: "list_opportunity_activities" },
          },
        ),
        diffEntry("ai_saved_analyses", { blocks: [] }, { blocks: [{ topConcentration: 1 }] }),
      ],
      page: 1,
      pageSize: 50,
      total: 4,
    });

    const { container } = render(<AdminAuditTrailPage />);

    await waitFor(() => expect(screen.getAllByText(/campo\(s\) alterado/)).toHaveLength(4));
    expect(findRawIdentifiers(collectRenderedText(container))).toEqual([]);
  });

  /**
   * CMCRM-009 (6ª volta) / CMCRM-F4-R5-001 — o R4 rotulou as CHAVES do diff, mas os VALORES
   * seguiam crus: status de proposta ("rascunho → aguardando_aprovacao") e data ISO
   * ("2026-11-10T13:18:41…+00:00" em "Atualizado em"). A fixture não tinha esses diffs, então a
   * guarda não pegou. Aqui entram status de proposta, de oportunidade, datas ISO (com hora e só
   * data) e um enum desconhecido em snake_case; além de `findRawIdentifiers`, afirma-se que
   * nenhuma data ISO sobra no texto renderizado.
   */
  it("GUARDA (valores): status, datas ISO e enum desconhecido saem formatados, nunca crus", async () => {
    listAuditLogMock.mockResolvedValue({
      items: [
        diffEntry(
          "proposals",
          { status: "rascunho", updated_at: "2026-11-09T09:00:00.000Z" },
          { status: "aguardando_aprovacao", updated_at: "2026-11-10T13:18:41.123456+00:00" },
        ),
        diffEntry("proposals", { status: "aguardando_aprovacao" }, { status: "enviada" }),
        diffEntry("opportunities", { status: "aberta" }, { status: "ganha" }),
        diffEntry(
          "opportunities",
          { expected_close_date: "2026-11-30" },
          { expected_close_date: "2026-12-15" },
        ),
        diffEntry("economic_groups", { status: "em_analise_nova" }, { status: "revisao_pendente" }),
        diffEntry(
          "opportunities",
          { awaiting_comercial_response: true },
          { awaiting_comercial_response: false },
        ),
        diffEntry(
          "opportunities",
          { latest_proposal_summary: "Proposta v1 • Rascunho • R$ 2.400,80" },
          { latest_proposal_summary: "Proposta v2 • Enviada • R$ 2.400,80" },
        ),
        diffEntry("users", { status: "convite-pendente" }, { status: "ativo" }),
        diffEntry(
          "opportunities",
          { stage_id: "9f1c2b7e-3a4d-4e5f-8a6b-0c1d2e3f4a5b" },
          { stage_id: "A0B1C2D3-E4F5-4a6b-9c7d-8e9f0a1b2c3d" },
        ),
      ],
      page: 1,
      pageSize: 50,
      total: 9,
    });

    const { container } = render(<AdminAuditTrailPage />);

    await waitFor(() => expect(screen.getAllByText(/campo\(s\) alterado/)).toHaveLength(9));
    const text = collectRenderedText(container);
    expect(text).toContain("Rascunho → Aguardando aprovação");
    expect(text).toContain("Aguardando aprovação → Enviada");
    expect(text).toContain("Aberta → Ganha");
    expect(text).toContain("10/11/2026, 10:18");
    expect(text).toContain("30/11/2026 → 15/12/2026");
    expect(text).toContain("Em analise nova → Revisao pendente");
    expect(text).toContain("Aguardando resposta do comercial: Sim → Não");
    expect(text).toContain("Última proposta: Proposta v1 • Rascunho");
    expect(text).toContain("Status: Convite pendente → Ativo");
    expect(text).not.toMatch(/\b(true|false)\b/);
    expect(text).not.toContain("Outro campo");
    expect(text).toContain("registro vinculado → registro vinculado");
    expect(text).not.toMatch(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i);
    expect(text).not.toMatch(/\d{4}-\d{2}-\d{2}T/);
    expect(findRawIdentifiers(text)).toEqual([]);
  });

  /**
   * Prova que a guarda falha de verdade (ordem do contrato): a função abaixo é a mesma usada
   * nos testes de render acima — prová-la isolada, com um identificador cru de propósito,
   * mostra o teste FALHANDO antes de ser revertida (registrado no retorno desta tarefa, não
   * mantido no código: deixar uma asserção que espera falha seria o próprio defeito).
   */
  it("a guarda realmente pega identificador técnico cru, nas duas formas", () => {
    expect(findRawIdentifiers("Etapa: stage_id → def")).toEqual(["stage_id"]);
    expect(findRawIdentifiers("chamei list_opportunity_activities")).toEqual([
      "list_opportunity_activities",
    ]);
    expect(findRawIdentifiers("chave topConcentration no gráfico")).toEqual(["topConcentration"]);
    expect(findRawIdentifiers("Etapa: Novo → Qualificado")).toEqual([]);
  });
});

/**
 * CRM-F (G-04) — o teste-guarda por TABELA não pegava AÇÃO: `privacy.subject_purge` e `cmiam.*`
 * saíam crus na coluna "Ação". Esta varredura lê o código que EMITE ação (API e worker) e falha
 * citando a ação sem rótulo.
 */
const fontesDeAcao = import.meta.glob<string>(
  [
    "../../../../api/src/**/*.ts",
    "!../../../../api/src/**/*.test.ts",
    "!../../../../api/src/**/*.spec.ts",
    "../../../../../infra/temporal/src/**/*.ts",
    "!../../../../../infra/temporal/src/**/*.test.ts",
  ],
  { eager: true, import: "default", query: "?raw" },
);

const ACAO_EXPLICITA =
  /["'`]((?:auth|cmiam|privacy|platform|contingency)\.[a-z_]+(?:\.[a-z_]+)*)["'`]/g;

function acoesEmitidasNoCodigo(): Set<string> {
  const achadas = new Set<string>();
  for (const codigo of Object.values(fontesDeAcao))
    for (const m of codigo.matchAll(ACAO_EXPLICITA)) achadas.add(m[1]!);
  return achadas;
}

describe("ACTION_LABEL x ações explícitas emitidas (CRM-F, G-04)", () => {
  it("toda ação emitida no código tem rótulo pt-BR", () => {
    const emitidas = acoesEmitidasNoCodigo();
    // A varredura precisa achar as ações conhecidas — se cair a zero a regex parou de casar.
    expect(emitidas.size).toBeGreaterThan(20);
    expect(emitidas.has("privacy.subject_purge")).toBe(true);
    const semRotulo = [...emitidas].filter((acao) => !(acao in ACTION_LABEL));
    expect(semRotulo, `ação(ões) sem rótulo: ${JSON.stringify(semRotulo)}`).toEqual([]);
  });

  it("CRM-FINAL1 D7: a entrada pelo CMIaM e os eventos de acesso/plataforma têm rótulo, não 'Evento do sistema'", () => {
    expect(rotuloDaAcao("auth.cmiam.login")).toBe("Entrada pelo CMIaM");
    expect(rotuloDaAcao("auth.cmiam.grant_rejected")).toBe("Entrada pelo CMIaM recusada");
    expect(rotuloDaAcao("platform.heartbeat")).toBe("Evento da plataforma");
    expect(rotuloDaAcao("auth.local.qualquer")).not.toBe(ACAO_GENERICA);
  });

  it("CRM-FINAL1 D7: evento de entrada no registro de usuário diz QUEM entrou, não 'Registro sem nome'", async () => {
    listAuditLogMock.mockResolvedValue({
      items: [
        {
          id: "e1",
          actorUserId: "u1",
          actorUserName: "Marcos Lima",
          action: "auth.cmiam.login",
          entityTable: "users",
          entityId: "u1",
          changes: { result: "ok", method: "cmiam" } as never,
          createdAt: "2026-12-08T00:17:15.000Z",
        },
      ],
      page: 1,
      pageSize: 50,
      total: 1,
    });
    render(<AdminAuditTrailPage />);
    expect(await screen.findByText("Entrada pelo CMIaM")).toBeInTheDocument();
    expect(screen.queryByText("Registro sem nome")).not.toBeInTheDocument();
    expect(screen.queryByText("Evento do sistema")).not.toBeInTheDocument();
  });

  it("ação desconhecida cai em 'Evento do sistema'; sufixo variável tem rótulo por prefixo", () => {
    expect(rotuloDaAcao("uma.acao.nova")).toBe(ACAO_GENERICA);
    expect(rotuloDaAcao("cmiam.refused.rate_limited")).toBe("Pedido do CMIaM recusado");
    expect(rotuloDaAcao("insert")).toBe("Criação");
  });
});

describe("Trilha de auditoria — eliminação de titular (CRM-F, G-04)", () => {
  it("privacy.subject_purge: rótulo em português e resumo sem JSON cru", async () => {
    listAuditLogMock.mockResolvedValue({
      items: [
        {
          id: "11111111-1111-1111-1111-111111111111",
          actorUserId: null,
          actorUserName: null,
          action: "privacy.subject_purge",
          entityTable: "privacy_subject_purge",
          entityId: "33333333-3333-3333-3333-333333333333",
          changes: {
            old: null,
            new: {
              purgeId: "33333333-3333-3333-3333-333333333333",
              deleted: { audit_log: 4 },
              anonymized: { audit_log: 2 },
              deletedTotal: 4,
              anonymizedTotal: 2,
            },
          },
          createdAt: "2026-12-07T10:00:00.000Z",
        },
      ],
      page: 1,
      pageSize: 50,
      total: 1,
    });
    render(<AdminAuditTrailPage />);
    await waitFor(() =>
      expect(screen.getAllByText("Eliminação de titular (LGPD)").length).toBeGreaterThan(0),
    );
    const texto = collectRenderedText(document.body);
    expect(
      screen.getByText(/4 registro\(s\) de auditoria eliminado\(s\) e 2 anonimizado\(s\)/),
    ).toBeInTheDocument();
    expect(texto).not.toContain("{");
    expect(texto).not.toContain("privacy.subject_purge");
    expect(texto).not.toContain("purgeId");
  });
});

/** K-CRM-D (D-3, D-8): a coluna "Registro" mostra o NOME; a dica diz as alterações em frase. */
describe("Trilha de auditoria — registro por nome e dica em frase (K-CRM-D, D-3/D-8)", () => {
  const ID = "9a8b7c6d-1111-2222-3333-444455556666";

  function linha(changes: {
    old: Record<string, unknown> | null;
    new: Record<string, unknown> | null;
  }) {
    return {
      id: "66666666-6666-6666-6666-666666666666",
      actorUserId: null,
      actorUserName: "Ana Souza",
      action: "update",
      entityTable: "companies",
      entityId: ID,
      changes,
      createdAt: "2026-11-10T10:00:00.000Z",
    };
  }

  it("D-3: a coluna Registro mostra o nome, sem o ID em lugar nenhum", async () => {
    listAuditLogMock.mockResolvedValue({
      items: [
        linha({ old: { name: "Acme Ltda", city: "A" }, new: { name: "Acme Ltda", city: "B" } }),
      ],
      page: 1,
      pageSize: 50,
      total: 1,
    });
    render(<AdminAuditTrailPage />);
    const celula = await screen.findByText("Acme Ltda");
    expect(celula).not.toHaveAttribute("title");
    expect(screen.queryByText(/9a8b7c6d/)).not.toBeInTheDocument();
  });

  it("D-3: sem nome no diff, diz 'Registro sem nome' (nunca pedaço de uuid)", async () => {
    listAuditLogMock.mockResolvedValue({
      items: [{ ...linha({ old: { city: "A" }, new: { city: "B" } }), entityTable: "tabela_nova" }],
      page: 1,
      pageSize: 50,
      total: 1,
    });
    render(<AdminAuditTrailPage />);
    expect(await screen.findByText("Registro sem nome")).toBeInTheDocument();
    expect(screen.queryByText(/9a8b7c6d/)).not.toBeInTheDocument();
  });

  it("D-8: a dica do resumo é frase, nunca o JSON do diff", async () => {
    listAuditLogMock.mockResolvedValue({
      items: [linha({ old: { name: "Acme", city: "A" }, new: { name: "Acme", city: "B" } })],
      page: 1,
      pageSize: 50,
      total: 1,
    });
    const { container } = render(<AdminAuditTrailPage />);
    await screen.findByText("Acme");
    const dicas = [...container.querySelectorAll("[title]")].map(
      (el) => el.getAttribute("title") ?? "",
    );
    expect(dicas.some((dica) => dica.includes("{") || dica.includes('"'))).toBe(false);
  });
});

/** CRM-FINAL2 D2: todo tipo de registro da trilha tem rótulo e nome legível. */
describe("nomeDoRegistro por classe de tabela", () => {
  it("itens de proposta e de aprovação, e as demais tabelas sem name/title, dizem o nome", async () => {
    const { nomeDoRegistro, ENTITY_TABLE_LABEL, REGISTRO_SEM_NOME } =
      await import("./AdminAuditTrailPage.js");
    const nome = (entityTable: string, novo: Record<string, unknown>) =>
      nomeDoRegistro(
        { old: null, new: novo },
        { action: "insert", entityTable, actorUserName: null },
      );
    expect(nome("proposal_items", { description: "Switch 24p PoE" })).toBe("Switch 24p PoE");
    expect(nome("approval_items", { label: "Desconto de 18%" })).toBe("Desconto de 18%");
    expect(nome("proposals", { version: 3 })).toBe("Proposta v3");
    expect(nome("documents", { file_name: "proposta.pdf" })).toBe("proposta.pdf");
    expect(nome("sales_targets", { label: "Meta de dezembro" })).toBe("Meta de dezembro");
    expect(nome("approval_tiers", { level: 2 })).toBe("Nível 2");
    // sem o campo-nome na linha, o tipo do registro diz o que é — nunca "Registro sem nome"
    for (const tabela of Object.keys(ENTITY_TABLE_LABEL)) {
      expect(nome(tabela, { qualquer: 1 })).not.toBe(REGISTRO_SEM_NOME);
    }
    // tabela que a tela nem conhece segue com o texto neutro
    expect(nome("tabela_nova", { qualquer: 1 })).toBe(REGISTRO_SEM_NOME);
  });
});

describe("CRM-AUDIT48b: as 55 tabelas da migration 0154 têm rótulo e nome legível", () => {
  const fonte = Object.entries(migrationFiles).find(([caminho]) =>
    caminho.includes("0154_audit_coverage_all_tenant_tables"),
  )?.[1];
  const tabelas = [...(fonte ?? "").matchAll(/tabela: "(\w+)"/g)].map((m) => m[1] as string);

  it("a lista da migration tem 55 tabelas e todas têm rótulo pt-BR", () => {
    expect(tabelas).toHaveLength(55);
    const semRotulo = tabelas.filter((tabela) => !(tabela in ENTITY_TABLE_LABEL));
    expect(semRotulo, `sem rótulo: ${JSON.stringify(semRotulo)}`).toEqual([]);
  });

  it("nenhuma das 55 cai em 'Registro sem nome', mesmo sem campo-nome na linha", async () => {
    const { nomeDoRegistro, REGISTRO_SEM_NOME } = await import("./AdminAuditTrailPage.js");
    for (const tabela of tabelas) {
      const nome = nomeDoRegistro(
        { old: null, new: { id: "11111111-1111-1111-1111-111111111111", organization_id: "x" } },
        { action: "insert", entityTable: tabela, actorUserName: null },
      );
      expect(nome, tabela).not.toBe(REGISTRO_SEM_NOME);
    }
  });
});

describe("Trilha de auditoria — gente primeiro e nome no lugar de identificador", () => {
  it("abre no que pessoas fizeram e mostra o nome que a API resolveu", async () => {
    const etapa = "33333333-3333-3333-3333-333333333333";
    listAuditLogMock.mockResolvedValue({
      items: [
        {
          id: "11111111-1111-1111-1111-111111111111",
          actorUserId: "u",
          actorUserName: "Ana Souza",
          action: "update",
          entityTable: "opportunities",
          entityId: "22222222-2222-2222-2222-222222222222",
          changes: { old: { stage_id: null }, new: { stage_id: etapa } },
          createdAt: "2026-11-10T10:00:00.000Z",
        },
      ],
      names: { [etapa]: "Proposta", "22222222-2222-2222-2222-222222222222": "Portal Acme" },
      page: 1,
      pageSize: 50,
      total: 1,
    });
    render(<AdminAuditTrailPage />);
    expect(await screen.findByText("Portal Acme")).toBeInTheDocument();
    expect(screen.getByText(/Etapa: — → Proposta/)).toBeInTheDocument();
    expect(listAuditLogMock).toHaveBeenLastCalledWith(
      expect.objectContaining({ autor: "pessoas" }),
    );
  });
});

describe("R11-08: retomada da ocultação e descarte da solicitação", () => {
  it("têm nomes distintos na lista e no filtro", () => {
    const pares = [
      ["privacy.erasure_resumed", "Ocultação retomada"],
      ["privacy.erasure_demand_discarded", "Solicitação de ocultação descartada"],
    ] as const;
    for (const [acao, nome] of pares) {
      expect(rotuloDaAcao(acao)).toBe(nome);
      expect(ACTION_OPTIONS).toContainEqual({ value: acao, label: nome });
    }
  });
});

/** LOTE16 (PAR-TELA-F): os três códigos vistos na tela e o identificador só no detalhe recolhido. */
describe("Trilha de auditoria — código e referência só no detalhe técnico", () => {
  const REF = "cmcrm-1-0f8fad5b-d9cb-469f-a165-70867728950e";
  const linha = (id: string, entityTable: string, dados: Record<string, unknown>) => ({
    id,
    actorUserId: null,
    actorUserName: "Ana Souza",
    action: "insert",
    entityTable,
    entityId: "22222222-2222-2222-2222-222222222222",
    changes: { old: null, new: dados },
    createdAt: "2027-01-01T10:00:00.000Z",
  });

  it("mostra o nome em português e só revela o código quando o detalhe abre", async () => {
    listAuditLogMock.mockResolvedValue({
      items: [
        linha("a", "notifications", { kind: "presales_demand" }),
        linha("b", "automation_runs", { trigger_event: "opportunity.created" }),
        linha("c", "presales_demands", { demand_ref: REF, search_vector: "x" }),
      ],
      total: 3,
      page: 1,
      pageSize: 50,
    });
    render(<AdminAuditTrailPage />);
    await screen.findByText("Demanda de CMPCP nº 1");
    expect(screen.getAllByText("Demanda de CMPCP").length).toBeGreaterThan(0);
    expect(screen.getByText("Oportunidade cadastrada")).toBeInTheDocument();
    for (const cru of [/presales_demand/, /opportunity\.created/, /cmcrm-1-/])
      expect(screen.queryByText(cru)).toBeNull();
    const detalhe = screen.getAllByText("Detalhe técnico")[2]!.closest("details")!;
    expect(detalhe.open).toBe(false);
    detalhe.open = true;
    fireEvent(detalhe, new Event("toggle"));
    expect(await screen.findByText(`demand_ref: ${REF}`)).toBeInTheDocument();
  });
});

/** REV16 B1: em criação e exclusão, coluna sem nome aparece no detalhe técnico. */
describe("Trilha de auditoria — coluna sem rótulo em criação e exclusão", () => {
  it.each(["new", "old"] as const)("lista a coluna no detalhe (%s)", async (lado) => {
    listAuditLogMock.mockResolvedValue({
      items: [
        {
          id: "a",
          actorUserId: null,
          actorUserName: "Ana Souza",
          action: lado === "new" ? "insert" : "delete",
          entityTable: "presales_demands",
          entityId: "22222222-2222-2222-2222-222222222222",
          changes: { old: null, new: null, [lado]: { coluna_sem_nome: 7, search_vector: "x" } },
          createdAt: "2027-01-01T10:00:00.000Z",
        },
      ],
      total: 1,
      page: 1,
      pageSize: 50,
    });
    render(<AdminAuditTrailPage />);
    const detalhe = (await screen.findByText("Detalhe técnico")).closest("details")!;
    detalhe.open = true;
    fireEvent(detalhe, new Event("toggle"));
    expect(await screen.findByText("coluna_sem_nome: 7")).toBeInTheDocument();
    expect(screen.queryByText(/search_vector/)).toBeNull();
  });
});
