import { useState } from "react";
import type {
  ButtonHTMLAttributes,
  ChangeEvent,
  InputHTMLAttributes,
  ReactNode,
  TextareaHTMLAttributes,
} from "react";
import { Dialog as RadixDialog, Select as RadixSelect, Tabs as RadixTabs } from "radix-ui";
import { X } from "lucide-react";
import {
  CartesianGrid,
  Line,
  LineChart as RechartsLineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";

/*
 * Fase 3 do refactor de interface (doc VOCABULARIO-DE-CLASSES.md): classes Tailwind inline,
 * sem o pacote `design-system` — mesma tecnica ja usada em pages/products/ui.tsx e
 * pages/pipeline/ui.tsx. Aqui entram so os blocos que o lote Administracao consome
 * (selo, botao, campo, select, dialogo, abas, cartao de secao, estado vazio, pilha de
 * carregamento e o grafico de linha de CPU/memoria) — porta direta de Badge.tsx/Button.tsx/
 * Field.tsx/Input.tsx/Select.tsx/Dialog.tsx/Tabs.tsx/SectionCard.tsx/EmptyState.tsx/
 * Skeleton.tsx/LineChart.tsx do pacote, sem o `ChartContainer` generico (aqui so ha um
 * consumidor por grafico, nao precisa do contexto de config por `data-chart`). `Tabs` sai sem
 * a camada de animacao (`motion/react`, que nao e dependencia direta de `apps/web` — mesma
 * lacuna ja registrada em pages/opportunities/OpportunityDetailPage.tsx). `Select` segue a
 * mesma correcao de vocabulario ja feita em pages/products/ui.tsx (`h-[38px] rounded-lg
 * border-border-strong`, vocabulario E) — a versao do pacote ainda usa `h-8 rounded-ds` com a
 * borda fraca, o defeito medido em `/app/admin/organization`.
 */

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

/** Selo — mesma anatomia (ponto + rotulo) do `Badge` do pacote compartilhado, sem o import. */
export function Badge({ variant, children }: { variant: BadgeVariant; children: ReactNode }) {
  return (
    <span
      className={`inline-flex h-[22px] items-center gap-1.5 rounded-full px-2.5 font-sans text-xs font-semibold ${badgeToneClasses[variant]}`}
    >
      <span className={`h-1.5 w-1.5 flex-shrink-0 rounded-full ${badgeDotClasses[variant]}`} />
      {children}
    </span>
  );
}

/**
 * Checkbox animado — porta de `Checkbox.tsx` do pacote compartilhado, mesma anatomia e mesmo
 * achado de acessibilidade ja usado em `pages/integrations/ui.tsx` (`<input>` sobreposto por
 * `opacity-0` em vez de `display:none`). Unico consumidor desta pasta: o interruptor de
 * "permitir aprovacao de desconto acima do teto" em `AdminCommercialRulesPage.tsx`.
 */
const CHECKBOX_CIRCLE_PATH =
  "M 9 1 C 13.418 1 17 4.582 17 9 C 17 13.418 13.418 17 9 17 C 4.582 17 1 13.418 1 9 C 1 4.582 4.582 1 9 1 Z";
const CHECKBOX_CIRCLE_LENGTH = 50.27; // 2·π·8, raio do circulo reconstruido
const CHECKBOX_CHECK_LENGTH = 22;
const CHECKBOX_CHECK_HIDDEN_OFFSET = 66;
const CHECKBOX_CHECK_VISIBLE_OFFSET = 42;

export function Checkbox({
  id,
  checked,
  disabled,
  onChange,
}: {
  id: string;
  checked: boolean;
  disabled?: boolean;
  onChange: (event: ChangeEvent<HTMLInputElement>) => void;
}) {
  return (
    <span className="group relative inline-flex h-[18px] w-[18px] flex-shrink-0">
      <input
        id={id}
        type="checkbox"
        checked={checked}
        disabled={disabled}
        onChange={onChange}
        className="absolute -inset-[3px] z-[2] cursor-pointer opacity-0 disabled:cursor-not-allowed"
      />
      <span
        className={`pointer-events-none absolute inset-0 flex items-center justify-center rounded-full ${disabled ? "opacity-45" : ""}`}
      >
        <svg
          width="18"
          height="18"
          viewBox="0 0 18 18"
          aria-hidden="true"
          className={`relative z-[1] fill-none [stroke-linecap:round] [stroke-linejoin:round] [stroke-width:1.5px] transition-colors ${checked ? "stroke-accent" : "stroke-border-strong group-hover:stroke-accent"}`}
        >
          <path
            d={CHECKBOX_CIRCLE_PATH}
            style={{
              strokeDasharray: CHECKBOX_CIRCLE_LENGTH,
              strokeDashoffset: checked ? CHECKBOX_CIRCLE_LENGTH : 0,
              transition: "stroke-dashoffset 0.3s linear",
            }}
          />
          <polyline
            points="1 9 7 14 15 4"
            style={{
              strokeDasharray: CHECKBOX_CHECK_LENGTH,
              strokeDashoffset: checked
                ? CHECKBOX_CHECK_VISIBLE_OFFSET
                : CHECKBOX_CHECK_HIDDEN_OFFSET,
              transition: checked
                ? "stroke-dashoffset 0.2s linear 0.15s"
                : "stroke-dashoffset 0.2s linear",
            }}
          />
        </svg>
      </span>
    </span>
  );
}

/** Rotulo do campo — escala de rotulo (texto curto, nunca a escala de secao). */
export function Field({
  label,
  htmlFor,
  help,
  error,
  className,
  children,
}: {
  label: string;
  htmlFor: string;
  help?: string;
  error?: boolean;
  className?: string;
  children: ReactNode;
}) {
  return (
    <div className={`flex max-w-80 flex-col gap-1.5 ${className ?? ""}`}>
      <label htmlFor={htmlFor} className="font-sans text-xs font-medium text-text-soft">
        {label}
      </label>
      {children}
      {help ? (
        <span className={`font-sans text-xs ${error ? "text-danger" : "text-text-muted"}`}>
          {help}
        </span>
      ) : null}
    </div>
  );
}

export interface InputProps extends InputHTMLAttributes<HTMLInputElement> {
  error?: boolean;
}

/** Campo de formulario — vocabulario E (`h-[38px] rounded-lg border border-border-strong`). */
export function Input({ error, className, ...props }: InputProps) {
  return (
    <input
      className={`h-[38px] rounded-lg border bg-surface px-2.5 font-sans text-sm text-text focus:border-accent ${error ? "border-danger" : "border-border-strong"} ${className ?? ""}`}
      {...props}
    />
  );
}

export interface TextareaProps extends TextareaHTMLAttributes<HTMLTextAreaElement> {
  error?: boolean;
}

/** Campo de texto multi-linha — mesma anatomia do `Input` acima, sem altura fixa (ver `pages/reports/ui.tsx`). */
export function Textarea({ error, className, rows = 3, ...props }: TextareaProps) {
  return (
    <textarea
      rows={rows}
      className={`rounded-lg border bg-surface px-2.5 py-2 font-sans text-sm text-text focus:border-accent ${error ? "border-danger" : "border-border-strong"} ${className ?? ""}`}
      {...props}
    />
  );
}

export interface SelectOption {
  value: string;
  label: string;
}

/** Select — vocabulario E, a mesma correcao de pages/products/ui.tsx (ver comentario do topo). */
export function Select({
  id,
  value,
  onValueChange,
  options,
  disabled,
  "aria-label": ariaLabel,
  className,
}: {
  id?: string;
  value?: string;
  onValueChange?: (value: string) => void;
  options: SelectOption[];
  disabled?: boolean;
  "aria-label"?: string;
  className?: string;
}) {
  return (
    <RadixSelect.Root value={value} onValueChange={onValueChange} disabled={disabled}>
      <RadixSelect.Trigger
        id={id}
        aria-label={ariaLabel}
        className={`flex h-[38px] w-full items-center justify-between gap-2 rounded-lg border border-border-strong bg-surface px-2.5 font-sans text-sm text-text data-[placeholder]:text-text-muted focus:border-accent disabled:cursor-not-allowed disabled:opacity-45 ${className ?? ""}`}
      >
        <RadixSelect.Value />
        <RadixSelect.Icon>
          <SelectChevronIcon />
        </RadixSelect.Icon>
      </RadixSelect.Trigger>
      <RadixSelect.Portal>
        <RadixSelect.Content
          position="popper"
          sideOffset={4}
          className="z-50 overflow-hidden rounded-lg border border-border bg-surface font-sans text-sm text-text shadow-sm"
        >
          <RadixSelect.Viewport className="p-1">
            {options.map((option) => (
              <RadixSelect.Item
                key={option.value}
                value={option.value}
                className="flex cursor-pointer items-center justify-between rounded px-2.5 py-1.5 outline-none data-[highlighted]:bg-mist data-[state=checked]:font-semibold"
              >
                <RadixSelect.ItemText>{option.label}</RadixSelect.ItemText>
                <RadixSelect.ItemIndicator>
                  <SelectCheckIcon />
                </RadixSelect.ItemIndicator>
              </RadixSelect.Item>
            ))}
          </RadixSelect.Viewport>
        </RadixSelect.Content>
      </RadixSelect.Portal>
    </RadixSelect.Root>
  );
}

function SelectChevronIcon() {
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

function SelectCheckIcon() {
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

export type ButtonVariant = "primary" | "secondary" | "ghost" | "danger";

const buttonVariantClasses: Record<ButtonVariant, string> = {
  primary:
    "border-transparent bg-brand-action text-brand-action-contrast hover:bg-brand-action-hover shadow-sm",
  secondary: "border-border-strong bg-surface text-text hover:bg-neutral-100",
  // Terceira variante (Pipelines/Duplicatas/Atualizacoes): acao secundaria dentro de uma linha
  // ja densa (mover/editar/ativar etapa, "escolher" numa comparacao), mesma anatomia de
  // pages/tasks/ui.tsx e pages/meetings/ui.tsx.
  ghost: "border-transparent bg-transparent text-accent hover:bg-mist",
  // Quarta variante (Usuarios e equipes): acao destrutiva (desativar/remover equipe ou
  // usuario), mesma anatomia de pages/approvals/ui.tsx ("Rejeitar").
  danger: "border-danger bg-surface text-danger hover:bg-danger-bg",
};

/** Botao — mesma anatomia ja usada em CreateProductDialog.tsx/pages/pipeline/ui.tsx, com a
 * segunda e terceira variante que este lote precisa (acoes nao-destrutivas como "Testar
 * conexao" e acoes densas em linha de tabela). */
export function Button({
  variant = "primary",
  className,
  type = "button",
  ...props
}: ButtonHTMLAttributes<HTMLButtonElement> & { variant?: ButtonVariant }) {
  return (
    <button
      type={type}
      className={`inline-flex h-10 items-center gap-1.5 rounded-lg border px-3.5 text-sm font-semibold transition-colors disabled:cursor-not-allowed disabled:opacity-45 ${buttonVariantClasses[variant]} ${className ?? ""}`}
      {...props}
    />
  );
}

/**
 * Cartao de bloco — porta de `SectionCard.tsx`. `density` so existe porque Saude do Sistema
 * usa os cartoes compactos dos indicadores; o padrao (`confortavel`) e o das demais telas.
 * `headingLevel` (padrao 4, o nivel ja usado por toda tela deste lote que nao o informa)
 * existe para a Privacidade aninhar um sub-bloco ("Regras estruturais reais") dentro da
 * hierarquia de titulo da pagina, igual `DetailCard.tsx`/`AdminAiRunsPage.tsx` ja fazem com o
 * `SectionCard` do pacote.
 */
export function SectionCard({
  title,
  description,
  density = "confortavel",
  headingLevel = 4,
  actions,
  children,
  className,
  bodyClassName,
}: {
  title?: string;
  /** Uma linha explicando o bloco, sob o titulo — unico consumidor desta pasta: Politica de senha. */
  description?: string;
  density?: "confortavel" | "compacta";
  headingLevel?: 2 | 3 | 4;
  actions?: ReactNode;
  children: ReactNode;
  /** Classes do cartao inteiro — unico consumidor: Autonomia (`min-w-0`, ver o comentario lá). */
  className?: string;
  bodyClassName?: string;
}) {
  const Heading = `h${headingLevel}` as "h2" | "h3" | "h4";
  const padding = density === "compacta" ? "px-3 py-2.5" : "px-4 py-3.5";
  const hasHead = Boolean(title || description || actions);
  return (
    <section
      className={`flex flex-col rounded-lg border border-border bg-surface shadow-sm ${className ?? ""}`}
    >
      {hasHead ? (
        <div className={`flex flex-wrap items-start justify-between gap-3 ${padding} pb-0`}>
          <div className="min-w-0">
            {title ? (
              <Heading className="font-sans text-[13px] font-semibold text-text">{title}</Heading>
            ) : null}
            {description ? (
              <p className="mt-0.5 max-w-[68ch] font-sans text-xs text-text-soft">{description}</p>
            ) : null}
          </div>
          {actions ? <div className="flex flex-wrap items-center gap-2">{actions}</div> : null}
        </div>
      ) : null}
      <div className={`${padding} ${hasHead ? "pt-2.5" : ""} ${bodyClassName ?? ""}`}>
        {children}
      </div>
    </section>
  );
}

/** Estado vazio — porta de `EmptyState.tsx`. */
export function EmptyState({ title, description }: { title: string; description: string }) {
  return (
    <div className="flex flex-col items-start gap-2 rounded-lg border border-dashed border-border bg-neutral-50 px-6 py-7">
      <h4 className="font-sans text-sm font-semibold text-text">{title}</h4>
      <p className="max-w-[46ch] font-sans text-sm text-text-soft">{description}</p>
    </div>
  );
}

/** Pilha de linhas de carregamento — porta de `Skeleton.tsx` (`SkeletonStack`). */
export function SkeletonStack() {
  return (
    <div className="flex max-w-[420px] flex-col gap-2.5" aria-live="polite" aria-busy="true">
      {["30%", "70%", "50%"].map((width) => (
        <div key={width} className="skeleton-line" style={{ width }} />
      ))}
    </div>
  );
}

export interface DialogProps {
  trigger?: ReactNode;
  title: string;
  description?: string;
  children?: ReactNode;
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
}

/** Modal — vocabulario C, a unica excecao ao raio de 8px (`rounded-xl shadow-2xl`). */
export function Dialog({ trigger, title, description, children, open, onOpenChange }: DialogProps) {
  return (
    <RadixDialog.Root open={open} onOpenChange={onOpenChange}>
      {trigger ? <RadixDialog.Trigger asChild>{trigger}</RadixDialog.Trigger> : null}
      <RadixDialog.Portal>
        <RadixDialog.Overlay className="fixed inset-0 z-40 bg-ink/40" />
        <div className="pointer-events-none fixed inset-0 z-50 flex items-center justify-center p-4">
          <RadixDialog.Content className="pointer-events-auto flex max-h-[calc(100dvh-2rem)] w-full max-w-[380px] flex-col gap-3.5 overflow-y-auto rounded-xl border border-border bg-surface p-5 shadow-2xl outline-none">
            <div className="flex items-start justify-between gap-3">
              <RadixDialog.Title className="font-sans text-sm font-semibold text-text">
                {title}
              </RadixDialog.Title>
              <RadixDialog.Close
                aria-label="Fechar"
                className="flex h-6 w-6 shrink-0 items-center justify-center rounded-lg text-text-soft outline-none hover:bg-mist hover:text-text focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent focus-visible:-outline-offset-2"
              >
                <X aria-hidden="true" className="h-4 w-4" />
              </RadixDialog.Close>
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

export interface TabItem {
  value: string;
  label: string;
  content: ReactNode;
  icon?: ReactNode;
}

/**
 * Abas — porta de `Tabs.tsx` do pacote compartilhado, so o que o lote Administracao usa
 * (`defaultValue`+`items`, nao controlado); sem a camada de animacao, ver comentario do topo.
 */
export function Tabs({
  items,
  defaultValue,
  ariaLabel,
}: {
  items: TabItem[];
  defaultValue?: string;
  ariaLabel: string;
}) {
  const [active, setActive] = useState<string | undefined>(() => defaultValue ?? items[0]?.value);
  return (
    <RadixTabs.Root value={active} onValueChange={setActive}>
      <RadixTabs.List
        aria-label={ariaLabel}
        className="flex flex-shrink-0 gap-1 overflow-x-auto rounded-full bg-mist p-1"
      >
        {items.map((item) => (
          <RadixTabs.Trigger
            key={item.value}
            value={item.value}
            className="relative flex flex-shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full px-3 py-1.5 font-sans text-xs font-medium text-text-soft [&_svg]:h-3.5 [&_svg]:w-3.5 [&_svg]:flex-shrink-0 hover:text-text data-[state=active]:bg-accent data-[state=active]:font-semibold data-[state=active]:text-accent-contrast"
          >
            <span aria-hidden="true">{item.icon}</span>
            <span>{item.label}</span>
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

export interface LineChartSeries {
  key: string;
  label: string;
}

export interface LineChartDatum {
  category: string;
  [seriesKey: string]: string | number;
}

function defaultFormatValue(value: number): string {
  return value.toLocaleString("pt-BR");
}

interface LinhaTooltipPayloadItem {
  name?: string;
  value?: number | string;
  color?: string;
}

function LinhaTooltip({
  active,
  payload,
  label,
  formatValue,
}: {
  active?: boolean;
  payload?: LinhaTooltipPayloadItem[];
  label?: string | number;
  formatValue: (value: number) => string;
}) {
  if (!active || !payload || payload.length === 0) return null;
  return (
    <div className="grid min-w-[8rem] gap-1.5 rounded-lg border border-border bg-surface px-2.5 py-1.5 font-sans text-xs shadow-sm">
      {label !== undefined ? <div className="font-medium text-text">{label}</div> : null}
      {payload.map((item, index) => (
        <div key={index} className="flex items-center gap-2">
          <span
            className="h-2.5 w-2.5 shrink-0 rounded-[2px]"
            style={{ backgroundColor: item.color }}
          />
          <span className="flex-1 text-text-muted">{item.name}</span>
          <span className="font-mono font-medium text-text tabular-nums">
            {formatValue(Number(item.value ?? 0))}
          </span>
        </div>
      ))}
    </div>
  );
}

/**
 * Grafico de linha — porta direta de `LineChart.tsx` do pacote, sem o `ChartContainer`
 * generico. Esta tela so plota uma serie por grafico (CPU, Memoria), mas a forma aceita
 * mais de uma para nao fechar a porta se um indicador futuro precisar comparar duas.
 */
export function LineChart({
  data,
  series,
  formatValue = defaultFormatValue,
  className,
  animate = true,
}: {
  data: LineChartDatum[];
  series: LineChartSeries[];
  formatValue?: (value: number) => string;
  className?: string;
  animate?: boolean;
}) {
  if (data.length === 0 || series.length === 0) return null;

  return (
    <div
      className={`aspect-[2/1] max-h-[22.5rem] min-h-[12.5rem] w-full [&_.recharts-cartesian-axis-tick_text]:fill-text-muted ${className ?? ""}`}
    >
      <ResponsiveContainer width="100%" height="100%">
        <RechartsLineChart data={data} margin={{ top: 8, right: 8, left: 0, bottom: 0 }}>
          <CartesianGrid vertical={false} stroke="var(--chart-grid)" />
          <XAxis dataKey="category" tickLine={false} axisLine={false} tickMargin={8} />
          <YAxis
            tickLine={false}
            axisLine={false}
            tickMargin={8}
            tickFormatter={(value: number) => formatValue(value)}
            width={40}
          />
          <Tooltip content={<LinhaTooltip formatValue={formatValue} />} />
          {series.map((s, index) => (
            <Line
              key={s.key}
              type="monotone"
              dataKey={s.key}
              name={s.label}
              stroke={index === 0 ? "var(--chart-1)" : "var(--chart-2)"}
              strokeWidth={2}
              dot={{ r: 3 }}
              isAnimationActive={animate}
            />
          ))}
        </RechartsLineChart>
      </ResponsiveContainer>
    </div>
  );
}
