import { mensagemDeCarregamento } from "../../shared/mensagens.js";
import { InlineError } from "../../shared/InlineError.js";
import { useState } from "react";
import { Button, EmptyState, Select, SkeletonStack } from "./ui.js";
import { listAuditLog, type AuditLogEntryDto } from "../../api/audit.js";
import { AdminLayout } from "./AdminLayout.js";
import { useAsyncData } from "../../shared/useAsyncData.js";
import { formatEventTimestamp } from "../../shared/datetime.js";

export const ACTION_LABEL: Record<string, string> = {
  insert: "Criação",
  update: "Edição",
  delete: "Exclusão",
};
const PAGE_SIZE = 50;

/** Radix `Select.Item` proíbe `value=""` (reservado internamente para "limpar seleção") — sentinelas não vazias, convertidas para `undefined` só na chamada da API (ver `listAuditLog`). */
const ALL_TABLES = "todas-tabelas";
const ALL_ACTIONS = "todas-acoes";

const ENTITY_TABLE_OPTIONS = [
  { value: ALL_TABLES, label: "Todas as tabelas" },
  { value: "companies", label: "Empresas" },
  { value: "people", label: "Pessoas" },
  { value: "company_people", label: "Vínculos empresa-pessoa" },
  { value: "leads", label: "Leads" },
  { value: "opportunities", label: "Oportunidades" },
  { value: "tasks", label: "Tarefas" },
  { value: "activities", label: "Atividades" },
  { value: "communications", label: "Comunicações" },
  { value: "meetings", label: "Reuniões" },
  { value: "documents", label: "Documentos" },
  { value: "products", label: "Produtos" },
  { value: "proposals", label: "Propostas" },
  { value: "proposal_items", label: "Itens de proposta" },
  { value: "approvals", label: "Aprovações" },
  { value: "approval_items", label: "Itens de aprovação" },
  { value: "teams", label: "Equipes" },
  { value: "users", label: "Usuários" },
  { value: "ai_knowledge_entries", label: "Base de conhecimento" },
  { value: "ai_action_undo_log", label: "Desfazer ação de IA" },
];

const ENTITY_TABLE_LABEL: Record<string, string> = Object.fromEntries(
  ENTITY_TABLE_OPTIONS.filter((opt) => opt.value !== ALL_TABLES).map((opt) => [
    opt.value,
    opt.label,
  ]),
);

const ACTION_OPTIONS = [
  { value: ALL_ACTIONS, label: "Todas as ações" },
  { value: "insert", label: "Criação" },
  { value: "update", label: "Edição" },
  { value: "delete", label: "Exclusão" },
];

/**
 * Resumo legível de `{old, new}` sem despejar o JSON cru: lista os campos que mudaram entre
 * `old`/`new` (ou só as chaves presentes em criação/exclusão). Exportada (doc 12 Fase 4) para
 * reuso na aba "Histórico" da Empresa 360 — mesma formatação, sem duplicar a lógica.
 */
export function summarizeChanges(changes: AuditLogEntryDto["changes"]): {
  summary: string;
  title: string;
} {
  const { old: before, new: after } = changes;
  if (before && after) {
    const keys = Object.keys(after).filter(
      (key) =>
        key !== "search_vector" && JSON.stringify(after[key]) !== JSON.stringify(before[key]),
    );
    if (keys.length === 0)
      return { summary: "Sem alteração de campo visível", title: JSON.stringify(changes) };
    const preview = keys
      .slice(0, 3)
      .map((key) => `${key}: ${formatFieldValue(before[key])} → ${formatFieldValue(after[key])}`)
      .join("; ");
    return {
      summary: `${keys.length} campo(s) alterado(s) — ${preview}${keys.length > 3 ? "…" : ""}`,
      title: JSON.stringify(changes, null, 2),
    };
  }
  if (after)
    return {
      summary: `Registro criado (${Object.keys(after).length} campos)`,
      title: JSON.stringify(changes, null, 2),
    };
  if (before)
    return {
      summary: `Registro excluído (${Object.keys(before).length} campos)`,
      title: JSON.stringify(changes, null, 2),
    };
  return { summary: "—", title: "" };
}

export function formatFieldValue(value: unknown): string {
  if (value === null || value === undefined) return "—";
  if (typeof value === "object") return JSON.stringify(value).slice(0, 40);
  return String(value).slice(0, 40);
}

/**
 * `/app/admin/audit-trail` (doc 10 §3 Fase 11) — trilha de auditoria GERAL do sistema
 * (empresas, oportunidades, propostas, aprovações etc.), gravada por trigger de banco
 * (`audit_log_capture()`, migration 0013), nunca por código de aplicação. Distinta de
 * `AdminAuditPage.tsx` (`/app/admin/audit`, Fase 10), que é a trilha de execuções/sugestões
 * de agente de IA — escopo diferente e intencional, não tocado aqui.
 */
