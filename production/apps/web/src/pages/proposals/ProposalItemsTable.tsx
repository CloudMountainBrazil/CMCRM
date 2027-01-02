import type { ProposalItemDto } from "../../api/proposals.js";
import {
  detalheDeImpostos,
  formatarMoeda,
  formatarPercentual,
  formatarQuantidade,
  situacaoDoCbsIbs,
  valoresDeCbsIbs,
} from "./format.js";

function Th({ children, direita }: { children: string; direita?: boolean }) {
  return (
    <th
      scope="col"
      className={`h-9 px-2.5 type-th text-text-muted ${direita ? "text-right" : "text-left"}`}
    >
      {children}
    </th>
  );
}

/**
 * A tabela de itens da proposta (CRM-ENT): código, produto/descrição, quantidade, preço unitário,
 * desconto e total da linha, na moeda da proposta, com qualquer número de itens. Parte da anatomia
 * da tabela do BOM aprovado que já existia na aba Produtos (mesmos tokens); agora uma só para a aba
 * Propostas e o BOM dizerem a mesma coisa.
 *
 * CRM-ENT2: as colunas Part number, Fabricante, Un., Disciplina e Impostos só aparecem quando ALGUM
 * item traz o dado — proposta sem eles (v1 de antes, ou nascida no CRM) fica idêntica ao que era, e
 * nenhuma coluna vazia sobra. A especificação, que é longa, vai expansível sob a descrição. A
 * `confidence` do item NÃO é desenhada: é um número do motor do Pre-Sales para o time interno, e
 * esta tabela é a que o vendedor mostra ao cliente.
 */
function notaDeImposto(incluso: boolean | null): string {
  if (incluso === true)
    return "Preços com impostos: o preço unitário e o total de cada linha já incluem os impostos.";
  if (incluso === false)
    return "Preços sem impostos: o preço unitário e o total de cada linha não incluem os impostos.";
  return "Impostos não informados: o CMPCP não disse se os preços incluem impostos.";
}

