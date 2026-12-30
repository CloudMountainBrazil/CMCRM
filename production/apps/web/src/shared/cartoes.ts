/*
 * Lista em cartões abaixo de 768px: cada linha da tabela vira um bloco empilhado e nada rola de
 * lado. Nasceu na tabela de Oportunidades; vale para todas as listas principais. Os campos curtos
 * ficam lado a lado (R4-3-001); a altura e o toque saem de `styles.css`.
 */
export const cartoes = {
  bloco: "max-md:block",
  cabecalho: "max-md:hidden",
  linha:
    "max-md:flex max-md:flex-wrap max-md:items-center max-md:gap-x-3 max-md:px-3 max-md:py-1.5",
  celula:
    "max-md:block max-md:h-auto max-md:min-w-0 max-md:max-w-full max-md:px-0 max-md:before:content-[attr(data-rotulo)]",
};

/**
 * Texto antes do valor no cartão. A principal (o nome) sai vazia, que é o que a marca para ocupar a
 * linha; as de ação não têm rótulo.
 */
export function rotuloDoCartao(
  coluna: { id: string; columnDef: { header?: unknown } },
  principal: string,
): string | undefined {
  const { header } = coluna.columnDef;
  if (coluna.id === principal) return "";
  if (coluna.id.startsWith("acao") || coluna.id === "acoes") return;
  return typeof header === "string" && header.trim() !== "" ? `${header}: ` : undefined;
}
