import {
  forwardRef,
  useId,
  useState,
  type ButtonHTMLAttributes,
  type ChangeEvent,
  type CSSProperties,
  type InputHTMLAttributes,
  type ReactNode,
} from "react";
import {
  Cell,
  LabelList,
  Pie,
  PieChart as RechartsPieChart,
  ResponsiveContainer,
  Tooltip,
} from "recharts";
import type { LucideIcon } from "lucide-react";

/*
 * Fase 3 do refactor de interface (doc VOCABULARIO-DE-CLASSES.md) — peças locais do Meu Dia,
 * sem o pacote `design-system`, mesma técnica já usada em `pages/tasks/ui.tsx` e
 * `pages/reports/ui.tsx`. `KpiCard`/`KpiRow`/`Sparkline` são porta de `KpiRow.tsx` e
 * `Sparkline.tsx` do pacote (o quarto indicador da faixa é o achado que criou `KpiCard`:
 * ver comentário no topo de `TodayPage.tsx`); `MeterTile` e `Checkbox` também vêm de
 * `Sparkline.tsx`/`Checkbox.tsx`. `DistributionPieChart`/`PipelineFunnelChart` só a fatia que
 * esta tela consome, mesma simplificação (sem `motion/react`) de `pages/reports/ui.tsx`.
 */

/*
 * Feedback do dono (F1, doc 12/10): o Meu Dia empilhava os 7 blocos em largura total —
 * 2,8 telas de altura a 1850x950. `PAGE_FRAME` vira uma grade de 12 colunas (`lg` por
 * cima); abaixo de `lg` continua 1 coluna, pilha como antes. `computeTodayGridSpans`
 * deriva a largura das duas linhas que DIVIDEM espaço entre blocos opcionais
 * (funil/origem/briefing e metas/agenda) a partir de quem esta visivel — nunca span
 * fixo, para "Personalizar blocos" nao deixar buraco. As demais linhas (pendencias,
 * foco, painel comercial, equipe) tem um item so e usam `lg:col-span-12` direto no
 * `className` do `SectionCard`.
 */
export const PAGE_FRAME = "grid grid-cols-1 gap-3.5 px-4 py-4 lg:grid-cols-12 lg:px-6 lg:py-5";

export interface TodayGridVisibility {
  comercial: boolean;
  briefing: boolean;
  metas: boolean;
  agenda: boolean;
}

export interface TodayGridSpans {
  funnelClassName: string;
  originClassName: string;
  briefingClassName: string;
  metasClassName: string;
  /** Mesma classe para os tres cartoes da agenda (Reunioes de hoje/Agenda sincronizada/
   * Tarefas) — eles sempre dividem a linha em partes iguais entre si. */
  agendaClassName: string;
}

/**
 * Larguras das linhas 4 (funil/origem/briefing) e 5 (metas/agenda) do Meu Dia — a
 * unica decisao real de layout e "quem divide a linha com quem", entao a funcao so
 * olha o vizinho: funil e origem encolhem de 6 para 4 colunas quando o briefing entra
 * na mesma linha; o briefing ocupa 4 quando o painel comercial esta na linha, 12
 * quando esta sozinho. Mesma logica na linha 5: metas e os tres cartoes da agenda
 * (Reunioes de hoje/Agenda sincronizada/Tarefas, mesma classe para os tres) dividem a
 * linha em 4 partes iguais quando os dois blocos estao visiveis; sozinho, metas vira 12
 * e cada cartao da agenda vira 4, alinhado com a linha de cima (Funil/Origem/Briefing).
 * Classe sempre LITERAL (nunca
 * `col-span-${n}` via template): o Tailwind so enxerga classe que aparece escrita no
 * codigo-fonte.
 */
export function computeTodayGridSpans({
  comercial,
  briefing,
  metas,
  agenda,
}: TodayGridVisibility): TodayGridSpans {
  return {
    funnelClassName: briefing ? "lg:col-span-4" : "lg:col-span-6",
    originClassName: briefing ? "lg:col-span-4" : "lg:col-span-6",
    briefingClassName: comercial ? "lg:col-span-4" : "lg:col-span-12",
    metasClassName: agenda ? "lg:col-span-3" : "lg:col-span-12",
    agendaClassName: metas ? "lg:col-span-3" : "lg:col-span-4",
  };
}

export type BadgeVariant = "success" | "warning" | "danger" | "inactive";

const badgeToneClasses: Record<BadgeVariant, string> = {
  success: "bg-success-bg text-success",
  warning: "bg-warning-bg text-warning",
  danger: "bg-danger-bg text-danger",
  inactive: "bg-inactive-bg text-inactive",
};

const badgeDotClasses: Record<BadgeVariant, string> = {
  success: "bg-success",
  warning: "bg-warning",
  danger: "bg-danger",
  inactive: "bg-inactive",
};

/**
 * Selo local — mesma anatomia do `Badge` do pacote compartilhado, sem o import. `title` é a
 * descrição acessível da faixa de cor (achado real da vistoria A-03): não substitui o texto
 * visível, vira atributo `title` no elemento.
 */
