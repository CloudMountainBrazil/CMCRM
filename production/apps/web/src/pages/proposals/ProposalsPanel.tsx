import { mensagemDeCarregamento } from "../../shared/mensagens.js";
import { InlineError } from "../../shared/InlineError.js";
import { useState, type ReactNode } from "react";
import { Badge, type BadgeVariant, Button, DistributionPieChart } from "design-system";
import { submitProposalForApproval } from "../../api/approvals.js";
import { ApiError } from "../../api/client.js";
import { useAsyncData } from "../../shared/useAsyncData.js";
import {
  downloadProposalDocument,
  getProposal,
  listProposalsByOpportunity,
  updateProposal,
  type ProposalDetailDto,
  type ProposalListItemDto,
  type ProposalPresalesOriginDto,
  type ProposalStatus,
} from "../../api/proposals.js";
import { formatCurrencyBRL } from "../opportunities/format.js";
import { CreateProposalDialog } from "./CreateProposalDialog.js";

const STATUS_LABEL: Record<ProposalStatus, string> = {
  rascunho: "Rascunho",
  aguardando_aprovacao: "Aguardando aprovação",
  enviada: "Enviada",
  aceita: "Aceita",
  recusada: "Recusada",
};
const STATUS_VARIANT: Record<ProposalStatus, BadgeVariant> = {
  rascunho: "inactive",
  aguardando_aprovacao: "warning",
  enviada: "warning",
  aceita: "success",
  recusada: "danger",
};

/**
 * Os oito estados do contrato do Pre-Sales, ditos em português.
 *
 * Existem porque `proposals.status` tem QUATRO e o mapa entre os dois perde informação de
 * propósito (F4 do doc 16): `in_approval`, `revised` e `expired` não têm equivalente no CRM, e
 * `rejected` lá é a aprovação interna recusada — não o cliente dizendo não. Mostrar os dois lado a
 * lado é o que impede a tradução de virar mentira.
 */
const STATUS_NO_PRESALES: Record<string, string> = {
  draft: "rascunho no Pre-Sales",
  in_approval: "em aprovação no Pre-Sales",
  approved: "aprovada no Pre-Sales",
  sent: "enviada ao cliente",
  revised: "em revisão no Pre-Sales",
  accepted: "aceita pelo cliente",
  rejected: "aprovação interna recusada no Pre-Sales",
  expired: "validade expirada",
};

