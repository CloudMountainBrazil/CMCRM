import { textoDaIA } from "../../shared/textoDaIA.js";
import { mensagemDeCarregamento, podeAfirmarVazio } from "../../shared/mensagens.js";
import { InlineError } from "../../shared/InlineError.js";
import { useState } from "react";
import { usePageChrome } from "../../shell/PageChromeContext.js";
import { temCapacidade, useShellData } from "../../shell/useSession.js";
import { Badge, type BadgeVariant, Button, EmptyState, SkeletonStack } from "./ui.js";
import {
  decideApprovalItem,
  listApprovals,
  type ApprovalDto,
  type ApprovalItemDecision,
  type ApprovalStatus,
} from "../../api/approvals.js";
import { ApiError } from "../../api/client.js";
import { useAsyncData } from "../../shared/useAsyncData.js";
import {
  APPROVAL_TABS,
  approvalsForTab,
  formatApprovalDate,
  ordenarFila,
  requesterLabel,
  type ApprovalTab,
} from "./format.js";

const STATUS_BADGE: Record<ApprovalStatus, { label: string; variant: BadgeVariant }> = {
  pendente: { label: "Pendente", variant: "inactive" },
  aprovada: { label: "Aprovada", variant: "success" },
  rejeitada: { label: "Rejeitada", variant: "danger" },
  parcial: { label: "Aprovada parcialmente", variant: "warning" },
};

/** CMCRM-052 — `update_lead_field` só grava `contact_name` na prática (`agent-runtime.ts`); os outros dois valores do enum de `PROPOSE_SUGGESTION_SCHEMA` ficam por honestidade com o schema. */
const UPDATE_LEAD_FIELD_LABEL: Record<string, string> = {
  contact_name: "o nome do contato",
  phone: "o telefone",
  title: "o cargo",
};

function fieldLabel(field: string | undefined): string {
  return field ? (UPDATE_LEAD_FIELD_LABEL[field] ?? field) : "um campo";
}

/**
 * U-CRMB-14 (QA F2, 08/11/2026, CMCRM-033) — "toda decisão exige justificativa": o servidor
 * recusa (400) sem ela, o botão só evita o round-trip inútil. Extraído do `.map` de
 * `ApprovalsPage` (componente de nível superior, não função aninhada) porque uma IIFE ali
 * dentro passava de 4 níveis de função aninhada (`sonarjs/no-nested-functions`).
 */
function PendingItemDecisionActions({
  justification,
  onJustificationChange,
  podeDecidir,
  podeAprovar,
  podeRejeitar,
  deciderLabel,
  viewerPediu,
  busy,
  onDecide,
}: {
  justification: string;
  onJustificationChange: (value: string) => void;
  podeDecidir: boolean;
  /** CRM-NEG D2: o servidor deixa ESTE usuário aprovar/rejeitar este item (mesma alçada do PATCH). */
  podeAprovar: boolean;
  podeRejeitar: boolean;
  deciderLabel: string | null;
  viewerPediu: boolean;
  busy: boolean;
  onDecide: (decision: ApprovalItemDecision) => void;
}) {
  /**
   * CRM-FINAL1 D1: quem não decide (o solicitante, o Executivo) vê o ESTADO e QUEM decide; a
   * mensagem de perfil só aparece quando o servidor não informa o decisor (nada a mostrar).
   * Quem decide continua com o formulário de sempre.
   */
  if ((podeDecidir && !podeAprovar && !podeRejeitar) || (!podeDecidir && deciderLabel)) {
    return (
      <span className="type-aux text-text-muted">
        Aguardando decisão de {deciderLabel ?? "quem tem alçada para decidir"}
      </span>
    );
  }
  if (viewerPediu && podeDecidir) {
    return (
      <div className="flex flex-col items-end gap-1.5">
        <span className="type-aux text-text-muted">
          Foi você quem pediu, por isso não decide.
          {deciderLabel ? ` Aguardando decisão de ${deciderLabel}.` : " Outra pessoa decide."}
        </span>
        <div className="flex gap-1.5">
          <Button variant="danger" className="h-6 px-2 type-aux" disabled>
            Rejeitar
          </Button>
          <Button variant="primary" className="h-6 px-2 type-aux" disabled>
            Aprovar
          </Button>
        </div>
      </div>
    );
  }
  const justificativaValida = justification.trim().length >= 3;
  const podeConfirmar = podeDecidir && justificativaValida && !busy;
  const motivoDesabilitado = podeDecidir
    ? "Justificativa obrigatória (mín. 3 caracteres)"
    : "Seu perfil de acesso não decide aprovações";

  return (
    <div className="flex flex-col items-end gap-1.5">
      <textarea
        value={justification}
        onChange={(event) => onJustificationChange(event.target.value)}
        placeholder="Justificativa da decisão (obrigatória)"
        rows={2}
        className="w-full rounded-lg border border-border-strong bg-surface px-2.5 py-1.5 font-sans text-xs text-text focus:border-accent"
      />
      {podeDecidir && !justificativaValida ? (
        <span className="type-aux text-text-muted">
          Para Aprovar ou Rejeitar, escreva uma justificativa com ao menos 3 caracteres.
        </span>
      ) : null}
      <div className="flex gap-1.5">
        {podeRejeitar ? (
          <Button
            variant="danger"
            className="h-6 px-2 type-aux"
            disabled={!podeConfirmar}
            title={motivoDesabilitado}
            onClick={() => onDecide("rejeitado")}
          >
            Rejeitar
          </Button>
        ) : null}
        {podeAprovar ? (
          <Button
            variant="primary"
            className="h-6 px-2 type-aux"
            disabled={!podeConfirmar}
            title={motivoDesabilitado}
            onClick={() => onDecide("aprovado")}
          >
            Aprovar
          </Button>
        ) : null}
      </div>
      {podeDecidir ? null : (
        <span className="type-aux text-text-muted">Seu perfil de acesso não decide aprovações</span>
      )}
    </div>
  );
}

