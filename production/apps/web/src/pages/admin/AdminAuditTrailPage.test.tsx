import { readFileSync, readdirSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";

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

const { ENTITY_TABLE_LABEL } = await import("./AdminAuditTrailPage.js");
const { AdminAuditTrailPage } = await import("./AdminAuditTrailPage.js");

/** `process.cwd()` do vitest é a raiz de `apps/web` (vitest.config.ts mora lá) — `import.meta.url`
 * não serve aqui porque o jsdom/vite reescreve o id do módulo sem o esquema `file://`. */
function migrationsDir(): string {
  return resolve(process.cwd(), "../../packages/db/migrations");
}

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
    if (!arrayDef) continue;
    for (const item of arrayDef[1].matchAll(/"(\w+)"/g)) {
      found.push(item[1]);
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
  const dir = migrationsDir();
  const files = readdirSync(dir).filter((f) => f.endsWith(".ts"));
  const tables = new Set<string>();
  for (const file of files) {
    const src = readFileSync(`${dir}/${file}`, "utf8");
    for (const table of [...inlineAuditTables(src), ...loopAuditTables(src)]) {
      tables.add(table);
    }
  }
  return tables;
}

describe("ENTITY_TABLE_LABEL x triggers de auditoria reais (CMCRM-009, reteste R3)", () => {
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

    await waitFor(() => expect(screen.getByText("Mensagem do assistente")).toBeInTheDocument());
    expect(screen.queryByText("copilot_messages")).not.toBeInTheDocument();
  });
});
