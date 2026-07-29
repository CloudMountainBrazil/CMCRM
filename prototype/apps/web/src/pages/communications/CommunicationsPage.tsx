import { useEffect, useState } from "react";
import { useNavigate } from "@tanstack/react-router";
import { SkeletonStack } from "design-system";
import { getActiveScenarioId, type Communication, type Opportunity, type ThreadMessage } from "mock-data";
import { useToast } from "../../shell/ToastContext";
import { opportunityRoute } from "../today/format";
import { AssociationDialog, type AssociationResult } from "./AssociationDialog";
import { CommunicationsRoster } from "./CommunicationsRoster";
import { ContextPanel } from "./ContextPanel";
import { ConvertLeadDialog } from "./ConvertLeadDialog";
import { QUEUE_DEFS, matchesQueue, type QueueId } from "./queues";
import { ThreadView } from "./ThreadView";
import { useCommunicationsData } from "./useCommunicationsData";

export interface CommunicationsPageProps {
  /** Seleção inicial para as duas rotas nomeadas (`/email-atlas`, `/whatsapp-new-lead`) — decisão 30 do doc 08. */
  preselectedCommunicationId?: string;
}

interface OverridesState {
  associations: Record<string, { companyId?: string; opportunityId?: string }>;
  extraMessages: Record<string, ThreadMessage[]>;
  drafts: Record<string, string>;
  composerModes: Record<string, "reply" | "note">;
  attachments: Record<string, Array<{ id: string; name: string; sizeLabel: string }>>;
  sendFailedIds: Set<string>;
  claimedByMe: Set<string>;
  localOpportunities: Opportunity[];
  convertedLeads: Record<string, { status: "qualificado"; convertedCompanyId: string; convertedOpportunityId: string }>;
  consumedForcedFailure: boolean;
}

function readThreadFromUrl(): string | null {
  return new URLSearchParams(window.location.search).get("thread");
}

function readForceFailFlag(): boolean {
  return new URLSearchParams(window.location.search).get("commSendFail") === "1";
}

function emptyOverrides(): OverridesState {
  return {
    associations: {},
    extraMessages: {},
    drafts: {},
    composerModes: {},
    attachments: {},
    sendFailedIds: new Set(),
    claimedByMe: new Set(),
    localOpportunities: [],
    convertedLeads: {},
    consumedForcedFailure: !readForceFailFlag(),
  };
}

function suggestedDraftFor(communication: Communication): string {
  if (communication.id === "comm-carlos-revisao") {
    return "Carlos, confirmamos o novo cronograma com +15 dias. Segue anexo o cronograma revisado.";
  }
  return "Obrigado pelo contato! Vamos avaliar as informações e retornamos em breve com os próximos passos.";
}

