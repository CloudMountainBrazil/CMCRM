-- =====================================================================================
-- FASE B — as 318 organizações que saem, e tudo que pende delas.
--
-- Roda DEPOIS da Fase A e do `VACUUM (FULL, ANALYZE) audit_log`, e é essa ordem que a torna
-- barata: com a trilha das removidas fora e o espaço recuperado fisicamente, a verificação da
-- FK `audit_log.actor_user_id → users` (sem índice) deixa de varrer as linhas que já não
-- existem — elas continuariam FISICAMENTE na tabela sem o VACUUM, e o `DELETE` da Fase A
-- sozinho não resolveria nada.
--
-- As 67 tabelas com `organization_id` têm TODAS `ON DELETE CASCADE` (verificado em 22/08 —
-- zero exceções, incluindo as três estreadas pela Fase 3: `communications`,
-- `communication_messages` e `opportunity_stage_history`). A única que precisava de `DELETE`
-- explícito é a `audit_log`, e ela já saiu na Fase A.
--
-- CRITÉRIO: lista explícita de PRESERVAÇÃO, complemento sai. Ver o cabeçalho da Fase A.
-- =====================================================================================
\set ON_ERROR_STOP on
\set PRES_A '1bfa9a1f-a5ba-4717-9bbd-2b488d75da1f'
\set PRES_B '7de52a4f-6fc8-47ac-a7ca-343061f25922'

\timing on
BEGIN;

CREATE TEMP TABLE alvo_orgs ON COMMIT DROP AS
  SELECT id, name FROM organizations
   WHERE id NOT IN (:'PRES_A', :'PRES_B');
CREATE INDEX ON alvo_orgs (id);
ANALYZE alvo_orgs;

\echo '--- ALVOS MATERIALIZADOS ---'
SELECT 'organizações que saem'   AS alvo, count(*) FROM alvo_orgs
UNION ALL SELECT 'organizações que ficam', count(*) FROM organizations WHERE id NOT IN (SELECT id FROM alvo_orgs)
UNION ALL SELECT 'usuários que saem',      count(*) FROM users     WHERE organization_id IN (SELECT id FROM alvo_orgs)
UNION ALL SELECT 'companies que saem',     count(*) FROM companies WHERE organization_id IN (SELECT id FROM alvo_orgs)
UNION ALL SELECT 'communications que saem',count(*) FROM communications WHERE organization_id IN (SELECT id FROM alvo_orgs)
UNION ALL SELECT 'communication_messages que saem', count(*) FROM communication_messages WHERE organization_id IN (SELECT id FROM alvo_orgs)
UNION ALL SELECT 'opportunity_stage_history que sai', count(*) FROM opportunity_stage_history WHERE organization_id IN (SELECT id FROM alvo_orgs);

\echo '--- TRAVA 1: nenhum preservado pode estar entre os alvos ---'
DO $$
DECLARE n int;
BEGIN
  SELECT count(*) INTO n FROM alvo_orgs
   WHERE id IN ('1bfa9a1f-a5ba-4717-9bbd-2b488d75da1f','7de52a4f-6fc8-47ac-a7ca-343061f25922');
  IF n > 0 THEN
    RAISE EXCEPTION 'ABORTADO: % tenant(s) preservado(s) entraram no escopo', n;
  END IF;
END $$;

\echo '--- TRAVA 2: escopo exato — saem 318, ficam 2 ---'
DO $$
DECLARE saem int; ficam int;
BEGIN
  SELECT count(*) INTO saem FROM alvo_orgs;
  SELECT count(*) INTO ficam FROM organizations WHERE id NOT IN (SELECT id FROM alvo_orgs);
  IF saem <> 318 THEN
    RAISE EXCEPTION 'ABORTADO: % organizações no escopo, esperado exatamente 318 (o inventário aprovado)', saem;
  END IF;
  IF ficam <> 2 THEN
    RAISE EXCEPTION 'ABORTADO: sobrariam % organizações, esperado 2', ficam;
  END IF;
END $$;

\echo '--- TRAVA 3: a Fase A terminou (a trilha já está reduzida a 255) ---'
DO $$
DECLARE n int;
BEGIN
  SELECT count(*) INTO n FROM audit_log;
  IF n <> 255 THEN
    RAISE EXCEPTION 'ABORTADO: audit_log tem % linhas, esperado 255 — a Fase A não terminou', n;
  END IF;
END $$;

\echo '--- REMOVENDO (as 67 tabelas com organization_id saem por ON DELETE CASCADE) ---'
DELETE FROM organizations WHERE id IN (SELECT id FROM alvo_orgs);

