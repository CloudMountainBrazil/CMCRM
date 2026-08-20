import { useEffect, useRef, useState } from "react";
import { useNavigate } from "@tanstack/react-router";
import { Button } from "design-system";
import { userManager } from "../auth/oidc.js";
import logoLockup from "../assets/logo-lockup.png";
import logoLockupDark from "../assets/logo-lockup-dark.png";

/**
 * Alvo real do `redirect_uri` do Keycloak — troca o `code` da URL pelo token via PKCE
 * (`oidc-client-ts`, RFC 7636), não um passo simulado.
 *
 * Achado real (Fase 0): `code` de autorização é de uso único — o `StrictMode` do React 19
 * roda este `useEffect` duas vezes em dev (monta/desmonta/remonta só os efeitos, o
 * componente e seus `useRef` sobrevivem), e a segunda chamada a `signinRedirectCallback()`
 * tenta trocar o mesmo `code` já consumido pela primeira, falhando com "Code not valid".
 * `startedRef` garante que a troca real só é disparada uma vez.
 *
 * Doc 19 Fase 2: esta é, na prática, a tela de "sessão expirada" do CMCRM. Provocando o caso
 * real — abrir o login, concluí-lo noutro lugar e voltar à aba antiga — quem aparece não é
 * nenhuma tela do Keycloak, é esta, e o que ela mostrava era o texto cru da biblioteca:
 * "No matching state found in storage". Uma frase em inglês, sobre armazenamento interno,
 * sem nenhuma saída — no exato momento em que a pessoa só quer entrar.
 */

/**
 * Os erros que a biblioteca devolve são identificadores técnicos estáveis, não texto para
 * ler. Cada um vira aqui uma explicação do que aconteceu e, principalmente, do que fazer.
 */
function explicar(mensagemTecnica: string): { titulo: string; detalhe: string } {
  const m = mensagemTecnica.toLowerCase();
  if (m.includes("no matching state")) {
    return {
      titulo: "Esta página de entrada expirou",
      detalhe:
        "Isso costuma acontecer quando a aba ficou aberta por muito tempo ou o login foi concluído em outra janela. É só começar de novo.",
    };
  }
  if (m.includes("code not valid") || m.includes("invalid_grant")) {
    return {
      titulo: "Este link de entrada já foi usado",
      detalhe: "Cada tentativa de login vale uma vez só. Comece de novo para continuar.",
    };
  }
  return {
    titulo: "Não foi possível concluir a entrada",
    detalhe: "Tente de novo. Se continuar assim, procure quem administra o CMCRM.",
  };
}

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
    const { titulo, detalhe } = explicar(error);
    return (
      <div className="flex min-h-screen items-center justify-center bg-neutral-50 px-4">
        <div className="flex w-full max-w-[380px] flex-col items-center gap-5 rounded-lg border border-border bg-surface p-8 shadow-ds-card">
          <img src={logoLockup} alt="CMCRM" className="brand-lockup-light h-auto w-40" />
          <img src={logoLockupDark} alt="CMCRM" className="brand-lockup-dark h-auto w-40" />
          <div className="text-center">
            <p className="font-sans text-sm font-semibold text-text">{titulo}</p>
            <p className="mt-1 font-sans text-[13px] text-text-soft">{detalhe}</p>
          </div>
          <Button
            type="button"
            className="w-full justify-center"
            onClick={() => {
              void navigate({ to: "/login" });
            }}
          >
            Entrar de novo
          </Button>
        </div>
      </div>
    );
  }

  return (
    <div className="flex min-h-screen items-center justify-center px-4">
      <p className="font-sans text-[13px] text-text-soft" role="status">
        Concluindo login…
      </p>
    </div>
  );
}
