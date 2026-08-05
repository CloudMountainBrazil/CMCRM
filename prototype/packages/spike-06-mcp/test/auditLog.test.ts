import { describe, it, expect, afterEach } from "vitest";
import { existsSync, unlinkSync } from "node:fs";
import { appendAuditEntry, readAuditLog } from "../src/server/auditLog.js";

const TEST_PATH = "./data/mcp-audit-log.test.jsonl";

afterEach(() => {
  if (existsSync(TEST_PATH)) unlinkSync(TEST_PATH);
});

describe("auditLog", () => {
  it("grava e lê entradas via JSONL append-only", () => {
    appendAuditEntry({ ts: new Date().toISOString(), requestId: "r1", organizationId: "org-acme", actorClientId: "c1", toolName: "listOpportunities", outcome: "tool_ok", detail: { ok: true } }, TEST_PATH);
    appendAuditEntry({ ts: new Date().toISOString(), requestId: "r2", organizationId: "org-globex", actorClientId: "c2", toolName: "getOpportunity", outcome: "tool_error", detail: { error: "not found" } }, TEST_PATH);

    const entries = readAuditLog(TEST_PATH);
    expect(entries).toHaveLength(2);
    expect(entries[0]!.organizationId).toBe("org-acme");
    expect(entries[1]!.outcome).toBe("tool_error");
  });

  it("sanitiza o detail antes de gravar (nunca segredo em texto puro)", () => {
    appendAuditEntry(
      { ts: new Date().toISOString(), requestId: "r3", organizationId: "org-acme", actorClientId: "c1", toolName: "x", outcome: "tool_ok", detail: { apiKey: "sk-super-secret-nao-pode-vazar" } },
      TEST_PATH,
    );
    const entries = readAuditLog(TEST_PATH);
    const raw = JSON.stringify(entries);
    expect(raw).not.toContain("sk-super-secret-nao-pode-vazar");
  });
});
