import type { ReactNode } from "react";
import { Dialog as RadixDialog } from "radix-ui";
import { X } from "lucide-react";
import { cx } from "../../utils/cx";

export interface DialogProps {
  /**
   * O elemento que abre o diálogo. **Opcional**: um diálogo controlado por estado (`open` +
   * `onOpenChange`) não tem gatilho nenhum, e sete telas o declaravam como `<span />` só para
   * satisfazer o tipo — o `Dialog.Trigger` do Radix então copiava para dentro do `<span>` os
   * atributos que só existem em botão (`type`, `aria-haspopup`, `aria-expanded`), produzindo
   * ARIA inválido em cada um (doc 19 Fase 7).
   */
  trigger?: ReactNode;
  title: string;
  description?: string;
  children?: ReactNode;
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
  className?: string;
  /**
   * "X" no canto superior direito, controle de saída visível além do que o rodapé (definido
   * por quem chama) já oferecer. Vistoria de UI (29/09/2026, D-04) mediu 33 usos do componente
   * e só 2 com "Cancelar" — o resto só fechava por Esc ou clique fora, pior em toque. Aparece
   * por padrão em todos; a prop só existe para um eventual diálogo de confirmação que não deva
   * ter saída fora do rodapé — nenhum diálogo do produto está nesse caso hoje.
   */
  showCloseButton?: boolean;
}

export function Dialog({
  trigger,
  title,
  description,
  children,
  open,
  onOpenChange,
  className,
  showCloseButton = true,
}: DialogProps) {
  return (
    <RadixDialog.Root open={open} onOpenChange={onOpenChange}>
      {trigger ? <RadixDialog.Trigger asChild>{trigger}</RadixDialog.Trigger> : null}
      <RadixDialog.Portal>
        <RadixDialog.Overlay className="fixed inset-0 z-40 bg-ink/40" />
        {/*
         * Centralização via wrapper flex (`fixed inset-0 flex items-center
         * justify-center`), não `left-1/2 top-1/2 -translate-x/y-1/2` no
         * próprio `Content` (achado real desta fase, doc 08 Fase 7): nesta
         * versão do Tailwind v4 (4.3.3) as utilidades de fração `top-*` e
         * `-translate-x/y-*` não geram regra CSS neste projeto — `left-*`
         * funciona isolado, mas sem a compensação de `translate` o
         * elemento não fica centralizado. Bug pré-existente desde a Fase 1
         * nunca antes exposto porque `Dialog` só tinha sido exercitado no
         * Storybook/testes (jsdom, sem layout real) até este componente
         * ser usado pela primeira vez numa página real. Mesmo problema
         * corrigido em `CommandMenu.tsx` (Fase 4).
         *
         * `pointer-events-none` no wrapper + `pointer-events-auto` só no
         * `Content` (achado real, também nesta fase): sem isso, a área
         * transparente do wrapper ao redor do card centralizado intercepta
         * cliques destinados a qualquer coisa atrás dele (ex. o próprio
         * `RadixDialog.Overlay`, que depende de receber o clique para
         * fechar o diálogo ao clicar fora).
         */}
        <div className="pointer-events-none fixed inset-0 z-50 flex items-center justify-center p-4">
          <RadixDialog.Content
            className={cx(
              "pointer-events-auto flex w-full max-w-[380px] flex-col gap-3.5",
              "rounded-lg border border-border bg-surface p-5 shadow-ds-card outline-none",
              /*
               * Teto de altura e rolagem própria. Sem isto, um diálogo mais alto que a janela
               * simplesmente vaza para fora dela: o conteúdo do fim — que num formulário é o
               * botão de confirmar — fica inalcançável, sem nenhum sinal de que existe. O
               * `2rem` desconta o `p-4` do wrapper que centraliza este card; `dvh` (e não
               * `vh`) porque no celular a barra do navegador entra e sai da conta.
               */
              "max-h-[calc(100dvh-2rem)] overflow-y-auto",
              className,
            )}
          >
            <div className="flex items-start justify-between gap-3">
              <RadixDialog.Title className="font-sans text-sm font-semibold text-text">
                {title}
              </RadixDialog.Title>
              {showCloseButton ? (
                <RadixDialog.Close
                  aria-label="Fechar"
                  className={cx(
                    "flex h-6 w-6 shrink-0 items-center justify-center rounded-ds text-text-soft outline-none",
                    "hover:bg-mist hover:text-text",
                    "focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent focus-visible:-outline-offset-2",
                  )}
                >
                  <X aria-hidden="true" className="h-4 w-4" />
                </RadixDialog.Close>
              ) : null}
            </div>
            {description ? (
              <RadixDialog.Description className="font-sans text-xs text-text-soft">
                {description}
              </RadixDialog.Description>
            ) : null}
            {children}
          </RadixDialog.Content>
        </div>
      </RadixDialog.Portal>
    </RadixDialog.Root>
  );
}

export const DialogClose = RadixDialog.Close;
