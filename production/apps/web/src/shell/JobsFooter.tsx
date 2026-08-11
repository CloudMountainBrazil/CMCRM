import { useEffect, useRef, useState } from "react";
import { listActiveJobs, type ActiveJobsDto } from "../api/jobs.js";

const POLL_INTERVAL_MS = 4_000;

const BATCH_JOB_LABEL: Record<string, string> = {
  sla_sweep: "Varredura de SLA",
  imap_poll: "Sincronização de e-mail (IMAP)",
  calendar_poll: "Sincronização de calendário",
};

function batchJobStatusSuffix(status: string): string {
  if (status === "concluido") return " — concluído";
  if (status === "falhou") return " — falhou";
  return "";
}

const AI_AGENT_LABEL: Record<string, string> = {
  copiloto: "Copiloto",
  "qualidade-crm": "Qualidade do CRM",
  comunicacao: "Comunicação",
  reunioes: "Reuniões",
  "gestor-comercial": "Gestor Comercial",
  "inteligencia-oportunidade": "Inteligência de Oportunidade",
  "analise-ia": "Análise de IA",
};

/**
 * Fase 21 (doc 12 §3, Tema 8 Parte C) — rodapé discreto de jobs reais em execução
 * (`GET /jobs/active`), substitui a ausência total de feedback de background hoje. % real
 * só para jobs em lote com etapas contáveis (`job_runs.total_steps`/`completed_steps`,
 * `infra/temporal`) — nunca fabricado para a chamada única de IA (`ai_runs`), que mostra só
 * um indicador "rodando" simples (doc 12 §3 Fase 21: "nunca fingir percentual sem etapas
 * reais"). Sem nenhum job ativo, o rodapé não renderiza nada (discreto de verdade, não uma
 * barra vazia sempre visível).
 */
export function JobsFooter() {
  const [jobs, setJobs] = useState<ActiveJobsDto>({ batchJobs: [], aiJobs: [] });
  const timerRef = useRef<number | null>(null);

  useEffect(() => {
    let cancelled = false;
    function poll() {
      listActiveJobs()
        .then((result) => {
          if (!cancelled) setJobs(result);
        })
        .catch(() => undefined);
    }
    poll();
    timerRef.current = window.setInterval(poll, POLL_INTERVAL_MS);
    return () => {
      cancelled = true;
      if (timerRef.current !== null) window.clearInterval(timerRef.current);
    };
  }, []);

  if (jobs.batchJobs.length === 0 && jobs.aiJobs.length === 0) return null;

  return (
    <div className="flex flex-shrink-0 flex-wrap items-center gap-x-4 gap-y-1 border-t border-border bg-neutral-50 px-4 py-1.5">
      {jobs.batchJobs.map((job) => (
        <div key={job.id} className="flex items-center gap-2" title={job.detail ?? undefined}>
          <span className="font-sans text-[11px] text-text-muted">
            {BATCH_JOB_LABEL[job.kind] ?? job.kind}
            {batchJobStatusSuffix(job.status)}
          </span>
          <div className="h-1.5 w-24 overflow-hidden rounded-full bg-neutral-200">
            <div
              className={`h-full rounded-full transition-[width] ${job.status === "falhou" ? "bg-danger" : "bg-accent"}`}
              style={{
                width: `${Math.min(100, Math.max(job.status === "concluido" ? 100 : job.percent, 4))}%`,
              }}
            />
          </div>
          <span className="font-sans text-[11px] text-text-muted">
            {job.completedSteps}/{job.totalSteps} ({job.status === "concluido" ? 100 : job.percent}
            %)
          </span>
        </div>
      ))}
      {jobs.aiJobs.map((job) => (
        <div key={job.id} className="flex items-center gap-1.5">
          <span aria-hidden="true" className="h-1.5 w-1.5 animate-pulse rounded-full bg-accent" />
          <span className="font-sans text-[11px] text-text-muted">
            IA ({AI_AGENT_LABEL[job.agentKey] ?? job.agentKey}) rodando…
          </span>
        </div>
      ))}
    </div>
  );
}
