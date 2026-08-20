import { useEffect, useRef, useState } from "react";
import { Button } from "design-system";
import { signIn } from "../auth/oidc.js";
import logoLockup from "../assets/logo-lockup.png";
import logoLockupDark from "../assets/logo-lockup-dark.png";

/**
 * `/login` — passagem, não tela. A coleta de credencial acontece na tela hospedada do
 * Keycloak (Authorization Code + PKCE), nunca dentro do app, então tudo o que esta rota tem a
 * fazer é levar quem chegou até lá.
 *
 * Doc 19 Fase 2: até aqui havia um botão "Entrar" cujo único efeito era redirecionar. O
 * redirecionamento automático já tinha sido tentado na Fase 11.4 Parte B do doc 12 e revertido
 * porque quebrava ~20 specs — todas elas clicavam no botão antes de esperar a navegação. A
 * causa não era o produto: era a suíte descrever o caminho pelo botão. As specs passaram a usar
 * `helpers/login.ts`, que sabe chegar ao Keycloak sem depender de um clique, e o clique morto
 * deixou de ter para quem existir.
 *
 * `startedRef` existe pelo mesmo motivo que em `CallbackPage`: o `StrictMode` do React 19 roda
 * o efeito duas vezes em dev, e duas chamadas a `signinRedirect()` gravam dois `state`
 * diferentes no `sessionStorage` — o callback só reconhece o último, e o primeiro vira o erro
 * "No matching state found in storage".
 */
export function LoginPage() {
  const [falhou, setFalhou] = useState(false);
  const startedRef = useRef(false);

  function entrar() {
    setFalhou(false);
    void signIn().catch(() => setFalhou(true));
  }

  useEffect(() => {
    if (startedRef.current) return;
    startedRef.current = true;
    void signIn().catch(() => setFalhou(true));
  }, []);

  return (
    <div className="flex min-h-screen items-center justify-center bg-neutral-50 px-4">
      <div className="flex w-full max-w-[380px] flex-col items-center gap-5 rounded-lg border border-border bg-surface p-8 shadow-ds-card">
        <img src={logoLockup} alt="CMCRM" className="brand-lockup-light h-auto w-40" />
        <img src={logoLockupDark} alt="CMCRM" className="brand-lockup-dark h-auto w-40" />

        {falhou ? (
          <>
            {/* Sem esta saída, uma falha ao iniciar o fluxo (Keycloak fora do ar, rede caindo
                no meio) deixaria a pessoa numa tela que diz "aguarde" para sempre. */}
            <div className="text-center">
              <p className="font-sans text-sm font-semibold text-text">
                Não foi possível abrir a tela de entrada
              </p>
              <p className="mt-1 font-sans text-[13px] text-text-soft">
                Verifique sua conexão e tente de novo. Se continuar assim, procure quem administra o
                CMCRM.
              </p>
            </div>
            <Button type="button" className="w-full justify-center" onClick={entrar}>
              Tentar de novo
            </Button>
          </>
        ) : (
          <p className="font-sans text-[13px] text-text-soft" role="status">
            Levando você para a tela de entrada…
          </p>
        )}
      </div>
    </div>
  );
}