export function Badge({
  variant,
  children,
  className = "",
  title,
}: {
  variant: BadgeVariant;
  children: ReactNode;
  className?: string;
  title?: string;
}) {
  return (
    <span
      title={title}
      className={`inline-flex h-[22px] items-center gap-1.5 rounded-full px-2.5 type-badge ${badgeToneClasses[variant]} ${className}`}
    >
      <span className={`h-1.5 w-1.5 flex-shrink-0 rounded-full ${badgeDotClasses[variant]}`} />
      {children}
    </span>
  );
}

export type ButtonVariant = "primary" | "secondary";

/** `sm` e o item de foco do dia (feedback F1, 3a rodada): o botao "Definir acao" tem de caber
 * nos ~60px do `<li>` sem empurrar a altura da dobra. `md` continua o default — nenhum uso
 * existente muda. */
export type ButtonSize = "md" | "sm";

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant;
  size?: ButtonSize;
}

const buttonVariantClasses: Record<ButtonVariant, string> = {
  primary:
    "border-transparent bg-brand-action text-brand-action-contrast shadow-sm hover:bg-brand-action-hover",
  secondary: "border-border bg-surface text-text hover:bg-neutral-100",
};

const buttonSizeClasses: Record<ButtonSize, string> = {
  md: "px-3 py-1.5 type-button",
  sm: "px-2.5 py-1 type-button-sm",
};

/** Botão local — mesma anatomia do `Button` do pacote compartilhado, sem o import. */
export function Button({
  variant = "primary",
  size = "md",
  className = "",
  type = "button",
  ...props
}: ButtonProps) {
  return (
    <button
      type={type}
      className={`inline-flex items-center gap-1.5 rounded-lg border transition-colors disabled:cursor-not-allowed disabled:opacity-45 ${buttonSizeClasses[size]} ${buttonVariantClasses[variant]} ${className}`}
      {...props}
    />
  );
}

/** Nível de cabeçalho (`SectionCard`) ou de colunas (`KpiRow`) — alias para não repetir a union. */
type NumericLevel = 2 | 3 | 4;

export interface SectionCardProps {
  title?: string;
  description?: string;
  actions?: ReactNode;
  footer?: ReactNode;
  headingLevel?: NumericLevel;
  children: ReactNode;
  className?: string;
  bodyClassName?: string;
  /** Titulo e descricao na MESMA linha (feedback F1, 2a rodada): a Central de pendencias
   * ganha de volta a altura que a descricao ocupava numa linha propria. Default false — os
   * outros cartoes continuam empilhando titulo/descricao como antes. */
  inlineDescription?: boolean;
  /** Descricao fora do fluxo visual (feedback dono 12/10, simetria do Meu Dia): vira `title`
   * do cabecalho (tooltip nativo ao passar o mouse no titulo) e paragrafo `sr-only` (so leitor
   * de tela) — sem isto, uma descricao de 2 linhas empurra o corpo do cartao abaixo dos
   * irmaos da mesma fileira. Default false. */
  descriptionSrOnly?: boolean;
}

/** Classe do paragrafo de descricao do `SectionCard`, fora do componente para nao somar
 * complexidade cognitiva a ele (sonarjs) e para nao aninhar ternario (`descriptionSrOnly`
 * vence `inlineDescription`, que vence o padrao empilhado). */
function sectionCardDescriptionClassName(
  inlineDescription: boolean,
  descriptionSrOnly: boolean,
): string {
  if (descriptionSrOnly) return "sr-only";
  if (inlineDescription) return "min-w-0 max-w-[68ch] truncate type-aux text-text-soft";
  return "mt-0.5 max-w-[68ch] type-aux text-text-soft";
}

/** Cartão local — mesma anatomia do `SectionCard` do pacote compartilhado, sem o import. */
export function SectionCard({
  title,
  description,
  actions,
  footer,
  headingLevel = 2,
  children,
  className = "",
  bodyClassName = "",
  inlineDescription = false,
  descriptionSrOnly = false,
}: SectionCardProps) {
  const Heading = `h${headingLevel}` as "h2" | "h3" | "h4";
  const hasHead = Boolean(title || description || actions);
  const headGroupClassName = inlineDescription
    ? "flex min-w-0 flex-wrap items-baseline gap-x-2 gap-y-0.5"
    : "min-w-0";
  const descriptionClassName = sectionCardDescriptionClassName(
    inlineDescription,
    descriptionSrOnly,
  );
  // `title` nativo: na Central de pendencias/Briefing vai no paragrafo (inlineDescription,
  // texto truncado); na Minhas metas (descriptionSrOnly) vai no cabecalho, porque o paragrafo
  // em si fica `sr-only` e sem hover.
  const descriptionTitle = !descriptionSrOnly && inlineDescription ? description : undefined;
  const headingTitle = descriptionSrOnly ? description : undefined;
  return (
    <section
      className={`flex flex-col rounded-lg border border-border bg-surface shadow-sm ${className}`}
    >
      {hasHead ? (
        <div className="flex flex-wrap items-start justify-between gap-3 px-4 py-3.5 pb-0">
          <div className={headGroupClassName}>
            {title ? (
              <Heading className="type-card-title text-text" title={headingTitle}>
                {title}
              </Heading>
            ) : null}
            {description ? (
              <p className={descriptionClassName} title={descriptionTitle}>
                {description}
              </p>
            ) : null}
          </div>
          {actions ? <div className="flex flex-wrap items-center gap-2">{actions}</div> : null}
        </div>
      ) : null}
      <div className={`px-4 py-3.5 ${hasHead ? "pt-2.5" : ""} ${bodyClassName}`}>{children}</div>
      {footer ? <div className="border-t border-border px-4 py-2.5">{footer}</div> : null}
    </section>
  );
}

