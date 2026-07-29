import { useEffect, useState, useSyncExternalStore } from "react";
import {
  getActiveScenarioId,
  subscribeToScenarioChanges,
  type Communication,
  type Company,
  type Integration,
  type Lead,
  type Opportunity,
  type Person,
  type Session,
  type ThreadMessage,
} from "mock-data";

export interface CommunicationsData {
  communications: Communication[];
  threadMessages: ThreadMessage[];
  companies: Company[];
  people: Person[];
  leads: Lead[];
  opportunities: Opportunity[];
  integrations: Integration[];
  currentUserId: string | undefined;
  /** true enquanto os dados carregados não correspondem ao cenário ativo — mesmo padrão de `useTodayData`. */
  loading: boolean;
}

interface FetchedData extends Omit<CommunicationsData, "loading"> {
  scenarioId: string | null;
}

const EMPTY: FetchedData = {
  scenarioId: null,
  communications: [],
  threadMessages: [],
  companies: [],
  people: [],
  leads: [],
  opportunities: [],
  integrations: [],
  currentUserId: undefined,
};

function useActiveScenarioId() {
  return useSyncExternalStore(subscribeToScenarioChanges, getActiveScenarioId);
}

/** Dados de Comunicações (Fase 7), refeitos a cada troca de cenário — mesmo padrão de `useTodayData` (Fase 6). */
export function useCommunicationsData(): CommunicationsData {
  const activeScenarioId = useActiveScenarioId();
  const [data, setData] = useState<FetchedData>(EMPTY);

  useEffect(() => {
    let cancelled = false;
    Promise.all([
      fetch("/api/communications").then((response) => response.json() as Promise<Communication[]>),
      fetch("/api/communication-messages").then((response) => response.json() as Promise<ThreadMessage[]>),
      fetch("/api/companies").then((response) => response.json() as Promise<Company[]>),
      fetch("/api/people").then((response) => response.json() as Promise<Person[]>),
      fetch("/api/leads").then((response) => response.json() as Promise<Lead[]>),
      fetch("/api/opportunities").then((response) => response.json() as Promise<Opportunity[]>),
      fetch("/api/integrations").then((response) => response.json() as Promise<Integration[]>),
      fetch("/api/users/me").then((response) => response.json() as Promise<{ session: Session }>),
    ]).then(([communications, threadMessages, companies, people, leads, opportunities, integrations, me]) => {
      if (cancelled) return;
      setData({
        scenarioId: activeScenarioId,
        communications,
        threadMessages,
        companies,
        people,
        leads,
        opportunities,
        integrations,
        currentUserId: me.session.currentUserId,
      });
    });
    return () => {
      cancelled = true;
    };
  }, [activeScenarioId]);

  return {
    communications: data.communications,
    threadMessages: data.threadMessages,
    companies: data.companies,
    people: data.people,
    leads: data.leads,
    opportunities: data.opportunities,
    integrations: data.integrations,
    currentUserId: data.currentUserId,
    loading: data.scenarioId !== activeScenarioId,
  };
}
