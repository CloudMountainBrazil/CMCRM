import { useCallback, useEffect, useRef, useState } from "react";
import { Badge, type BadgeVariant, Button, EmptyState, Input, SkeletonStack } from "design-system";
import {
  askAccountIntelligence,
  generateAccountIntelligence,
  getAccountIntelligencePanel,
  getAccountIntelligenceRun,
  type AccountHealthSeverity,
  type AccountIntelligencePanelDto,
  type RiskSeverity,
} from "../../api/account-intelligence.js";
import {
  listAccountObjections,
  updateAccountObjectionStatus,
  type AccountObjectionDto,
} from "../../api/account-objections.js";
import { ApiError } from "../../api/client.js";
import { createTask } from "../../api/tasks.js";
import type { CompanyDetailDto } from "../../api/companies.js";

/**
 * **Aba Inteligência da conta** — 13 recursos em 4 grupos (doc 14 §2 Fase 6, escopo 1; D14/D15).
 *
 * A regra que organiza a tela inteira: **o que o banco conta fica sempre visível e não custa
 * nada; o que a IA raciocina fica atrás de um botão e mostra quando foi gerado.** Por isso os
 * blocos determinísticos (saúde, riscos, o que mudou, whitespace, benchmark) aparecem mesmo
 * quando nunca houve geração de IA, e cada bloco gerado carrega a data e o modelo (princípio 6:
 * proveniência sempre).
 *
 * Abrir a conta **não** dispara geração — regenerar custa dinheiro real e D16 manda a IA
 * sugerir, não agir. O cache velho aparece com o motivo ("entrou comunicação nova", "gerada há
 * 9 dias") e o botão ao lado.
 */

const HEALTH_TONE: Record<
  AccountHealthSeverity,
  { badge: BadgeVariant; bar: string; label: string }
> = {
  saudavel: { badge: "success", bar: "bg-success", label: "Saudável" },
  atencao: { badge: "warning", bar: "bg-warning", label: "Atenção" },
  risco: { badge: "warning", bar: "bg-warning", label: "Risco" },
  critico: { badge: "danger", bar: "bg-danger", label: "Crítico" },
};

const RISK_TONE: Record<RiskSeverity, BadgeVariant> = {
  critico: "danger",
  alto: "danger",
  medio: "warning",
  baixo: "inactive",
};

const RISK_LABEL: Record<RiskSeverity, string> = {
  critico: "Crítico",
  alto: "Alto",
  medio: "Médio",
  baixo: "Baixo",
};

const SENTIMENT_LABEL: Record<string, string> = {
  positivo: "Positivo",
  neutro: "Neutro",
  negativo: "Negativo",
  sem_dado: "Sem dado",
};

/** Fase 7 do doc 14 — objeções REAIS (`account_objections`), fonte de proveniência por linha. */
const OBJECTION_SOURCE_LABEL: Record<string, string> = {
  reuniao: "Reunião",
  email: "E-mail",
  read_ai: "Read.ai",
  manual: "Manual",
};

const OBJECTION_STATUS_TONE: Record<string, BadgeVariant> = {
  aberta: "warning",
  resolvida: "success",
  descartada: "inactive",
};

const OBJECTION_STATUS_LABEL: Record<string, string> = {
  aberta: "Aberta",
  resolvida: "Resolvida",
  descartada: "Descartada",
};

/**
 * Prazo sugerido → data real. Fora do componente de propósito: `Date.now()` é impuro e o
 * `react-hooks/purity` (bug real corrigido na Fase 11 do doc 12) reclama de chamá-lo em código
 * que o React pode reexecutar durante o render.
 */
function dueDateFromNow(days: number): string {
  return new Date(Date.now() + Math.max(1, days) * 86_400_000).toISOString();
}

const currency = new Intl.NumberFormat("pt-BR", {
  style: "currency",
  currency: "BRL",
  maximumFractionDigits: 0,
});

function formatDateTime(value: string | null): string {
  if (!value) return "—";
  return new Date(value).toLocaleString("pt-BR", { dateStyle: "short", timeStyle: "short" });
}

