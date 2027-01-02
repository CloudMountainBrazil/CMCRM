import { sql, type RawBuilder } from "kysely";

/**
 * CMCRM-LOTE23: o duplo clique gravou a mesma passagem duas vezes. As linhas ficam (trilha não
 * se apaga); quem CONTA passagens usa esta condição. Repetida é a linha cuja anterior, na mesma
 * oportunidade, tem a mesma origem e o mesmo destino há menos de 5 segundos: pela tela, depois
 * de ir de X para Y o negócio está em Y, e uma segunda "X para Y" seguida não existe.
 *
 * `alias` é o nome da tabela `opportunity_stage_history` na consulta de fora.
 */
export function passagemNaoRepetida(alias: string): RawBuilder<boolean> {
  const h = sql.table(alias);
  return sql<boolean>`not coalesce((
    select anterior.from_stage_id is not distinct from ${h}.from_stage_id
       and anterior.to_stage_id = ${h}.to_stage_id
       and anterior.changed_at > ${h}.changed_at - interval '5 seconds'
    from opportunity_stage_history as anterior
    where anterior.opportunity_id = ${h}.opportunity_id
      and (anterior.changed_at, anterior.id) < (${h}.changed_at, ${h}.id)
    order by anterior.changed_at desc, anterior.id desc
    limit 1
  ), false)`;
}
