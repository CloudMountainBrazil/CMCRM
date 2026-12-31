import { sql } from "kysely";

/**
 * CRM-L4: condição de busca textual de oportunidade. Casa pelo TÍTULO (índice de texto e
 * trigrama, como sempre) e também pelo nome, nome fantasia e razão social da EMPRESA ligada —
 * quem lembra "a Petrobras" não lembra o título que alguém deu à oportunidade.
 *
 * Só devolve a expressão: o recorte de visibilidade (`opportunity-scope.ts`) continua sendo
 * `AND` aplicado pelo chamador, e a expressão inteira vem entre parênteses para que o `OR`
 * interno nunca escape desse `AND` (ver a nota de precedência em `OpportunitiesService.list`).
 * Exige que a query já tenha `companies` no `FROM`/`JOIN`.
 */
export function opportunityTextMatch(q: string) {
  // `%`, `_` e `\` do usuário são texto, não curinga.
  const literal = q.replace(/[\\%_]/g, (c) => `\\${c}`);
  const padrao = `%${literal}%`;
  return sql<boolean>`(
    (opportunities.search_vector @@ websearch_to_tsquery('portuguese', ${q}))
    or (f_unaccent(opportunities.name) % f_unaccent(${q}))
    or (f_unaccent(opportunities.name) ilike f_unaccent(${padrao}))
    or (f_unaccent(companies.name) ilike f_unaccent(${padrao}))
    or (f_unaccent(coalesce(companies.trade_name, '')) ilike f_unaccent(${padrao}))
    or (f_unaccent(coalesce(companies.legal_name, '')) ilike f_unaccent(${padrao}))
  )`;
}

/**
 * TODAS as palavras no título ou no nome da empresa (sem acento). Quando alguém casa assim, é o
 * que a pessoa procurava: a semelhança por trigrama trazia junto nove negócios sem o nome.
 */
export function todasAsPalavras(q: string) {
  const onde = sql`f_unaccent(opportunities.name || ' ' || coalesce(companies.name, '') || ' ' || coalesce(companies.trade_name, '') || ' ' || coalesce(companies.legal_name, ''))`;
  const contem = (palavra: string) => {
    const padrao = "%" + palavra.replace(/[\\%_]/g, (c) => "\\" + c) + "%";
    return sql`${onde} ilike f_unaccent(${padrao})`;
  };
  const cada = q.split(/\s+/).filter(Boolean).map(contem);
  const e = sql` and `;
  return sql<boolean>`(${sql.join(cada, e)})`;
}
