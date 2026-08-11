import { useState } from "react";
import { Button } from "design-system";
import { signIn } from "../auth/oidc.js";
import logoLockup from "../assets/logo-lockup.png";
import logoLockupDark from "../assets/logo-lockup-dark.png";

/**
 * `/login` — evolução real da tela do protótipo (mesmo layout, mesmos componentes
 * design-system, doc 10 §2 item 7): diferente do Gate D, não há formulário de
 * e-mail/senha local — a coleta de credencial acontece na tela hospedada do Keycloak
 * (Authorization Code + PKCE), nunca dentro do app. Redirect fica atrás de um clique
 * explícito no botão "Entrar" (decisão revertida na Fase 11.4 Parte B: um redirect
 * automático no mount desabilita o botão rápido demais para a suíte e2e — que depende
 * de clicar "Entrar" antes de esperar a navegação para o Keycloak — quebrando ~20
 * specs; o tema do Keycloak agora rebrandeado, Fase 11.4 Parte B, já elimina a maior
 * parte da fricção visual sem precisar remover este clique).
 */
export function LoginPage() {
  const [redirecting, setRedirecting] = useState(false);

  async function handleLogin() {
    setRedirecting(true);
    await signIn();
  }

  return (
    <div className="flex min-h-screen items-center justify-center bg-neutral-50 px-4">
      <div className="flex w-full max-w-[380px] flex-col items-center gap-5 rounded-lg border border-border bg-surface p-8 shadow-ds-card">
        <img src={logoLockup} alt="CMCRM" className="brand-lockup-light h-auto w-40" />
        <img src={logoLockupDark} alt="CMCRM" className="brand-lockup-dark h-auto w-40" />
        <div className="text-center">
          <h1 className="font-sans text-lg font-semibold text-text">CMCRM</h1>
          <p className="mt-1 font-sans text-[13px] text-text-soft">Gate F — Fase 0 (produção)</p>
        </div>

        <Button
          type="button"
          className="w-full justify-center"
          onClick={() => void handleLogin()}
          disabled={redirecting}
        >
          {redirecting ? "Redirecionando para o Keycloak…" : "Entrar"}
        </Button>
      </div>
    </div>
  );
}
