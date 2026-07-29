import { useEffect, useState, useSyncExternalStore } from "react";
import { getActiveScenarioId, subscribeToScenarioChanges, type Organization, type Session, type User } from "mock-data";

export interface NavCounts {
  communications: number;
  approvals: number;
  leads: number;
}

export interface ShellData {
  organization: Organization | null;
  session: Session | null;
  currentUser: User | null;
  navCounts: NavCounts;
  loading: boolean;
}

const EMPTY_COUNTS: NavCounts = { communications: 0, approvals: 0, leads: 0 };

function useActiveScenarioId() {
  return useSyncExternalStore(subscribeToScenarioChanges, getActiveScenarioId);
}

/**
 * Dados de sessão/organização/contadores de nav do App Shell, refeitos a
 * cada troca de cenário (overlay dev ou deep-link `?scenario=`) — os
 * cenários 7-9 (doc 05 §7) trocam `session.role`/`permissions`, que por sua
 * vez adaptam a navegação (decisão estrutural 6 do doc 08). `loading` só
 * reflete a carga inicial (antes do primeiro `organization` chegar); trocar
 * de cenário depois atualiza os dados sem piscar um estado de loading.
 */
export function useShellData(): ShellData {
  const activeScenarioId = useActiveScenarioId();
  const [data, setData] = useState<Omit<ShellData, "loading">>({
    organization: null,
    session: null,
    currentUser: null,
    navCounts: EMPTY_COUNTS,
  });

  useEffect(() => {
    let cancelled = false;
    Promise.all([
      fetch("/api/organization").then((response) => response.json() as Promise<Organization>),
      fetch("/api/users/me").then((response) => response.json() as Promise<{ user?: User; session: Session }>),
      fetch("/api/communications").then((response) => response.json() as Promise<Array<{ status: string }>>),
      fetch("/api/approvals").then((response) => response.json() as Promise<Array<{ status: string }>>),
      fetch("/api/leads").then((response) => response.json() as Promise<unknown[]>),
    ]).then(([organization, me, communications, approvals, leads]) => {
      if (cancelled) return;
      setData({
        organization,
        session: me.session,
        currentUser: me.user ?? null,
        navCounts: {
          communications: communications.filter((item) => item.status === "novo").length,
          approvals: approvals.filter((item) => item.status === "pendente").length,
          leads: leads.length,
        },
      });
    });
    return () => {
      cancelled = true;
    };
  }, [activeScenarioId]);

  return { ...data, loading: data.organization === null };
}