/** Cartão padrão da aba — o título diz de onde o conteúdo vem, sempre. */
function Card({
  title,
  origin,
  action,
  children,
}: {
  title: string;
  origin: "banco" | "ia";
  action?: React.ReactNode;
  children: React.ReactNode;
}) {
  return (
    <section className="flex flex-col gap-3 rounded-ds border border-border bg-surface px-4 py-4">
      <header className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <h3 className="font-sans text-[11px] font-semibold uppercase tracking-wide text-text-muted">
            {title}
          </h3>
          <span
            className={`whitespace-nowrap rounded-full px-2 py-0.5 font-sans text-[10px] font-medium ${
              origin === "banco" ? "bg-mist text-text-soft" : "bg-accent/10 text-accent"
            }`}
          >
            {origin === "banco" ? "Calculado no banco" : "Gerado por IA"}
          </span>
        </div>
        {action}
      </header>
      {children}
    </section>
  );
}

export function AccountIntelligencePanel({ company }: { company: CompanyDetailDto }) {
  const [panel, setPanel] = useState<AccountIntelligencePanelDto | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [question, setQuestion] = useState("");
  const [answer, setAnswer] = useState<{ text: string; evidence: string | null } | null>(null);
  const [asking, setAsking] = useState(false);
  const pollRef = useRef<number | null>(null);

  // Fase 7 do doc 14 — objeções REAIS da conta, independentes do ciclo de geração de IA (não
  // custam nada, vêm de `account_objections`, carregadas junto com o resto da aba).
  const [objections, setObjections] = useState<AccountObjectionDto[]>([]);
  const [objectionsError, setObjectionsError] = useState<string | null>(null);
  const [objectionBusyId, setObjectionBusyId] = useState<string | null>(null);

  const load = useCallback(async () => {
    const data = await getAccountIntelligencePanel(company.id);
    setPanel(data);
    return data;
  }, [company.id]);

  const loadObjections = useCallback(async () => {
    try {
      const data = await listAccountObjections(company.id);
      setObjections(data);
    } catch (err) {
      setObjectionsError(
        err instanceof ApiError ? err.message : "Não foi possível carregar as objeções reais.",
      );
    }
  }, [company.id]);

  useEffect(() => {
    void loadObjections();
  }, [loadObjections]);

  async function handleObjectionStatus(objectionId: string, status: "resolvida" | "descartada") {
    setObjectionBusyId(objectionId);
    setObjectionsError(null);
    try {
      const updated = await updateAccountObjectionStatus(objectionId, status);
      setObjections((current) => current.map((o) => (o.id === updated.id ? updated : o)));
    } catch (err) {
      setObjectionsError(
        err instanceof ApiError ? err.message : "Não foi possível atualizar a objeção.",
      );
    } finally {
      setObjectionBusyId(null);
    }
  }

  useEffect(() => {
    void load()
      .then((panel) => {
        /**
         * **Achado real do e2e desta fase**: a análise de uma conta ESTRATÉGICA é disparada pelo
         * SERVIDOR (transição `is_strategic` false→true), não por este componente — e a versão
         * anterior só acompanhava a execução que ela mesma tinha disparado. Resultado: quem
         * abria a aba encontrava a execução em andamento, nada consolidava o cache, e a análise
         * paga nunca aparecia até alguém clicar em "Atualizar". Ao carregar, se há execução em
         * andamento, o polling retoma de onde estiver.
         */
        if (panel.run?.status === "em_execucao") {
          pollRun(panel.run.id, async (run) => {
            if (run && run.status !== "concluido") {
              setError(run.errorMessage ?? `A geração terminou com status "${run.status}".`);
            }
            await load();
          });
        }
      })
      .catch((err) =>
        setError(
          err instanceof ApiError
            ? err.message
            : "Não foi possível carregar a inteligência da conta.",
        ),
      )
      .finally(() => setLoading(false));
    return () => {
      if (pollRef.current) window.clearInterval(pollRef.current);
    };
    // `pollRun` é estável (usa apenas refs e o id da empresa, que já está nas dependências).
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [load]);

  function pollRun(
    runId: string,
    onFinish: (run: Awaited<ReturnType<typeof getAccountIntelligenceRun>>) => void,
  ) {
    if (pollRef.current) window.clearInterval(pollRef.current);
    pollRef.current = window.setInterval(async () => {
      const run = await getAccountIntelligenceRun(company.id, runId).catch(() => null);
      if (!run || run.status === "em_execucao") return;
      if (pollRef.current) window.clearInterval(pollRef.current);
      pollRef.current = null;
      onFinish(run);
    }, 2000);
  }

  async function handleGenerate() {
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const result = await generateAccountIntelligence(company.id);
      if (result.contactsError) {
        setNotice(`Contatos não atualizados: ${result.contactsError}`);
      }
      await load();
      pollRun(result.runId, async (run) => {
        setBusy(false);
        if (run && run.status !== "concluido") {
          setError(run.errorMessage ?? `A geração terminou com status "${run?.status}".`);
        }
        await load();
      });
    } catch (err) {
      setBusy(false);
      setError(
        err instanceof ApiError ? err.message : "Não foi possível gerar a análise desta conta.",
      );
    }
  }

  async function handleAsk(event: React.FormEvent) {
    event.preventDefault();
    if (question.trim().length < 3) return;
    setAsking(true);
    setAnswer(null);
    setError(null);
    try {
      const { runId } = await askAccountIntelligence(company.id, question.trim());
      pollRun(runId, (run) => {
        setAsking(false);
        if (run?.status === "concluido") {
          setAnswer({
            text: run.output?.answer ?? run.output?.summary ?? "Sem resposta.",
            evidence: run.evidence,
          });
        } else {
          setError(run?.errorMessage ?? "A pergunta não pôde ser respondida.");
        }
      });
    } catch (err) {
      setAsking(false);
      setError(err instanceof ApiError ? err.message : "Não foi possível enviar a pergunta.");
    }
  }

  async function handleCreateTask(title: string, why: string, dueInDays: number) {
    setNotice(null);
    try {
      const dueAt = dueDateFromNow(dueInDays);
      await createTask({
        title,
        description: `Sugerido pela Inteligência de conta: ${why}`,
        companyId: company.id,
        dueAt,
        origin: "ia",
      });
      setNotice(`Tarefa criada: ${title}`);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Não foi possível criar a tarefa.");
    }
  }

  if (loading) return <SkeletonStack />;
  if (!panel) {
    return (
      <EmptyState
        title="Inteligência indisponível"
        description={error ?? "Não foi possível carregar os dados desta conta."}
      />
    );
  }

  const { facts, generated, cache, run } = panel;
  const tone = HEALTH_TONE[facts.health.severity];
  const sections = generated?.sections;
  const running = busy || run?.status === "em_execucao";

  return (
    <div className="flex flex-col gap-4">
      {/* ─────────────────────────── cabeçalho: estado do cache e o botão que custa ───────── */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-ds border border-border bg-surface px-4 py-3">
        <div className="flex flex-col gap-1">
          <span className="font-sans text-[13px] font-semibold text-text">
            {generated ? "Análise de IA em cache" : "Análise de IA ainda não gerada"}
          </span>
          <span className="font-sans text-[11px] text-text-muted">
            {generated
              ? describeGeneration(generated)
              : "Os números abaixo são calculados no banco e não dependem de IA."}
          </span>
          {cache.isStale && cache.staleLabel ? (
            <span className="font-sans text-[11px] text-warning">{cache.staleLabel}</span>
          ) : null}
        </div>
        <Button onClick={handleGenerate} disabled={running}>
          {running ? "Gerando…" : generated ? "Atualizar análise" : "Gerar análise"}
        </Button>
      </div>

      {notice ? (
        <p className="rounded-ds border border-border bg-warning-bg px-4 py-2.5 font-sans text-[12px] text-text">
          {notice}
        </p>
      ) : null}
      {error ? (
        <p className="rounded-ds border border-danger bg-danger-bg px-4 py-2.5 font-sans text-[12px] text-danger">
          {error}
        </p>
      ) : null}

      {/*
        Sem análise gerada, os cartões de IA viravam seis caixas repetindo "Depende da análise
        de IA" ANTES do único conteúdo real da tela (saúde, riscos, o que mudou). Um cartão só,
        dizendo o que a geração acrescenta, é mais honesto e devolve a tela ao que ela tem.
      */}
      {!sections ? (
        <section className="flex flex-col gap-2 rounded-ds border border-dashed border-border bg-surface px-4 py-4">
          <h3 className="font-sans text-[11px] font-semibold uppercase tracking-wide text-text-muted">
            O que a análise de IA acrescenta
          </h3>
          <p className="font-sans text-[13px] text-text-soft">
            Sumário executivo, Share of Wallet estruturado, poder de compra justificado, mapa de
            influência, próximas melhores ações executáveis, briefing pré-reunião e temas, objeções
            e sentimento das conversas reais desta conta.
          </p>
          <p className="font-sans text-[11px] text-text-muted">
            Gerar custa uma chamada ao provedor de IA. Os blocos abaixo são calculados no banco e
            continuam disponíveis sem custo nenhum.
          </p>
        </section>
      ) : null}

      {/* ─────────────────────────── GRUPO 1 — base ──────────────────────────────────────── */}
      <div className={sections ? "grid grid-cols-1 gap-4 lg:grid-cols-2" : "hidden"}>
        <Card title="Sumário executivo" origin="ia">
          {sections?.executiveSummary ? (
            <p className="font-sans text-[13px] leading-relaxed text-text">
              {sections.executiveSummary}
            </p>
          ) : (
            <p className="font-sans text-[12px] text-text-muted">
              Nenhuma análise gerada ainda para esta conta.
            </p>
          )}
        </Card>

        <Card title="Share of Wallet" origin="ia">
          {sections?.sowEstimate ? (
            <div className="flex flex-col gap-2">
              <div className="flex items-baseline justify-between gap-2">
                <span className="font-sans text-2xl font-semibold text-text">
                  {Math.round(sections.sowEstimate.percent)}%
                </span>
                <span className="font-sans text-[11px] text-text-muted">
                  {currency.format(sections.sowEstimate.currentAnnual)} de{" "}
                  {currency.format(sections.sowEstimate.potentialAnnual)}
                </span>
              </div>
              <div className="h-2 w-full overflow-hidden rounded-full bg-mist">
                <div
                  className="h-full rounded-full bg-accent"
                  style={{ width: `${Math.max(0, Math.min(100, sections.sowEstimate.percent))}%` }}
                />
              </div>
              <p className="font-sans text-[12px] text-text-soft">
                Gap estimado: <strong>{currency.format(sections.sowEstimate.gap)}</strong>
              </p>
              <p className="font-sans text-[11px] text-text-muted">
                {sections.sowEstimate.rationale}
              </p>
            </div>
          ) : (
            <p className="font-sans text-[12px] text-text-muted">Depende da análise de IA.</p>
          )}
        </Card>

        <Card title="Poder de compra" origin="ia">
          {sections?.purchasingPower ? (
            <div className="flex flex-col gap-2">
              <Badge
                variant={
                  sections.purchasingPower.level === "alto"
                    ? "success"
                    : sections.purchasingPower.level === "medio"
                      ? "warning"
                      : "inactive"
                }
              >
                {sections.purchasingPower.level === "alto"
                  ? "Alto"
                  : sections.purchasingPower.level === "medio"
                    ? "Médio"
                    : "Baixo"}
              </Badge>
              <p className="font-sans text-[12px] text-text-soft">
                {sections.purchasingPower.rationale}
              </p>
              <p className="font-sans text-[11px] text-text-muted">
                Base: {sections.purchasingPower.basedOn}
              </p>
            </div>
          ) : (
            <p className="font-sans text-[12px] text-text-muted">Depende da análise de IA.</p>
          )}
        </Card>

        <Card title="Mapa de influência" origin="ia">
          {sections?.influenceMap && sections.influenceMap.length > 0 ? (
            <ul className="flex flex-col gap-2">
              {sections.influenceMap.map((person) => (
                <li
                  key={`${person.name}-${person.role ?? ""}`}
                  className="flex flex-col gap-1 border-b border-border pb-2 last:border-0 last:pb-0"
                >
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-sans text-[13px] font-medium text-text">
                      {person.name}
                    </span>
                    {person.role ? (
                      <span className="font-sans text-[11px] text-text-muted">{person.role}</span>
                    ) : null}
                    <Badge
                      variant={
                        person.influenceLevel === "alto"
                          ? "success"
                          : person.influenceLevel === "medio"
                            ? "warning"
                            : "inactive"
                      }
                    >
                      Influência {person.influenceLevel}
                    </Badge>
                    {person.stance ? (
                      <span className="rounded-full bg-mist px-2 py-0.5 font-sans text-[10px] text-text-soft">
                        {person.stance}
                      </span>
                    ) : null}
                  </div>
                  <p className="font-sans text-[11px] text-text-muted">{person.evidence}</p>
                </li>
              ))}
            </ul>
          ) : (
            <p className="font-sans text-[12px] text-text-muted">
              {sections
                ? "Nenhum contato mapeado nesta conta — a análise não inventa decisor."
                : "Depende da análise de IA."}
            </p>
          )}
        </Card>
      </div>

      {/* ─────────────────────────── GRUPO 2 — saúde e risco ─────────────────────────────── */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <Card title="Health score da conta" origin="banco">
          <div className="flex items-center gap-4">
            <div className="flex flex-col items-center">
              <span className="font-sans text-3xl font-semibold text-text">
                {facts.health.score}
              </span>
              <span className="font-sans text-[11px] text-text-muted">de 100</span>
            </div>
            <div className="flex flex-1 flex-col gap-2">
              <Badge variant={tone.badge}>{tone.label}</Badge>
              <div className="h-2 w-full overflow-hidden rounded-full bg-mist">
                <div
                  className={`h-full rounded-full ${tone.bar}`}
                  style={{ width: `${facts.health.score}%` }}
                />
              </div>
            </div>
          </div>
          {facts.health.factors.length > 0 ? (
            <ul className="flex flex-col gap-1.5">
              {facts.health.factors.map((factor) => (
                <li key={factor.key} className="flex items-start justify-between gap-3">
                  <span className="font-sans text-[12px] text-text-soft">{factor.label}</span>
                  <span className="shrink-0 font-sans text-[12px] font-medium text-danger">
                    −{factor.impact}
                  </span>
                </li>
              ))}
            </ul>
          ) : (
            <p className="font-sans text-[12px] text-text-muted">
              Nenhum fator negativo encontrado. Isso não é um elogio à conta — é ausência de sinal
              ruim.
            </p>
          )}
        </Card>

        <Card title="Riscos e alertas" origin="banco">
          {facts.risks.length > 0 ? (
            <ul className="flex flex-col gap-2">
              {facts.risks.slice(0, 8).map((risk, index) => (
                <li
                  key={`${risk.key}-${risk.entityId ?? index}`}
                  className="flex flex-col gap-1 border-b border-border pb-2 last:border-0 last:pb-0"
                >
                  <div className="flex flex-wrap items-center gap-2">
                    <Badge variant={RISK_TONE[risk.severity]}>{RISK_LABEL[risk.severity]}</Badge>
                    <span className="font-sans text-[13px] font-medium text-text">
                      {risk.label}
                    </span>
                  </div>
                  <p className="font-sans text-[11px] text-text-muted">{risk.detail}</p>
                </li>
              ))}
            </ul>
          ) : (
            <p className="font-sans text-[12px] text-text-muted">
              Nenhum risco detectado nesta conta.
            </p>
          )}
        </Card>
      </div>

      {/* ─────────────────────────── GRUPO 3 — ação e contexto ───────────────────────────── */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
        {sections ? (
          <Card title="Próximas melhores ações" origin="ia">
            {sections?.nextBestActions && sections.nextBestActions.length > 0 ? (
              <ul className="flex flex-col gap-3">
                {sections.nextBestActions.map((action) => (
                  <li
                    key={action.title}
                    className="flex flex-col gap-1.5 border-b border-border pb-3 last:border-0 last:pb-0"
                  >
                    <span className="font-sans text-[13px] font-medium text-text">
                      {action.title}
                    </span>
                    <p className="font-sans text-[11px] text-text-muted">{action.why}</p>
                    <Button
                      variant="secondary"
                      onClick={() =>
                        handleCreateTask(action.title, action.why, action.suggestedDueInDays)
                      }
                    >
                      Criar tarefa ({action.suggestedDueInDays}d)
                    </Button>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="font-sans text-[12px] text-text-muted">Nenhuma ação sugerida.</p>
            )}
          </Card>
        ) : null}

        <Card title="O que mudou desde sua última visita" origin="banco">
          {facts.digest.isFirstVisit ? (
            <p className="font-sans text-[12px] text-text-muted">
              Primeira visita registrada nesta conta — não há marco anterior para comparar.
            </p>
          ) : facts.digest.entries.length > 0 ? (
            <ul className="flex flex-col gap-1.5">
              {facts.digest.entries.map((entry, index) => (
                <li key={`${entry.kind}-${entry.entityId ?? index}`} className="flex flex-col">
                  <span className="font-sans text-[12px] text-text">{entry.label}</span>
                  <span className="font-sans text-[10px] text-text-muted">
                    {formatDateTime(entry.occurredAt)}
                  </span>
                </li>
              ))}
            </ul>
          ) : (
            <p className="font-sans text-[12px] text-text-muted">
              Nada mudou desde {formatDateTime(facts.digest.since)}.
            </p>
          )}
        </Card>

        {sections ? (
          <Card title="Briefing pré-reunião" origin="ia">
            {sections.meetingBriefing ? (
              <div className="flex flex-col gap-2">
                <BriefingList label="Pauta" items={sections.meetingBriefing.agenda} />
                <BriefingList label="Perguntas" items={sections.meetingBriefing.questions} />
                <BriefingList label="Atenção" items={sections.meetingBriefing.watchOuts} />
              </div>
            ) : (
              <p className="font-sans text-[12px] text-text-muted">Sem briefing nesta análise.</p>
            )}
          </Card>
        ) : null}
      </div>

      {/* ─────────────────────────── GRUPO 4 — conversa e comparação ─────────────────────── */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        {sections ? (
          <Card title="Temas, objeções e sentimento" origin="ia">
            {sections?.conversation ? (
              <div className="flex flex-col gap-2">
                <Badge
                  variant={
                    sections.conversation.sentiment === "positivo"
                      ? "success"
                      : sections.conversation.sentiment === "negativo"
                        ? "danger"
                        : "inactive"
                  }
                >
                  {SENTIMENT_LABEL[sections.conversation.sentiment] ??
                    sections.conversation.sentiment}
                </Badge>
                <BriefingList label="Temas" items={sections.conversation.topics} />
                <BriefingList label="Objeções" items={sections.conversation.objections} />
                <p className="font-sans text-[11px] text-text-muted">
                  {sections.conversation.sentimentEvidence}
                </p>
              </div>
            ) : (
              <p className="font-sans text-[12px] text-text-muted">Sem conversa registrada.</p>
            )}
          </Card>
        ) : null}

        <Card title="Objeções reais" origin="banco">
          {objectionsError ? (
            <p className="font-sans text-[11px] text-danger">{objectionsError}</p>
          ) : null}
          {objections.length === 0 ? (
            <p className="font-sans text-[12px] text-text-muted">
              Nenhuma objeção registrada ainda — aparecem aqui quando uma reunião, e-mail ou pessoa
              registra uma de verdade.
            </p>
          ) : (
            <ul className="flex flex-col gap-2">
              {objections.map((objection) => (
                <li
                  key={objection.id}
                  className="flex flex-col gap-1 rounded-ds border border-border bg-page-bg px-3 py-2"
                >
                  <div className="flex items-start justify-between gap-2">
                    <p className="font-sans text-[12px] text-text">{objection.text}</p>
                    <Badge variant={OBJECTION_STATUS_TONE[objection.status] ?? "inactive"}>
                      {OBJECTION_STATUS_LABEL[objection.status] ?? objection.status}
                    </Badge>
                  </div>
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="font-sans text-[10px] text-text-muted">
                      {OBJECTION_SOURCE_LABEL[objection.sourceType] ?? objection.sourceType} ·{" "}
                      {formatDateTime(objection.createdAt)}
                    </span>
                    {objection.status === "aberta" ? (
                      <div className="flex gap-1.5">
                        <Button
                          variant="secondary"
                          className="h-6 px-2 text-[10px]"
                          disabled={objectionBusyId === objection.id}
                          onClick={() => void handleObjectionStatus(objection.id, "resolvida")}
                        >
                          Resolvida
                        </Button>
                        <Button
                          variant="secondary"
                          className="h-6 px-2 text-[10px]"
                          disabled={objectionBusyId === objection.id}
                          onClick={() => void handleObjectionStatus(objection.id, "descartada")}
                        >
                          Descartar
                        </Button>
                      </div>
                    ) : null}
                  </div>
                </li>
              ))}
            </ul>
          )}
        </Card>

        <Card title="Perguntar sobre esta conta" origin="ia">
          <form className="flex flex-col gap-2 sm:flex-row" onSubmit={handleAsk}>
            <Input
              id="account-question"
              value={question}
              onChange={(event) => setQuestion(event.target.value)}
              placeholder="Ex.: qual foi o último assunto tratado com o decisor?"
              className="flex-1"
            />
            <Button type="submit" disabled={asking || question.trim().length < 3}>
              {asking ? "Consultando…" : "Perguntar"}
            </Button>
          </form>
          <p className="font-sans text-[11px] text-text-muted">
            O escopo é travado nesta conta: o agente só consegue ler dados desta empresa.
          </p>
          {answer ? (
            <div className="flex flex-col gap-1 rounded-ds border border-border bg-page-bg px-3 py-2.5">
              <p className="font-sans text-[13px] text-text">{answer.text}</p>
              {answer.evidence ? (
                <p className="font-sans text-[11px] text-text-muted">
                  Evidência: {answer.evidence}
                </p>
              ) : null}
            </div>
          ) : null}
        </Card>

        <Card title="Whitespace de cross-sell" origin="banco">
          {!facts.whitespace.available ? (
            <p className="font-sans text-[12px] text-text-muted">
              {facts.whitespace.unavailableReason}
            </p>
          ) : (
            <div className="flex flex-col gap-2">
              <p className="font-sans text-[11px] text-text-muted">
                Já compra:{" "}
                {facts.whitespace.purchased.map((item) => item.name).join(", ") ||
                  "nada registrado"}
              </p>
              {facts.whitespace.whitespace.length > 0 ? (
                <ul className="flex flex-col gap-1.5">
                  {facts.whitespace.whitespace.slice(0, 6).map((product) => (
                    <li key={product.id} className="flex items-center justify-between gap-2">
                      <span className="font-sans text-[12px] text-text">{product.name}</span>
                      <span className="font-sans text-[11px] text-text-muted">
                        {product.adoptedByAccounts} outra(s) conta(s)
                      </span>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="font-sans text-[12px] text-text-muted">
                  Esta conta já tem (ou já recebeu proposta de) todo o catálogo ativo.
                </p>
              )}
            </div>
          )}
        </Card>

        <Card title="Comparação com contas similares" origin="banco">
          {facts.benchmark.peerCount < 3 ? (
            <p className="font-sans text-[12px] text-text-muted">
              Apenas {facts.benchmark.peerCount} conta(s) comparável(is) em{" "}
              {facts.benchmark.criteria} — amostra insuficiente para comparar.
            </p>
          ) : (
            <div className="flex flex-col gap-2">
              <p className="font-sans text-[11px] text-text-muted">
                {facts.benchmark.peerCount} contas em {facts.benchmark.criteria}
              </p>
              <ul className="flex flex-col gap-1.5">
                {facts.benchmark.metrics.map((metric) => (
                  <li key={metric.key} className="flex items-center justify-between gap-3">
                    <span className="font-sans text-[12px] text-text-soft">{metric.label}</span>
                    <span className="font-sans text-[12px] text-text">
                      {metric.accountValue ?? "—"}{" "}
                      <span className="text-text-muted">(mediana {metric.peerMedian ?? "—"})</span>
                    </span>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </Card>
      </div>

      {generated?.evidence ? (
        <p className="rounded-ds border border-border bg-page-bg px-4 py-2.5 font-sans text-[11px] text-text-muted">
          Evidência da análise: {generated.evidence}
        </p>
      ) : null}
    </div>
  );
}

/** Linha de proveniência da análise — montada fora do JSX para não aninhar templates. */
function describeGeneration(
  generated: NonNullable<AccountIntelligencePanelDto["generated"]>,
): string {
  const parts = [`Gerada em ${formatDateTime(generated.generatedAt)}`];
  if (generated.model) parts.push(`modelo ${generated.model}`);
  if (generated.confidence !== null) {
    parts.push(`confiança ${Math.round(generated.confidence * 100)}%`);
  }
  return parts.join(" · ");
}

function BriefingList({ label, items }: { label: string; items: string[] }) {
  if (items.length === 0) return null;
  return (
    <div className="flex flex-col gap-1">
      <span className="font-sans text-[10px] font-semibold uppercase tracking-wide text-text-muted">
        {label}
      </span>
      <ul className="flex flex-col gap-0.5">
        {items.map((item) => (
          <li key={item} className="font-sans text-[12px] text-text-soft">
            • {item}
          </li>
        ))}
      </ul>
    </div>
  );
}
