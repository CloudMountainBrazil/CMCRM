import type { ButtonHTMLAttributes, InputHTMLAttributes, ReactNode } from "react";
import { Tabs as RadixTabs } from "radix-ui";

/*
 * Fase 3 do refactor de interface (doc VOCABULARIO-DE-CLASSES.md) — peças locais do lote
 * Trabalho/E-mail, reaproveitadas por `CommunicationsPage.tsx`, `communications-shared.tsx`,
 * `CommunicationsQueueView.tsx`, `EmailQueueView.tsx` e `ContactMapView.tsx` (mesma pasta):
 * sem o import do pacote compartilhado, mesma técnica já usada em `pages/reports/ui.tsx` e
 * `pages/admin/ui.tsx`.
 *
 * `Tabs` é a única porta que não repete `reports/ui.tsx` à letra: `CommunicationsPage.tsx`
 * depende de `fillHeight` (doc 19 Fase de Interface, tarefa A4) para a caixa de e-mail rolar
 * dentro do painel em vez de empurrar a página — sem essa prop a cadeia `min-h-0`/`flex-1`
 * que `CommunicationsPage.test.tsx` cobre quebra. Sem a pílula animada (`motion/react`, que é
 * dependência do pacote compartilhado, não de `apps/web`): a aba ativa continua distinguível
 * por fundo sólido, só sem a transição de deslizar.
 *
 * `ContactHeatmap` é porta direta de `ContactHeatmap.tsx` do pacote: grade dia×hora estática,
 * sem dependência de `motion` nem de engine de gráfico — só tokens `--heat-*` (tokens.css, já
 * importado globalmente por `index.css`, independente deste import).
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

/** Selo local — mesma anatomia (ponto + rótulo) do `Badge` do pacote compartilhado, sem o import. */
export function Badge({ variant, children }: { variant: BadgeVariant; children: ReactNode }) {
  return (
    <span
      className={`inline-flex h-[22px] items-center gap-1.5 rounded-full px-2.5 font-sans text-[11px] font-semibold ${badgeToneClasses[variant]}`}
    >
      <span className={`h-1.5 w-1.5 flex-shrink-0 rounded-full ${badgeDotClasses[variant]}`} />
      {children}
    </span>
  );
}

export type ButtonVariant = "primary" | "secondary";

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant;
}

const buttonVariantClasses: Record<ButtonVariant, string> = {
  primary:
    "border-transparent bg-brand-action text-brand-action-contrast shadow-sm hover:bg-brand-action-hover",
  secondary: "border-border bg-surface text-text hover:bg-neutral-100",
};

/** Botão local — mesma anatomia do `Button` do pacote compartilhado, sem o import. */
export function Button({
  variant = "primary",
  className = "",
  type = "button",
  ...props
}: ButtonProps) {
  return (
    <button
      type={type}
      className={`inline-flex h-10 items-center gap-1.5 rounded-lg border px-3.5 text-sm font-semibold transition-colors disabled:cursor-not-allowed disabled:opacity-45 ${buttonVariantClasses[variant]} ${className}`}
      {...props}
    />
  );
}

export interface SectionCardProps {
  title?: string;
  description?: string;
  actions?: ReactNode;
  headingLevel?: 2 | 3 | 4;
  children: ReactNode;
  className?: string;
  bodyClassName?: string;
}

/** Cartão local — mesma anatomia do `SectionCard` do pacote compartilhado, sem o import. */
export function SectionCard({
  title,
  description,
  actions,
  headingLevel = 2,
  children,
  className = "",
  bodyClassName = "",
}: SectionCardProps) {
  const Heading = `h${headingLevel}` as "h2" | "h3" | "h4";
  const hasHead = Boolean(title || description || actions);
  return (
    <section
      className={`flex flex-col rounded-lg border border-border bg-surface shadow-sm ${className}`}
    >
      {hasHead ? (
        <div className="flex flex-wrap items-start justify-between gap-3 px-4 py-3.5 pb-0">
          <div className="min-w-0">
            {title ? (
              <Heading className="font-sans text-[13px] font-semibold text-text">{title}</Heading>
            ) : null}
            {description ? (
              <p className="mt-0.5 max-w-[68ch] font-sans text-[12px] text-text-soft">
                {description}
              </p>
            ) : null}
          </div>
          {actions ? <div className="flex flex-wrap items-center gap-2">{actions}</div> : null}
        </div>
      ) : null}
      <div className={`px-4 py-3.5 ${hasHead ? "pt-2.5" : ""} ${bodyClassName}`}>{children}</div>
    </section>
  );
}

export interface EmptyStateProps {
  title: string;
  description: string;
  action?: ReactNode;
  className?: string;
}