\echo '--- TRAVA 4 (pós-DELETE): o dado preservado sobreviveu inteiro? ---'
-- ⚠ Aqui NÃO se verifica o TOTAL da `audit_log`: o próprio DELETE dispara os triggers
-- `audit_log_capture` de dezenas de tabelas, e a remoção em cascata GRAVA auditoria da própria
-- remoção. Exigir o total de volta em 255 seria exigir que o banco não registrasse o que acabou
-- de fazer — foi essa asserção errada que abortou a limpeza de 21/08 na primeira execução. O que
-- precisa sobreviver é a trilha DOS PRESERVADOS, e é isso que se verifica.
DO $$
DECLARE orgs int; cm int; dev int; trilha int; usr_dev int; usr_cm int; emp int; gerada int;
BEGIN
  SELECT count(*) INTO orgs FROM organizations;
  IF orgs <> 2 THEN
    RAISE EXCEPTION 'ABORTADO: sobraram % organizações, esperado 2', orgs;
  END IF;
  SELECT count(*) INTO cm  FROM organizations WHERE id = '1bfa9a1f-a5ba-4717-9bbd-2b488d75da1f';
  SELECT count(*) INTO dev FROM organizations WHERE id = '7de52a4f-6fc8-47ac-a7ca-343061f25922';
  IF cm <> 1 OR dev <> 1 THEN
    RAISE EXCEPTION 'ABORTADO: CloudMountain=% CMCRM Dev=% — um dos preservados sumiu', cm, dev;
  END IF;
  SELECT count(*) INTO trilha FROM audit_log
   WHERE organization_id IN ('1bfa9a1f-a5ba-4717-9bbd-2b488d75da1f','7de52a4f-6fc8-47ac-a7ca-343061f25922');
  IF trilha <> 255 THEN
    RAISE EXCEPTION 'ABORTADO: a trilha dos preservados ficou com % linhas, esperado 255', trilha;
  END IF;
  -- A conta com TOTP que a suíte e2e dirige (admin@cmcrm-dev.test) vive no CMCRM Dev. Sem
  -- usuário ali, a limpeza teria quebrado o ambiente em vez de arrumá-lo.
  SELECT count(*) INTO usr_dev FROM users WHERE organization_id = '7de52a4f-6fc8-47ac-a7ca-343061f25922';
  SELECT count(*) INTO usr_cm  FROM users WHERE organization_id = '1bfa9a1f-a5ba-4717-9bbd-2b488d75da1f';
  IF usr_dev <> 2 OR usr_cm <> 2 THEN
    RAISE EXCEPTION 'ABORTADO: usuários CloudMountain=% (esperado 2) CMCRM Dev=% (esperado 2)', usr_cm, usr_dev;
  END IF;
  -- Dado de trabalho: 5 empresas no CloudMountain + 3 no CMCRM Dev.
  SELECT count(*) INTO emp FROM companies;
  IF emp <> 8 THEN
    RAISE EXCEPTION 'ABORTADO: sobraram % empresas, esperado 8 (5 CloudMountain + 3 CMCRM Dev)', emp;
  END IF;
  SELECT count(*) INTO gerada FROM audit_log
   WHERE organization_id NOT IN ('1bfa9a1f-a5ba-4717-9bbd-2b488d75da1f','7de52a4f-6fc8-47ac-a7ca-343061f25922');
  RAISE NOTICE 'preservados intactos: 2 organizações, % + % usuários, % empresas, 255 linhas de trilha', usr_cm, usr_dev, emp;
  RAISE NOTICE 'auditoria gerada pela própria remoção (sai na Fase C): % linhas', gerada;
END $$;

\echo '--- O QUE FICOU ---'
SELECT 'organizations' AS o, count(*) FROM organizations
UNION ALL SELECT 'users',                     count(*) FROM users
UNION ALL SELECT 'companies',                 count(*) FROM companies
UNION ALL SELECT 'people',                    count(*) FROM people
UNION ALL SELECT 'opportunities',             count(*) FROM opportunities
UNION ALL SELECT 'opportunity_stage_history', count(*) FROM opportunity_stage_history
UNION ALL SELECT 'communications',            count(*) FROM communications
UNION ALL SELECT 'communication_messages',    count(*) FROM communication_messages
UNION ALL SELECT 'taxonomy_terms',            count(*) FROM taxonomy_terms
UNION ALL SELECT 'stages',                    count(*) FROM stages
UNION ALL SELECT 'permission_profiles',       count(*) FROM permission_profiles
UNION ALL SELECT 'approval_tiers',            count(*) FROM approval_tiers
UNION ALL SELECT 'audit_log',                 count(*) FROM audit_log;
