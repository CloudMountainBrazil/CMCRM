-- F7 do doc 16 — apaga SÓ o que as provas desta fase criaram no CMCRM.
--
-- Por PREFIXO do nome, nunca por data: este banco tem trabalho de outras origens criado hoje, e
-- "tudo de hoje" levaria junto o de outra pessoa. A regra é a mesma que a F4, a F5 e a F6
-- escreveram.
--
-- Roda com o papel do MIGRADOR de propósito: `opportunity_stage_history` e
-- `opportunity_value_trail` são append-only e não concedem `delete` a `cmcrm_app` — que é
-- exatamente o que se quer que aconteça com qualquer código de produto que tente apagar uma linha
-- delas. Um script de limpeza de prova não é código de produto, e é por isso que ele precisa de
-- outro papel para existir.
begin;

create temporary table alvo_empresas on commit drop as
  select id from companies where name like 'cdc16-f7%';

create temporary table alvo_oportunidades on commit drop as
  select id from opportunities
   where name like 'cdc16-f7%'
      or company_id in (select id from alvo_empresas);

create temporary table alvo_demandas on commit drop as
  select id from presales_demands where opportunity_id in (select id from alvo_oportunidades);

-- Na ordem inversa das chaves estrangeiras.
--
-- Os AVISOS saem primeiro, e recortados pelos pedidos desta prova: `notifications` não tem FK
-- para `presales_demand_cancellations`, então um `delete ... where source_table = '...'` apagaria
-- o aviso de OUTRA organização. É a mesma regra do prefixo, aplicada a uma tabela que não tem
-- nome para peneirar.
delete from notifications
 where source_table = 'presales_demand_cancellations'
   and source_id in (select id from presales_demand_cancellations where demand_id in (select id from alvo_demandas));
delete from presales_demand_cancellations where demand_id in (select id from alvo_demandas);
delete from presales_demand_events where demand_id in (select id from alvo_demandas);
delete from presales_demand_project_state where demand_id in (select id from alvo_demandas);
delete from presales_demand_documents where demand_id in (select id from alvo_demandas);
delete from presales_demands where id in (select id from alvo_demandas);

delete from opportunity_value_trail where opportunity_id in (select id from alvo_oportunidades);
delete from opportunity_stage_history where opportunity_id in (select id from alvo_oportunidades);
delete from opportunities where id in (select id from alvo_oportunidades);

-- As equipes precisam soltar o usuário antes, e os usuários precisam soltar a equipe: o vínculo é
-- de mão dupla (`users.team_id` e `teams.manager_user_id`).
update users set team_id = null where email like 'prova-cdc16-f7-%';
update teams set manager_user_id = null where name like 'cdc16-f7%';
delete from teams where name like 'cdc16-f7%';
delete from users where email like 'prova-cdc16-f7-%';
delete from companies where id in (select id from alvo_empresas);

commit;

-- O que sobrou, para a conferência não ser pelo "commit OK".
select 'demandas com prefixo' as o_que, count(*) from presales_demands where demand_ref like 'cdc16-f7%'
union all select 'empresas', count(*) from companies where name like 'cdc16-f7%'
union all select 'oportunidades', count(*) from opportunities where name like 'cdc16-f7%'
union all select 'pedidos de cancelamento', count(*) from presales_demand_cancellations
union all select 'usuarios da prova', count(*) from users where email like 'prova-cdc16-f7-%';
