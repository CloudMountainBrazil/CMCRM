/*
 * Lista em cartões abaixo de 768px: cada linha da tabela vira um bloco empilhado e nada rola de
 * lado. Nasceu na tabela de Oportunidades; vale para todas as listas principais.
 */
export const cartoes = {
  bloco: "max-md:block",
  cabecalho: "max-md:hidden",
  linha: "max-md:block max-md:py-2",
  celula:
    "max-md:block max-md:h-auto max-md:px-3 max-md:py-0.5 max-md:before:content-[attr(data-rotulo)]",
};

/** Texto antes do valor no cartão. A coluna principal (o nome) e as de ação dispensam rótulo. */
export function rotuloDoCartao(
  coluna: { id: string; columnDef: { header?: unknown } },
  principal: string,
): string | undefined {
  const { header } = coluna.columnDef;
  if (coluna.id === principal || coluna.id.startsWith("acao") || coluna.id === "acoes") return;
  return typeof header === "string" && header.trim() !== "" ? `${header}: ` : undefined;
}