export function CommunicationsPage({ preselectedCommunicationId }: CommunicationsPageProps) {
  const data = useCommunicationsData();
  const navigate = useNavigate();
  const { showToast } = useToast();

  const [activeQueueId, setActiveQueueId] = useState<QueueId>("prioridade");
  const [searchQuery, setSearchQuery] = useState("");
  const [contextOpen, setContextOpen] = useState(false);
  const [associationDialogOpen, setAssociationDialogOpen] = useState(false);
  const [convertDialogOpen, setConvertDialogOpen] = useState(false);
  const [selectedId, setSelectedId] = useState<string | null>(
    () => readThreadFromUrl() ?? preselectedCommunicationId ?? null,
  );
  const [autoSelectAttempted, setAutoSelectAttempted] = useState(false);
  const [overrides, setOverrides] = useState<OverridesState>(emptyOverrides);

  // Reset de todo o estado local ao trocar de cenário — mesmo padrão de
  // `TodayPage` (ajustar estado durante a renderização em vez de
  // `useEffect` + `setState` síncrono).
  const activeScenarioId = getActiveScenarioId();
  const [overridesScenarioId, setOverridesScenarioId] = useState(activeScenarioId);
  if (overridesScenarioId !== activeScenarioId) {
    setOverridesScenarioId(activeScenarioId);
    setOverrides(emptyOverrides());
    setSelectedId(readThreadFromUrl() ?? preselectedCommunicationId ?? null);
    setAutoSelectAttempted(false);
  }

  const communications: Communication[] = data.communications.map((communication) => {
    const override = overrides.associations[communication.id];
    if (!override) return communication;
    return {
      ...communication,
      relatedCompanyId: override.companyId ?? communication.relatedCompanyId,
      relatedOpportunityId: override.opportunityId ?? communication.relatedOpportunityId,
    };
  });

  const listForQueue = communications
    .filter((communication) =>
      matchesQueue(communication, activeQueueId, {
        companies: data.companies,
        currentUserId: data.currentUserId,
        claimedByMe: overrides.claimedByMe,
      }),
    )
    .sort((a, b) => b.receivedAt.localeCompare(a.receivedAt));

  // Seleção automática do primeiro item da fila de Prioridade quando nenhuma
  // rota/URL indicou uma conversa — só roda uma vez por carga de cenário.
  if (!data.loading && !autoSelectAttempted) {
    setAutoSelectAttempted(true);
    if (selectedId === null) {
      const fallback =
        communications.find((communication) =>
          matchesQueue(communication, "prioridade", {
            companies: data.companies,
            currentUserId: data.currentUserId,
            claimedByMe: overrides.claimedByMe,
          }),
        ) ?? communications[0];
      if (fallback) setSelectedId(fallback.id);
    }
  }

  // Sincroniza a seleção com `?thread=` na URL — mesmo espírito do
  // `?scenario=` (storage/scenarioStore.ts), mas fora do motor de cenários.
  useEffect(() => {
    const url = new URL(window.location.href);
    if (selectedId) url.searchParams.set("thread", selectedId);
    else url.searchParams.delete("thread");
    window.history.replaceState(window.history.state, "", url);
  }, [selectedId]);

  const opportunities = [...data.opportunities, ...overrides.localOpportunities];
  const selected = communications.find((communication) => communication.id === selectedId) ?? null;
  const selectedCompany = data.companies.find((company) => company.id === selected?.relatedCompanyId);
  const selectedPerson = data.people.find((person) => person.id === selected?.relatedPersonId);
  const selectedOpportunity = opportunities.find((opportunity) => opportunity.id === selected?.relatedOpportunityId);
  const rawLead = data.leads.find((lead) => lead.id === selected?.relatedLeadId);
  const leadOverride = rawLead ? overrides.convertedLeads[rawLead.id] : undefined;
  const selectedLead = rawLead && leadOverride ? { ...rawLead, ...leadOverride } : rawLead;

  const whatsappIntegration = data.integrations.find((integration) => integration.provider === "whatsapp");
  const whatsappDisconnected = whatsappIntegration?.status === "desconectada";

  const messages = selected
    ? [...data.threadMessages.filter((message) => message.threadId === selected.threadId), ...(overrides.extraMessages[selected.threadId] ?? [])].sort(
        (a, b) => a.sentAt.localeCompare(b.sentAt),
      )
    : [];

  function updateOverrides(patch: Partial<OverridesState>) {
    setOverrides((current) => ({ ...current, ...patch }));
  }

  function appendMessage(threadId: string, message: ThreadMessage) {
    setOverrides((current) => ({
      ...current,
      extraMessages: { ...current.extraMessages, [threadId]: [...(current.extraMessages[threadId] ?? []), message] },
    }));
  }

  function handleSend() {
    if (!selected) return;
    const communicationId = selected.id;
    const text = overrides.drafts[communicationId]?.trim();
    if (!text) return;
    const mode = overrides.composerModes[communicationId] ?? "reply";

    if (mode === "note") {
      appendMessage(selected.threadId, {
        id: `msg-note-${communicationId}-${messages.length}`,
        threadId: selected.threadId,
        kind: "internal-note",
        authorLabel: "Álvaro Sakae",
        body: text,
        sentAt: new Date().toISOString(),
      });
      updateOverrides({ drafts: { ...overrides.drafts, [communicationId]: "" } });
      showToast("Nota interna adicionada.");
      return;
    }

    const shouldFail = !overrides.consumedForcedFailure;
    if (shouldFail) {
      const nextFailed = new Set(overrides.sendFailedIds);
      nextFailed.add(communicationId);
      updateOverrides({ consumedForcedFailure: true, sendFailedIds: nextFailed });
      showToast("Não foi possível enviar. A mensagem foi salva como rascunho.");
      return;
    }

    appendMessage(selected.threadId, {
      id: `msg-out-${communicationId}-${messages.length}`,
      threadId: selected.threadId,
      kind: "message",
      direction: "outbound",
      authorLabel: "Álvaro Sakae",
      body: text,
      sentAt: new Date().toISOString(),
      deliveryStatus: "sent",
      attachments: overrides.attachments[communicationId],
    });
    const nextClaimed = new Set(overrides.claimedByMe);
    if (selected.handoff) nextClaimed.add(communicationId);
    updateOverrides({
      drafts: { ...overrides.drafts, [communicationId]: "" },
      attachments: { ...overrides.attachments, [communicationId]: [] },
      claimedByMe: nextClaimed,
    });
    showToast("Mensagem enviada.");
  }

  function handleRetry() {
    if (!selected) return;
    const communicationId = selected.id;
    const text = overrides.drafts[communicationId]?.trim();
    if (!text) return;
    appendMessage(selected.threadId, {
      id: `msg-out-retry-${communicationId}-${messages.length}`,
      threadId: selected.threadId,
      kind: "message",
      direction: "outbound",
      authorLabel: "Álvaro Sakae",
      body: text,
      sentAt: new Date().toISOString(),
      deliveryStatus: "sent",
      attachments: overrides.attachments[communicationId],
    });
    const nextFailed = new Set(overrides.sendFailedIds);
    nextFailed.delete(communicationId);
    updateOverrides({
      sendFailedIds: nextFailed,
      drafts: { ...overrides.drafts, [communicationId]: "" },
      attachments: { ...overrides.attachments, [communicationId]: [] },
    });
    showToast("Mensagem enviada.");
  }

  function handleClaim() {
    if (!selected) return;
    const nextClaimed = new Set(overrides.claimedByMe);
    nextClaimed.add(selected.id);
    updateOverrides({ claimedByMe: nextClaimed });
    showToast("Conversa assumida.");
  }

  function handleAssociationConfirm(result: AssociationResult) {
    if (!selected) return;
    updateOverrides({ associations: { ...overrides.associations, [selected.id]: result } });
    showToast("Associação atualizada.");
  }

  function handleConvertLead() {
    if (!selected || !selectedLead || !selectedCompany) return;
    const newOpportunityId = `opp-local-${selectedLead.id}`;
    const newOpportunity: Opportunity = {
      id: newOpportunityId,
      name: `Oportunidade — ${selectedCompany.name}`,
      companyId: selectedCompany.id,
      pipelineId: "pipeline-vendas-diretas",
      stageId: "novo-lead",
      ownerUserId: data.currentUserId ?? "user-alvaro",
      teamId: selectedCompany.teamId ?? "team-enterprise",
      origin: "WhatsApp",
      status: "aberta",
      value: 0,
      currency: "BRL",
      stakeholders: [],
      nextAction: "Qualificar oportunidade",
    };
    updateOverrides({
      localOpportunities: [...overrides.localOpportunities, newOpportunity],
      convertedLeads: {
        ...overrides.convertedLeads,
        [selectedLead.id]: { status: "qualificado", convertedCompanyId: selectedCompany.id, convertedOpportunityId: newOpportunityId },
      },
      associations: { ...overrides.associations, [selected.id]: { companyId: selectedCompany.id, opportunityId: newOpportunityId } },
    });
    setConvertDialogOpen(false);
    showToast("Lead convertido. Oportunidade criada.");
  }

  const queueCounts = Object.fromEntries(
    QUEUE_DEFS.map((queue) => [
      queue.id,
      communications.filter((communication) =>
        matchesQueue(communication, queue.id, { companies: data.companies, currentUserId: data.currentUserId, claimedByMe: overrides.claimedByMe }),
      ).length,
    ]),
  ) as Record<QueueId, number>;

  const opportunityLinkLabel = selectedOpportunity ? `Oportunidade: ${selectedOpportunity.name}` : "Vincular oportunidade";

  return (
    <div className="flex h-full min-h-0 flex-1 flex-col">
      <div className="flex-shrink-0 border-b border-border bg-surface px-4 py-1.5">
        <h1 className="font-sans text-[13px] font-semibold text-text">Comunicações</h1>
      </div>
      {data.loading ? (
        <div className="flex flex-col gap-3 p-6" aria-live="polite" aria-busy="true">
          <SkeletonStack widths={["30%", "70%", "50%"]} />
        </div>
      ) : (
        <CommunicationsRoster
          queueDefsCounts={queueCounts}
          activeQueueId={activeQueueId}
          onSelectQueue={setActiveQueueId}
          communications={listForQueue}
          companies={data.companies}
          people={data.people}
          selectedId={selectedId}
          onSelectCommunication={setSelectedId}
          searchQuery={searchQuery}
          onSearchChange={setSearchQuery}
          claimedByMe={overrides.claimedByMe}
        >
          <ThreadView
            communication={selected}
            messages={messages}
            personName={selectedPerson?.name}
            companyName={selectedCompany?.name}
            opportunityLinkLabel={opportunityLinkLabel}
            onOpenAssociationOrOpportunity={() => setAssociationDialogOpen(true)}
            onOpenContext={() => setContextOpen((current) => !current)}
            whatsappDisconnected={whatsappDisconnected}
            onReconnect={() => navigate({ to: "/app/admin/integrations/whatsapp" })}
            unassociated={Boolean(selected) && !selectedCompany}
            claimedByMe={selected ? overrides.claimedByMe.has(selected.id) : false}
            onClaim={handleClaim}
            draftText={selected ? (overrides.drafts[selected.id] ?? "") : ""}
            onDraftChange={(value) => selected && updateOverrides({ drafts: { ...overrides.drafts, [selected.id]: value } })}
            composerMode={selected ? (overrides.composerModes[selected.id] ?? "reply") : "reply"}
            onToggleNoteMode={() =>
              selected &&
              updateOverrides({
                composerModes: {
                  ...overrides.composerModes,
                  [selected.id]: (overrides.composerModes[selected.id] ?? "reply") === "note" ? "reply" : "note",
                },
              })
            }
            onSuggestDraft={() => {
              if (!selected) return;
              updateOverrides({ drafts: { ...overrides.drafts, [selected.id]: suggestedDraftFor(selected) } });
              showToast("Rascunho sugerido pela IA.");
            }}
            onAttach={() => {
              if (!selected) return;
              const current = overrides.attachments[selected.id] ?? [];
              updateOverrides({
                attachments: {
                  ...overrides.attachments,
                  [selected.id]: [...current, { id: `att-${current.length}-${selected.id}`, name: "cronograma-revisado.pdf", sizeLabel: "128 KB" }],
                },
              });
              showToast("Anexo adicionado ao rascunho.");
            }}
            pendingAttachments={selected ? (overrides.attachments[selected.id] ?? []) : []}
            sendFailedPending={selected ? overrides.sendFailedIds.has(selected.id) : false}
            onSend={handleSend}
            onRetry={handleRetry}
            mobileOnBack={() => setSelectedId(null)}
          />
        </CommunicationsRoster>
      )}

      <ContextPanel
        open={contextOpen}
        onOpenChange={setContextOpen}
        communication={selected}
        company={selectedCompany}
        opportunity={selectedOpportunity}
        lead={selectedLead}
        onCorrectAssociation={() => setAssociationDialogOpen(true)}
        onConvertLead={() => setConvertDialogOpen(true)}
        onOpenOpportunity={() => selectedOpportunity && navigate({ to: opportunityRoute(selectedOpportunity.id) })}
      />

      <AssociationDialog
        open={associationDialogOpen}
        onOpenChange={setAssociationDialogOpen}
        lead={selectedLead}
        companies={data.companies}
        opportunities={opportunities}
        currentCompanyId={selectedCompany?.id}
        currentOpportunityId={selectedOpportunity?.id}
        onConfirm={handleAssociationConfirm}
      />

      <ConvertLeadDialog
        open={convertDialogOpen}
        onOpenChange={setConvertDialogOpen}
        company={selectedCompany}
        onConfirm={handleConvertLead}
      />
    </div>
  );
}
