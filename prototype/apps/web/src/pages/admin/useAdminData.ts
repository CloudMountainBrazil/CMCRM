import { useEffect, useState, useSyncExternalStore } from "react";
import {
  getActiveScenarioId,
  subscribeToScenarioChanges,
  type AccessProfile,
  type Integration,
  type Organization,
  type Pipeline,
  type Session,
  type Subscription,
  type Team,
  type User,
  type WhatsappNumber,
} from "mock-data";

export interface AdminData {
  organization: Organization | undefined;
  subscription: Subscription | undefined;
  teams: Team[];
  users: User[];
  accessProfiles: AccessProfile[];
  pipelines: Pipeline[];
  integrations: Integration[];
  whatsappNumbers: WhatsappNumber[];
  session: Session | undefined;
  loading: boolean;
}

interface FetchedData extends Omit<AdminData, "loading"> {
  scenarioId: string | null;
}

const EMPTY: FetchedData = {
  scenarioId: null,
  organization: undefined,
  subscription: undefined,
  teams: [],
  users: [],
  accessProfiles: [],
  pipelines: [],
  integrations: [],
  whatsappNumbers: [],
  session: undefined,
};

function useActiveScenarioId() {
  return useSyncExternalStore(subscribeToScenarioChanges, getActiveScenarioId);
}

/** Dados de Administração (Fase 11: Organização, Usuários/Equipes/Perfis, Pipelines, Integrações), mesmo padrão de `useMeetingsData`. */
export function useAdminData(): AdminData {
  const activeScenarioId = useActiveScenarioId();
  const [data, setData] = useState<FetchedData>(EMPTY);

  useEffect(() => {
    let cancelled = false;
    Promise.all([
      fetch("/api/organization").then((response) => response.json() as Promise<Organization>),
      fetch("/api/subscription").then((response) => response.json() as Promise<Subscription>),
      fetch("/api/teams").then((response) => response.json() as Promise<Team[]>),
      fetch("/api/users").then((response) => response.json() as Promise<User[]>),
      fetch("/api/access-profiles").then((response) => response.json() as Promise<AccessProfile[]>),
      fetch("/api/pipelines").then((response) => response.json() as Promise<Pipeline[]>),
      fetch("/api/integrations").then((response) => response.json() as Promise<Integration[]>),
      fetch("/api/whatsapp-numbers").then((response) => response.json() as Promise<WhatsappNumber[]>),
      fetch("/api/users/me").then((response) => response.json() as Promise<{ session: Session }>),
    ]).then(([organization, subscription, teams, users, accessProfiles, pipelines, integrations, whatsappNumbers, me]) => {
      if (cancelled) return;
      setData({
        scenarioId: activeScenarioId,
        organization,
        subscription,
        teams,
        users,
        accessProfiles,
        pipelines,
        integrations,
        whatsappNumbers,
        session: me.session,
      });
    });
    return () => {
      cancelled = true;
    };
  }, [activeScenarioId]);

  return {
    organization: data.organization,
    subscription: data.subscription,
    teams: data.teams,
    users: data.users,
    accessProfiles: data.accessProfiles,
    pipelines: data.pipelines,
    integrations: data.integrations,
    whatsappNumbers: data.whatsappNumbers,
    session: data.session,
    loading: data.scenarioId !== activeScenarioId,
  };
}
