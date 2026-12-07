-- ENCERRADO (CRM-AUDG, 07/12/2026): executado em 21/08/2026; NAO reexecutar. A migration 0149 barra
-- DELETE no audit_log e a trilha do tenant de teste FICA, por decisao do dono.
\echo ENCERRADO: nao reexecutar (CRM-AUDG)
\quit
-- =====================================================================================
-- FASE C — a auditoria que a própria limpeza gerou.
--
-- A Fase B removeu 5.198 organizações e, em cascata, tudo que pendia delas. Os triggers
-- `audit_log_capture`, que existem em dezenas de tabelas, registraram cada uma dessas remoções:
-- 241.774 linhas novas de auditoria, todas apontando para organizações que deixaram de existir
-- no mesmo instante.
--
-- Elas saem pelo mesmo motivo pelo qual a trilha das efêmeras saiu na Fase A: uma trilha de
-- auditoria de uma organização que não existe mais não audita nada. O registro de que ESTA
-- limpeza aconteceu não depende delas — ele está no script versionado e no log ao lado, que é
-- como o doc 19 §5.8 já tratou a limpeza anterior.
--
-- A trilha dos dois tenants de trabalho (255 linhas) continua intocada, e é a única que fica.
-- =====================================================================================
\set ON_ERROR_STOP on
\set PRES_A '1bfa9a1f-a5ba-4717-9bbd-2b488d75da1f'
\set PRES_B '7de52a4f-6fc8-47ac-a7ca-343061f25922'

\timing on
BEGIN;

\echo '--- INVENTÁRIO ---'
SELECT 'audit_log total'                       AS o, count(*) FROM audit_log
UNION ALL SELECT 'dos 2 preservados',          count(*) FROM audit_log WHERE organization_id IN (:'PRES_A', :'PRES_B')
UNION ALL SELECT 'de organização inexistente', count(*) FROM audit_log a
  WHERE NOT EXISTS (SELECT 1 FROM organizations o WHERE o.id = a.organization_id);

\echo '--- TRAVA 1: só existem duas organizações, e são as preservadas ---'
DO $$
DECLARE orgs int;
BEGIN
  SELECT count(*) INTO orgs FROM organizations;
  IF orgs <> 2 THEN
    RAISE EXCEPTION 'ABORTADO: % organizações no banco, esperado 2 (a Fase B terminou?)', orgs;
  END IF;
END $$;

\echo '--- TRAVA 2: tudo que sai é de organização que NÃO existe mais ---'
DO $$
DECLARE viva int;
BEGIN
  -- Se alguma linha alvo pertencesse a uma organização ainda viva, o critério estaria errado.
  SELECT count(*) INTO viva FROM audit_log a
   WHERE a.organization_id NOT IN ('1bfa9a1f-a5ba-4717-9bbd-2b488d75da1f','7de52a4f-6fc8-47ac-a7ca-343061f25922')
     AND EXISTS (SELECT 1 FROM organizations o WHERE o.id = a.organization_id);
  IF viva > 0 THEN
    RAISE EXCEPTION 'ABORTADO: % linha(s) alvo pertencem a organização ainda existente', viva;
  END IF;
END $$;

\echo '--- REMOVENDO a auditoria das organizações que já não existem ---'
DELETE FROM audit_log WHERE organization_id NOT IN (:'PRES_A', :'PRES_B');

\echo '--- TRAVA 3 (pós-DELETE): sobrou exatamente a trilha dos preservados ---'
DO $$
DECLARE n int; cm int; dev int;
BEGIN
  SELECT count(*) INTO n FROM audit_log;
  IF n <> 255 THEN
    RAISE EXCEPTION 'ABORTADO: sobraram % linhas, esperado 255', n;
  END IF;
  SELECT count(*) INTO cm  FROM audit_log WHERE organization_id = '1bfa9a1f-a5ba-4717-9bbd-2b488d75da1f';
  SELECT count(*) INTO dev FROM audit_log WHERE organization_id = '7de52a4f-6fc8-47ac-a7ca-343061f25922';
  IF cm <> 176 OR dev <> 79 THEN
    RAISE EXCEPTION 'ABORTADO: CloudMountain=% (esperado 176), CMCRM Dev=% (esperado 79)', cm, dev;
  END IF;
  RAISE NOTICE 'trilha final: CloudMountain=% CMCRM Dev=% total=%', cm, dev, n;
END $$;

\echo '--- O QUE FICOU ---'
SELECT count(*) AS audit_log_final FROM audit_log;
