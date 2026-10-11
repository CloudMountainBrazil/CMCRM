import { forwardRef, useId, useState, type ChangeEvent, type InputHTMLAttributes } from "react";
import { cx } from "../../utils/cx";

export type CheckboxProps = Omit<InputHTMLAttributes<HTMLInputElement>, "type" | "size">;

/*
 * Adaptado de um checkbox animado do Uiverse.io (@WhiteNervosa,
 * "green-donkey-82" — CSS/SVG puro, variação do trabalho de @mrhyddenn),
 * trazido pelo proprietário do produto fora do fluxo usual de 21st.dev
 * (ver seção 2 do plano de fidelidade de interface, nova linha).
 * Achado real de geometria: o `path` do contorno colado pelo proprietário
 * do produto tem pontos de controle fora da viewBox (y: -8 numa viewBox
 * 0 0 18 18), confirmado quebrado reproduzindo o HTML/CSS original puro
 * num navegador real, sem nenhuma adaptação — o `polyline` do check
 * estava correto, só o contorno. Substituído por um círculo (r=8, centro
 * 9,9) via 4 curvas de Bézier com o k padrão (0.5523), decisão do
 * proprietário do produto.
 * Achado real de acessibilidade: o original esconde o <input> com
 * `display:none`, removendo-o da ordem de tab e da árvore de
 * acessibilidade em parte dos leitores de tela — trocado por
 * `opacity-0` posicionado sobre a própria área visual (18×18), mantendo
 * foco por teclado e o anel `:focus-visible` global já definido em
 * `styles.css`.
 * Estado do desenho (dasharray/dashoffset) e a cor do traço são
 * calculados a partir do estado `checked` em vez do seletor CSS
 * `:checked ~ .check` do original — mesmo padrão de SVG orientado a
 * estado já usado por `Sparkline`; encadear `peer-checked:` com um
 * seletor arbitrário de descendente (`[&_path]:[stroke-dashoffset:…]`)
 * não é aplicado de forma confiável pelo Tailwind deste pacote (achado
 * real, confirmado via screenshot: nem a cor nem o dashoffset mudavam ao
 * marcar/passar o mouse).
 * `forwardRef` (único componente do pacote a precisar) — o `DataTable`
 * usa `ref` no checkbox de cabeçalho para setar `indeterminate`
 * (TanStack Table `getIsSomeRowsSelected`), propriedade sem equivalente
 * em atributo/prop React, só acessível via DOM direto.
 */
const CIRCLE_PATH =
  "M 9 1 C 13.418 1 17 4.582 17 9 C 17 13.418 13.418 17 9 17 C 4.582 17 1 13.418 1 9 C 1 4.582 4.582 1 9 1 Z";
const CIRCLE_LENGTH = 50.27; // 2·π·8, raio do círculo reconstruído
const CHECK_LENGTH = 22; // preservado do original
const CHECK_HIDDEN_OFFSET = 66; // preservado do original
const CHECK_VISIBLE_OFFSET = 42; // preservado do original

export const Checkbox = forwardRef<HTMLInputElement, CheckboxProps>(function Checkbox(
  { id, className, disabled, checked, defaultChecked, onChange, ...props },
  ref,
) {
  const autoId = useId();
  const inputId = id ?? autoId;
  const isControlled = checked !== undefined;
  const [internalChecked, setInternalChecked] = useState(Boolean(defaultChecked));
  const isChecked = isControlled ? Boolean(checked) : internalChecked;

  function handleChange(event: ChangeEvent<HTMLInputElement>) {
    if (!isControlled) setInternalChecked(event.target.checked);
    onChange?.(event);
  }

  return (
    <span className={cx("group relative inline-flex h-[18px] w-[18px] flex-shrink-0", className)}>
      <input
        ref={ref}
        id={inputId}
        type="checkbox"
        disabled={disabled}
        checked={isControlled ? checked : undefined}
        defaultChecked={!isControlled ? defaultChecked : undefined}
        onChange={handleChange}
        /*
         * doc 19 Fase 7: o alvo é 24x24, o desenho continua 18x18. O `<input>` invisível é
         * quem recebe o toque, então esticá-lo 3px para cada lado dá o mínimo do WCAG 2.5.8
         * sem mudar um pixel do que aparece na tela.
         */
        className="absolute -inset-[3px] z-[2] cursor-pointer opacity-0 disabled:cursor-not-allowed"
        {...props}
      />
      <label
        htmlFor={inputId}
        className={cx(
          "pointer-events-none absolute inset-0 flex items-center justify-center rounded-full",
          "before:absolute before:-inset-[15px] before:rounded-full before:bg-ink/[0.04] before:opacity-0",
          "before:transition-opacity before:content-['']",
          "group-hover:before:opacity-100",
          disabled && "opacity-45",
        )}
      >
        <svg
          width="18"
          height="18"
          viewBox="0 0 18 18"
          aria-hidden="true"
          className={cx(
            "relative z-[1] fill-none [stroke-linecap:round] [stroke-linejoin:round] [stroke-width:1.5px] transition-colors",
            isChecked ? "stroke-accent" : "stroke-border-strong group-hover:stroke-accent",
          )}
        >
          <path
            d={CIRCLE_PATH}
            style={{
              strokeDasharray: CIRCLE_LENGTH,
              strokeDashoffset: isChecked ? CIRCLE_LENGTH : 0,
              transition: "stroke-dashoffset 0.3s linear",
            }}
          />
          <polyline
            points="1 9 7 14 15 4"
            style={{
              strokeDasharray: CHECK_LENGTH,
              strokeDashoffset: isChecked ? CHECK_VISIBLE_OFFSET : CHECK_HIDDEN_OFFSET,
              transition: isChecked
                ? "stroke-dashoffset 0.2s linear 0.15s"
                : "stroke-dashoffset 0.2s linear",
            }}
          />
        </svg>
      </label>
    </span>
  );
});
