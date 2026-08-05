import { useEffect, useState } from "react";
import { getActiveUser } from "../auth/oidc.js";

interface SessionResponse {
  tokenClaims: { sub?: string; org_id?: string[]; email?: string; iss?: string };
  organization: { id: string; name: string; slug: string } | null;
  user: { id: string; email: string; name: string; role: string; status?: string } | null;
  rlsProbe: { selectOne: number | null };
}

type LoadState = { status: "loading" } | { status: "error"; message: string } | { status: "ok"; data: SessionResponse };

/**
 * `/app` (índice) — prova de ponta a ponta de sessão/tenant (Fase 0, doc 10 §3), mantida
 * como a tela inicial após o login. Fase 1: chrome (header/nav/Sair) mudou para
 * `AppShellLayout`, este componente virou só o conteúdo da rota-índice.
 */
export function AppShellPage() {
  const [state, setState] = useState<LoadState>({ status: "loading" });

  useEffect(() => {
    let cancelled = false;
    (async () => {
      const user = await getActiveUser();
      if (!user) {
        if (!cancelled) setState({ status: "error", message: "sessão ausente" });
        return;
      }
      try {
        const response = await fetch(`${import.meta.env.VITE_API_BASE_URL}/session`, {
          headers: { Authorization: `Bearer ${user.access_token}` },
        });
        if (!response.ok) throw new Error(`GET /session -> ${response.status}`);
        const data = (await response.json()) as SessionResponse;
        if (!cancelled) setState({ status: "ok", data });
      } catch (error) {
        if (!cancelled) setState({ status: "error", message: error instanceof Error ? error.message : "erro desconhecido" });
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  return (
    <div className="p-6">
      <h1 className="font-sans text-lg font-semibold text-text">Visão geral</h1>
      <div className="mt-4 max-w-xl rounded-lg border border-border bg-surface p-6 shadow-ds-card">
        {state.status === "loading" && <p className="font-sans text-[13px] text-text-soft">Carregando sessão real…</p>}
        {state.status === "error" && <p className="font-sans text-[13px] text-red-600">Erro: {state.message}</p>}
        {state.status === "ok" && (
          <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-2 font-sans text-[13px]">
            <dt className="text-text-soft">Organização</dt>
            <dd className="text-text">{state.data.organization?.name ?? "—"}</dd>
            <dt className="text-text-soft">org_id (token)</dt>
            <dd className="text-text">{state.data.tokenClaims.org_id?.[0] ?? "—"}</dd>
            <dt className="text-text-soft">Usuário</dt>
            <dd className="text-text">{state.data.user?.email ?? "—"}</dd>
            <dt className="text-text-soft">Status</dt>
            <dd className="text-text">{state.data.user?.status ?? "—"}</dd>
            <dt className="text-text-soft">SELECT 1 sob RLS</dt>
            <dd className="text-text">{state.data.rlsProbe.selectOne ?? "—"}</dd>
          </dl>
        )}
      </div>
    </div>
  );
}
