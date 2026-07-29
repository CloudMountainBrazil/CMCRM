import { useEffect, useState, useSyncExternalStore } from "react";
import {
  getActiveScenarioId,
  subscribeToScenarioChanges,
  type Communication,
  type Company,
  type Meeting,
  type Opportunity,
  type Person,
  type Team,
  type User,
} from "mock-data";

export interface OpportunitiesData {
  companies: Company[];
  opportunities: Opportunity[];
  people: Person[];
  users: User[];
  teams: Team[];
  communications: Communication[];
  meetings: Meeting[];
  currentUserId: string | undefined;
  /** true enquanto os dados carregados não correspondem ao cenário ativo — mesmo padrão de `useCompaniesData`/`useTodayData`. */
  loading: boolean;
}

interface FetchedData extends Omit<OpportunitiesData, "loading"> {
  scenarioId: string | null;
}

const EMPTY: FetchedData = {
  scenarioId: null,
  companies: [],
  opportunities: [],
  people: [],
  users: [],
  teams: [],
  communications: [],
  meetings: [],
  currentUserId: undefined,
};

function useActiveScenarioId() {
  return useSyncExternalStore(subscribeToScenarioChanges, getActiveScenarioId);
}

/** Dados de Oportunidades + Oportunidade 360 (Fase 9), refeitos a cada troca de cenário. */
export function useOpportunitiesData(): OpportunitiesData {
  const activeScenarioId = useActiveScenarioId();
  const [data, setData] = useState<FetchedData>(EMPTY);

  useEffect(() => {
    let cancelled = false;
    Promise.all([
      fetch("/api/companies").then((response) => response.json() as Promise<Company[]>),
      fetch("/api/opportunities").then((response) => response.json() as Promise<Opportunity[]>),
      fetch("/api/people").then((response) => response.json() as Promise<Person[]>),
      fetch("/api/users").then((response) => response.json() as Promise<User[]>),
      fetch("/api/teams").then((response) => response.json() as Promise<Team[]>),
      fetch("/api/communications").then((response) => response.json() as Promise<Communication[]>),
      fetch("/api/meetings").then((response) => response.json() as Promise<Meeting[]>),
      fetch("/api/users/me").then((response) => response.json() as Promise<{ session: { currentUserId: string } }>),
    ]).then(([companies, opportunities, people, users, teams, communications, meetings, me]) => {
      if (cancelled) return;
      setData({
        scenarioId: activeScenarioId,
        companies,
        opportunities,
        people,
        users,
        teams,
        communications,
        meetings,
        currentUserId: me.session.currentUserId,
      });
    });
    return () => {
      cancelled = true;
    };
  }, [activeScenarioId]);

  return {
    companies: data.companies,
    opportunities: data.opportunities,
    people: data.people,
    users: data.users,
    teams: data.teams,
    communications: data.communications,
    meetings: data.meetings,
    currentUserId: data.currentUserId,
    loading: data.scenarioId !== activeScenarioId,
  };
}
