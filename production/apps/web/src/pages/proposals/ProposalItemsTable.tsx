import type { ProposalItemDto } from "../../api/proposals.js";
import { formatarMoeda, formatarQuantidade } from "./format.js";

/**
 * A tabela de itens da proposta (CRM-ENT): código, produto/descrição, quantidade, preço unitário,
 * desconto e total da linha, na moeda da proposta, com qualquer número de itens. Parte da anatomia
 * da tabela do BOM aprovado que já existia na aba Produtos (mesmos tokens); agora uma só para a aba
 * Propostas e o BOM dizerem a mesma coisa.
 */
export function ProposalItemsTable({
  items,
  currency,
  totalValue,
  legenda,
}: {
  items: ProposalItemDto[];
  currency: string;
  totalValue: string;
  legenda: string;
}) {
  return (
    <div className="overflow-x-auto rounded-lg border border-border bg-surface shadow-sm">
      <table className="w-full border-collapse font-sans text-xs" data-testid="proposta-itens">
        <caption className="sr-only">{legenda}</caption>
        <thead>
          <tr>
            <th scope="col" className="h-9 px-2.5 text-left type-th text-text-muted">
              Código
            </th>
            <th scope="col" className="h-9 px-2.5 text-left type-th text-text-muted">
              Produto / descrição
            </th>
            <th scope="col" className="h-9 px-2.5 text-right type-th text-text-muted">
              Qtd.
            </th>
            <th scope="col" className="h-9 px-2.5 text-right type-th text-text-muted">
              Preço unit.
            </th>
            <th scope="col" className="h-9 px-2.5 text-right type-th text-text-muted">
              Desconto
            </th>
            <th scope="col" className="h-9 px-2.5 text-right type-th text-text-muted">
              Total da linha
            </th>
          </tr>
        </thead>
        <tbody>
          {items.map((item) => (
            <tr
              key={item.id}
              data-testid="proposta-item"
              className="border-b border-border last:border-b-0"
            >
              <td className="px-2.5 py-2 font-mono text-text-muted">{item.externalCode ?? "—"}</td>
              <td className="px-2.5 py-2 text-text">
                {item.productName ? (
                  <span className="block font-semibold">{item.productName}</span>
                ) : null}
                <span className={item.productName ? "text-text-muted" : ""}>
                  {item.description}
                </span>
              </td>
              <td className="px-2.5 py-2 text-right text-text">
                {formatarQuantidade(item.quantity)}
              </td>
              <td className="px-2.5 py-2 text-right text-text">
                {formatarMoeda(Number(item.unitPrice), currency)}
              </td>
              <td className="px-2.5 py-2 text-right text-text">
                {Number(item.discountPercent) > 0
                  ? `${Number(item.discountPercent).toLocaleString("pt-BR", { maximumFractionDigits: 2 })}%`
                  : "—"}
              </td>
              <td className="px-2.5 py-2 text-right text-text">
                {formatarMoeda(Number(item.lineTotal), currency)}
              </td>
            </tr>
          ))}
        </tbody>
        <tfoot>
          <tr>
            <td colSpan={5} className="h-9 px-2.5 text-right font-sans font-semibold text-text">
              Total geral
            </td>
            <td className="h-9 px-2.5 text-right font-sans font-semibold text-text">
              {formatarMoeda(Number(totalValue), currency)}
            </td>
          </tr>
        </tfoot>
      </table>
    </div>
  );
}
