import { Kysely, sql } from "kysely";

/**
 * F6 de `fleet-manager:docs/cdc/16-integracao-cmcrm-presales.md` (ADR 0014 §2.10) — o CAMINHO
 * SECUNDÁRIO: o pré-vendas sobe um edital direto (D12), procura a empresa aqui, cria a que não
 * existia, e cria a oportunidade — que nasce com o dono da empresa e, não havendo, SEM DONO (D13).
 *
 * ## Por que esta migration é tão pequena
 *
 * Porque quase nada precisou nascer. "Sem dono" já é representável: `opportunities.owner_user_id`
 * é anulável desde sempre, e 159 oportunidades desta instalação já estavam nesse estado quando a
 * fase abriu. A origem também: `companies.origin` e `opportunities.origin` existem, e `presales` é
 * só mais um valor. E a organização das três chamadas novas se resolve pelas policies
 * `integration_settings_select_scheduler` e `organizations_select_scheduler`, que **já existiam**
 * antes desta frente — nenhuma superfície nova de leitura cross-tenant foi aberta por esta fase.
 *
 * O que faltava era distinguir a demanda ESPELHO das outras, e são dois estados:
 *
 * ## `source`
 *
 * Toda `presales_demands` até aqui nasceu de um vendedor apertando "Enviar para pré-vendas" nesta
 * instalação. A do caminho secundário nasce do outro lado, para um projeto que **já existe** lá —
 * ela é o endereço (`demand_ref`) que faz o retorno da F3/F4/F5 ter para onde chegar, e nada mais.
 * Sem esta coluna, a tela do vendedor diria "você enviou esta demanda" sobre uma demanda que ele
 * nunca viu, e a medição de tempo de resposta (D20) mediria um envio que não houve.
 *
 * `default 'crm'` e não nulo: toda demanda que já existe nasceu aqui, e isso é fato, não suposição
 * — não há demanda vinda do caminho secundário antes desta fase.
 *
 * ## `delivery_status = 'espelho'`
 *
 * `delivery_status` é o que este lado sabe sobre a PRÓPRIA entrega (D10). Numa demanda espelho não
 * houve entrega nenhuma: o projeto, os documentos e a ficha já estão do outro lado e nunca
 * viajaram daqui. Marcá-la `entregue` afirmaria um envio que não aconteceu, e o botão de reenvio
 * ofereceria reenviar uma demanda que não tem o que reenviar; marcá-la `pendente` faria o worker
 * tentar entregá-la para sempre. O quinto valor diz a verdade, e é o que os dois caminhos conferem
 * antes de agir.
 *
 * ## `sent_by_user_id` continua anulável, e agora isso importa
 *
 * A coluna já era anulável desde a 0074 (um vendedor pode ter sido removido depois de enviar).
 * Numa demanda espelho ela é nula por construção: quem criou o projeto não tem conta aqui, e não
 * precisa ter (D34). O nome de quem criou viaja em `envelope.created_by`, que é referência
 * externa — o mesmo desenho do `ActorRef` do contrato.
 */
export async function up(db: Kysely<unknown>): Promise<void> {
  await sql`alter table presales_demands add column source text not null default 'crm'`.execute(db);
  await sql`alter table presales_demands add constraint presales_demands_source_check check (source in ('crm','presales'))`.execute(
    db,
  );

  await sql`alter table presales_demands drop constraint presales_demands_delivery_status_check`.execute(
    db,
  );
  await sql`alter table presales_demands add constraint presales_demands_delivery_status_check check (delivery_status in ('pendente','entregando','entregue','falhou','espelho'))`.execute(
    db,
  );

  // A fila de oportunidades sem dono (D13) é uma leitura por `owner_user_id is null` dentro de uma
  // organização, e sem este índice ela varre a tabela inteira. Parcial porque o estado que
  // interessa é raro por construção: a maioria das oportunidades TEM dono, e um índice cheio
  // pagaria manutenção em toda escrita para responder uma consulta sobre a minoria.
  await sql`create index opportunities_sem_dono_idx on opportunities (organization_id, created_at desc) where owner_user_id is null and status = 'aberta'`.execute(
    db,
  );
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await sql`drop index if exists opportunities_sem_dono_idx`.execute(db);

  await sql`alter table presales_demands drop constraint if exists presales_demands_delivery_status_check`.execute(
    db,
  );
  // As demandas espelho não cabem no CHECK antigo: voltar sem removê-las deixaria a migration
  // de descida falhando na própria restrição que ela recria. Elas são espelho de projeto que vive
  // do outro lado, então apagá-las aqui não perde trabalho nenhum — perde o endereço de retorno,
  // que é exatamente o que desfazer esta fase significa.
  await sql`delete from presales_demands where delivery_status = 'espelho'`.execute(db);
  await sql`alter table presales_demands add constraint presales_demands_delivery_status_check check (delivery_status in ('pendente','entregando','entregue','falhou'))`.execute(
    db,
  );

  await sql`alter table presales_demands drop constraint if exists presales_demands_source_check`.execute(
    db,
  );
  await sql`alter table presales_demands drop column if exists source`.execute(db);
}