export interface EmptyStateProps {
  title: string;
  description: string;
  action?: ReactNode;
  className?: string;
}

/** Estado vazio local — mesma anatomia do `EmptyState` do pacote compartilhado, sem o import. */
export function EmptyState({ title, description, action, className = "" }: EmptyStateProps) {
  return (
    <div
      className={`flex flex-col items-center justify-center gap-1.5 rounded-lg border border-border bg-surface px-6 py-8 text-center ${className}`}
    >
      <h4 className="text-xs font-semibold text-text">{title}</h4>
      <p className="max-w-[52ch] type-aux text-text-soft">{description}</p>
      {action ? <div className="pt-2">{action}</div> : null}
    </div>
  );
}

export interface CompactEmptyStateProps {
  icon: LucideIcon;
  title: string;
  description: string;
  action?: ReactNode;
  className?: string;
}

/**
 * Estado vazio compacto — mesma informacao do `EmptyState` (titulo + descricao + acao), sem a
 * moldura tracejada de pagina inteira: icone a esquerda, texto e acao a direita numa linha so
 * (feedback F1, 2a rodada). Funil/origem/briefing dividem 190px de altura na linha 4; a
 * moldura cheia do `EmptyState` (`py-7` sozinho) ja tomava mais que isso.
 */
export function CompactEmptyState({
  icon: Icon,
  title,
  description,
  action,
  className = "",
}: CompactEmptyStateProps) {
  return (
    <div className={`flex flex-1 items-start gap-3 ${className}`}>
      <Icon aria-hidden className="mt-0.5 h-8 w-8 shrink-0 self-start text-text-muted" />
      {/* `self-stretch` ocupa a altura toda da linha (o `flex-1` do pai acima), sem mexer no
          alinhamento do icone, que continua no topo por `items-start` do pai — so assim o
          `mt-auto` abaixo tem altura de sobra para empurrar o botao ate o pe do cartao, e os
          quatro/tres cartoes da fileira ficam com o botao na mesma linha. */}
      <div className="flex min-w-0 flex-1 flex-col gap-1 self-stretch">
        <h4 className="type-sub-title text-text">{title}</h4>
        <p className="type-aux text-text-soft">{description}</p>
        {action ? <div className="mt-auto pt-1">{action}</div> : null}
      </div>
    </div>
  );
}

/** Esqueleto local — mesma anatomia do `SkeletonStack` do pacote compartilhado, sem o import. */
export function SkeletonStack({
  widths = ["70%", "45%", "85%"],
  className = "",
}: {
  widths?: string[];
  className?: string;
}) {
  return (
    <div className={`flex max-w-[420px] flex-col gap-2.5 ${className}`} role="status">
      <span className="type-aux text-text-muted">Carregando…</span>
      {widths.map((width, index) => (
        <div key={index} className="skeleton-line" style={{ width }} />
      ))}
    </div>
  );
}

/** Mini-gráfico local — porta de `Sparkline.tsx`, consumido por `KpiCard`. */
function normalizeSparkline(points: number[]): string {
  if (points.length === 0) return "";
  const min = Math.min(...points);
  const max = Math.max(...points);
  // Série constante (inclusive todo-zero) não tem variação para desenhar — sem esta guarda o
  // fallback nivelaria todo ponto na mesma altura, uma linha reta lida como "cartão cheio"
  // mesmo sem informação nenhuma por trás (mesmo achado do componente original).
  if (max === min) return "";
  const range = max - min;
  const stepX = 64 / (points.length - 1 || 1);
  return points
    .map((value, index) => {
      const x = index * stepX;
      const y = 20 - ((value - min) / range) * 18;
      return `${x.toFixed(1)},${y.toFixed(1)}`;
    })
    .join(" ");
}

const SPARKLINE_HEAD_POINTS = 3;

function Sparkline({ points, className = "" }: { points: number[]; className?: string }) {
  const allCoords = normalizeSparkline(points);
  const coords = allCoords ? allCoords.split(" ") : [];
  const headCoords = coords.slice(-SPARKLINE_HEAD_POINTS).join(" ");
  const last = points.length > 0 ? points[points.length - 1]! : 0;
  const lastCoord = coords.at(-1);

  return (
    <svg
      className={`h-[22px] w-full ${className}`}
      viewBox="0 0 64 22"
      preserveAspectRatio="none"
      aria-hidden="true"
    >
      {lastCoord ? (
        <>
          <polyline
            points={allCoords}
            fill="none"
            stroke="var(--neutral-300)"
            strokeWidth="2"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          <polyline
            points={headCoords}
            fill="none"
            stroke="var(--accent)"
            strokeWidth="2"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          <circle
            cx={Number(lastCoord.split(",")[0])}
            cy={Number(lastCoord.split(",")[1])}
            r="2.5"
            fill="var(--accent)"
            stroke="var(--surface)"
            strokeWidth="1.5"
          />
        </>
      ) : null}
      <title>{`Últimos ${points.length} pontos, valor atual ${last}`}</title>
    </svg>
  );
}