/**
 * Fila real de aprovações (Fase 9, doc 10 §3) — evolução real de `ApprovalsPage.tsx` do
 * protótipo (Gate D): lá cobria 4 categorias com dado mockado. Fase 9 entregou dado real para
 * 'comerciais' (desconto de proposta acima do limite da organização). Fase 10 (doc 10 §3)
 * entrega dado real para 'ia' — sugestão real de agente (`ai-agents`) sobre um lead/
 * oportunidade real, mesmo componente reaproveitado SEM tela paralela (doc 10 prompt desta
 * fase: "reuse /app/approvals + categoria 'ia'"). 'dados'/'comunicacao' seguem sem produtor
 * real (mostram um estado vazio real, não fabricado — a categoria já existe no backend,
 * `approvals.category`, só sem produtor ainda).
 *
 * Decisão por item é IMEDIATA e real (`PATCH /approvals/:id/items/:itemId`) — diferente do
 * protótipo (que só simulava a decisão em `useState` local), aqui cada clique muda o estado
 * real da entidade associada (proposta/oportunidade para 'comerciais'; lead/tarefa para 'ia')
 * e o card é recarregado do backend, nunca otimista.
 */
export function ApprovalsPage() {
  const [tab, setTab] = useState<ApprovalTab>("todas");
  const [decidingItemId, setDecidingItemId] = useState<string | null>(null);
  /**
   * U-CRMB-14 (QA F2, 08/11/2026, CMCRM-033) — D-AUTOAPROVACAO (dono, 08/11/2026): "toda
   * decisão exige justificativa". Por item (não um campo único da tela), porque a fila
   * mostra vários itens pendentes ao mesmo tempo.
   */
  const [justifications, setJustifications] = useState<Record<string, string>>({});
  /**
   * CMCRM-020 (QA F2, U-CRMA-18/20) — o servidor já recusa (`ApprovalDeciderGuard`, exige
   * `approvals.decide`), mas até aqui Visualizador via os botões ativos e só descobria a
   * recusa DEPOIS do clique. D-VISUALIZADOR (dono, 08/11/2026): a fila continua visível para
   * quem só lê — só os botões de decisão somem/desabilitam.
   */
  const { user } = useShellData();
  const podeDecidir = temCapacidade(user, "approvals.decide");

  /**
   * Fase 2.5 (doc 18 §2.5 item 2): migrado de `useEffect` com `generation` manual para
   * `useAsyncData` — caso puro de "buscar ao montar".
   */
  const approvalsQuery = useAsyncData<ApprovalDto[]>(async () => {
    try {
      return await listApprovals();
    } catch (err) {
      throw new Error(mensagemDeCarregamento(err, "as aprovações"), { cause: err });
    }
  }, []);
  const approvals = approvalsQuery.data ?? [];
  // Só a PRIMEIRA carga troca a tela pelo esqueleto: ao decidir, ele jogava a lista para o topo.
  const loading = approvalsQuery.loading && approvalsQuery.data === null;
  /** Pedido decidido nesta visita → o que a pessoa fez, para confirmar no próprio cartão. */
  const [confirmacoes, setConfirmacoes] = useState<ReadonlyMap<string, string>>(new Map());
  const [error, setError] = useState<string | null>(null);
  /** A recusa de uma decisão aparece no próprio cartão, junto dos botões. */
  const [recusa, setRecusa] = useState<{ itemId: string; texto: string } | null>(null);
  const [prevApprovalsQueryError, setPrevApprovalsQueryError] = useState(approvalsQuery.error);
  if (approvalsQuery.error !== prevApprovalsQueryError) {
    setPrevApprovalsQueryError(approvalsQuery.error);
    setError(approvalsQuery.error?.message ?? null);
  }

  function refetch() {
    approvalsQuery.refetch();
  }

  function handleJustificationChange(itemId: string, value: string) {
    setJustifications((prev) => ({ ...prev, [itemId]: value }));
  }

  async function decide(approval: ApprovalDto, itemId: string, decision: ApprovalItemDecision) {
    const justification = (justifications[itemId] ?? "").trim();
    setDecidingItemId(itemId);
    setRecusa(null);
    try {
      await decideApprovalItem(approval.id, itemId, decision, justification);
      const feito = decision === "aprovado" ? "aprovação" : "rejeição";
      setConfirmacoes((atual) => new Map(atual).set(approval.id, `Sua ${feito} foi registrada.`));
      refetch();
    } catch (err) {
      const texto = err instanceof ApiError ? err.message : "Não foi possível registrar a decisão.";
      setRecusa({ itemId, texto });
    } finally {
      setDecidingItemId(null);
    }
  }

  const pendingCount = approvals.filter(
    (approval) => approval.status === "pendente" || approval.status === "parcial",
  ).length;
  const visible = ordenarFila(approvalsForTab(approvals, tab), new Set(confirmacoes.keys()));

  usePageChrome({
    subtitle: loading
      ? "Carregando…"
      : `${pendingCount} ${pendingCount === 1 ? "pendente" : "pendentes"}`,
  });

  if (loading) {
    return (
      <div className="px-4 py-6 lg:px-6 lg:py-8">
        <SkeletonStack />
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-3.5 px-4 py-6 lg:px-6 lg:py-8">
      <div className="flex flex-wrap gap-1.5" role="tablist">
        {APPROVAL_TABS.map((tabOption) => (
          <button
            key={tabOption.id}
            type="button"
            role="tab"
            /*
             * doc 19 Fase 7: `aria-pressed` é de botão de alternância, não de aba — o axe
             * reprovava os cinco (`aria-allowed-attr`, critical). Numa `role="tablist"` quem
             * diz qual está aberta é `aria-selected`, e é ele que o leitor de tela anuncia.
             */
            aria-selected={tab === tabOption.id}
            className={`rounded-full border px-3 py-1.5 font-sans text-xs font-medium transition-colors ${
              tab === tabOption.id
                ? "border-accent bg-accent text-accent-contrast"
                : "border-border bg-surface text-text-muted hover:bg-mist"
            }`}
            onClick={() => setTab(tabOption.id)}
          >
            {tabOption.label}
          </button>
        ))}
      </div>

      {error ? <InlineError message={error} /> : null}

      {visible.length === 0 && podeAfirmarVazio(error) ? (
        <EmptyState
          title="Nenhuma aprovação nesta fila"
          description={
            tab === "todas" || tab === "comerciais" || tab === "ia"
              ? "Não há solicitações reais nesta categoria no momento."
              : "Ainda não há aprovações desta categoria."
          }
        />
      ) : (
        visible.map((approval) => (
          <div
            key={approval.id}
            className="flex flex-col gap-3 rounded-lg border border-border bg-surface px-4 py-3.5"
          >
            <div className="flex items-start justify-between gap-2">
              <div>
                <div className="type-card-title text-text">{textoDaIA(approval.subject)}</div>
                {approval.companyName || approval.opportunityName ? (
                  <div className="font-sans type-body text-text">
                    {[approval.companyName, approval.opportunityName].filter(Boolean).join(" · ")}
                  </div>
                ) : null}
                <div className="font-sans type-aux text-text-muted">
                  {requesterLabel(approval)} · {formatApprovalDate(approval.createdAt)}
                </div>
              </div>
              <Badge variant={STATUS_BADGE[approval.status].variant}>
                {STATUS_BADGE[approval.status].label}
              </Badge>
            </div>

            {confirmacoes.has(approval.id) ? (
              <p role="status" className="font-sans type-aux font-semibold text-success">
                {confirmacoes.get(approval.id)}
              </p>
            ) : null}

            {approval.evidence ? (
              <p className="rounded-lg bg-neutral-50 px-3 py-2 font-sans type-aux italic text-text-soft">
                {textoDaIA(approval.evidence)}
              </p>
            ) : null}

            <div className="flex flex-col gap-2">
              {/* eslint-disable-next-line sonarjs/cognitive-complexity -- achado fora do escopo da Fase 2.5 (doc 18 §2.5/§4.3: só as 4 funções 63/55/46/45 foram decompostas nesta fase; cc16 não estava na lista original e fica registrado como dívida explícita, não corrigido em silêncio). */}
              {approval.items.map((item) => (
                <div
                  key={item.id}
                  className="flex flex-col gap-2 rounded-lg border border-border px-3 py-2"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-sans type-aux text-text">{item.label}</span>
                    {item.status !== "pendente" ? (
                      <Badge variant={item.status === "aprovado" ? "success" : "danger"}>
                        {item.status === "aprovado" ? "Aprovado" : "Rejeitado"}
                      </Badge>
                    ) : null}
                  </div>

                  {/* Achado da revisão de segurança da Fase 10 (Médio #1): antes só o `label` (resumo
                      truncado) chegava até aqui — o aprovador decidia sem ver o texto real que vira a
                      tarefa. Mostramos o payload completo da ação (não confiável, veio do agente de IA
                      a partir de dado que pode ter origem externa) sempre que existir, antes da decisão. */}
                  {item.payload?.actionArgs?.description ? (
                    <div className="rounded-lg border border-dashed border-border bg-neutral-50 px-3 py-2">
                      <p className="type-eyebrow text-text-muted">Conteúdo real da ação proposta</p>
                      <p className="mt-1 whitespace-pre-wrap font-sans type-aux text-text">
                        {item.payload.actionArgs.description}
                      </p>
                      {item.payload.actionArgs.dueInDays !== undefined ? (
                        <p className="mt-1 font-sans type-aux text-text-muted">
                          Prazo sugerido: {item.payload.actionArgs.dueInDays} dia(s)
                        </p>
                      ) : null}
                    </div>
                  ) : null}

                  {/* Achado ALTO da revisão de segurança da Fase 13: `draft_communication_reply`
                      não mostrava o rascunho real (nem a atualização de contato proposta) — o
                      aprovador decidia sem ver o texto que vira nota permanente na thread nem o
                      telefone/cargo que vai sobrescrever o cadastro do contato. */}
                  {item.payload?.actionType === "draft_communication_reply" &&
                  item.payload.actionArgs?.body ? (
                    <div className="rounded-lg border border-dashed border-border bg-neutral-50 px-3 py-2">
                      <p className="type-eyebrow text-text-muted">
                        Rascunho de resposta (fica como nota interna, nunca é enviado sozinho)
                      </p>
                      <p className="mt-1 whitespace-pre-wrap font-sans type-aux text-text">
                        {item.payload.actionArgs.body}
                      </p>
                      {item.payload.actionArgs.contactUpdate ? (
                        <p className="mt-2 font-sans type-aux text-text-muted">
                          Também atualiza o contato{" "}
                          <strong>{item.payload.actionArgs.contactUpdate.email}</strong>:{" "}
                          {item.payload.actionArgs.contactUpdate.field === "phone"
                            ? "telefone"
                            : "cargo"}{" "}
                          → “{item.payload.actionArgs.contactUpdate.value}”
                        </p>
                      ) : null}
                    </div>
                  ) : null}

                  {/* Fase 14 Tema 3 (correção do descarte silencioso, 23/09/2026) —
                      `create_lead`: e-mail de thread nova SEM empresa conhecida (webmail
                      público ou domínio novo), mas com sinal real de oportunidade. Mesmo
                      motivo do bloco de `draft_communication_reply` acima: o aprovador precisa
                      ver o e-mail/mensagem real antes de decidir, não só o resumo truncado. */}
                  {item.payload?.actionType === "create_lead" &&
                  item.payload.actionArgs?.leadMessage ? (
                    <div className="rounded-lg border border-dashed border-border bg-neutral-50 px-3 py-2">
                      <p className="type-eyebrow text-text-muted">
                        Lead sem empresa vinculada (o preenchimento fica para você)
                      </p>
                      <p className="mt-1 font-sans type-aux text-text">
                        {item.payload.actionArgs.leadContactName
                          ? `${item.payload.actionArgs.leadContactName} <${item.payload.actionArgs.leadChannelHandle}>`
                          : item.payload.actionArgs.leadChannelHandle}
                      </p>
                      <p className="mt-1 whitespace-pre-wrap font-sans type-aux text-text">
                        {item.payload.actionArgs.leadMessage}
                      </p>
                    </div>
                  ) : null}

                  {/* CMCRM-052 (QA F2, 08/11/2026) — `mark_opportunity_at_risk` (Inteligência de
                      Oportunidade/Gestor Comercial) só mostrava o `label` truncado: o aprovador
                      aprovava sem saber que motivo real vai para `opportunities.risks`. */}
                  {item.payload?.actionType === "mark_opportunity_at_risk" &&
                  item.payload.actionArgs?.reason ? (
                    <div className="rounded-lg border border-dashed border-border bg-neutral-50 px-3 py-2">
                      <p className="type-eyebrow text-text-muted">
                        Ao aprovar: marca a oportunidade em risco com este motivo
                      </p>
                      <p className="mt-1 whitespace-pre-wrap font-sans type-aux text-text">
                        {textoDaIA(String(item.payload.actionArgs.reason))}
                      </p>
                    </div>
                  ) : null}

                  {/* CMCRM-052 — `update_lead_field` (Qualidade do CRM): mesmo achado, campo e
                      valor reais que vão sobrescrever o cadastro do lead ao Aprovar. */}
                  {item.payload?.actionType === "update_lead_field" &&
                  item.payload.actionArgs?.value ? (
                    <div className="rounded-lg border border-dashed border-border bg-neutral-50 px-3 py-2">
                      <p className="type-eyebrow text-text-muted">
                        Ao aprovar: atualiza {fieldLabel(item.payload.actionArgs.field)} do lead
                        para
                      </p>
                      <p className="mt-1 whitespace-pre-wrap font-sans type-aux text-text">
                        {item.payload.actionArgs.value}
                      </p>
                    </div>
                  ) : null}

                  {item.status !== "pendente" ? (
                    <p className="font-sans type-aux text-text-muted">
                      {item.status === "aprovado" ? "Aprovado" : "Rejeitado"}
                      {item.decidedByUserName ? ` por ${item.decidedByUserName}` : ""}
                      {item.decidedAt ? ` em ${formatApprovalDate(item.decidedAt)}` : ""}
                      {item.decisionJustification ? `: “${item.decisionJustification}”` : ""}
                    </p>
                  ) : null}

                  {recusa?.itemId === item.id ? <InlineError message={recusa.texto} /> : null}
                  {item.status === "pendente" ? (
                    <PendingItemDecisionActions
                      justification={justifications[item.id] ?? ""}
                      onJustificationChange={(value) => handleJustificationChange(item.id, value)}
                      podeDecidir={podeDecidir}
                      podeAprovar={item.viewerCanApprove !== false}
                      podeRejeitar={item.viewerCanReject !== false}
                      deciderLabel={approval.deciderLabel ?? null}
                      viewerPediu={approval.viewerIsRequester === true}
                      busy={decidingItemId === item.id}
                      onDecide={(decision) => void decide(approval, item.id, decision)}
                    />
                  ) : null}
                </div>
              ))}
            </div>
          </div>
        ))
      )}
    </div>
  );
}
