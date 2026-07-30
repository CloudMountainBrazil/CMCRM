import { useEffect, useState, useSyncExternalStore } from "react";
import {
  getActiveScenarioId,
  subscribeToScenarioChanges,
  type Approval,
  type Company,
  type Meeting,
  type Opportunity,
} from "mock-data";

export interface MeetingsData {
  meetings: Meeting[];
  companies: Company[];
  opportunities: Opportunity[];
  approvals: Approval[];
  currentUserId: string | undefined;
  /** true enquanto os dados carregados não correspondem ao cenário ativo — mesmo padrão de `useCompaniesData`/`useOpportunitiesData`. */
  loading: boolean;
}

interface FetchedData extends Omit<MeetingsData, "loading"> {
  scenarioId: string | null;
}

const EMPTY: FetchedData = {
  scenarioId: null,
  meetings: [],
  companies: [],
  opportunities: [],
  approvals: [],
  currentUserId: undefined,
};

function useActiveScenarioId() {
  return useSyncExternalStore(subscribeToScenarioChanges, getActiveScenarioId);
}

/** Dados de Reuniões (Antes/Depois) + Aprovações (Fase 10), refeitos a cada troca de cenário. */
export function useMeetingsData(): MeetingsData {
  const activeScenarioId = useActiveScenarioId();
  const [data, setData] = useState<FetchedData>(EMPTY);

  useEffect(() => {
    let cancelled = false;
    Promise.all([
      fetch("/api/meetings").then((response) => response.json() as Promise<Meeting[]>),
      fetch("/api/companies").then((response) => response.json() as Promise<Company[]>),
      fetch("/api/opportunities").then((response) => response.json() as Promise<Opportunity[]>),
      fetch("/api/approvals").then((response) => response.json() as Promise<Approval[]>),
      fetch("/api/users/me").then((response) => response.json() as Promise<{ session: { currentUserId: string } }>),
    ]).then(([meetings, companies, opportunities, approvals, me]) => {
      if (cancelled) return;
      setData({ scenarioId: activeScenarioId, meetings, companies, opportunities, approvals, currentUserId: me.session.currentUserId });
    });
    return () => {
      cancelled = true;
    };
  }, [activeScenarioId]);

  return {
    meetings: data.meetings,
    companies: data.companies,
    opportunities: data.opportunities,
    approvals: data.approvals,
    currentUserId: data.currentUserId,
    loading: data.scenarioId !== activeScenarioId,
  };
}
