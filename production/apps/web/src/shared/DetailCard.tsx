import { ComEscrita } from "./ComEscrita.js";
import type { ReactNode } from "react";

/**
 * **Cartão e linha de ficha** — doc 19 Fase 6 (leva 2, telas de detalhe).
 *
 * `AccountCard`, `ListRow` e `CardEmpty` estavam **triplicados literalmente**: uma cópia em
 * `CompanyDetailPage.tsx`, outra em `OpportunityDetailPage.tsx` e outra em
 * `EconomicGroupDetailPage.tsx` — 23 usos de `AccountCard`, 29 de `ListRow` e 13 de
 * `CardEmpty`, todos apontando para definições diferentes do mesmo componente. As três já
 * tinham divergido: só a do grupo econômico aceita `action` no cabeçalho e só a dela tem
 * `onRemove` na linha. Duplicar assim é exatamente como as 18 telas divergiram da primeira
 * vez, e é o que esta fase existe para acabar.
 *
 * **`AccountCard` agora é um cartão de bloco**, não uma superfície própria. Isso muda dois
 * números de propósito:
 *
 * - o padding do cartão passa de `px-3.5 py-3` para `px-4 py-3.5`, a densidade confortável
 *   já usada pelo resto do produto — conteúdo de ficha é conteúdo de leitura;
 * - o rótulo passa de 11px maiúsculo `text-muted` para 13px semibold `text-text`, a escala
 *   de rótulo de bloco já usada pelo resto do produto. Eram **dois vocabulários** para a
 *   mesma ideia convivendo no mesmo produto; agora é um.
 *
 * O nível semântico fica em `h3` porque estes cartões vivem sob o `h1` da ficha.
 *
 * Fase 3 (Reinventário sem o pacote): `AccountCard` era um `SectionCard` do pacote
 * `design-system`, aqui portado localmente — mesma técnica já usada em `pages/admin/ui.tsx`
 * e `pages/pipeline/ui.tsx` — para `shared/` não depender mais do pacote.
 */
export function AccountCard({
  title,
  action,
  children,
}: {
  title: string;
  /** Ação do bloco, à direita do rótulo. Só o Grupo econômico usava; agora todos podem. */
  action?: ReactNode;
  children: ReactNode;
}) {
  return (
    <section className="flex flex-col rounded-lg border border-border bg-surface shadow-sm">
      <div className="flex flex-wrap items-start justify-between gap-3 px-4 py-3.5 pb-0">
        <h3 className="type-card-title text-text">{title}</h3>
        {action ? <div className="flex flex-wrap items-center gap-2">{action}</div> : null}
      </div>
      <div className="flex flex-col gap-2 px-4 py-3.5 pt-2.5">{children}</div>
    </section>
  );
}

/**
 * Linha de par nome/valor dentro de um `AccountCard`.
 *
 * `onRemove` é o superconjunto das três cópias: só a do grupo econômico o tinha, e as outras
 * duas teriam de reimplementar a linha inteira para ganhar um botão de remover.
 */
export function ListRow({
  name,
  meta,
  onRemove,
}: {
  name: string;
  meta?: string;
  onRemove?: () => void;
}) {
  return (
    <div className="flex items-center gap-2 py-0.5 font-sans type-aux">
      <span className="flex-1 font-semibold text-text">{name}</span>
      {meta ? <span className="type-aux text-text-muted">{meta}</span> : null}
      {onRemove ? (
        <ComEscrita>
          <button
            type="button"
            className="-my-1 inline-flex min-h-6 items-center py-1 text-xs text-danger hover:underline"
            onClick={onRemove}
          >
            Remover
          </button>
        </ComEscrita>
      ) : null}
    </div>
  );
}

/** Vazio de bloco dentro de uma ficha — uma linha, sem a moldura do `EmptyState` de rota. */
export function CardEmpty({ children }: { children: ReactNode }) {
  return <p className="font-sans type-aux text-text-muted">{children}</p>;
}
