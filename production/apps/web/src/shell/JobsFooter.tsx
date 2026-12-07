import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { listActiveJobs, type ActiveBatchJobDto, type ActiveJobsDto } from "../api/jobs.js";
import type { ShellUser } from "./useSession.js";

const POLL_INTERVAL_MS = 4_000;

const BATCH_JOB_LABEL: Record<string, string> = {
  sla_sweep: "Varredura de SLA",
  imap_poll: "Sincronização de e-mail (IMAP)",
  calendar_poll: "Sincronização de calendário",
  retencao_lgpd: "Retenção LGPD",
  snapshot_saude_conta: "Saúde de conta",
  snapshot_saude_pipeline: "Saúde do pipeline",
  digest_proativo: "Digest proativo",
  analises_agendadas: "Análises agendadas",
  prazo_aprovacoes: "Prazo das aprovações",
};

const AI_AGENT_LABEL: Record<string, string> = {
  copiloto: "Copiloto",
  "qualidade-crm": "Qualidade do CRM",
  comunicacao: "Comunicação",
  reunioes: "Reuniões",
  "gestor-comercial": "Gestor Comercial",
  "inteligencia-oportunidade": "Inteligência de Oportunidade",
  "analise-ia": "Análise de IA",
};

/** Tarefa B3 (rodapé permanente) — mesmo estilo dos mapas acima, agora para o papel da sessão. */
const ROLE_LABEL: Record<ShellUser["role"], string> = {
  org_admin: "Administrador",
  member: "Membro",
};

/** Um tipo de execução, com as N execuções daquele tipo já somadas numa linha só. */
interface BatchGroup {
  kind: string;
  label: string;
  runs: number;
  /** `falhou` vence `em_execucao`, que vence `concluido` — o pior desfecho é o que interessa. */
  status: "falhou" | "em_execucao" | "concluido";
  failed: number;
  percent: number;
  completedSteps: number;
  totalSteps: number;
}

/**
 * Agrupa as execuções por TIPO. Fase 1 do doc 19, entregável 6.
 *
 * O rodapé mostrava uma barra por LINHA de `job_runs`, e a captura da Fase 0 registrou quatro
 * barras idênticas de "Sincronização de e-mail (IMAP)" empilhadas — em 360px, boa parte da
 * tela. Quatro barras da mesma coisa não dizem quatro vezes mais; dizem a mesma coisa quatro
 * vezes.
 *
 * O percentual do grupo é apurado sobre as ETAPAS somadas (`completedSteps`/`totalSteps`), não
 * pela média dos percentuais: a média trataria um poll de 1 etapa e uma varredura de 2.800 como
 * se pesassem igual. Grupo sem etapa contável nenhuma fica sem percentual — a regra da Fase 21
 * do doc 12 ("nunca fingir percentual sem etapas reais") continua valendo depois de agrupar.
 */
export function groupBatchJobs(jobs: ActiveBatchJobDto[]): BatchGroup[] {
  const byKind = new Map<string, ActiveBatchJobDto[]>();
  for (const job of jobs) {
    const list = byKind.get(job.kind) ?? [];
    list.push(job);
    byKind.set(job.kind, list);
  }

  return Array.from(byKind, ([kind, runs]) => {
    const failed = runs.filter((job) => job.status === "falhou").length;
    const running = runs.filter((job) => job.status === "em_execucao").length;
    // Um job concluído já entregou TODAS as suas etapas, mesmo quando a linha não as conta
    // (`total_steps = 0`, caso real de `calendar_poll`): sem isto o grupo concluído voltaria
    // 0% e a barra andaria para trás no fim.
    const totalSteps = runs.reduce((sum, job) => sum + job.totalSteps, 0);
    const completedSteps = runs.reduce(
      (sum, job) => sum + (job.status === "concluido" ? job.totalSteps : job.completedSteps),
      0,
    );
    const status = failed > 0 ? "falhou" : running > 0 ? "em_execucao" : "concluido";
    return {
      kind,
      label: BATCH_JOB_LABEL[kind] ?? kind,
      runs: runs.length,
      status,
      failed,
      completedSteps,
      totalSteps,
      percent:
        status === "concluido"
          ? 100
          : totalSteps > 0
            ? Math.round((completedSteps / totalSteps) * 100)
            : 0,
    } satisfies BatchGroup;
  }).sort((a, b) => a.label.localeCompare(b.label, "pt-BR"));
}

