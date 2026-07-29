import { useEffect, useState, useSyncExternalStore } from "react";
import {
  getActiveScenarioId,
  subscribeToScenarioChanges,
  type Communication,
  type Company,
  type EconomicGroup,
  type Meeting,
  type Opportunity,
  type Person,
  type Session,
  type Task,
  type User,
} from "mock-data";

export interface CompaniesData {
  companies: Company[];
  economicGroups: EconomicGroup[];
  people: Person[];
  opportunities: Opportunity[];
  tasks: Task[];
  communications: Communication[];
  meetings: Meeting[];
  users: User[];
  currentUserId: string | undefined;
  /** true enquanto os dados carregados não correspondem ao cenário ativo — mesmo padrão de `useTodayData`/`useCommunicationsData`. */
  loading: boolean;
}

interface FetchedData extends Omit<CompaniesData, "loading"> {
  scenarioId: string | null;
}

const EMPTY: FetchedData = {
  scenarioId: null,
  companies: [],
  economicGroups: [],
  people: [],
  opportunities: [],
  tasks: [],
  communications: [],
  meetings: [],
  users: [],
  currentUserId: undefined,
};

function useActiveScenarioId() {
  return useSyncExternalStore(subscribeToScenarioChanges, getActiveScenarioId);
}

/** Dados de Empresas + Empresa 360 (Fase 8), refeitos a cada troca de cenário. */
export function useCompaniesData(): CompaniesData {
  const activeScenarioId = useActiveScenarioId();
  const [data, setData] = useState<FetchedData>(EMPTY);

  useEffect(() => {
    let cancelled = false;
    Promise.all([
      fetch("/api/companies").then((response) => response.json() as Promise<Company[]>),
      fetch("/api/economic-groups").then((response) => response.json() as Promise<EconomicGroup[]>),
      fetch("/api/people").then((response) => response.json() as Promise<Person[]>),
      fetch("/api/opportunities").then((response) => response.json() as Promise<Opportunity[]>),
      fetch("/api/tasks").then((response) => response.json() as Promise<Task[]>),
      fetch("/api/communications").then((response) => response.json() as Promise<Communication[]>),
      fetch("/api/meetings").then((response) => response.json() as Promise<Meeting[]>),
      fetch("/api/users").then((response) => response.json() as Promise<User[]>),
      fetch("/api/users/me").then((response) => response.json() as Promise<{ session: Session }>),
    ]).then(([companies, economicGroups, people, opportunities, tasks, communications, meetings, users, me]) => {
      if (cancelled) return;
      setData({
        scenarioId: activeScenarioId,
        companies,
        economicGroups,
        people,
        opportunities,
        tasks,
        communications,
        meetings,
        users,
        currentUserId: me.session.currentUserId,
      });
    });
    return () => {
      cancelled = true;
    };
  }, [activeScenarioId]);

  return {
    companies: data.companies,
    economicGroups: data.economicGroups,
    people: data.people,
    opportunities: data.opportunities,
    tasks: data.tasks,
    communications: data.communications,
    meetings: data.meetings,
    users: data.users,
    currentUserId: data.currentUserId,
    loading: data.scenarioId !== activeScenarioId,
  };
}
