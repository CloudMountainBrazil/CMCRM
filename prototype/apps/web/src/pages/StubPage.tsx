import { EmptyState } from "design-system";

export interface StubPageProps {
  title: string;
  description?: string;
}

/**
 * Placeholder das telas ainda não implementadas (Fases 5-13 do doc 08
 * substituem cada uma pelo conteúdo real). Existe só para que a árvore de
 * rotas da Fase 4 tenha ~50 destinos navegáveis, sem 404 nem tela vazia.
 */
export function StubPage({ title, description }: StubPageProps) {
  return (
    <div className="mx-auto max-w-[1100px] px-6 py-8">
      <div className="mb-6">
        <h1 className="text-xl font-semibold text-text">{title}</h1>
      </div>
      <EmptyState
        title="Tela ainda não implementada"
        description={description ?? `A tela "${title}" será construída em uma fase futura do Gate D (doc 08).`}
      />
    </div>
  );
}