function statusSuffix(group: BatchGroup): string {
  if (group.status === "falhou") {
    return group.runs > 1 ? ` — ${group.failed} de ${group.runs} falhou` : " — falhou";
  }
  if (group.status === "concluido") return " — concluído";
  return group.runs > 1 ? ` · ${group.runs} execuções` : "";
}

export interface JobsFooterProps {
  /**
   * Sessão atual, mesmo dado que `Topbar` já recebe de `useShellData()` (ver `AppShellLayout`)
   * — o rodapé não chama o hook de novo, só recebe o que o shell já buscou. `null` só durante o
   * carregamento inicial do shell.
   */
  user: ShellUser | null;
  /**
   * Tarefa B3 — lugar reservado para o botão "Reportar problema" (outra tarefa, ainda não
   * escrito). `AppShellLayout` monta o botão/modal reais e passa o elemento aqui; o rodapé só
   * posiciona o que vier, sem saber o que é.
   */
  reportIssueSlot?: ReactNode;
}

/**
 * Fase 21 (doc 12 §3, Tema 8 Parte C) — rodapé discreto de jobs reais em execução
 * (`GET /jobs/active`). % real só para jobs em lote com etapas contáveis
 * (`job_runs.total_steps`/`completed_steps`, `infra/temporal`) — nunca fabricado para a chamada
 * única de IA (`ai_runs`), que mostra só um indicador "rodando".
 *
 * **Fase 1 do doc 19** (entregável 6): as execuções passam a ser agrupadas por TIPO
 * (`groupBatchJobs`), e execução abandonada deixa de aparecer — a expiração vive no
 * `JobsService`, onde estão os dados, com a janela medida documentada lá. A barra some abaixo
 * de `sm`: em 360px, rótulo + barra + contagem quebravam em duas linhas por tipo, e o rodapé
 * comia a tela que ele deveria apenas rodapear.
 *
 * **Tarefa B3 (plano de remoção da barra lateral) — rodapé PERMANENTE.** Até aqui o componente
 * sumia (`return null`) sem job ativo; o dono quer um rodapé sempre visível, com informação
 * útil. As regras acima (agrupamento, percentual por etapas, nunca fabricar percentual) não
 * mudam — as execuções continuam entrando e saindo, só que agora DENTRO de um rodapé que nunca
 * desaparece. O que passou a viver aqui sempre: quem está logado (`user`), a versão do build
 * (`VITE_GIT_COMMIT_SHA`, ausente em desenvolvimento — ver `commitSha` abaixo) e, quando
 * existir conteúdo, o link de manual/política (Tarefa B5, `VITE_MANUAL_URL`/
 * `VITE_PRIVACY_POLICY_URL`, ver `.env.example`).
 */