function formatarBytes(bytes: number | null): string {
  if (bytes === null) return "";
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

/**
 * A origem da proposta que veio do Pre-Sales.
 *
 * O bloco existe para dizer três coisas que a linha de cima não consegue: que a **aprovação já
 * aconteceu do outro lado** e por isso a alçada daqui não se aplica (D24); **quantos itens casaram
 * com o catálogo** e quantos entraram soltos (D23), porque um item solto não é erro e precisa
 * parecer o que é; e se o **documento já chegou**, já que ele sobe separado do registro e "sem
 * arquivo ainda" é um estado legítimo, não uma falha.
 */
function Linha({ children }: { children: ReactNode }) {
  return <span className="font-sans text-[11px] text-text-muted">{children}</span>;
}

/** O carimbo da aprovação já feita do outro lado — ou a ausência dele, dita em voz alta. */
function frasesDaAprovacao(origem: ProposalPresalesOriginDto): string {
  if (!origem.approvedByName && !origem.approvedAt) {
    return "Sem carimbo de aprovação — o Pre-Sales não declarou quem aprovou esta versão.";
  }
  const partes = ["Aprovada"];
  if (origem.approvedByName) partes.push(`por ${origem.approvedByName}`);
  if (origem.approvedAt) partes.push(`em ${new Date(origem.approvedAt).toLocaleString("pt-BR")}`);
  if (origem.approvalMaxDiscountPercent !== null) {
    partes.push(`· teto de desconto de lá: ${origem.approvalMaxDiscountPercent}%`);
  }
  return `${partes.join(" ")}. A alçada de desconto do CRM não reabre esta decisão.`;
}

/** Quantos itens casaram com o catálogo e quantos entraram soltos (D23) — solto não é erro. */
function fraseDoCasamento(origem: ProposalPresalesOriginDto): string {
  const casados = `${origem.itemsMatched} ${origem.itemsMatched === 1 ? "item casou" : "itens casaram"}`;
  const soltos = `${origem.itemsUnmatched} ${origem.itemsUnmatched === 1 ? "entrou solto" : "entraram soltos"}`;
  return `${casados} com o catálogo do CRM · ${soltos}. Nada é sincronizado: o item solto guarda descrição e preço próprios.`;
}

/** O documento sobe separado do registro: "declarado e ainda não recebido" é estado legítimo. */
function fraseDoDocumento(origem: ProposalPresalesOriginDto): string {
  if (!origem.documentSha256) return "Esta versão não trouxe documento.";
  if (origem.documentPendente) {
    return `Documento "${origem.documentFilename}" declarado e ainda não recebido — o arquivo sobe separado do registro.`;
  }
  const tamanho = origem.documentSizeBytes ? ` (${formatarBytes(origem.documentSizeBytes)})` : "";
  return `Documento "${origem.documentFilename}" recebido${tamanho}, sha256 conferido.`;
}

/**
 * Baixa o PDF real recebido do Pre-Sales (achado do dono, 23/09/2026 — o arquivo era
 * armazenado e nunca oferecido para download). Mesmo padrão de
 * `handleDownloadAttachment`/`OpportunityMessagingPanel.tsx`.
 */
async function handleDownloadProposalDocument(proposalId: string): Promise<void> {
  try {
    const { blob, fileName } = await downloadProposalDocument(proposalId);
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = fileName;
    link.click();
    URL.revokeObjectURL(url);
  } catch (err) {
    window.alert(err instanceof ApiError ? err.message : "Não foi possível baixar o documento.");
  }
}

function OrigemPresales({
  proposalId,
  origem,
}: {
  proposalId: string;
  origem: ProposalPresalesOriginDto;
}) {
  const demanda = origem.demandRef ? ` · demanda ${origem.demandRef}` : "";
  return (
    <div
      data-testid="proposta-origem-presales"
      className="flex flex-col gap-1 rounded-ds border border-border bg-neutral-50 px-3 py-2.5"
    >
      <span className="font-sans text-[11px] font-semibold text-text">
        Veio do Pre-Sales · versão {origem.presalesVersion} ·{" "}
        {STATUS_NO_PRESALES[origem.presalesStatus] ?? origem.presalesStatus}
        {demanda}
      </span>
      <Linha>{frasesDaAprovacao(origem)}</Linha>
      <Linha>{fraseDoCasamento(origem)}</Linha>
      {origem.paymentTerms ? <Linha>Pagamento: {origem.paymentTerms}</Linha> : null}
      {origem.deliveryTerms ? <Linha>Entrega: {origem.deliveryTerms}</Linha> : null}
      <Linha>{fraseDoDocumento(origem)}</Linha>
      {origem.documentUploadedAt ? (
        <button
          type="button"
          data-testid="baixar-documento-proposta"
          onClick={() => void handleDownloadProposalDocument(proposalId)}
          className="self-start font-sans text-[11px] text-brand-600 underline underline-offset-2"
        >
          Baixar documento ({origem.documentFilename})
        </button>
      ) : null}
      {origem.link ? (
        <a
          className="font-sans text-[11px] text-brand-600 underline underline-offset-2"
          href={origem.link}
          target="_blank"
          rel="noreferrer noopener"
        >
          Abrir no Pre-Sales
        </a>
      ) : null}
    </div>
  );
}

export function proposalTotalValueNumber(
  proposal: Pick<ProposalListItemDto, "totalValue">,
): number {
  const parsed = Number(proposal.totalValue);
  return Number.isFinite(parsed) ? parsed : 0;
}

function formatValidUntil(iso: string | null): string {
  if (!iso) return "sem validade definida";
  return `válida até ${new Date(iso).toLocaleDateString("pt-BR", { day: "2-digit", month: "2-digit", year: "numeric", timeZone: "UTC" })}`;
}

export interface ProposalsPanelProps {
  opportunityId?: string;
  /**
   * Achado real desta fase: o card "Situação atual" da aba "Visão geral" lê
   * opportunity.latestProposalSummary de um useState carregado uma única vez no mount de
   * OpportunityDetailPage — sem este callback, o resumo real fica desatualizado no cliente
   * até um reload manual, mesmo o backend já tendo persistido a mudança via
   * OpportunitiesService.update. Chamado após criar uma proposta e após qualquer mudança
   * real de status.
   */
  onSummaryChanged?: () => void;
}

/**
 * Aba "Propostas" real da Oportunidade 360 (Fase 8, doc 10 §3) — antes um placeholder
 * honesto (`ModuleNotBuiltYet`, apontando para esta fase); agora lista propostas reais
 * (`GET /proposals?opportunityId=`) e permite criar uma nova (`CreateProposalDialog`) e
 * avançar o status real de uma proposta existente (`PATCH /proposals/:id`) — cada mudança de
 * status atualiza `opportunities.latestProposalSummary` (cross-módulo via
 * `OpportunitiesService.update`, nunca escrita direta), refletindo também na aba "Visão
 * geral" (card "Situação atual").
 */
export function ProposalsPanel({ opportunityId, onSummaryChanged }: ProposalsPanelProps) {
  const [info, setInfo] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);

  // Fase 10 (doc 12 §3) — composição de produtos por proposta (`DistributionPieChart`,
  // design-system): lista de propostas (`ProposalListItemDto`) não carrega os itens, só
  // `itemCount`/`totalValue` — os itens (produto/lineTotal) só existem no detalhe
  // (`GET /proposals/:id`, já existente, sem endpoint novo), carregado sob demanda ao expandir.
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [detailById, setDetailById] = useState<Record<string, ProposalDetailDto>>({});
  const [detailLoadingId, setDetailLoadingId] = useState<string | null>(null);
  const [detailError, setDetailError] = useState<string | null>(null);

  /**
   * Fase 2.5 (doc 18 §2.5 item 2): migrado de `useEffect` com `generation` manual para
   * `useAsyncData` — `proposals` não tem mutação local fora do fetch, então é puramente
   * derivado. `error` continua em `useState` própria (sincronizada do hook durante o
   * render) porque `handleStatusChange`/`handleSend` gravam seus próprios erros.
   */
  const proposalsQuery = useAsyncData<ProposalListItemDto[]>(async () => {
    if (!opportunityId) return [];
    try {
      return await listProposalsByOpportunity(opportunityId);
    } catch (err) {
      throw new Error(mensagemDeCarregamento(err, "as propostas"), { cause: err });
    }
  }, [opportunityId]);
  const proposals = proposalsQuery.data ?? [];
  const loading = proposalsQuery.loading;
  const [error, setError] = useState<string | null>(null);
  const [prevProposalsQueryError, setPrevProposalsQueryError] = useState(proposalsQuery.error);
  if (proposalsQuery.error !== prevProposalsQueryError) {
    setPrevProposalsQueryError(proposalsQuery.error);
    setError(proposalsQuery.error?.message ?? null);
  }

  function refetch() {
    proposalsQuery.refetch();
  }

  async function toggleComposition(proposal: ProposalListItemDto) {
    if (expandedId === proposal.id) {
      setExpandedId(null);
      return;
    }
    setExpandedId(proposal.id);
    if (detailById[proposal.id]) return;
    setDetailError(null);
    setDetailLoadingId(proposal.id);
    try {
      const detail = await getProposal(proposal.id);
      setDetailById((current) => ({ ...current, [proposal.id]: detail }));
    } catch (err) {
      setDetailError(mensagemDeCarregamento(err, "a composição da proposta"));
    } finally {
      setDetailLoadingId(null);
    }
  }

  async function advanceStatus(proposal: ProposalListItemDto, status: "aceita" | "recusada") {
    setBusyId(proposal.id);
    setError(null);
    try {
      await updateProposal(proposal.id, { status });
      refetch();
      onSummaryChanged?.();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Não foi possível atualizar a proposta.");
    } finally {
      setBusyId(null);
    }
  }

  /**
   * Único caminho real para enviar uma proposta (Fase 9, doc 10 §3) — nunca mais
   * `updateProposal(id, {status:"enviada"})` direto (o backend rejeita com 409 desde esta
   * fase). Dentro do limite de desconto da organização: aplica na hora, mesmo resultado
   * visível de antes. Acima do limite: cria a aprovação real (módulo `approvals`) e a
   * proposta fica "Aguardando aprovação" até a decisão real na fila `/app/approvals`.
   */
  async function submitForSending(proposal: ProposalListItemDto) {
    setBusyId(proposal.id);
    setError(null);
    try {
      const result = await submitProposalForApproval(proposal.id);
      refetch();
      onSummaryChanged?.();
      if (result.requiresApproval) {
        setInfo(
          `"Proposta v${proposal.version}" tem desconto acima do limite da organização — aguardando aprovação em Aprovações.`,
        );
      } else {
        setInfo(null);
      }
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Não foi possível enviar a proposta.");
    } finally {
      setBusyId(null);
    }
  }

  if (!opportunityId) return null;

  return (
    <div className="flex flex-col gap-3">
      <div className="flex items-center justify-between">
        <span className="font-sans text-xs text-text-muted">
          {loading
            ? "Carregando…"
            : `${proposals.length} ${proposals.length === 1 ? "proposta" : "propostas"}`}
        </span>
        <CreateProposalDialog
          opportunityId={opportunityId}
          onCreated={() => {
            refetch();
            onSummaryChanged?.();
          }}
        />
      </div>
      {error ? <InlineError message={error} /> : null}
      {info ? <p className="font-sans text-[12px] text-warning">{info}</p> : null}
      {loading ? (
        <p className="font-sans text-xs text-text-muted">Carregando…</p>
      ) : proposals.length === 0 ? (
        <p className="font-sans text-xs text-text-muted">
          Nenhuma proposta criada ainda para esta oportunidade.
        </p>
      ) : (
        <div className="flex flex-col gap-2">
          {/* eslint-disable-next-line sonarjs/cognitive-complexity -- achado fora do escopo da Fase 2.5 (doc 18 §2.5/§4.3: só as 4 funções 63/55/46/45 foram decompostas nesta fase; cc27 não estava na lista original e fica registrado como dívida explícita, não corrigido em silêncio). */}
          {proposals.map((proposal) => (
            <div
              key={proposal.id}
              className="flex flex-col gap-1.5 rounded-ds border border-border bg-surface px-3 py-2.5"
            >
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-semibold text-text">
                  Proposta v{proposal.version} ·{" "}
                  {formatCurrencyBRL(proposalTotalValueNumber(proposal))}
                </span>
                <span className="flex items-center gap-1.5">
                  {proposal.origin === "presales" ? (
                    <Badge variant="inactive">Pre-Sales</Badge>
                  ) : null}
                  <Badge variant={STATUS_VARIANT[proposal.status]}>
                    {STATUS_LABEL[proposal.status]}
                  </Badge>
                </span>
              </div>
              <span className="font-sans text-[11px] text-text-muted">
                {proposal.itemCount} {proposal.itemCount === 1 ? "item" : "itens"} ·{" "}
                {formatValidUntil(proposal.validUntil)}
                {proposal.responsibleUserName
                  ? ` · responsável: ${proposal.responsibleUserName}`
                  : ""}
              </span>
              {proposal.conditions ? (
                <span className="font-sans text-[11px] text-text-muted">{proposal.conditions}</span>
              ) : null}
              {proposal.status === "aguardando_aprovacao" ? (
                <p className="font-sans text-[11px] text-text-muted">
                  Desconto acima do limite da organização — acompanhe a decisão real na fila de
                  Aprovações.
                </p>
              ) : null}
              {proposal.itemCount > 1 || proposal.origin === "presales" ? (
                <div className="pt-1">
                  <Button
                    variant="secondary"
                    className="h-7 px-2 text-xs"
                    onClick={() => void toggleComposition(proposal)}
                  >
                    {expandedId === proposal.id
                      ? "Ocultar detalhe"
                      : proposal.origin === "presales"
                        ? "Ver origem e composição"
                        : "Ver composição de produtos"}
                  </Button>
                  {expandedId === proposal.id ? (
                    <div className="mt-2 rounded-ds border border-border bg-neutral-50 px-3 py-3">
                      {detailLoadingId === proposal.id ? (
                        <p className="font-sans text-xs text-text-muted">Carregando…</p>
                      ) : detailError ? (
                        <InlineError message={detailError} />
                      ) : detailById[proposal.id] ? (
                        <div className="flex flex-col gap-3">
                          {detailById[proposal.id]!.presales ? (
                            <OrigemPresales
                              proposalId={proposal.id}
                              origem={detailById[proposal.id]!.presales!}
                            />
                          ) : null}
                          {detailById[proposal.id]!.items.length > 1 ? (
                            <DistributionPieChart
                              slices={detailById[proposal.id]!.items.map((item) => ({
                                key: item.id,
                                // O rótulo mostra o código que o item TROUXE quando ele não casou
                                // com produto nenhum — sem isso, o item solto vira só uma
                                // descrição e a informação de que havia um código se perde na tela.
                                label:
                                  item.productName ??
                                  (item.externalCode
                                    ? `${item.externalCode} — ${item.description}`
                                    : item.description),
                                value: Number(item.lineTotal),
                              }))}
                            />
                          ) : null}
                        </div>
                      ) : null}
                    </div>
                  ) : null}
                </div>
              ) : null}
              {proposal.origin === "presales" ? (
                <p className="font-sans text-[11px] text-text-muted">
                  Esta proposta é mantida no Pre-Sales: o CRM a registra e não a edita nem a
                  reaprova. Uma mudança de preço ou de escopo vira uma versão nova lá, que chega
                  aqui como registro novo.
                </p>
              ) : proposal.status === "rascunho" || proposal.status === "enviada" ? (
                <div className="flex justify-end gap-2 pt-1">
                  {proposal.status === "rascunho" ? (
                    <Button
                      variant="secondary"
                      className="h-7 px-2 text-xs"
                      disabled={busyId === proposal.id}
                      onClick={() => void submitForSending(proposal)}
                    >
                      {busyId === proposal.id ? "Enviando…" : "Marcar como enviada"}
                    </Button>
                  ) : (
                    <>
                      <Button
                        variant="secondary"
                        className="h-7 px-2 text-xs"
                        disabled={busyId === proposal.id}
                        onClick={() => void advanceStatus(proposal, "recusada")}
                      >
                        Marcar como recusada
                      </Button>
                      <Button
                        variant="primary"
                        className="h-7 px-2 text-xs"
                        disabled={busyId === proposal.id}
                        onClick={() => void advanceStatus(proposal, "aceita")}
                      >
                        Marcar como aceita
                      </Button>
                    </>
                  )}
                </div>
              ) : null}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
