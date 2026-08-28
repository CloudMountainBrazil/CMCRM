-- F6 do doc 16 — apaga SÓ o que as provas desta fase criaram no CMCRM.
--
-- Por PREFIXO do nome, nunca por data: este banco tem trabalho de outras origens criado hoje, e
-- "tudo de hoje" levaria junto o de outra pessoa. A regra é a mesma que a F4 e a F5 escreveram.
--
-- Roda com o papel do MIGRADOR de propósito: `opportunity_value_trail` é append-only e não
-- concede `delete` a `cmcrm_app` — que é exatamente o que se quer que aconteça com qualquer
-- código de produto que tente apagar uma linha da trilha. Um script de limpeza de prova não é
-- código de produto, e é por isso que ele precisa de outro papel para existir.
begin;

create temporary table alvo_empresas as
  select id from companies
   where name like 'cdc16-f6%' or name like 'prova-cdc16-f6-%';

create temporary table alvo_oportunidades as
  select id from opportunities
   where name like 'cdc16-f6%' or name like 'prova-cdc16-f6-%'
      or company_id in (select id from alvo_empresas);

create temporary table alvo_demandas as
  select id from presales_demands
   where opportunity_id in (select id from alvo_oportunidades);

delete from presales_demand_events        where demand_id in (select id from alvo_demandas);
delete from presales_demand_project_state where demand_id in (select id from alvo_demandas);
delete from presales_demand_documents     where demand_id in (select id from alvo_demandas);
delete from presales_proposal_provenance  where demand_id in (select id from alvo_demandas);
delete from presales_demands              where id        in (select id from alvo_demandas);

delete from proposal_items where proposal_id in (
  select id from proposals where opportunity_id in (select id from alvo_oportunidades));
delete from proposals                 where opportunity_id in (select id from alvo_oportunidades);
delete from opportunity_value_trail    where opportunity_id in (select id from alvo_oportunidades);
delete from opportunity_stage_history   where opportunity_id in (select id from alvo_oportunidades);
delete from opportunities               where id in (select id from alvo_oportunidades);
delete from companies                   where id in (select id from alvo_empresas);

-- A memória de idempotência das provas: sem isto, uma reexecução com as mesmas chaves devolveria
-- a resposta guardada de um cenário que já não existe.
delete from presales_inbound_idempotency
 where idempotency_key like 'f6-%' or idempotency_key like '%cdc16-f6%';

select 'empresas' as o_que, count(*) as restaram from companies
  where name like 'cdc16-f6%' or name like 'prova-cdc16-f6-%'
union all
select 'oportunidades', count(*) from opportunities
  where name like 'cdc16-f6%' or name like 'prova-cdc16-f6-%'
union all
select 'demandas espelho', count(*) from presales_demands where source = 'presales';

commit;
