import type { ReactNode } from "react";
import type { LucideIcon } from "lucide-react";

const TOM = {
  quando: { borda: "border-l-accent", fundo: "bg-mist text-text" },
  se: { borda: "border-l-warning", fundo: "bg-warning-bg text-warning" },
  entao: { borda: "border-l-success", fundo: "bg-success-bg text-success" },
} as const;

/** Um dos três blocos da regra, com o traço que o liga ao de cima. */
export function Bloco({
  tom,
  titulo,
  icone: Icone,
  ligado = true,
  children,
}: {
  tom: keyof typeof TOM;
  titulo: string;
  icone: LucideIcon;
  ligado?: boolean;
  children: ReactNode;
}) {
  return (
    <div data-largura="inteiro" className="flex min-w-0 flex-col">
      {ligado ? <span aria-hidden="true" className="ml-6 h-4 w-0.5 bg-border-strong" /> : null}
      <section
        aria-label={titulo}
        className={`flex min-w-0 flex-col gap-3 rounded-lg border border-l-4 border-border bg-surface p-3 ${TOM[tom].borda}`}
      >
        <h3 className="flex items-center gap-2 text-sm font-semibold text-text">
          <span className={`flex h-7 w-7 items-center justify-center rounded-lg ${TOM[tom].fundo}`}>
            <Icone size={15} aria-hidden="true" />
          </span>
          {titulo}
        </h3>
        {children}
      </section>
    </div>
  );
}

export function Falta({ children }: { children: ReactNode }) {
  return (
    <p role="alert" className="type-aux font-semibold text-danger">
      {children}
    </p>
  );
}