/** Bloco local — mesma anatomia do `EmptyState` do pacote compartilhado, sem o import. */
export function EmptyState({ title, description, action, className = "" }: EmptyStateProps) {
  return (
    <div
      className={`flex flex-col items-start gap-2 rounded-lg border border-dashed border-border bg-neutral-50 px-6 py-7 ${className}`}
    >
      <h4 className="font-sans text-[13px] font-semibold text-text">{title}</h4>
      <p className="max-w-[46ch] font-sans text-[13px] text-text-soft">{description}</p>
      {action ? <div className="pt-1">{action}</div> : null}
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
    <div
      className={`flex max-w-[420px] flex-col gap-2.5 ${className}`}
      aria-live="polite"
      aria-busy="true"
    >
      {widths.map((width, index) => (
        <div key={index} className="skeleton-line" style={{ width }} />
      ))}
    </div>
  );
}

export interface InputProps extends InputHTMLAttributes<HTMLInputElement> {
  error?: boolean;
}

/** Campo de texto local — mesma anatomia do `Input` do pacote compartilhado, sem o import. */
export function Input({ error, className = "", ...props }: InputProps) {
  return (
    <input
      className={`h-[38px] rounded-lg border bg-surface px-2.5 font-sans text-sm text-text focus:border-accent ${
        error ? "border-danger" : "border-border-strong"
      } ${className}`}
      {...props}
    />
  );
}

export interface TabItem {
  value: string;
  label: string;
  icon?: ReactNode;
  content: ReactNode;
}

export interface TabsProps {
  items: TabItem[];
  defaultValue?: string;
  ariaLabel: string;
  value?: string;
  onValueChange?: (value: string) => void;
  /**
   * Quando `true`, Root/List/Content viram coluna flex com `min-h-0`, para o conteúdo da aba
   * ativa receber a altura do painel pai e rolar dentro dele em vez de empurrar a página —
   * mesma prop e mesmo efeito do `Tabs` do pacote compartilhado (doc 19 Fase de Interface,
   * tarefa A4). Existe aqui porque `CommunicationsPage.tsx` depende dela: a caixa de e-mail
   * faz polling e precisa de scroll próprio, não da página inteira.
   */
  fillHeight?: boolean;
  className?: string;
}

/**
 * Abas local — mesma anatomia (lista em pílula + conteúdo controlado por `value`/
 * `onValueChange`) do `Tabs` do pacote compartilhado, radix-ui direto, sem o import.
 */
export function Tabs({
  items,
  defaultValue,
  ariaLabel,
  value,
  onValueChange,
  fillHeight = false,
  className = "",
}: TabsProps) {
  const controlled = value !== undefined && onValueChange !== undefined;
  const rootProps = controlled
    ? { value, onValueChange }
    : { defaultValue: defaultValue ?? items[0]?.value };

  return (
    <RadixTabs.Root
      {...rootProps}
      className={`${fillHeight ? "flex min-h-0 flex-1 flex-col" : ""} ${className}`}
    >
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
            <span className="relative z-10 flex items-center gap-1.5">
              <span aria-hidden="true">{item.icon}</span>
              <span>{item.label}</span>
            </span>
          </RadixTabs.Trigger>
        ))}
      </RadixTabs.List>
      {items.map((item) => (
        <RadixTabs.Content
          key={item.value}
          value={item.value}
          className={`pt-4 font-sans text-xs text-text ${
            fillHeight ? "min-h-0 flex-1 overflow-y-auto" : ""
          }`}
        >
          {item.content}
        </RadixTabs.Content>
      ))}
    </RadixTabs.Root>
  );
}

export interface ContactHeatmapCell {
  /** 0 = domingo … 6 = sábado. */
  weekday: number;
  /** 0 … 23. */
  hour: number;
  count: number;
}

export interface ContactHeatmapProps {
  /** Só as células com contagem; as ausentes são desenhadas como zero. */
  cells: ContactHeatmapCell[];
  /** Fuso IANA em que dia e hora foram apurados — vai no rodapé, para o número ser lido certo. */
  timezone?: string;
  className?: string;
}

const DIAS_HEATMAP = [
  "Domingo",
  "Segunda",
  "Terça",
  "Quarta",
  "Quinta",
  "Sexta",
  "Sábado",
] as const;
const DIAS_CURTOS = ["Dom", "Seg", "Ter", "Qua", "Qui", "Sex", "Sáb"] as const;
const HORAS = Array.from({ length: 24 }, (_, h) => h);
/** Cinco é o que o olho separa com confiança numa rampa de matiz único (ver tokens.css). */
const DEGRAUS = 5;

/** `0` é o degrau reservado ao zero — nunca sai de um `count > 0`. */
function degrauDe(count: number, maior: number): number {
  if (count <= 0) return 0;
  if (maior <= 0) return 0;
  return Math.max(1, Math.min(DEGRAUS, Math.ceil((count / maior) * DEGRAUS)));
}