export function ProposalItemsTable({
  items,
  currency,
  totalValue,
  semPreco,
  legenda,
  impostoIncluso,
}: {
  items: ProposalItemDto[];
  currency: string;
  totalValue: string;
  semPreco?: boolean;
  legenda: string;
  /** `true` = preço unitário e total de linha já incluem imposto (envelope do Pre-Sales). */
  impostoIncluso?: boolean | null;
}) {
  const tem = (campo: "partNumber" | "manufacturer" | "unit" | "category") =>
    items.some((i) => !!i[campo]);
  const mostraPartNumber = tem("partNumber");
  const mostraFabricante = tem("manufacturer");
  const mostraUnidade = tem("unit");
  const mostraDisciplina = tem("category");
  const mostraImpostos = items.some(
    (i) => i.taxPercent != null || !!detalheDeImpostos(i.taxes) || !!i.ibsCbs,
  );
  // Colunas antes de "Total da linha", para o rodapé "Total geral" ocupar o resto.
  const colunas =
    6 +
    [mostraPartNumber, mostraFabricante, mostraUnidade, mostraDisciplina, mostraImpostos].filter(
      Boolean,
    ).length;
  return (
    <div className="overflow-x-auto rounded-lg border border-border bg-surface shadow-sm">
      <table className="w-full border-collapse font-sans text-xs" data-testid="proposta-itens">
        <caption className="sr-only">{legenda}</caption>
        <thead>
          <tr>
            <th scope="col" className="h-9 px-2.5 text-left type-th text-text-muted">
              Código
            </th>
            {mostraPartNumber ? <Th>Part number</Th> : null}
            {mostraFabricante ? <Th>Fabricante</Th> : null}
            {mostraDisciplina ? <Th>Disciplina</Th> : null}
            <th scope="col" className="h-9 px-2.5 text-left type-th text-text-muted">
              Produto / descrição
            </th>
            {mostraUnidade ? <Th>Un.</Th> : null}
            <th scope="col" className="h-9 px-2.5 text-right type-th text-text-muted">
              Qtd.
            </th>
            <th scope="col" className="h-9 px-2.5 text-right type-th text-text-muted">
              Preço unit.
            </th>
            <th scope="col" className="h-9 px-2.5 text-right type-th text-text-muted">
              Desconto
            </th>
            {mostraImpostos ? <Th direita>Impostos</Th> : null}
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
              {mostraPartNumber ? (
                <td className="px-2.5 py-2 font-mono text-text-muted">{item.partNumber ?? "—"}</td>
              ) : null}
              {mostraFabricante ? (
                <td className="px-2.5 py-2 text-text">{item.manufacturer ?? "—"}</td>
              ) : null}
              {mostraDisciplina ? (
                <td className="px-2.5 py-2 text-text">{item.category ?? "—"}</td>
              ) : null}
              <td className="px-2.5 py-2 text-text">
                {item.productName ? (
                  <span className="block font-semibold">{item.productName}</span>
                ) : null}
                <span className={item.productName ? "text-text-muted" : ""}>
                  {item.description}
                </span>
                {item.specification ? (
                  <details data-testid="proposta-item-especificacao" className="mt-1">
                    <summary className="cursor-pointer text-brand-600">Especificação</summary>
                    <p className="mt-1 whitespace-pre-line text-text-muted">{item.specification}</p>
                  </details>
                ) : null}
              </td>
              {mostraUnidade ? (
                <td className="px-2.5 py-2 text-text-muted">{item.unit ?? "—"}</td>
              ) : null}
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
              {mostraImpostos ? (
                <td className="px-2.5 py-2 text-right text-text">
                  <Impostos item={item} currency={currency} />
                </td>
              ) : null}
              <td className="px-2.5 py-2 text-right text-text">
                {formatarMoeda(Number(item.lineTotal), currency)}
                {unitarioArredondado(item) ? <span aria-hidden="true">*</span> : null}
              </td>
            </tr>
          ))}
        </tbody>
        <tfoot>
          <tr>
            <td
              colSpan={colunas - 1}
              className="h-9 px-2.5 text-right font-sans font-semibold text-text"
            >
              Total geral
            </td>
            <td className="h-9 px-2.5 text-right font-sans font-semibold text-text">
              {semPreco ? "sem preço" : formatarMoeda(Number(totalValue), currency)}
            </td>
          </tr>
        </tfoot>
      </table>
      {items.some(unitarioArredondado) ? (
        <p
          data-testid="proposta-unitario-arredondado"
          className="border-t border-border px-2.5 py-2 font-sans text-xs text-text-muted"
        >
          * O preço unitário aparece arredondado para centavos. Por isso quantidade × unitário pode
          diferir em alguns centavos do total da linha, que é o valor que vale.
        </p>
      ) : null}
      {/* R2-07: três situações; `undefined` = não veio do CMPCP, e sem item não há preço a qualificar. */}
      {impostoIncluso !== undefined && items.length > 0 ? (
        <p
          data-testid="proposta-preco-com-impostos"
          className="border-t border-border px-2.5 py-2 font-sans text-xs text-text-muted"
        >
          {notaDeImposto(impostoIncluso)}
        </p>
      ) : null}
    </div>
  );
}

/**
 * O total da linha não fecha com quantidade × unitário só pelo arredondamento do unitário: a
 * diferença é de centavos e cabe em meio centavo por unidade. Diferença maior é outra coisa.
 */
function unitarioArredondado(item: ProposalItemDto): boolean {
  const quantidade = Number(item.quantity);
  const conta = quantidade * Number(item.unitPrice) * (1 - Number(item.discountPercent || 0) / 100);
  const diferenca = Math.abs(Math.round(conta * 100) - Math.round(Number(item.lineTotal) * 100));
  return diferenca > 0 && diferenca <= Math.ceil(quantidade * 0.5);
}

/**
 * O imposto total do item (%) e, embaixo, o detalhe por tributo, escrito: dica de mouse não é
 * alcançada por teclado nem por toque. Item sem nenhum dado de imposto mostra "—", e não "0%".
 */
function Impostos({ item, currency }: { item: ProposalItemDto; currency: string }) {
  const detalhe = detalheDeImpostos(item.taxes, currency);
  const total = item.taxPercent != null ? formatarPercentual(item.taxPercent) : null;
  const cbsIbs = item.ibsCbs;
  if (!total && !detalhe && !cbsIbs) return <span>—</span>;
  return (
    <span data-testid="proposta-item-impostos">
      {total ? <span className="block">{total}</span> : null}
      {detalhe ? <span className="block min-w-28 text-text-muted">{detalhe}</span> : null}
      {cbsIbs ? (
        <span data-testid="proposta-item-cbs-ibs" className="block min-w-44 text-text-muted">
          {valoresDeCbsIbs(cbsIbs, currency)}, {situacaoDoCbsIbs(cbsIbs)}
        </span>
      ) : null}
    </span>
  );
}
