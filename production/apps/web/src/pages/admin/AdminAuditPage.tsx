import { mensagemDeCarregamento, podeAfirmarVazio } from "../../shared/mensagens.js";
import { InlineError } from "../../shared/InlineError.js";
import { useEffect, useState } from "react";
import { Badge, type BadgeVariant, EmptyState, Select, SkeletonStack } from "./ui.js";
import { textoDaIA } from "../../shared/textoDaIA.js";
import { listAiRuns, type AiRunDto } from "../../api/ai.js";
import { AdminLayout } from "./AdminLayout.js";
import { formatEventTimestamp } from "../../shared/datetime.js";
import { formatPercentFromRatio } from "../../shared/number.js";
import { formatUsd } from "../../shared/currency.js";
import {
  AGENTE_LABEL,
  AUTOR_DA_EXECUCAO_OPTIONS,
  TIPO_ALVO_LABEL,
  porAutor,
  rotuloDe,
  type AutorDaExecucao,
} from "../../shared/rotulos.js";

const STATUS_BADGE: Record<string, { label: string; variant: BadgeVariant }> = {
  em_execucao: { label: "Em execução", variant: "warning" },
  concluido: { label: "Concluído", variant: "success" },
  aguardando_aprovacao: { label: "Aguardando aprovação", variant: "warning" },
  executado: { label: "Executado", variant: "success" },
  rejeitado: { label: "Rejeitado", variant: "danger" },
  falha_execucao: { label: "Falha ao executar", variant: "danger" },
  falha: { label: "Falha", variant: "danger" },
  sem_provedor: { label: "Sem provedor de IA", variant: "inactive" },
  orcamento_excedido: { label: "Orçamento excedido", variant: "danger" },
};

/** Tipos de alvo que o servidor sabe nomear (`targetName`); os demais ficam só com o tipo. */
const ALVOS_COM_NOME = new Set(["lead", "opportunity", "company"]);
/** Alvo apagado ou fora do alcance do usuário. */
const REGISTRO_REMOVIDO = "registro removido";

function rotuloDoAlvo(run: AiRunDto): string {
  if (!run.targetType || run.targetType === "none") return "—";
  const tipo = rotuloDe(TIPO_ALVO_LABEL, run.targetType);
  if (!run.targetId || !ALVOS_COM_NOME.has(run.targetType)) return tipo;
  return `${tipo}: ${run.targetName?.trim() || REGISTRO_REMOVIDO}`;
}

/**
 * `/app/admin/audit` (Fase 10, doc 10 §3) — era `StubPage`. Escopo desta fase (doc 10
 * prompt): estritamente trilha de auditoria das execuções/sugestões de agente — cada linha é
 * uma execução real (`ai_runs`), com evidência/confiança/ação/resultado (doc 00 §5 regra 8).
 * Auditoria/analytics geral do sistema é a Fase 11 ("Analytics & Audit"), não expandido aqui.
 */
export function AdminAuditPage() {
  const [runs, setRuns] = useState<AiRunDto[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [autor, setAutor] = useState<AutorDaExecucao>("tudo");

  useEffect(() => {
    listAiRuns()
      .then((lista) => {
        setRuns(lista);
      })
      .catch((err) => setError(mensagemDeCarregamento(err, "a auditoria")))
      .finally(() => setLoading(false));
  }, []);

  if (loading) {
    return (
      <AdminLayout active="auditoria" title="Auditoria de IA" publishTitle>
        <SkeletonStack />
      </AdminLayout>
    );
  }

  return (
    <AdminLayout
      active="auditoria"
      title="Auditoria de IA"
      publishTitle
      description="Execuções, sugestões e decisões: evidência, confiança, ação proposta e resultado."
      actions={
        <Select
          aria-label="Filtrar por quem pediu"
          value={autor}
          onValueChange={(value) => setAutor(value as AutorDaExecucao)}
          options={AUTOR_DA_EXECUCAO_OPTIONS}
          className="w-48"
        />
      }
    >
      {error ? <InlineError message={error} /> : null}
      {runs.length === 0 && podeAfirmarVazio(error) ? (
        <EmptyState
          title="Nenhuma execução registrada ainda"
          description="A trilha de auditoria aparece aqui conforme agentes reais rodam."
        />
      ) : (
        <div className="overflow-x-auto rounded-lg border border-border bg-surface">
          <table className="w-full font-sans text-xs">
            <thead>
              <tr className="border-b border-border text-left text-text-muted">
                <th className="px-3 py-2 type-th text-text-muted">Quando</th>
                <th className="px-3 py-2 type-th text-text-muted">Quem</th>
                <th className="px-3 py-2 type-th text-text-muted">Agente</th>
                <th className="px-3 py-2 type-th text-text-muted">Alvo</th>
                <th className="px-3 py-2 type-th text-text-muted">Evidência</th>
                <th className="px-3 py-2 type-th text-text-muted">Confiança</th>
                <th className="px-3 py-2 type-th text-text-muted">Valor faturado</th>
                <th className="px-3 py-2 type-th text-text-muted">Resultado</th>
              </tr>
            </thead>
            <tbody>
              {porAutor(runs, autor).map((run) => (
                <tr key={run.id} className="border-b border-border last:border-0">
                  <td className="px-3 py-2 font-mono text-text-muted">
                    {formatEventTimestamp(run.createdAt)}
                  </td>
                  <td className="px-3 py-2 text-text">{run.createdByName ?? "Automática"}</td>
                  <td className="px-3 py-2 text-text">{rotuloDe(AGENTE_LABEL, run.agentKey)}</td>
                  <td className="px-3 py-2 text-text-soft">{rotuloDoAlvo(run)}</td>
                  <td
                    className="max-w-xs truncate px-3 py-2 text-text-soft"
                    title={run.evidence ? textoDaIA(run.evidence) : ""}
                  >
                    {run.evidence ? textoDaIA(run.evidence) : "—"}
                  </td>
                  <td className="px-3 py-2 text-text-soft">
                    {formatPercentFromRatio(
                      run.confidence === null ? null : Number(run.confidence),
                    )}
                  </td>
                  <td className="px-3 py-2 text-text-soft">
                    {formatUsd(run.costUsd === null ? null : Number(run.costUsd))}
                  </td>
                  <td className="px-3 py-2">
                    <Badge variant={STATUS_BADGE[run.status]?.variant ?? "inactive"}>
                      {STATUS_BADGE[run.status]?.label ?? run.status}
                    </Badge>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </AdminLayout>
  );
}
