import { useNavigate } from "@tanstack/react-router";
import { Button } from "design-system";
import { OrgMark } from "../shell/icons";
import { signIn } from "../shell/auth";

/**
 * `/login` mínimo — só o suficiente para o guard de rota da Fase 4 ter uma
 * saída real (entrar → `/app/today`). O fluxo de autenticação completo é da
 * Fase 5 (doc 08).
 */
export function LoginPage() {
  const navigate = useNavigate();

  function handleSignIn() {
    signIn();
    void navigate({ to: "/app/today" });
  }

  return (
    <div className="flex min-h-screen items-center justify-center bg-neutral-50 px-4">
      <div className="flex w-full max-w-[380px] flex-col items-center gap-5 rounded-lg border border-border bg-surface p-8 shadow-ds-card">
        <OrgMark />
        <div className="text-center">
          <h1 className="font-sans text-lg font-semibold text-text">CMCRM</h1>
          <p className="mt-1 font-sans text-[13px] text-text-soft">Protótipo navegável — Gate D</p>
        </div>
        <Button className="w-full justify-center" onClick={handleSignIn}>
          Entrar
        </Button>
      </div>
    </div>
  );
}
