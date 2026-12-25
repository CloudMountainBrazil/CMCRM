import { useCallback } from "react";
export interface InlineErrorProps {
  message: string;
  /**
   * "text" (padrão): mensagem compacta, sem moldura — erro de ação pontual (ex. falha ao
   * enviar um formulário, ao rerotear, ao processar uma nota de voz). "banner": bloco com
   * borda/fundo — falha ao CARREGAR o conteúdo principal da tela, precisa de mais destaque
   * porque o resto da página pode estar vazio por causa dela.
   */
  variant?: "text" | "banner";
  className?: string;
}

/**
 * Fase 2 (doc 18 §2 item 5): antes desta fase, 0 telas usavam o `Toast` do design-system de
 * verdade (import morto em `AdminDuplicatesPage.tsx`) — o padrão real e já dominante era
 * inline (~70 ocorrências, 53 delas literalmente idênticas), sem `role="alert"` em nenhuma.
 * Este componente consolida as variações existentes (texto simples vs. banner com moldura,
 * já usadas para propósitos distintos — ver `variant` acima) e adiciona a semântica de
 * acessibilidade que faltava. Não introduz toast: mudar para um padrão inexistente no app
 * seria escopo maior do que esta fase comporta (ver doc 18 §2 item 5, riscos).
 */
export function InlineError({ message, variant = "text", className }: InlineErrorProps) {
  // Em janela baixa (390) o erro de gravação nascia abaixo da área rolável: traz para a vista.
  const trazer = useCallback(
    (no: HTMLElement | null) => no?.scrollIntoView?.({ block: "nearest" }),
    [message],
  );
  if (variant === "banner") {
    return (
      <div
        ref={trazer}
        role="alert"
        className={[
          "flex items-start gap-2.5 rounded-lg border border-danger bg-danger-bg px-3.5 py-2.5 font-sans type-aux text-danger",
          className,
        ]
          .filter(Boolean)
          .join(" ")}
      >
        <span aria-hidden="true">⚠</span>
        <span>{message}</span>
      </div>
    );
  }
  return (
    <p
      ref={trazer}
      role="alert"
      className={["type-aux text-danger", className].filter(Boolean).join(" ")}
    >
      {message}
    </p>
  );
}
