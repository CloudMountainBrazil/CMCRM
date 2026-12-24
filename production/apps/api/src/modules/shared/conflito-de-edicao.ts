import { ConflictException } from "@nestjs/common";

/**
 * Trava otimista das telas de edição. Quem chama lê a linha com `for update` na mesma transação
 * da escrita. A comparação é em milissegundos, a precisão que o JSON devolve à tela.
 */
export function assertSemConflitoDeEdicao(atual: Date | string, lido: string | undefined): void {
  if (lido !== undefined && new Date(atual).getTime() !== new Date(lido).getTime()) {
    throw new ConflictException(
      "este registro foi alterado depois que você o abriu. Feche, recarregue a página e refaça a alteração.",
    );
  }
}
