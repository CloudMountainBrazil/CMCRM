import { useEffect, useState, useSyncExternalStore } from "react";
import {
  getActiveScenarioId,
  subscribeToScenarioChanges,
  type Communication,
  type Company,
  type EconomicGroup,
  type Lead,
  type Meeting,
  type Opportunity,
  type Person,
  type Product,
  type Proposal,
  type Session,
  type Task,
  type Team,
  type User,
} from "mock-data";

export interface CompaniesData {
  companies: Company[];
  economicGroups: EconomicGroup[];
  people: Person[];
  leads: Lead[];
  opportunities: Opportunity[];
  tasks: Task[];
  communications: Communication[];
  meetings: Meeting[];
  users: User[];
  products: Product[];
  proposals: Proposal[];
  teams: Team[];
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
  leads: [],
  opportunities: [],
  tasks: [],
  communications: [],
  meetings: [],
  users: [],
  products: [],
  proposals: [],
  teams: [],
  currentUserId: undefined,
};

function useActiveScenarioId() {
  return useSyncExternalStore(subscribeToScenarioChanges, getActiveScenarioId);
}

/**
 * Dados de Empresas + Empresa 360 (Fase 8), refeitos a cada troca de
 * cenário. Estendido na Fase 13 (doc 08 item 68) com `leads`/`products`/
 * `proposals` para servir também Tarefas, Grupos econômicos, Pessoas,
 * Leads, Produtos, Propostas e Relatórios — mesmo padrão de extensão (não
 * criar um hook irmão) já usado em `useAdminData` na Fase 12. Estendido de
 * novo na Fase 14 (doc 08 item 74) com `teams`, para o filtro de equipe do
 * Roteiro D em Relatórios (mesmo dado já usado em `useOpportunitiesData`).
 */
export function useCompaniesData(): CompaniesData {
  const activeScenarioId = useActiveScenarioId();
  const [data, setData] = useState<FetchedData>(EMPTY);

  useEffect(() => {
    let cancelled = false;
    Promise.all([
      fetch("/api/companies").then((response) => response.json() as Promise<Company[]>),
      fetch("/api/economic-groups").then((response) => response.json() as Promise<EconomicGroup[]>),
      fetch("/api/people").then((response) => response.json() as Promise<Person[]>),
      fetch("/api/leads").then((response) => response.json() as Promise<Lead[]>),
      fetch("/api/opportunities").then((response) => response.json() as Promise<Opportunity[]>),
      fetch("/api/tasks").then((response) => response.json() as Promise<Task[]>),
      fetch("/api/communications").then((response) => response.json() as Promise<Communication[]>),
      fetch("/api/meetings").then((response) => response.json() as Promise<Meeting[]>),
      fetch("/api/users").then((response) => response.json() as Promise<User[]>),
      fetch("/api/products").then((response) => response.json() as Promise<Product[]>),
      fetch("/api/proposals").then((response) => response.json() as Promise<Proposal[]>),
      fetch("/api/teams").then((response) => response.json() as Promise<Team[]>),
      fetch("/api/users/me").then((response) => response.json() as Promise<{ session: Session }>),
    ]).then(([companies, economicGroups, people, leads, opportunities, tasks, communications, meetings, users, products, proposals, teams, me]) => {
      if (cancelled) return;
      setData({
        scenarioId: activeScenarioId,
        companies,
        economicGroups,
        people,
        leads,
        opportunities,
        tasks,
        communications,
        meetings,
        users,
        products,
        proposals,
        teams,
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
    leads: data.leads,
    opportunities: data.opportunities,
    tasks: data.tasks,
    communications: data.communications,
    meetings: data.meetings,
    users: data.users,
    products: data.products,
    proposals: data.proposals,
    teams: data.teams,
    currentUserId: data.currentUserId,
    loading: data.scenarioId !== activeScenarioId,
  };
}
