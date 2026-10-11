import { Select as RadixSelect } from "radix-ui";
import { cx } from "../../utils/cx";

export interface SelectOption {
  value: string;
  label: string;
}

export interface SelectProps {
  id?: string;
  name?: string;
  value?: string;
  defaultValue?: string;
  onValueChange?: (value: string) => void;
  options: SelectOption[];
  placeholder?: string;
  error?: boolean;
  className?: string;
  "aria-label"?: string;
}

export function Select({
  id,
  name,
  value,
  defaultValue,
  onValueChange,
  options,
  placeholder,
  error,
  className,
  ...aria
}: SelectProps) {
  return (
    <RadixSelect.Root
      name={name}
      value={value}
      defaultValue={defaultValue}
      onValueChange={onValueChange}
    >
      <RadixSelect.Trigger
        id={id}
        aria-label={aria["aria-label"]}
        className={cx(
          "flex h-8 w-full items-center justify-between gap-2 rounded-ds border bg-surface px-2.5 font-sans text-xs text-text",
          /*
           * doc 19 Fase 7: aqui havia `focus:outline-none` SEM substituto, e ele apagava o anel
           * que `:focus-visible` desenha em `styles.css` — `.focus\:outline-none:focus` tem
           * especificidade maior que `:focus-visible` sozinho. Quem chegava por Tab ao campo de
           * busca das listas não via foco nenhum; medido em 17 rotas, nas quatro larguras.
           *
           * Não é preciso repor nada no lugar: o global já desenha o anel, e `:focus-visible`
           * não dispara em clique de ponteiro sobre botão — que era o único motivo de existir o
           * `outline-none`. Em campo de texto ele dispara também no clique, e isso é a regra do
           * padrão, não um efeito colateral: quem está digitando precisa ver onde digita.
           */
          "data-[placeholder]:text-text-muted focus:border-accent",
          error ? "border-danger" : "border-border-strong",
          className,
        )}
      >
        <RadixSelect.Value placeholder={placeholder} />
        <RadixSelect.Icon>
          <ChevronIcon />
        </RadixSelect.Icon>
      </RadixSelect.Trigger>
      <RadixSelect.Portal>
        <RadixSelect.Content
          position="popper"
          sideOffset={4}
          className="z-50 overflow-hidden rounded-ds border border-border bg-surface font-sans text-xs text-text shadow-ds-card"
        >
          <RadixSelect.Viewport className="p-1">
            {options.map((option) => (
              <RadixSelect.Item
                key={option.value}
                value={option.value}
                className={cx(
                  "flex cursor-pointer items-center justify-between rounded px-2.5 py-1.5 outline-none",
                  "data-[highlighted]:bg-mist data-[state=checked]:font-semibold",
                )}
              >
                <RadixSelect.ItemText>{option.label}</RadixSelect.ItemText>
                <RadixSelect.ItemIndicator>
                  <CheckIcon />
                </RadixSelect.ItemIndicator>
              </RadixSelect.Item>
            ))}
          </RadixSelect.Viewport>
        </RadixSelect.Content>
      </RadixSelect.Portal>
    </RadixSelect.Root>
  );
}

function ChevronIcon() {
  return (
    <svg width="10" height="6" viewBox="0 0 10 6" fill="none" aria-hidden="true">
      <path
        d="M1 1L5 5L9 1"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

function CheckIcon() {
  return (
    <svg width="10" height="8" viewBox="0 0 10 8" fill="none" aria-hidden="true">
      <path
        d="M1 4L3.5 6.5L9 1"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}
