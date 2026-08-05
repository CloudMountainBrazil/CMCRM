import { useEffect, useState } from "react";
import { Button } from "design-system";
import { getActiveUser, signOut } from "../auth/oidc.js";

interface SessionResponse {
  tokenClaims: { sub?: string; org_id?: string[]; email?: string; iss?: string };
  organization: { id: string; name: string; slug: string } | null;
  user: { id: string; email: string; name: string; role: string } | null;
  rlsProbe: { selectOne: number | null };
}

type LoadState = { status: "loading" } | { status: "error"; message: string } | { status: "ok"; data: SessionResponse };

/**
 * App Shell vazio mas real (doc 10 §3, Fase 0): nenhum módulo de negócio ainda — só a
 * prova de que sessão/tenant funcionam de ponta a ponta, chamando `GET /api/session` com
 * o access token real e mostrando exatamente o que o backend leu do Postgres sob RLS
 * (organização/usuário reais, resultado do `SELECT 1`), não um placeholder estático.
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
    <div className="min-h-screen bg-neutral-50 p-6">
      <header className="flex items-center justify-between border-b border-border pb-4">
        <h1 className="font-sans text-lg font-semibold text-text">CMCRM — App Shell (Fase 0)</h1>
        <Button type="button" variant="secondary" onClick={() => void signOut()}>
          Sair
        </Button>
      </header>

      <main className="mt-6 max-w-xl rounded-lg border border-border bg-surface p-6 shadow-ds-card">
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
            <dt className="text-text-soft">SELECT 1 sob RLS</dt>
            <dd className="text-text">{state.data.rlsProbe.selectOne ?? "—"}</dd>
          </dl>
        )}
      </main>
    </div>
  );
}
