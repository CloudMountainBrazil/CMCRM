import type { ReactNode } from "react";

/*
 * Painéis de 4 colunas de Meu Dia (Aguardando/Agenda/Revisões/Tarefas — doc
 * 05 §8.3/§9.2, `design/app-shell-meu-dia-v1.html` `.panel`/`.panel-row`).
 * Um painel só aparece na grade se tiver conteúdo (`TodayPage` filtra antes
 * de renderizar) — é o que faz o layout virar `two-col` nos estados "tudo
 * concluído"/"IA indisponível" sem lógica de estado dedicada por tela.
 */
export interface PanelProps {
  title: string;
  count: number;
  children: ReactNode;
}

export function Panel({ title, count, children }: PanelProps) {
  return (
    <div className="flex flex-col overflow-hidden rounded-ds border border-border bg-surface">
      <div className="flex items-center justify-between border-b border-border px-3 py-2 font-sans text-[11px] font-semibold text-text-soft">
        <span>{title}</span>
        <span>{count}</span>
      </div>
      {children}
    </div>
  );
}

export interface PanelRowProps {
  avatarLabel: string;
  avatarTone?: "default" | "danger";
  name: string;
  meta: string;
  actionLabel: string;
  onAction: () => void;
}

export function PanelRow({
  avatarLabel,
  avatarTone = "default",
  name,
  meta,
  actionLabel,
  onAction,
}: PanelRowProps) {
  return (
    <div className="flex items-center gap-2 border-b border-border px-3 py-1.5 font-sans text-[11.5px] last:border-b-0">
      <span
        className={
          avatarTone === "danger"
            ? "flex h-6 w-6 flex-shrink-0 items-center justify-center rounded-full bg-danger-bg text-[10px] font-semibold text-danger"
            : "flex h-6 w-6 flex-shrink-0 items-center justify-center rounded-full bg-mist text-[10px] font-semibold text-accent"
        }
        aria-hidden="true"
      >
        {avatarLabel}
      </span>
      <div className="min-w-0 flex-1">
        <div className="truncate font-semibold text-text">{name}</div>
        <div className="truncate text-[10.5px] text-text-muted">{meta}</div>
      </div>
      <button
        type="button"
        onClick={onAction}
        className="flex-shrink-0 font-sans text-[10.5px] font-semibold text-accent hover:underline"
      >
        {actionLabel}
      </button>
    </div>
  );
}

export function PanelEmpty({ children }: { children: ReactNode }) {
  return <div className="px-3 py-3.5 font-sans text-[11.5px] text-text-muted">{children}</div>;
}