export function JobsFooter({ user, reportIssueSlot }: JobsFooterProps) {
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

  const batchGroups = useMemo(() => groupBatchJobs(jobs.batchJobs), [jobs.batchJobs]);

  /** A IA agrupa por agente pelo mesmo motivo: duas chamadas do Copiloto são "Copiloto ×2". */
  const aiGroups = useMemo(() => {
    const byAgent = new Map<string, number>();
    for (const job of jobs.aiJobs) byAgent.set(job.agentKey, (byAgent.get(job.agentKey) ?? 0) + 1);
    return Array.from(byAgent, ([agentKey, count]) => ({ agentKey, count })).sort((a, b) =>
      a.agentKey.localeCompare(b.agentKey, "pt-BR"),
    );
  }, [jobs.aiJobs]);

  /**
   * `VITE_GIT_COMMIT_SHA` (Tarefa B3): embutido no build de produção (`infra/dedicated/
   * build.sh` → `Dockerfile.web`), lido pelo `sentry.ts` como `release`. Em desenvolvimento a
   * variável não existe — degradação escolhida é OMITIR o trecho da versão, nunca mostrar
   * "unknown" para quem está usando o produto.
   */
  const commitSha = import.meta.env.VITE_GIT_COMMIT_SHA as string | undefined;

  /**
   * Tarefa B5 — manual do usuário e política de privacidade: só o MECANISMO, o texto dos dois
   * ainda não existe. Mesma forma de `commitSha` acima: cada link lê uma variável de ambiente
   * de build (`VITE_MANUAL_URL` / `VITE_PRIVACY_POLICY_URL`, ver `apps/web/.env.example`), que
   * hoje não existe em nenhum ambiente. Não é um booleano fixo em `false` — é a URL de verdade;
   * enquanto ela não for definida, `manualUrl`/`privacyPolicyUrl` ficam `undefined` e o link
   * correspondente não entra no DOM (sem espaço morto, sem "em breve"). No dia em que o
   * conteúdo existir, quem publicar seta a URL real (mesmo mecanismo de `VITE_GIT_COMMIT_SHA`
   * em `infra/dedicated/Dockerfile.web`/`build.sh`) e o link aparece sem tocar neste arquivo.
   */
  const manualUrl = import.meta.env.VITE_MANUAL_URL as string | undefined;
  const privacyPolicyUrl = import.meta.env.VITE_PRIVACY_POLICY_URL as string | undefined;

  return (
    <div className="flex flex-shrink-0 flex-wrap items-center justify-between gap-x-4 gap-y-1 border-t border-border bg-neutral-50 px-4 py-1.5">
      {/* Execuções em curso — vazio quando não há nenhuma, mas o rodapé em volta continua.
          U-CRMB-21 (QA F3, 09/11/2026, CMCRM-049): abaixo de `sm` este bloco (aviso de
          sincronização IMAP e demais jobs) some — é conteúdo transitório, e num rodapé
          SEMPRE visível (Tarefa B3) ele brigava com o conteúdo da tela pelos poucos pixels
          de altura disponíveis a 390px. O conteúdo permanente da Tarefa B3 (sessão, versão,
          botão de reportar) continua sempre visível, aqui e abaixo. */}
      <div className="hidden flex-wrap items-center gap-x-4 gap-y-1 sm:flex">
        {batchGroups.map((group) => (
          <div key={group.kind} className="flex items-center gap-2">
            <span className="type-aux text-text-muted">
              {group.label}
              {statusSuffix(group)}
            </span>
            <div className="hidden h-1.5 w-24 overflow-hidden rounded-full bg-neutral-200 sm:block">
              <div
                className={`h-full rounded-full transition-[width] ${group.status === "falhou" ? "bg-danger" : "bg-accent"}`}
                style={{ width: `${Math.min(100, Math.max(group.percent, 4))}%` }}
              />
            </div>
            {group.totalSteps > 0 ? (
              <span className="type-aux text-text-muted tabular-nums">
                {group.completedSteps}/{group.totalSteps} ({group.percent}%)
              </span>
            ) : null}
          </div>
        ))}
        {aiGroups.map((group) => (
          <div key={group.agentKey} className="flex items-center gap-1.5">
            <span aria-hidden="true" className="h-1.5 w-1.5 animate-pulse rounded-full bg-accent" />
            <span className="type-aux text-text-muted">
              IA ({AI_AGENT_LABEL[group.agentKey] ?? group.agentKey}) rodando
              {group.count > 1 ? ` · ${group.count} chamadas` : ""}…
            </span>
          </div>
        ))}
      </div>
      {/* Conteúdo permanente (Tarefa B3): sessão, versão do build, slot do botão de reportar
          e, quando existir (Tarefa B5), os links de manual/política. */}
      <div className="flex flex-shrink-0 items-center gap-3">
        {reportIssueSlot}
        {user ? (
          <span className="type-aux text-text-muted">
            {user.name} · {ROLE_LABEL[user.role]}
          </span>
        ) : null}
        {manualUrl ? (
          <a
            href={manualUrl}
            target="_blank"
            rel="noreferrer"
            className="type-aux text-text-muted underline-offset-2 hover:underline"
          >
            Manual do usuário
          </a>
        ) : null}
        {privacyPolicyUrl ? (
          <a
            href={privacyPolicyUrl}
            target="_blank"
            rel="noreferrer"
            className="type-aux text-text-muted underline-offset-2 hover:underline"
          >
            Política de privacidade
          </a>
        ) : null}
        {commitSha ? (
          <span className="type-aux text-text-muted" title={commitSha}>
            v{commitSha.slice(0, 7)}
          </span>
        ) : null}
      </div>
    </div>
  );
}
