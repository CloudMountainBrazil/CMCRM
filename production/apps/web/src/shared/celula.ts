import type { ReactNode } from "react";
import type { Cell } from "@tanstack/react-table";

/**
 * Conteúdo de uma célula. A função de `cell` é CHAMADA, não montada como componente: com
 * `flexRender`, as colunas recriadas a cada redesenho viravam um tipo novo e a célula era
 * remontada, fechando o diálogo aberto dentro dela (Editar tarefa fechava sozinho).
 * Por isso a função de `cell` não pode usar hooks; estado fica no componente que ela devolve.
 */
export function celula<TData, TValue>(cell: Cell<TData, TValue>): ReactNode {
  const conteudo = cell.column.columnDef.cell;
  return typeof conteudo === "function" ? conteudo(cell.getContext()) : conteudo;
}
