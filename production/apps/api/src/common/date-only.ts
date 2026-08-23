/**
 * `date` do Postgres volta como `Date` pelo driver, não como string. `String(date).slice(0, 10)`
 * produzia "Wed Aug 31" e, daí, `new Date("Wed Aug 31T23:59:59.999Z")` = Invalid Date — que só
 * estourava mais adiante, num `toISOString()`, como 500 sem relação aparente com datas. Achado
 * do e2e da Fase 5.
 *
 * Mora em `common/` desde o doc 21 Fase 2: quem lê `pipeline_health_snapshots` precisa dela, e
 * antes ela só existia dentro de `analytics.service.ts` — que importa meia dúzia de serviços
 * Nest. Importar dali de um serviço que o próprio `analytics` consome fecharia um ciclo de
 * import ESM. `analytics.service.ts` segue reexportando o nome para quem já o importava de lá.
 */
export function toDateOnly(value: Date | string): string {
  return value instanceof Date ? value.toISOString().slice(0, 10) : String(value).slice(0, 10);
}
