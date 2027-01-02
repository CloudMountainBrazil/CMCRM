import type { ButtonHTMLAttributes, InputHTMLAttributes, ReactNode } from "react";
import { usePodeEscrever } from "../../shared/permissao.js";
import { Pencil } from "lucide-react";
import { useEscritaBloqueada } from "../../shared/licenca.js";

/*
 * Fase 3 do refactor de interface (doc VOCABULARIO-DE-CLASSES.md): classes Tailwind inline,
 * sem o pacote `design-system` — mesma tecnica ja usada em pages/admin/ui.tsx e
 * pages/pipeline/ui.tsx. Aqui entram so os blocos que `AccountIntelligencePanel.tsx` consome
 * (selo, botao, campo, cartao de secao, estado vazio e a pilha de carregamento) — porta direta
 * de Badge.tsx/Button.tsx/Input.tsx/SectionCard.tsx/EmptyState.tsx/Skeleton.tsx do pacote, a
 * partir da copia ja aprovada em pages/admin/ui.tsx. `SectionCard` ganha `className` (que o
 * pacote tem e a copia de admin nao tinha); desde a unificacao do estado vazio (Fase 5,
 * 12/10/2026) o cartao "O que a analise de IA acrescenta" deixou de usar `border-dashed`
 * e voltou a ser um cartao de conteudo normal, mas a prop fica disponivel para quem precisar.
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
      className={`inline-flex h-[22px] items-center gap-1.5 rounded-full px-2.5 type-badge ${badgeToneClasses[variant]}`}
    >
      <span className={`h-1.5 w-1.5 flex-shrink-0 rounded-full ${badgeDotClasses[variant]}`} />
      {children}
    </span>
  );
}

export interface InputProps extends InputHTMLAttributes<HTMLInputElement> {
  error?: boolean;
}

/** Campo de formulario — vocabulario E (`h-[34px] rounded-lg border border-border-strong`). */
export function Input({ error, className, ...props }: InputProps) {
  return (
    <input
      className={`h-[34px] rounded-lg border bg-surface px-2.5 font-sans text-xs text-text focus:border-accent ${error ? "border-danger" : "border-border-strong"} ${className ?? ""}`}
      {...props}
    />
  );
}

export type ButtonVariant = "primary" | "secondary" | "ghost" | "danger";

const buttonVariantClasses: Record<ButtonVariant, string> = {
  primary:
    "border-transparent bg-brand-action text-brand-action-contrast hover:bg-brand-action-hover shadow-sm",
  secondary: "border-border-strong bg-surface text-text hover:bg-neutral-100",
  ghost: "border-transparent bg-transparent text-accent hover:bg-mist",
  danger: "border-danger bg-surface text-danger hover:bg-danger-bg",
};

/** Botao — mesma anatomia ja usada em pages/admin/ui.tsx; esta pasta so consome as variantes
 * primaria (Gerar/Atualizar analise, Perguntar) e secundaria (Criar tarefa, Resolvida,
 * Descartar). */
export function Button({
  variant = "primary",
  className,
  type = "button",
  ...props
}: ButtonHTMLAttributes<HTMLButtonElement> & { variant?: ButtonVariant }) {
  return (
    <button
      type={type}
      className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 type-button transition-colors disabled:cursor-not-allowed disabled:opacity-45 ${buttonVariantClasses[variant]} ${className ?? ""}`}
      {...props}
    />
  );
}

/**
 * Cartao de bloco — porta de `SectionCard.tsx`. `className` existe so para o cartao de
 * chamada ("O que a analise de IA acrescenta") marcar a borda como `border-dashed`; nenhum
 * outro consumidor desta pasta usa a prop.
 */
export function SectionCard({
  title,
  description,
  headingLevel = 4,
  actions,
  className,
  children,
  bodyClassName,
}: {
  title?: string;
  description?: string;
  headingLevel?: 2 | 3 | 4;
  actions?: ReactNode;
  className?: string;
  children: ReactNode;
  bodyClassName?: string;
}) {
  const Heading = `h${headingLevel}` as "h2" | "h3" | "h4";
  const hasHead = Boolean(title || description || actions);
  return (
    <section
      className={`flex flex-col rounded-lg border border-border bg-surface shadow-sm ${className ?? ""}`}
    >
      {hasHead ? (
        <div className="flex flex-wrap items-start justify-between gap-3 px-4 pt-3.5">
          <div className="min-w-0">
            {title ? <Heading className="type-card-title text-text">{title}</Heading> : null}
            {description ? (
              <p className="mt-0.5 max-w-[68ch] type-aux text-text-soft">{description}</p>
            ) : null}
          </div>
          {actions ? <div className="flex flex-wrap items-center gap-2">{actions}</div> : null}
        </div>
      ) : null}
      <div className={`px-4 py-3.5 ${hasHead ? "pt-2.5" : ""} ${bodyClassName ?? ""}`}>
        {children}
      </div>
    </section>
  );
}

/** Estado vazio — porta de `EmptyState.tsx`. */
/**
 * Lapis de card — feedback do dono em 12/10 ("inclua um pequeno botao nos cards de editar.
 * para editar as informacoes"): so icone, sem rotulo visivel, mas com area de clique >= 24px
 * e `aria-label`/`title` explicitos para quem navega por teclado ou leitor de tela.
 */
export function CardEditButton({ label, onClick }: { label: string; onClick: () => void }) {
  const escrita = useEscritaBloqueada();
  // CRM-AUD2: editar exige `business.write`; sem ela o lápis nem aparece.
  const podeEscrever = usePodeEscrever();
  if (!podeEscrever) return null;
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={escrita.desabilitado}
      aria-label={label}
      title={escrita.dica ?? label}
      className="inline-flex h-7 w-7 items-center justify-center rounded-md text-text-muted outline-none hover:bg-mist hover:text-text focus-visible:outline-solid focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent focus-visible:-outline-offset-2 disabled:cursor-not-allowed disabled:opacity-45"
    >
      <Pencil aria-hidden className="h-3.5 w-3.5" />
    </button>
  );
}

export function EmptyState({ title, description }: { title: string; description: string }) {
  return (
    <div className="flex flex-col items-center justify-center gap-1.5 rounded-lg border border-border bg-surface px-6 py-8 text-center">
      <h4 className="text-xs font-semibold text-text">{title}</h4>
      <p className="max-w-[52ch] type-aux text-text-soft">{description}</p>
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
