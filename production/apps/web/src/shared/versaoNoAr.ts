/** A versão que está no ar: a mesma no rodapé, na saúde e em Atualizações. */
export function versaoNoAr(): string | null {
  const sha = import.meta.env.VITE_GIT_COMMIT_SHA as string | undefined;
  return sha ? `v${sha.slice(0, 7)}` : null;
}
