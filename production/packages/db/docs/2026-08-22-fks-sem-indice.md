# Chaves estrangeiras para `users` sem índice — critério e reavaliação

Medido em 22/08/2026 no `cmcrm_prod` de `cmcrm-dev-01`: **45 das 60** chaves estrangeiras que
apontam para `users` não têm índice na coluna de origem.

## Por que isso importa

Sem índice na origem, remover um usuário obriga o Postgres a **varrer a tabela inteira** para
verificar a chave — uma vez por usuário removido. O custo é quadrático e invisível até a tabela
crescer.

Já cobrou uma vez: em 21/08/2026, com `audit_log` em **3.161.347 linhas**, remover 6.419 usuários
em cascata passou de **17 minutos sem terminar**. A limpeza só ficou viável separada em três
fases com `VACUUM FULL` no meio — que é a razão de `infra/data-cleanup/` ter o formato que tem.

## Por que não indexamos as 45

Um índice cobra em toda escrita e em espaço. A maioria dessas tabelas cresce por **cadastro**
(`companies.owner_user_id`, `people.owner_user_id`, `opportunities.owner_user_id`): milhares de
linhas num tenant grande, não milhões. Indexar por precaução é pagar para sempre por um problema
que talvez nunca chegue.

A migration `0069` cobre `audit_log.actor_user_id` — a única com **evidência** de custo real, e a
única que cresce por evento em vez de por cadastro.

## Como reavaliar

Rode contra um tenant com uso prolongado. Indexe o que tiver subido de ordem de grandeza:

```sql
SELECT c.conrelid::regclass::text AS tabela,
       a.attname                  AS coluna,
       (SELECT n_live_tup FROM pg_stat_user_tables s WHERE s.relid = c.conrelid) AS linhas
  FROM pg_constraint c
  JOIN pg_class ref ON ref.oid = c.confrelid
  JOIN unnest(c.conkey) WITH ORDINALITY k(attnum, ord) ON true
  JOIN pg_attribute a ON a.attrelid = c.conrelid AND a.attnum = k.attnum
 WHERE c.contype = 'f'
   AND ref.relname = 'users'
   AND NOT EXISTS (
     SELECT 1 FROM pg_index i
      WHERE i.indrelid = c.conrelid AND a.attnum = ANY (i.indkey)
   )
 ORDER BY 3 DESC NULLS LAST, 1;
```

`n_live_tup` é estimativa do coletor de estatísticas — boa o bastante para ordenar por ordem de
grandeza, que é a decisão em questão. Para número exato, `count(*)` na tabela que interessar.

## Ordem de grandeza que justifica indexar

Como regra prática, a partir de **centenas de milhares de linhas** o custo da varredura começa a
aparecer em remoção de usuário em cascata. Abaixo disso, o índice custa mais do que resolve.