function corDoDegrau(degrau: number): string {
  return degrau === 0 ? "var(--heat-empty)" : `var(--heat-${degrau})`;
}

function rotuloDaHora(hour: number): string {
  return `${String(hour).padStart(2, "0")}h`;
}

/** Mapa de contato local — porta direta do `ContactHeatmap` do pacote compartilhado, sem o import. */
export function ContactHeatmap({ cells, timezone, className = "" }: ContactHeatmapProps) {
  const porCelula = new Map<string, number>();
  for (const cell of cells) {
    if (cell.count <= 0) continue;
    const chave = `${cell.weekday}-${cell.hour}`;
    porCelula.set(chave, (porCelula.get(chave) ?? 0) + cell.count);
  }

  const valores = [...porCelula.values()];
  const maior = valores.length > 0 ? Math.max(...valores) : 0;
  const menor = valores.length > 0 ? Math.min(...valores) : 0;
  const total = valores.reduce((soma, v) => soma + v, 0);
  /* Todas as células cheias com o mesmo valor: existe magnitude, não existe variação. */
  const escalaDeUmValorSo = valores.length > 0 && maior === menor;

  return (
    <div className={`flex max-w-[64rem] flex-col gap-2.5 ${className}`}>
      <div className="overflow-x-auto">
        <table className="w-full min-w-[42rem] table-fixed border-separate border-spacing-[2px]">
          <caption className="sr-only">
            Respostas recebidas por dia da semana e hora do dia
            {timezone ? `, no fuso ${timezone}` : ""}
          </caption>
          <thead>
            <tr>
              <th className="w-11 p-0" />
              {HORAS.map((hour) => (
                <th
                  key={hour}
                  scope="col"
                  className="p-0 pb-1 text-center font-mono text-[10px] font-medium tabular-nums text-text-muted"
                >
                  <span aria-hidden={hour % 3 !== 0}>{hour % 3 === 0 ? hour : ""}</span>
                  <span className="sr-only">{rotuloDaHora(hour)}</span>
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {DIAS_HEATMAP.map((dia, weekday) => (
              <tr key={dia}>
                <th
                  scope="row"
                  className="p-0 pr-1.5 text-right font-sans text-[11px] font-medium text-text-muted"
                >
                  {DIAS_CURTOS[weekday]}
                </th>
                {HORAS.map((hour) => {
                  const count = porCelula.get(`${weekday}-${hour}`) ?? 0;
                  const degrau = degrauDe(count, maior);
                  return (
                    <td
                      key={hour}
                      data-testid="contact-heatmap-cell"
                      data-degrau={degrau}
                      data-count={count}
                      className="h-6 rounded-[3px] border border-border/60 p-0"
                      style={{ backgroundColor: corDoDegrau(degrau) }}
                      title={`${dia}, ${rotuloDaHora(hour)} — ${count} ${count === 1 ? "resposta" : "respostas"}`}
                    >
                      <span className="sr-only">
                        {dia}, {rotuloDaHora(hour)}: {count}{" "}
                        {count === 1 ? "resposta" : "respostas"}
                      </span>
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1.5">
        <p className="font-sans text-[11px] text-text-muted">
          {total === 0 ? (
            "Nenhuma resposta recebida ainda — a grade se preenche conforme os contatos respondem."
          ) : (
            <>
              {total} {total === 1 ? "resposta recebida" : "respostas recebidas"}
              {timezone ? (
                <>
                  {" "}
                  · horários em <span className="font-mono">{timezone}</span>
                </>
              ) : null}
            </>
          )}
        </p>

        {total > 0 ? (
          <div className="flex items-center gap-1.5" data-testid="contact-heatmap-legend">
            {escalaDeUmValorSo ? (
              <>
                <span className="font-sans text-[11px] text-text-muted">
                  Todas as horas com {maior}
                </span>
                <span
                  data-testid="contact-heatmap-legend-step"
                  className="h-3 w-5 rounded-[3px] border border-border/60"
                  style={{ backgroundColor: corDoDegrau(DEGRAUS) }}
                />
              </>
            ) : (
              <>
                <span className="font-sans text-[11px] text-text-muted">menos</span>
                {Array.from({ length: DEGRAUS }, (_, i) => i + 1).map((degrau) => (
                  <span
                    key={degrau}
                    data-testid="contact-heatmap-legend-step"
                    className="h-3 w-5 rounded-[3px] border border-border/60"
                    style={{ backgroundColor: corDoDegrau(degrau) }}
                  />
                ))}
                <span className="font-sans text-[11px] text-text-muted">
                  mais <span className="font-mono tabular-nums">({maior})</span>
                </span>
              </>
            )}
          </div>
        ) : null}
      </div>
    </div>
  );
}
