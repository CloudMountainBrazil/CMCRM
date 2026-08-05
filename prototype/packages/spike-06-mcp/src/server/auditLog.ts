import { appendFileSync, existsSync, mkdirSync, readFileSync } from "node:fs";
import { dirname } from "node:path";
import { sanitizeObjectForLog } from "spike-05-ai-runtime/src/security/sanitize.js";

// Trilha de auditoria real da fronteira MCP (doc06 §22 Spike09 "audit") - JSONL append-only,
// mesmo padrão de "nunca guardar segredo em texto puro" do RunTrace do Spike 5
// (src/agents/trace.ts): todo `detail` passa por `sanitizeObjectForLog` antes de virar linha no
// arquivo. Protótipo file-backed; no Gate F vira o mesmo sink de observabilidade que já recebe
// logs/vulnerabilidades do CMSaaS (doc07 §2.19 item 4), não um mecanismo novo.
export type AuditOutcome = "tool_ok" | "tool_error" | "auth_rejected";

export interface AuditEntry {
  ts: string;
  requestId: string;
  organizationId: string | null;
  actorClientId: string | null;
  toolName: string | null;
  outcome: AuditOutcome;
  detail: unknown;
  mcpProtocolVersion?: string;
}

const DEFAULT_PATH = process.env.MCP_AUDIT_LOG_PATH ?? "./data/mcp-audit-log.jsonl";

export function appendAuditEntry(entry: AuditEntry, path: string = DEFAULT_PATH): void {
  const dir = dirname(path);
  if (!existsSync(dir)) mkdirSync(dir, { recursive: true });
  const sanitized: AuditEntry = { ...entry, detail: sanitizeObjectForLog(entry.detail) };
  appendFileSync(path, JSON.stringify(sanitized) + "\n", "utf8");
}

export function readAuditLog(path: string = DEFAULT_PATH): AuditEntry[] {
  if (!existsSync(path)) return [];
  return readFileSync(path, "utf8")
    .split("\n")
    .filter((line) => line.trim().length > 0)
    .map((line) => JSON.parse(line) as AuditEntry);
}
