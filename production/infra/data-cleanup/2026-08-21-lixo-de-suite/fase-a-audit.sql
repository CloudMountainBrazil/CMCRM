-- ENCERRADO (CRM-AUDG, 07/12/2026): executado em 21/08/2026; NAO reexecutar. A migration 0149 barra
-- DELETE no audit_log e a trilha do tenant de teste FICA, por decisao do dono.
\echo ENCERRADO: nao reexecutar (CRM-AUDG)
\quit
-- =====================================================================================
-- FASE A — a trilha de auditoria das organizações efêmeras.
--
-- Por que esta fase existe SEPARADA da remoção das organizações: o ensaio com ROLLBACK
-- mediu, e o gargalo é estrutural. `audit_log.actor_user_id` referencia `users` e NÃO TEM
-- ÍNDICE, com 3,2 milhões de linhas. Ao apagar 6.419 usuários em cascata, o Postgres precisa
-- verificar essa FK para cada um — e uma varredura sequencial de 3,2 M linhas por usuário não
-- termina em tempo útil (o ensaio passou de 17 minutos só nesse passo e foi cancelado).
--
-- Apagar as linhas ANTES, na mesma transação, não resolve: elas continuam FISICAMENTE na
-- tabela até um VACUUM, e a varredura as percorre do mesmo jeito. E `VACUUM` não roda dentro
-- de transação. Por isso são duas transações, com um VACUUM FULL entre elas.
--
-- O que se perde ao separar: atomicidade entre as duas fases. O que cobre esse risco: o
-- backup completo restaurável (`backup-pre-limpeza.dump`, 261 MB, TOC verificado) e o fato de
-- que cada fase tem as suas próprias travas — nenhuma delas remove nada sem antes provar que
-- o dado de trabalho está identificado e sobreviverá.
--
-- PRESERVADOS: as 255 linhas dos dois tenants de trabalho.
-- =====================================================================================
\set ON_ERROR_STOP on
\set PRES_A '1bfa9a1f-a5ba-4717-9bbd-2b488d75da1f'
\set PRES_B '7de52a4f-6fc8-47ac-a7ca-343061f25922'

\timing on
BEGIN;

\echo '--- INVENTÁRIO ---'
SELECT 'audit_log total'              AS o, count(*) FROM audit_log
UNION ALL SELECT 'dos 2 preservados', count(*) FROM audit_log WHERE organization_id IN (:'PRES_A', :'PRES_B')
UNION ALL SELECT 'org_id nulo',       count(*) FROM audit_log WHERE organization_id IS NULL
UNION ALL SELECT 'de org que ainda existe e nao e preservada', count(*)
  FROM audit_log a WHERE a.organization_id IN (SELECT id FROM organizations WHERE id NOT IN (:'PRES_A', :'PRES_B'));

\echo '--- TRAVA 1: a trilha dos preservados está onde se espera ---'
DO $$
DECLARE n int;
BEGIN
  SELECT count(*) INTO n FROM audit_log
   WHERE organization_id IN ('1bfa9a1f-a5ba-4717-9bbd-2b488d75da1f','7de52a4f-6fc8-47ac-a7ca-343061f25922');
  IF n <> 255 THEN
    RAISE EXCEPTION 'ABORTADO: esperado 255 linhas dos preservados, encontrado %', n;
  END IF;
END $$;

\echo '--- TRAVA 2: nenhuma linha órfã (org_id nulo) seria varrida junto ---'
DO $$
DECLARE n int;
BEGIN
  SELECT count(*) INTO n FROM audit_log WHERE organization_id IS NULL;
  IF n <> 0 THEN
    RAISE EXCEPTION 'ABORTADO: % linha(s) de audit_log sem organização — escopo não previsto', n;
  END IF;
END $$;

\echo '--- REMOVENDO a trilha das organizações efêmeras ---'
-- Critério NEGATIVO de propósito: sai tudo que não é dos dois preservados. É mais seguro que
-- casar o padrão de nome aqui — uma linha de auditoria de organização já removida por engano
-- em outra ocasião também sai, e nenhuma linha dos preservados pode escapar por erro de regex.
DELETE FROM audit_log
 WHERE organization_id NOT IN (:'PRES_A', :'PRES_B');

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
  IF cm + dev <> 255 THEN
    RAISE EXCEPTION 'ABORTADO: CloudMountain=% CMCRM Dev=% não somam 255', cm, dev;
  END IF;
  RAISE NOTICE 'trilha preservada: CloudMountain=% CMCRM Dev=%', cm, dev;
END $$;

\echo '--- O QUE FICOU ---'
SELECT count(*) AS audit_log_restante FROM audit_log;
