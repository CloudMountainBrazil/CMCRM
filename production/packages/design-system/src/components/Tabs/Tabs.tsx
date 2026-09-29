import { useId, useState, type ReactNode } from "react";
import { Tabs as RadixTabs } from "radix-ui";
import { motion } from "motion/react";
import { cx } from "../../utils/cx";

export interface TabItem {
  value: string;
  label: string;
  content: ReactNode;
  /**
   * Ícone opcional, antes do rótulo. Fase 14 do plano `fleet-manager:docs/cdc/
   * 16-integracao-cmcrm-presales.md`.
   */
  icon?: ReactNode;
  /**
   * F14: quando `icon` já carrega o nome (ex.: um wordmark de marca), o rótulo de texto ao lado
   * vira repetição visual — o dono pediu para tirá-lo. O `label` continua obrigatório e é
   * renderizado como `sr-only`: leitor de tela ainda anuncia o nome da aba, só não aparece na
   * tela para quem enxerga.
   */
  hideLabelVisually?: boolean;
}

export interface TabsProps {
  items: TabItem[];
  defaultValue?: string;
  ariaLabel: string;
  className?: string;
  /**
   * Aba ativa controlada pelo pai (doc 14 Fase 5). Existe porque "Pipeline em risco" e
   * "Qualidade dos dados" são itens de MENU que precisam abrir uma aba específica de
   * Relatórios: sem modo controlado, o `defaultValue` só vale na montagem e navegar de um item
   * para o outro (mesma rota, query diferente) não trocava a aba — que é exatamente o motivo
   * de o usuário ver "não tem nada" nesses dois itens.
   *
   * Passar `value` sem `onValueChange` deixaria as abas travadas: clicar não mudaria nada. Por
   * isso as duas propriedades andam juntas, e o componente continua não-controlado quando
   * nenhuma das duas é passada.
   */
  value?: string;
  onValueChange?: (value: string) => void;
  /**
   * Doc 19 (tarefa A4): quando `true`, Root/List/Content viram coluna flex com `min-h-0`, para
   * o `TabsContent` ativo receber a altura do painel pai e rolar dentro dele em vez de empurrar
   * a página. Existe porque Comunicações (Empresa 360) precisa de uma lista interna com scroll
   * próprio. Com `false` (padrão) nada muda para as outras telas.
   */
  fillHeight?: boolean;
}

export function Tabs({
  items,
  defaultValue,
  ariaLabel,
  className,
  value,
  onValueChange,
  fillHeight = false,
}: TabsProps) {
  const pillLayoutId = useId();
  const controlled = value !== undefined && onValueChange !== undefined;
  const [uncontrolledValue, setUncontrolledValue] = useState(
    () => defaultValue ?? items[0]?.value,
  );
  const activeValue = controlled ? value : uncontrolledValue;
  const rootProps = controlled
    ? { value, onValueChange }
    : { defaultValue: defaultValue ?? items[0]?.value, onValueChange: setUncontrolledValue };

  return (
    <RadixTabs.Root {...rootProps} className={cx(fillHeight && "flex min-h-0 flex-1 flex-col", className)}>
      <RadixTabs.List
        aria-label={ariaLabel}
        className="flex flex-shrink-0 gap-1 overflow-x-auto rounded-full bg-mist p-1"
      >
        {items.map((item) => (
          <RadixTabs.Trigger
            key={item.value}
            value={item.value}
            className={cx(
              "relative flex flex-shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full px-3 py-1.5 font-sans text-xs font-medium text-text-soft",
              "[&_svg]:h-3.5 [&_svg]:w-3.5 [&_svg]:flex-shrink-0",
              "hover:text-text",
              "data-[state=active]:font-semibold data-[state=active]:text-accent-contrast",
            )}
          >
            {item.value === activeValue && (
              <motion.span
                layoutId={`${pillLayoutId}-pill`}
                className="absolute inset-0 rounded-full bg-accent"
                transition={{ type: "spring", stiffness: 400, damping: 32 }}
              />
            )}
            <span className="relative z-10 flex items-center gap-1.5">
              {/*
               * Defeito 3 (revisão a11y): `item.icon` vem cru do chamador — as 50 abas usam
               * `lucide-react`, que não marca `aria-hidden` sozinho (diferente dos ícones do
               * shell em `icons.tsx`, feitos à mão com `aria-hidden="true"` embutido). O rótulo
               * de texto (`item.label`) sempre existe ao lado, então o ícone é redundante para
               * quem usa leitor de tela — marcado aqui, no COMPONENTE, vale para as 50 chamadas
               * de uma vez e para as futuras, sem precisar tocar em cada uma.
               */}
              <span aria-hidden="true">{item.icon}</span>
              <span className={item.hideLabelVisually ? "sr-only" : undefined}>{item.label}</span>
            </span>
          </RadixTabs.Trigger>
        ))}
      </RadixTabs.List>
      {items.map((item) => (
        <RadixTabs.Content
          key={item.value}
          value={item.value}
          className={cx(
            "pt-4 font-sans text-xs text-text",
            fillHeight && "min-h-0 flex-1 overflow-y-auto",
          )}
        >
          {item.content}
        </RadixTabs.Content>
      ))}
    </RadixTabs.Root>
  );
}
