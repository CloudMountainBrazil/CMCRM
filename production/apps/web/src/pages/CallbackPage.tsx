import { useEffect, useRef, useState } from "react";
import { useNavigate } from "@tanstack/react-router";
import { userManager } from "../auth/oidc.js";

/**
 * Alvo real do `redirect_uri` do Keycloak — troca o `code` da URL pelo token via PKCE
 * (`oidc-client-ts`, RFC 7636), não um passo simulado.
 *
 * Achado real (Fase 0): `code` de autorização é de uso único — o `StrictMode` do React 19
 * roda este `useEffect` duas vezes em dev (monta/desmonta/remonta só os efeitos, o
 * componente e seus `useRef` sobrevivem), e a segunda chamada a `signinRedirectCallback()`
 * tenta trocar o mesmo `code` já consumido pela primeira, falhando com "Code not valid".
 * `startedRef` garante que a troca real só é disparada uma vez.
 */
export function CallbackPage() {
  const navigate = useNavigate();
  const [error, setError] = useState<string | null>(null);
  const startedRef = useRef(false);

  useEffect(() => {
    if (startedRef.current) return;
    startedRef.current = true;

    userManager
      .signinRedirectCallback()
      .then(() => {
        void navigate({ to: "/app" });
      })
      .catch((err: unknown) => {
        setError(err instanceof Error ? err.message : "falha ao completar login");
      });
  }, [navigate]);

  if (error) {
    return (
      <div className="flex min-h-screen items-center justify-center px-4 text-center">
        <div>
          <p className="font-sans text-sm font-semibold text-text">Falha ao completar o login</p>
          <p className="mt-1 font-sans text-[13px] text-text-soft">{error}</p>
        </div>
      </div>
    );
  }

  return (
    <div className="flex min-h-screen items-center justify-center px-4">
      <p className="font-sans text-[13px] text-text-soft">Concluindo login…</p>
    </div>
  );
}
