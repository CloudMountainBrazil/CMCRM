import type { AuditLogEntryDto } from "../api/audit.js";
import {
  rotuloDoCampo,
  formatFieldValue,
  rotuloDaAcao,
  summarizeChanges,
} from "../pages/admin/AdminAuditTrailPage.js";

/**
 * Aba "Histórico" das fichas (Oportunidade, Empresa): um só lugar para o texto que o usuário
 * lê. Reaproveita os rótulos da trilha geral (`FIELD_LABEL`, `rotuloDaAcao`,
 * `formatFieldValue`) — nada de nome de coluna, de ação, de papel técnico nem de referência a
 * documento interno na tela.
 */
export const HISTORICO_RESTRITO_TITULO = "Restrito ao Administrador da Organização";
export const HISTORICO_RESTRITO_DESCRICAO =
  "O histórico de alterações só aparece para o Administrador da Organização.";

const SEM_LIMITE = Number.POSITIVE_INFINITY;

/** Detalhe (dica ao passar o mouse): um campo por linha, com o nome e o valor em português. */
function detalheDaAlteracao(changes: AuditLogEntryDto["changes"]): string {
  const { old: before, new: after } = changes;
  const linhas = Object.keys(after ?? before ?? {})
    .filter((key) => key !== "search_vector")
    .filter(
      (key) => !before || !after || JSON.stringify(before[key]) !== JSON.stringify(after[key]),
    )
    .map((key) => {
      const rotulo = rotuloDoCampo(key);
      if (before && after)
        return `${rotulo}: ${formatFieldValue(key, before[key], "BRL", SEM_LIMITE)} → ${formatFieldValue(key, after[key], "BRL", SEM_LIMITE)}`;
      return `${rotulo}: ${formatFieldValue(key, (after ?? before)![key], "BRL", SEM_LIMITE)}`;
    });
  return linhas.join("\n");
}

export function entradaDoHistorico(
  entry: AuditLogEntryDto,
  changes: AuditLogEntryDto["changes"] = entry.changes,
): { acao: string; summary: string; title: string } {
  const { summary } = summarizeChanges(changes, entry.action, true);
  return { acao: rotuloDaAcao(entry.action), summary, title: detalheDaAlteracao(changes) };
}
