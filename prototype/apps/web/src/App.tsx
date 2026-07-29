import { useEffect, useState, useSyncExternalStore } from "react";
import {
  getActiveScenarioId,
  listScenarios,
  subscribeToScenarioChanges,
  type Company,
  type Integration,
  type Lead,
  type Opportunity,
  type Organization,
  type Pipeline,
  type Session,
  type SyncStatus,
  type User,
} from "mock-data";
import { DevScenarioOverlay } from "./dev/DevScenarioOverlay";

/** Sincroniza com o cenário ativo do motor de cenários (fonte externa ao React). */
function useActiveScenarioId() {
  return useSyncExternalStore(subscribeToScenarioChanges, getActiveScenarioId);
}

interface SmokeTestData {
  organization: Organization;
  session: Session;
  currentUser?: User;
  companies: Company[];
  opportunities: Opportunity[];
  pipeline?: Pipeline;
  leads: Lead[];
  integrations: Integration[];
  syncStatus: SyncStatus;
}

async function fetchSmokeTestData(): Promise<SmokeTestData> {
  const [organization, me, companies, opportunities, pipelines, leads, integrations, syncStatus] = await Promise.all([
    fetch("/api/organization").then((response) => response.json() as Promise<Organization>),
    fetch("/api/users/me").then((response) => response.json() as Promise<{ user?: User; session: Session }>),
    fetch("/api/companies").then((response) => response.json() as Promise<Company[]>),
    fetch("/api/opportunities").then((response) => response.json() as Promise<Opportunity[]>),
    fetch("/api/pipelines").then((response) => response.json() as Promise<Pipeline[]>),
    fetch("/api/leads").then((response) => response.json() as Promise<Lead[]>),
    fetch("/api/integrations").then((response) => response.json() as Promise<Integration[]>),
    fetch("/api/sync-status").then((response) => response.json() as Promise<SyncStatus>),
  ]);

  return {
    organization,
    session: me.session,
    currentUser: me.user,
    companies,
    opportunities,
    pipeline: pipelines[0],
    leads,
    integrations,
    syncStatus,
  };
}

function formatCurrency(value: number): string {
  return value.toLocaleString("pt-BR", { style: "currency", currency: "BRL", maximumFractionDigits: 0 });
}

function App() {
  const activeScenarioId = useActiveScenarioId();
  const [data, setData] = useState<SmokeTestData | null>(null);

  useEffect(() => {
    let cancelled = false;
    fetchSmokeTestData().then((result) => {
      if (!cancelled) setData(result);
    });
    return () => {
      cancelled = true;
    };
  }, [activeScenarioId]);

  const activeScenario = listScenarios().find((scenario) => scenario.id === activeScenarioId);
  const opportunitiesByStage = new Map<string, Opportunity[]>();
  for (const opportunity of data?.opportunities ?? []) {
    const stageOpportunities = opportunitiesByStage.get(opportunity.stageId) ?? [];
    stageOpportunities.push(opportunity);
    opportunitiesByStage.set(opportunity.stageId, stageOpportunities);
  }
  const openValue = (data?.opportunities ?? [])
    .filter((opportunity) => opportunity.status === "aberta")
    .reduce((total, opportunity) => total + opportunity.value, 0);

  return (
    <main className="mx-auto min-h-screen max-w-[1100px] px-6 py-8 text-neutral-900">
      <header className="mb-6 border-b border-neutral-200 pb-4">
        <p className="text-[11px] font-semibold tracking-wide text-neutral-500 uppercase">
          CMCRM — Protótipo navegável (Gate D) · Fase 3: smoke-test do dataset
        </p>
        <h1 className="text-xl font-semibold text-neutral-900">
          {data ? data.organization.displayName : "Carregando organização…"}
        </h1>
        {activeScenario ? (
          <p className="mt-1 text-[13px] text-neutral-600">
            Cenário ativo: <strong>{activeScenario.number}. {activeScenario.label}</strong> — {activeScenario.description}
          </p>
        ) : null}
      </header>

      {data === null ? <p className="text-neutral-500">Carregando dados mockados via MSW…</p> : null}

      {data ? (
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
          <section className="rounded-lg border border-neutral-200 p-4">
            <h2 className="mb-2 text-[13px] font-semibold text-neutral-700">Sessão atual</h2>
            <p className="text-[13px] text-neutral-600">
              {data.currentUser ? `${data.currentUser.name} (${data.currentUser.jobRole})` : "—"}
            </p>
            <p className="text-[12px] text-neutral-500">
              Perfil: {data.session.role} · escopo: {data.session.permissions.dataScope} · editar: {String(data.session.permissions.canEdit)}
            </p>
          </section>

          <section className="rounded-lg border border-neutral-200 p-4">
            <h2 className="mb-2 text-[13px] font-semibold text-neutral-700">Empresas e pipeline</h2>
            <p className="text-[13px] text-neutral-600">{data.companies.length} empresas · {data.opportunities.length} oportunidades</p>
            <p className="text-[12px] text-neutral-500">Valor em aberto: {formatCurrency(openValue)}</p>
          </section>

          <section className="rounded-lg border border-neutral-200 p-4">
            <h2 className="mb-2 text-[13px] font-semibold text-neutral-700">Sincronização e integrações</h2>
            <p className="text-[13px] text-neutral-600">
              {data.syncStatus.inProgress ? `Sincronizando (${data.syncStatus.progressPct ?? 0}%)` : "Sincronizado"}
            </p>
            <p className="text-[12px] text-neutral-500">
              {data.integrations.filter((integration) => integration.status !== "conectada").length} integração(ões) fora do ar
            </p>
          </section>

          <section className="rounded-lg border border-neutral-200 p-4 sm:col-span-2 lg:col-span-3">
            <h2 className="mb-2 text-[13px] font-semibold text-neutral-700">Funil ({data.pipeline?.name ?? "—"})</h2>
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-4 lg:grid-cols-7">
              {(data.pipeline?.stages ?? []).map((stage) => (
                <div key={stage.id} className="rounded-md bg-neutral-50 p-2">
                  <p className="text-[11px] font-semibold text-neutral-600">{stage.name}</p>
                  <p className="text-[13px] text-neutral-900">{(opportunitiesByStage.get(stage.id) ?? []).length}</p>
                </div>
              ))}
            </div>
          </section>

          <section className="rounded-lg border border-neutral-200 p-4 sm:col-span-2 lg:col-span-3">
            <h2 className="mb-2 text-[13px] font-semibold text-neutral-700">Leads</h2>
            {data.leads.length === 0 ? (
              <p className="text-[13px] text-neutral-500">Nenhum lead neste cenário.</p>
            ) : (
              <ul className="flex flex-col gap-1">
                {data.leads.map((lead) => (
                  <li key={lead.id} className="text-[13px] text-neutral-700">
                    {lead.contactName ?? lead.channelHandle} — {lead.status}
                    {lead.ambiguousMatches?.length ? ` · ${lead.ambiguousMatches.length} empresas candidatas` : ""}
                  </li>
                ))}
              </ul>
            )}
          </section>
        </div>
      ) : null}

      <DevScenarioOverlay />
    </main>
  );
}

export default App;
