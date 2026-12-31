import { sql, type RawBuilder } from "kysely";

export const MAXIMO_DE_PALAVRAS = 12;

/**
 * Trecho do nome, sem acento: "Sanea" acha "Companhia de Saneamento". Cada palavra digitada
 * precisa aparecer em alguma das colunas. O texto integral (`@@`) e a semelhança (`%`) só casam
 * palavra inteira ou quase, por isso entram junto, nunca no lugar.
 */
export function contemPalavras(q: string, ...colunas: RawBuilder<unknown>[]): RawBuilder<boolean> {
  const e = colunas.map((c) => sql`coalesce(${c}, '')`);
  const cada = q
    .split(/\s+/)
    .filter(Boolean)
    // Teto: cada palavra é um `ilike` a mais por linha.
    .slice(0, MAXIMO_DE_PALAVRAS)
    .map((palavra) => {
      // `%`, `_` e `\` do usuário são texto, não curinga.
      const literal = palavra.replace(/[\\%_]/g, "\\$&");
      const padrao = "%" + literal + "%";
      const emAlguma = e.map((coluna) => sql`f_unaccent(${coluna}) ilike f_unaccent(${padrao})`);
      const ou = sql` or `;
      return sql`(${sql.join(emAlguma, ou)})`;
    });
  const todas = sql` and `;
  return cada.length ? sql<boolean>`(${sql.join(cada, todas)})` : sql<boolean>`false`;
}