export function AdminAuditTrailPage() {
  const [page, setPage] = useState(1);
  const [entityTable, setEntityTable] = useState(ALL_TABLES);
  const [action, setAction] = useState(ALL_ACTIONS);

  /**
   * Fase 2.5 (doc 18 §2.5 item 2): migrado de `useEffect` (sem guarda de `cancelled` —
   * respostas fora de ordem podiam se sobrescrever, achado real corrigido de graça pela
   * migração: `useAsyncData` já ignora respostas de gerações antigas) para `useAsyncData`.
   */
  const auditQuery = useAsyncData<{ items: AuditLogEntryDto[]; total: number }>(async () => {
    try {
      const result = await listAuditLog({
        entityTable: entityTable === ALL_TABLES ? undefined : entityTable,
        action: action === ALL_ACTIONS ? undefined : action,
        page,
        pageSize: PAGE_SIZE,
      });
      return { items: result.items, total: result.total };
    } catch (err) {
      throw new Error(mensagemDeCarregamento(err, "a trilha de auditoria"), { cause: err });
    }
  }, [entityTable, action, page]);
  const entries = auditQuery.data?.items ?? [];
  const total = auditQuery.data?.total ?? 0;
  const loading = auditQuery.loading;
  const error = auditQuery.error?.message ?? null;

  const totalPages = Math.max(1, Math.ceil(total / PAGE_SIZE));

  return (
    <AdminLayout
      active="auditoria-geral"
      title="Trilha de auditoria"
      publishTitle
      description="Registro imutável de criação/edição/exclusão de dado real da organização — gravado automaticamente pelo sistema, nunca editável."
      actions={
        <div className="flex gap-2">
          <Select
            aria-label="Filtrar por tabela"
            value={entityTable}
            onValueChange={(value) => {
              setPage(1);
              setEntityTable(value);
            }}
            options={ENTITY_TABLE_OPTIONS}
            className="w-44"
          />
          <Select
            aria-label="Filtrar por ação"
            value={action}
            onValueChange={(value) => {
              setPage(1);
              setAction(value);
            }}
            options={ACTION_OPTIONS}
            className="w-44"
          />
        </div>
      }
    >
      {loading ? (
        <SkeletonStack />
      ) : error ? (
        <InlineError message={error} />
      ) : entries.length === 0 ? (
        <EmptyState
          title="Nenhum registro de auditoria ainda"
          description="A trilha aparece aqui conforme empresas, oportunidades, propostas e demais dados reais são criados/editados/excluídos."
        />
      ) : (
        <div className="flex flex-col gap-2">
          <div className="overflow-x-auto rounded-lg border border-border bg-surface">
            <table className="w-full font-sans text-xs">
              <thead>
                <tr className="border-b border-border text-left text-text-muted">
                  <th className="px-3 py-2 type-th text-text-muted">Quando</th>
                  <th className="px-3 py-2 type-th text-text-muted">Quem</th>
                  <th className="px-3 py-2 type-th text-text-muted">Ação</th>
                  <th className="px-3 py-2 type-th text-text-muted">Tabela</th>
                  <th className="px-3 py-2 type-th text-text-muted">Registro</th>
                  <th className="px-3 py-2 type-th text-text-muted">O que mudou</th>
                </tr>
              </thead>
              <tbody>
                {entries.map((entry) => {
                  const { summary, title } = summarizeChanges(entry.changes);
                  return (
                    <tr key={entry.id} className="border-b border-border last:border-0">
                      <td className="px-3 py-2 font-mono text-text-muted">
                        {formatEventTimestamp(entry.createdAt)}
                      </td>
                      <td className="px-3 py-2 text-text">{entry.actorUserName ?? "Sistema"}</td>
                      <td className="px-3 py-2 text-text-soft">
                        {ACTION_LABEL[entry.action] ?? entry.action}
                      </td>
                      <td className="px-3 py-2 text-text-soft">
                        {ENTITY_TABLE_LABEL[entry.entityTable] ?? entry.entityTable}
                      </td>
                      <td className="px-3 py-2 font-mono text-text-muted" title={entry.entityId}>
                        {entry.entityId.slice(0, 8)}…
                      </td>
                      <td className="max-w-md truncate px-3 py-2 text-text-soft" title={title}>
                        {summary}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          <div className="flex items-center justify-between">
            <span className="type-aux text-text-muted">
              Página {page} de {totalPages} — {total} registro(s)
            </span>
            <div className="flex gap-1.5">
              <Button
                variant="secondary"
                className="px-2.5 py-1 type-button-sm"
                onClick={() => setPage((p) => Math.max(1, p - 1))}
                disabled={page <= 1}
              >
                Anterior
              </Button>
              <Button
                variant="secondary"
                className="px-2.5 py-1 type-button-sm"
                onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                disabled={page >= totalPages}
              >
                Próxima
              </Button>
            </div>
          </div>
        </div>
      )}
    </AdminLayout>
  );
}
