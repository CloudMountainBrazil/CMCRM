import type { ReactNode, SVGProps } from "react";
import { cx } from "../../utils/cx";

/*
 * Ícones próprios do `EventManager`, não do catálogo de `a tela navegável de validação do Gate E/
 * src/shell/icons.tsx` — aquele catálogo vive num app consumidor
 * (`apps/web`), e `design-system` é o pacote de nível mais baixo que os
 * apps consomem; importar dali inverteria a direção de dependência do
 * monorepo. `lucide-react` (usado pelo componente original) também não é
 * dependência do pacote hoje — em vez de adicionar uma biblioteca inteira
 * só por ~8 glifos, estes seguem a mesma convenção visual já usada pelo
 * catálogo do shell (`.icon` em styles.css: 16x16, `stroke=currentColor`,
 * `fill=none`, traço 1.4, pontas arredondadas), mantendo consistência visual
 * com o resto do produto sem inflar a árvore de dependências (Fase 11).
 */
type IconProps = SVGProps<SVGSVGElement>;

function Icon({ children, className, ...props }: IconProps & { children: ReactNode }) {
  return (
    <svg viewBox="0 0 16 16" className={cx("icon", className)} aria-hidden="true" {...props}>
      {children}
    </svg>
  );
}

export function ChevronLeftIcon(props: IconProps) {
  return (
    <Icon {...props}>
      <path d="M10 3L5 8l5 5" />
    </Icon>
  );
}

export function ChevronRightIcon(props: IconProps) {
  return (
    <Icon {...props}>
      <path d="M6 3l5 5-5 5" />
    </Icon>
  );
}

export function CalendarViewIcon(props: IconProps) {
  return (
    <Icon {...props}>
      <rect x="2.5" y="3" width="11" height="10.5" rx="1.5" />
      <path d="M2.5 6.5h11M5.5 2v2.5M10.5 2v2.5" />
    </Icon>
  );
}

export function ClockIcon(props: IconProps) {
  return (
    <Icon {...props}>
      <circle cx="8" cy="8" r="5.5" />
      <path d="M8 5v3.2l2.2 1.3" />
    </Icon>
  );
}

export function GridIcon(props: IconProps) {
  return (
    <Icon {...props}>
      <rect x="2.5" y="2.5" width="4.5" height="4.5" rx="0.75" />
      <rect x="9" y="2.5" width="4.5" height="4.5" rx="0.75" />
      <rect x="2.5" y="9" width="4.5" height="4.5" rx="0.75" />
      <rect x="9" y="9" width="4.5" height="4.5" rx="0.75" />
    </Icon>
  );
}

export function ListViewIcon(props: IconProps) {
  return (
    <Icon {...props}>
      <path d="M5.5 4h8M5.5 8h8M5.5 12h8" />
      <path d="M2.5 4h.01M2.5 8h.01M2.5 12h.01" strokeLinecap="round" strokeWidth="2" />
    </Icon>
  );
}

export function FilterIcon(props: IconProps) {
  return (
    <Icon {...props}>
      <path d="M2.5 3.5h11L9.5 8.7v3.8L6.5 14V8.7L2.5 3.5z" />
    </Icon>
  );
}

export function XIcon(props: IconProps) {
  return (
    <Icon {...props}>
      <path d="M4 4l8 8M12 4l-8 8" />
    </Icon>
  );
}

export function PlusIcon(props: IconProps) {
  return (
    <Icon {...props}>
      <path d="M8 3v10M3 8h10" />
    </Icon>
  );
}

export function SearchIcon(props: IconProps) {
  return (
    <Icon {...props}>
      <circle cx="7" cy="7" r="4.2" />
      <path d="M13 13l-2.7-2.7" />
    </Icon>
  );
}