export interface KpiCardDelta {
  text: string;
  trend: "positivo" | "negativo" | "neutro";
}

const kpiDeltaTrendClasses: Record<KpiCardDelta["trend"], string> = {
  positivo: "text-success",
  negativo: "text-danger",
  neutro: "text-text-muted",
};

/** Ficha de indicador — porta de `KpiCard.tsx` (`KpiRow.tsx` do pacote), com `sparklinePoints`. */
export function KpiCard({
  label,
  value,
  scale,
  delta,
  caption,
  sparklinePoints,
}: {
  label: string;
  value: string;
  scale?: string;
  delta?: KpiCardDelta;
  caption?: string;
  sparklinePoints?: number[];
}) {
  return (
    <div className="flex flex-col gap-1 px-3 py-1">
      <span className="type-eyebrow text-text-muted">{label}</span>
      <div className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
        <span className="type-kpi text-text tabular-nums">
          {value}
          {scale ? (
            <span className="ml-1 font-sans text-xs font-medium text-text-muted">{scale}</span>
          ) : null}
        </span>
        {delta ? (
          <span className={`type-badge ${kpiDeltaTrendClasses[delta.trend]}`}>{delta.text}</span>
        ) : null}
      </div>
      {/* Legenda explica o numero, nao e etiqueta (feedback F1, 2a rodada: maiuscula mono
         lia como rotulo, nao como texto auxiliar — "erro de papel"). */}
      {caption ? <span className="type-aux text-text-soft">{caption}</span> : null}
      {/* A 1850x950 so sobra ~120px pra esta linha (feedback F1, 2a rodada); o sparkline some
         a partir de xl para nao estourar — numero e variacao ja carregam o essencial ali. */}
      {sparklinePoints ? <Sparkline points={sparklinePoints} className="mt-0.5 xl:hidden" /> : null}
    </div>
  );
}

/**
 * Faixa de indicadores — porta de `KpiRow.tsx`. Sem cartao por indicador (feedback F1, 2a
 * rodada, como no print): a separacao vira divisoria, mesma tecnica `divide-y`→`divide-x` da
 * faixa de pendencias (`PendingSection`, em `TodayPage.tsx`) pra nao sobrar borda solta quando
 * a grade quebra em 2 colunas antes do breakpoint de colunas cheias.
 */
export function KpiRow({ columns = 4, children }: { columns?: NumericLevel; children: ReactNode }) {
  const columnClasses: Record<NumericLevel, string> = {
    2: "grid-cols-2",
    3: "grid-cols-2 lg:grid-cols-3",
    4: "grid-cols-2 lg:grid-cols-4",
  };
  return (
    <div
      className={`grid divide-y divide-border lg:divide-y-0 lg:divide-x ${columnClasses[columns]}`}
    >
      {children}
    </div>
  );
}

export interface MeterTileProps {
  label: string;
  valueLabel: string;
  pct: number;
  caption: string;
  className?: string;
}

/** Barra de progresso de meta — porta de `MeterTile` (`Sparkline.tsx` do pacote). */
export function MeterTile({ label, valueLabel, pct, caption, className = "" }: MeterTileProps) {
  const clampedPct = Math.min(100, Math.max(0, pct));
  return (
    <div
      className={`flex flex-col gap-1.5 rounded-lg border border-border bg-surface px-3 py-2.5 shadow-sm ${className}`}
    >
      <div className="flex items-baseline justify-between">
        <span className="type-eyebrow text-text-muted">{label}</span>
        <span className="type-body font-semibold text-text">{valueLabel}</span>
      </div>
      <div
        className="h-1.5 overflow-hidden rounded-full bg-mist"
        role="progressbar"
        aria-valuenow={clampedPct}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-label={label}
      >
        <div className="h-full rounded-full bg-accent" style={{ width: `${clampedPct}%` }} />
      </div>
      <span className="type-badge text-text-muted">{caption}</span>
    </div>
  );
}

export type CheckboxProps = Omit<InputHTMLAttributes<HTMLInputElement>, "type" | "size">;

const CHECKBOX_CIRCLE_PATH =
  "M 9 1 C 13.418 1 17 4.582 17 9 C 17 13.418 13.418 17 9 17 C 4.582 17 1 13.418 1 9 C 1 4.582 4.582 1 9 1 Z";
const CHECKBOX_CIRCLE_LENGTH = 50.27; // 2·π·8, raio do círculo
const CHECKBOX_CHECK_LENGTH = 22;
const CHECKBOX_CHECK_HIDDEN_OFFSET = 66;
const CHECKBOX_CHECK_VISIBLE_OFFSET = 42;

