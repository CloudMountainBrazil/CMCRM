import { useRef, type ReactNode, type RefObject } from "react";
import { Tabs as RadixTabs } from "radix-ui";
import { motion, useMotionValue, useSpring, useTransform, type MotionValue } from "motion/react";
import { cx } from "../../utils/cx";

export interface TabItem {
  value: string;
  label: string;
  content: ReactNode;
  /**
   * Ícone opcional, antes do rótulo. Fase 14 do plano `fleet-manager:docs/cdc/
   * 16-integracao-cmcrm-presales.md`: até aqui só o variant `"dock"` renderizava `icon`
   * (`DockTabTrigger` abaixo) — o `variant="underline"`, que é o único usado pela tira de abas
   * da Oportunidade, ignorava a prop por completo. Corrigido para os dois variants: nenhuma aba
   * hoje passa `icon` além da nova aba PreSales, então o visual das demais não muda.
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

export type TabsVariant = "underline" | "dock";

export interface TabsProps {
  items: TabItem[];
  defaultValue?: string;
  ariaLabel: string;
  className?: string;
  /**
   * `"underline"` (padrão, todo o resto do produto) preserva o visual atual.
   * `"dock"` (Fase 11+++, Empresa 360) usa ícone+texto em pílulas pequenas
   * com magnificação real por distância do cursor — mesma mecânica do
   * `Dock`/`DockIcon` do magicui.design (código real colado pelo
   * proprietário do produto), escala reduzida (spring/distância iguais ao
   * original, magnificação bem mais sutil: pílula inteira ganha `scale`,
   * não redimensiona ícone/texto em px como o Dock original faz — aqui o
   * conteúdo tem largura variável por causa do texto, escalar tudo junto é
   * o que preserva a mecânica sem quebrar o layout).
   */
  variant?: TabsVariant;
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
}

export function Tabs({
  items,
  defaultValue,
  ariaLabel,
  className,
  variant = "underline",
  value,
  onValueChange,
}: TabsProps) {
  const controlled = value !== undefined && onValueChange !== undefined;
  const rootProps = controlled
    ? { value, onValueChange }
    : { defaultValue: defaultValue ?? items[0]?.value };

  if (variant === "dock") {
    return (
      <RadixTabs.Root {...rootProps} className={className}>
        <DockTabList items={items} ariaLabel={ariaLabel} />
        {items.map((item) => (
          <RadixTabs.Content
            key={item.value}
            value={item.value}
            className="pt-4 font-sans text-xs text-text"
          >
            {item.content}
          </RadixTabs.Content>
        ))}
      </RadixTabs.Root>
    );
  }

  return (
    <RadixTabs.Root {...rootProps} className={className}>
      <RadixTabs.List
        aria-label={ariaLabel}
        className="flex gap-1 overflow-x-auto border-b border-border"
      >
        {items.map((item) => (
          <RadixTabs.Trigger
            key={item.value}
            value={item.value}
            className={cx(
              "flex items-center gap-1.5 whitespace-nowrap border-b-2 border-transparent px-1 py-2.5 font-sans text-xs font-medium text-text-soft",
              "mr-5 last:mr-0 hover:text-text",
              "[&_img]:flex-shrink-0",
              "data-[state=active]:border-accent data-[state=active]:font-semibold data-[state=active]:text-accent",
            )}
          >
            {item.icon}
            <span className={item.hideLabelVisually ? "sr-only" : undefined}>{item.label}</span>
          </RadixTabs.Trigger>
        ))}
      </RadixTabs.List>
      {items.map((item) => (
        <RadixTabs.Content
          key={item.value}
          value={item.value}
          className="pt-4 font-sans text-xs text-text"
        >
          {item.content}
        </RadixTabs.Content>
      ))}
    </RadixTabs.Root>
  );
}

const DOCK_MAGNIFY_DISTANCE = 100;
const DOCK_MAGNIFY_SCALE = 1.18;

function DockTabList({ items, ariaLabel }: { items: TabItem[]; ariaLabel: string }) {
  const mouseX = useMotionValue(Infinity);

  return (
    <RadixTabs.List
      aria-label={ariaLabel}
      onMouseMove={(event) => mouseX.set(event.pageX)}
      onMouseLeave={() => mouseX.set(Infinity)}
      className="flex items-end gap-1 border-b border-border pb-2"
    >
      {items.map((item) => (
        <DockTabTrigger key={item.value} item={item} mouseX={mouseX} />
      ))}
    </RadixTabs.List>
  );
}

function DockTabTrigger({ item, mouseX }: { item: TabItem; mouseX: MotionValue<number> }) {
  const ref = useRef<HTMLButtonElement>(null);
  const scale = useDockScale(mouseX, ref);

  return (
    <RadixTabs.Trigger value={item.value} asChild>
      <motion.button
        ref={ref}
        type="button"
        style={{ scale }}
        className={cx(
          "flex flex-shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full px-2.5 py-1.5 font-sans text-[11px] font-medium text-text-soft",
          "[&_svg]:h-3.5 [&_svg]:w-3.5 [&_svg]:flex-shrink-0",
          "hover:bg-mist hover:text-text",
          "data-[state=active]:bg-mist data-[state=active]:font-semibold data-[state=active]:text-accent",
        )}
      >
        {item.icon}
        <span>{item.label}</span>
      </motion.button>
    </RadixTabs.Trigger>
  );
}

/*
 * Mesma mecânica do `DockIcon` original (distância do cursor até o centro do
 * elemento, via `getBoundingClientRect`, mapeada para uma curva suavizada por
 * spring) — só troca redimensionar largura/altura em px (fixo, ícone
 * quadrado) por `scale` (a pílula tem largura variável por causa do texto,
 * escalar o elemento inteiro preserva a proporção sem recalcular layout).
 */
function useDockScale(mouseX: MotionValue<number>, ref: RefObject<HTMLButtonElement | null>) {
  const distance = useTransform(mouseX, (value) => {
    const bounds = ref.current?.getBoundingClientRect();
    if (!bounds) return DOCK_MAGNIFY_DISTANCE + 1;
    return value - bounds.x - bounds.width / 2;
  });
  const scaleTransform = useTransform(
    distance,
    [-DOCK_MAGNIFY_DISTANCE, 0, DOCK_MAGNIFY_DISTANCE],
    [1, DOCK_MAGNIFY_SCALE, 1],
  );
  return useSpring(scaleTransform, { mass: 0.1, stiffness: 150, damping: 12 });
}