/** Checkbox local — porta de `Checkbox.tsx` do pacote compartilhado, sem o import. */
export const Checkbox = forwardRef<HTMLInputElement, CheckboxProps>(function Checkbox(
  { id, className = "", disabled, checked, defaultChecked, onChange, ...props },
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
    <span className={`group relative inline-flex h-[18px] w-[18px] flex-shrink-0 ${className}`}>
      <input
        ref={ref}
        id={inputId}
        type="checkbox"
        disabled={disabled}
        checked={isControlled ? checked : undefined}
        defaultChecked={!isControlled ? defaultChecked : undefined}
        onChange={handleChange}
        // O alvo é 24x24, o desenho continua 18x18: o `<input>` invisível é quem recebe o
        // toque, esticá-lo 3px para cada lado dá o mínimo do WCAG 2.5.8 sem mudar um pixel
        // do que aparece na tela.
        className="absolute -inset-[3px] z-[2] cursor-pointer opacity-0 disabled:cursor-not-allowed text-xs"
        {...props}
      />
      <label
        htmlFor={inputId}
        className={`pointer-events-none absolute inset-0 flex items-center justify-center rounded-full before:absolute before:-inset-[15px] before:rounded-full before:bg-ink/[0.04] before:opacity-0 before:transition-opacity before:content-[''] group-hover:before:opacity-100 ${disabled ? "opacity-45" : ""}`}
      >
        <svg
          width="18"
          height="18"
          viewBox="0 0 18 18"
          aria-hidden="true"
          className={`relative z-[1] fill-none [stroke-linecap:round] [stroke-linejoin:round] [stroke-width:1.5px] transition-colors ${
            isChecked ? "stroke-accent" : "stroke-border-strong group-hover:stroke-accent"
          }`}
        >
          <path
            d={CHECKBOX_CIRCLE_PATH}
            style={{
              strokeDasharray: CHECKBOX_CIRCLE_LENGTH,
              strokeDashoffset: isChecked ? CHECKBOX_CIRCLE_LENGTH : 0,
              transition: "stroke-dashoffset 0.3s linear",
            }}
          />
          <polyline
            points="1 9 7 14 15 4"
            style={{
              strokeDasharray: CHECKBOX_CHECK_LENGTH,
              strokeDashoffset: isChecked
                ? CHECKBOX_CHECK_VISIBLE_OFFSET
                : CHECKBOX_CHECK_HIDDEN_OFFSET,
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

/*
 * ─── Gráficos ────────────────────────────────────────────────────────────────
 *
 * Ordem de consumo da paleta por POSIÇÃO (1,2,3…), cíclica — usada por pizza e funil, mesma
 * separação do pacote compartilhado (`DISTRIBUTION_COLORS` em `PieChart.tsx`,
 * `PIPELINE_FUNNEL_COLORS` em `FunnelChart.tsx` — valores idênticos, mantidos como constantes
 * independentes lá por este motivo documentado).
 */
const CHART_COLOR_CYCLE = [
  "var(--chart-1)",
  "var(--chart-2)",
  "var(--chart-3)",
  "var(--chart-4)",
  "var(--chart-5)",
  "var(--chart-6)",
];

/**
 * Defeito medido (dono, 13/10): a legenda de "Origem das oportunidades" mostrava o slug cru
 * do `LeadOrigin` (`api/leads.ts`) — `importacao`, `api`, `whatsapp`… Mesmos 9 rótulos humanos
 * já usados em `ORIGIN_OPTIONS` (`pages/leads/CreateLeadDialog.tsx`), copiados aqui (sem
 * import cross-page) porque este componente é local a `today/ui.tsx`.
 */
const ORIGIN_LABELS: Record<string, string> = {
  whatsapp: "WhatsApp",
  formulario: "Formulário",
  email: "E-mail",
  evento: "Evento",
  indicacao: "Indicação",
  importacao: "Importação",
  api: "API",
  integracao: "Integração",
  manual: "Manual",
};

/** Fallback defensivo para qualquer chave que o backend crie antes da UI ganhar o rótulo. */
function humanizeOriginLabel(raw: string): string {
  const conhecido = ORIGIN_LABELS[raw];
  if (conhecido) return conhecido;
  const texto = raw.replace(/[_-]+/g, " ").trim();
  return texto.length > 0 ? texto.charAt(0).toUpperCase() + texto.slice(1) : raw;
}

function defaultFormatBRL(value: number): string {
  return value.toLocaleString("pt-BR", {
    style: "currency",
    currency: "BRL",
    maximumFractionDigits: 0,
  });
}

export interface DistributionSlice {
  key: string;
  label: string;
  value: number;
}

/**
 * Pizza "pinwheel" — porta direta de `PieChart.tsx`/`DistributionPieChart` do pacote. Cada
 * fatia é um `<Pie>` independente com raio interno fixo e raio externo crescente por posição
 * na ordem ascendente de valor (mecânica real do componente original, não é uma pizza comum).
 * Legenda própria em divs (não a auto-detecção do `Legend` do recharts): com N `<Pie>` de 1
 * fatia cada, a heurística nativa não resolve os rótulos corretamente — mesmo achado já
 * registrado no pacote.
 */
export function DistributionPieChart({
  slices,
  formatValue = defaultFormatBRL,
  className,
  size = 260,
}: {
  slices: DistributionSlice[];
  formatValue?: (value: number) => string;
  className?: string;
  /** Lado do quadrado no MOBILE (coluna única), em px — 260 é o tamanho original; o Meu
   * Dia passa 132. A partir de `sm` o layout vira LINHA (grafico | legenda) e o quadrado
   * passa a usar a altura real do cartão (`sm:h-full` + `aspect-square`), que hoje é
   * maior que este valor — ver nota de 13/10, 2ª rodada, abaixo. */
  size?: number;
}) {
  // Defeito medido (dono, 13/10, 1ª rodada): o SVG travava em 132×132 — o `aspect-square
  // w-full` dependia do pai resolver uma largura percentual dentro de um flex
  // `items-center` (cross-axis "hug", não "stretch"), e o `ResponsiveContainer` do
  // recharts não tinha o que medir.
  //
  // Defeito medido (dono, 13/10, 2ª rodada): a correção da 1ª rodada tirou o pai 0×0 mas
  // FIXOU o quadrado em exatamente `size` (132px = 22% do cartão de 591px) — trocou um
  // sintoma por outro, e a fatia ainda encostava na borda do viewBox (raio fixo em px,
  // ver `outerRadiusPctFor` abaixo). Agora, a partir de `sm`, o layout vira LINHA
  // (gráfico à esquerda, legenda à direita) e o quadrado usa `sm:h-full` — a altura REAL
  // do cartão (definida pelo `flex-1` do corpo do `SectionCard` em `TodayPage.tsx`), com
  // `aspect-square` derivando a largura dessa altura. CSS puro, sem JS de medição: a
  // variável `--pie-size` só alimenta o fallback de telas estreitas (`size`, via
  // `h-[var(--pie-size)]`), que o `sm:h-full`/`sm:w-auto` sobrescreve em telas largas —
  // inline `style` teria especificidade maior que qualquer classe `sm:` e nunca seria
  // sobrescrito, por isso o valor entra como variável CSS, não como `width`/`height`
  // diretos no `style`.
  const total = slices.reduce((sum, d) => sum + d.value, 0);
  if (slices.length === 0 || total <= 0) return null;

  const data = slices.map((slice, index) => ({
    ...slice,
    color: CHART_COLOR_CYCLE[index % CHART_COLOR_CYCLE.length]!,
  }));

  // Ordem ascendente por valor (a menor fatia primeiro): é essa ordem que dirige o raio
  // externo crescente. `slice()` antes de `sort()` para não mutar o array recebido via prop.
  const ordenadas = data.slice().sort((a, b) => a.value - b.value);
  const n = ordenadas.length;
  // Defeito medido (dono, 13/10, 2ª rodada): raio em PX fixo (30 interno, 50+10×índice no
  // externo) foi desenhado para poucas categorias — com as 9 origens reais, a maior fatia
  // (índice 8) chegava a outerRadius 130, exatamente metade de um contêiner de 260px: ZERO
  // margem, encostando na borda em qualquer tamanho de quadrado (o defeito não dependia só
  // do tamanho, dependia do NÚMERO de fatias). Percentual — que o recharts resolve sempre
  // relativo à metade do menor lado do contêiner — interpolado pelo número real de fatias
  // (não mais um incremento fixo) garante 8% de margem sempre, com qualquer `n`.
  const innerRadiusPct = "20%";
  const MIN_OUTER_PCT = 45;
  const MAX_OUTER_PCT = 92;
  const outerRadiusPctFor = (index: number) => {
    const fracao = n <= 1 ? 1 : index / (n - 1);
    return `${(MIN_OUTER_PCT + (MAX_OUTER_PCT - MIN_OUTER_PCT) * fracao).toFixed(1)}%`;
  };

  // Soma de prefixo pura (sem acumulador mutável durante o render): cada fatia começa onde a
  // anterior terminou, e o próprio array acumula o resultado em vez de uma variável reatribuída.
  const arcos = ordenadas.reduce<
    Array<{
      slice: (typeof ordenadas)[number];
      index: number;
      startAngle: number;
      endAngle: number;
    }>
  >((acc, slice, index) => {
    const startAngle = index === 0 ? 0 : acc[index - 1]!.endAngle;
    const endAngle = startAngle + (slice.value / total) * 360;
    return [...acc, { slice, index, startAngle, endAngle }];
  }, []);

  return (
    <div
      className={`flex w-full flex-col items-center gap-3 sm:h-full sm:flex-row sm:items-stretch ${className ?? ""}`}
    >
      <div
        className="aspect-square h-[var(--pie-size)] w-[var(--pie-size)] shrink-0 [&_.recharts-text]:fill-surface sm:h-full sm:w-auto"
        style={{ "--pie-size": `${size}px` } as CSSProperties}
      >
        <ResponsiveContainer width="100%" height="100%">
          <RechartsPieChart>
            <Tooltip
              content={({ active, payload }) => {
                if (!active || !payload || payload.length === 0) return null;
                const slice = payload[0]?.payload as DistributionSlice | undefined;
                return (
                  <div className="flex min-w-[8rem] items-center justify-between gap-3 rounded-lg border border-border bg-surface px-2.5 py-1.5 font-sans type-aux shadow-sm">
                    <span className="text-text-muted">
                      {humanizeOriginLabel(slice?.label ?? "")}
                    </span>
                    <span className="font-mono font-medium text-text tabular-nums">
                      {formatValue(Number(slice?.value ?? 0))}
                    </span>
                  </div>
                );
              }}
            />
            {arcos.map(({ slice, index, startAngle, endAngle }) => (
              <Pie
                key={slice.key}
                data={[slice]}
                nameKey="label"
                dataKey="value"
                innerRadius={innerRadiusPct}
                outerRadius={outerRadiusPctFor(index)}
                cornerRadius={4}
                startAngle={startAngle}
                endAngle={endAngle}
              >
                <Cell fill={slice.color} />
                <LabelList
                  dataKey="value"
                  stroke="none"
                  fontSize={10}
                  fontWeight={500}
                  fill="currentColor"
                  formatter={() => `${Math.round((slice.value / total) * 100)}%`}
                />
              </Pie>
            ))}
          </RechartsPieChart>
        </ResponsiveContainer>
      </div>
      {/* Grade (não `flex-wrap` solto): com 9 origens reais a quebra de linha era
         imprevisível — 2 colunas (3 a partir de `sm`) alinham item com item. Rótulo humano
         via `humanizeOriginLabel`; `truncate` + `title` cobre o nome mais longo
         ("Integração") sem forçar a legenda a crescer o cartão. A partir de `sm` a legenda
         fica ao LADO do gráfico (`sm:flex-1`), não mais embaixo — ver nota de layout acima. */}
      <div className="grid w-full min-w-0 grid-cols-2 gap-x-3 gap-y-1 sm:flex-1 sm:grid-cols-3 sm:self-center">
        {data.map((d) => {
          const rotulo = humanizeOriginLabel(d.label);
          return (
            <span
              key={d.key}
              title={rotulo}
              className="flex min-w-0 items-center gap-1.5 font-sans type-aux text-text-muted"
            >
              <span
                className="h-2 w-2 shrink-0 rounded-[2px]"
                style={{ backgroundColor: d.color }}
              />
              <span className="truncate">{rotulo}</span>
            </span>
          );
        })}
      </div>
    </div>
  );
}

export interface PipelineFunnelStage {
  key: string;
  label: string;
  /** Valor em R$ — dirige a largura/percentual do funil. */
  value: number;
}

const FUNNEL_GAP_PCT = 1.2;

/** Curva do segmento do funil — mesma proporção (0.44×escala) de `hSegmentPath` no pacote. */
function caminhoDoSegmento(
  normStart: number,
  normEnd: number,
  segW: number,
  alturaRef: number,
): string {
  const my = alturaRef / 2;
  const h0 = normStart * alturaRef * 0.44;
  const h1 = normEnd * alturaRef * 0.44;
  const cx0 = segW * 0.55;
  const topo = `M 0 ${my - h0} C ${cx0} ${my - h0}, ${segW - cx0} ${my - h1}, ${segW} ${my - h1}`;
  const base = `L ${segW} ${my + h1} C ${segW - cx0} ${my + h1}, ${cx0} ${my + h0}, 0 ${my + h0}`;
  return `${topo} ${base} Z`;
}

/**
 * Funil de conversão — porta de `PipelineFunnelChart`/`FunnelChart.tsx` do pacote, SEM a
 * animação de entrada e de hover em `motion/react` (dependência do pacote, não de `apps/web`).
 * Geometria idêntica (curva, 3 camadas, gradiente por estágio, pílula de percentual), layout
 * num único `<svg>` com `viewBox` fixo: a curva é uma proporção entre largura e altura do
 * segmento, não depende de medir pixel real do container. O esmaecimento no hover troca de
 * opacidade direto via estado do React, sem `spring`.
 */
export function PipelineFunnelChart({
  stages,
  formatValue = defaultFormatBRL,
  className,
}: {
  stages: PipelineFunnelStage[];
  formatValue?: (value: number) => string;
  className?: string;
}) {
  const gradientBaseId = useId();
  const [hoveredIndex, setHoveredIndex] = useState<number | null>(null);

  if (stages.length === 0) return null;

  // Defeito medido (dono, 13/10, 2ª rodada): a altura virou "3 / 1" (ver nota no `style`
  // abaixo) mas o viewBox continuava "1000 100" (proporção 10:1) — com
  // `preserveAspectRatio="none"`, o SVG estica os dois eixos para preencher a caixa
  // IGNORANDO a proporção do viewBox; 10:1 esticado em 3:1 é ~3,3x mais na vertical que no
  // horizontal (medido: 557×186 real contra 1000×100 de viewBox), o mesmo tipo de distorção
  // que o Sparkline tinha. REF_W passa a ser REF_H×3 — viewBox e caixa renderizada com a
  // MESMA proporção — e `preserveAspectRatio="none"` sai: com as proporções iguais ele não
  // fazia mais nada (escala uniforme nos dois eixos de qualquer jeito); sem ele, se o
  // `minHeight: 9rem` alguma vez forçar uma proporção diferente de 3:1 no mobile, o SVG
  // encolhe mantendo a forma (letterbox) em vez de esticar/distorcer de novo.
  const REF_H = 100;
  const REF_W = REF_H * 3;
  const n = stages.length;
  const max = Math.max(...stages.map((s) => s.value)) || 1;
  const norms = stages.map((s) => s.value / max);
  const totalGap = FUNNEL_GAP_PCT * (n - 1);
  const segW = (REF_W - totalGap) / n;
  const layers = [0.65, 0.825, 1];

  return (
    <>
      <ul className="flex flex-col gap-1.5 sm:hidden" aria-label="Funil por etapa">
        {stages.map((stage) => (
          <li key={stage.key} className="flex flex-col gap-1">
            <span className="flex items-baseline justify-between gap-2 type-aux">
              <span className="min-w-0 break-words text-text-muted">{stage.label}</span>
              <span className="whitespace-nowrap font-medium text-text tabular-nums">
                {formatValue(stage.value)}
              </span>
            </span>
            <span className="h-1.5 rounded-full bg-mist">
              <span
                className="block h-full rounded-full bg-accent"
                style={{ width: `${Math.round((stage.value / max) * 100)}%` }}
              />
            </span>
          </li>
        ))}
      </ul>
      <div
        className={`relative w-full select-none max-sm:hidden ${className ?? ""}`}
        // Defeito medido (dono, 13/10): a proporção "12 / 1" dava 72px de altura num cartão
        // de 237px — a comentário antigo já dizia "190px pra funil/origem/briefing" mas a
        // proporção nunca entregava isso. "3 / 1" repõe ~190px na largura real do cartão
        // (~590px a 1850px de tela); `minHeight: 9rem` (144px) é o piso no mobile, onde a
        // largura encolhe e "3 / 1" sozinho ficaria raso demais para o texto caber.
        style={{ aspectRatio: "3 / 1", minHeight: "9rem" }}
      >
        <svg
          aria-hidden="true"
          className="absolute inset-0 h-full w-full overflow-visible"
          viewBox={`0 0 ${REF_W} ${REF_H}`}
        >
          <defs>
            {stages.map((stage, index) => {
              const from = CHART_COLOR_CYCLE[index % CHART_COLOR_CYCLE.length]!;
              const to = CHART_COLOR_CYCLE[(index + 1) % CHART_COLOR_CYCLE.length]!;
              return (
                <linearGradient
                  key={stage.key}
                  id={`${gradientBaseId}-${index}`}
                  x1="0"
                  x2="1"
                  y1="0"
                  y2="0"
                >
                  <stop offset="0%" stopColor={from} />
                  <stop offset="100%" stopColor={to} />
                </linearGradient>
              );
            })}
          </defs>
          {stages.map((stage, index) => {
            const normStart = norms[index] ?? 0;
            const normEnd = norms[Math.min(index + 1, n - 1)] ?? 0;
            const x = (segW + FUNNEL_GAP_PCT) * index;
            const dimmed = hoveredIndex !== null && hoveredIndex !== index;
            return (
              <g key={stage.key} transform={`translate(${x}, 0)`} opacity={dimmed ? 0.4 : 1}>
                {layers.map((escala, camada) => (
                  <path
                    key={camada}
                    d={caminhoDoSegmento(normStart, normEnd, segW, REF_H * escala)}
                    transform={`translate(0, ${(REF_H * (1 - escala)) / 2})`}
                    fill={
                      camada === layers.length - 1
                        ? `url(#${gradientBaseId}-${index})`
                        : CHART_COLOR_CYCLE[index % CHART_COLOR_CYCLE.length]
                    }
                    opacity={0.18 + (camada / (layers.length - 1)) * 0.65}
                  />
                ))}
              </g>
            );
          })}
        </svg>
        <div className="absolute inset-0 flex" style={{ gap: `${FUNNEL_GAP_PCT}%` }}>
          {stages.map((stage, index) => {
            const pct = Math.round((stage.value / max) * 100);
            return (
              <div
                key={stage.key}
                className="flex min-w-0 flex-1 cursor-pointer flex-col items-center justify-center"
                onMouseEnter={() => setHoveredIndex(index)}
                onMouseLeave={() => setHoveredIndex(null)}
                style={{ opacity: hoveredIndex !== null && hoveredIndex !== index ? 0.4 : 1 }}
              >
                {/* Defeito medido (dono, 13/10, 1ª rodada): o texto ficava direto sobre o
                 gradiente colorido do segmento — `text-text`/`text-text-muted` têm
                 contraste pensado para fundo `bg-surface`, não para uma faixa que muda de
                 cor por estágio. Chip opaco (`bg-surface`) atrás do texto garante AA com
                 qualquer cor de segmento por baixo, igual a pílula do percentual já fazia.
                 Tipografia do censo (`type-body`/`type-eyebrow`/`type-badge`), sem
                 `text-xs` cru.
                 Defeito medido (dono, 13/10, 2ª rodada): "nenhum texto ultrapassando a
                 direita do SVG" — `whitespace-nowrap` sem limite deixava um valor longo
                 (ex. moeda de 7 dígitos) vazar pela direita na última etapa, que tem o
                 segmento mais estreito. `min-w-0` no item (acima) + `max-w-full truncate`
                 no chip fazem o texto cortar com reticência dentro do próprio segmento, em
                 vez de vazar — sem tocar no FORMATO do número. */}
                <span className="flex h-[max(18%,1.75rem)] w-full items-end justify-center">
                  <span className="max-w-full truncate rounded bg-surface px-1.5 py-0.5 font-sans type-body text-text shadow-sm">
                    {formatValue(stage.value)}
                  </span>
                </span>
                <span className="whitespace-nowrap rounded-full bg-text px-3 py-1 font-sans type-badge text-surface shadow-sm">
                  {pct}%
                </span>
                <span className="flex h-[max(18%,1.5rem)] w-full items-start justify-center">
                  <span className="max-w-full truncate rounded bg-surface px-1.5 py-0.5 font-sans type-eyebrow text-text-muted shadow-sm">
                    {stage.label}
                  </span>
                </span>
              </div>
            );
          })}
        </div>
      </div>
    </>
  );
}
