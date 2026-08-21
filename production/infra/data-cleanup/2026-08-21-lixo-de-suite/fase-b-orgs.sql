-- =====================================================================================
-- FASE B — as organizações efêmeras e tudo que pende delas.
--
-- Roda DEPOIS da Fase A e do VACUUM FULL, e é essa ordem que a torna possível: com a
-- `audit_log` reduzida a 32 páginas, a verificação da FK `audit_log.actor_user_id → users`
-- (que não tem índice) deixa de ser uma varredura de 3,2 milhões de linhas por usuário
-- removido.
--
-- As outras 67 tabelas com `organization_id` têm ON DELETE CASCADE e saem sozinhas — a única
-- que precisava de DELETE explícito era a `audit_log`, e ela já saiu na Fase A.
--
-- CRITÉRIO DUPLO, medido em 21/08/2026:
--   (a) o nome contém 10+ dígitos seguidos → carimbo epoch que a suíte gera por rodada;
--       das 5200 organizações, exatamente 2 NÃO casam — as duas de trabalho, nomeadas por gente;
--   (b) o id não é um dos dois preservados, listados literalmente.
--   (b) sozinha bastaria hoje; (a) é o que protege um tenant real futuro que ninguém lembrou
--   de listar aqui — sem carimbo epoch, ele nunca entra no escopo.
-- =====================================================================================
\set ON_ERROR_STOP on
\set PRES_A '1bfa9a1f-a5ba-4717-9bbd-2b488d75da1f'
\set PRES_B '7de52a4f-6fc8-47ac-a7ca-343061f25922'

\timing on
BEGIN;

CREATE TEMP TABLE alvo_orgs ON COMMIT DROP AS
  SELECT id, name FROM organizations
   WHERE name ~ '[0-9]{10}'
     AND id NOT IN (:'PRES_A', :'PRES_B');
CREATE INDEX ON alvo_orgs (id);
ANALYZE alvo_orgs;

\echo '--- ALVOS MATERIALIZADOS ---'
SELECT 'organizações que saem'  AS alvo, count(*) FROM alvo_orgs
UNION ALL SELECT 'organizações que ficam', count(*) FROM organizations WHERE id NOT IN (SELECT id FROM alvo_orgs)
UNION ALL SELECT 'usuários que saem',      count(*) FROM users     WHERE organization_id IN (SELECT id FROM alvo_orgs)
UNION ALL SELECT 'companies que saem',     count(*) FROM companies WHERE organization_id IN (SELECT id FROM alvo_orgs);

\echo '--- TRAVA 1: nenhum dos dois preservados pode estar entre os alvos ---'
DO $$
DECLARE n int;
BEGIN
  SELECT count(*) INTO n FROM alvo_orgs
   WHERE id IN ('1bfa9a1f-a5ba-4717-9bbd-2b488d75da1f','7de52a4f-6fc8-47ac-a7ca-343061f25922');
  IF n > 0 THEN
    RAISE EXCEPTION 'ABORTADO: % tenant(s) de trabalho entraram no escopo', n;
  END IF;
END $$;

\echo '--- TRAVA 2: escopo — sobra exatamente 2, e o alvo não encolheu nem cresceu demais ---'
DO $$
DECLARE ficam int; saem int; total int;
BEGIN
  SELECT count(*) INTO total FROM organizations;
  SELECT count(*) INTO saem  FROM alvo_orgs;
  ficam := total - saem;
  IF ficam <> 2 THEN
    RAISE EXCEPTION 'ABORTADO: sobrariam % organizações, esperado exatamente 2', ficam;
  END IF;
  IF saem < 1000 THEN
    RAISE EXCEPTION 'ABORTADO: só % organizações casaram — o padrão de nome da suíte mudou?', saem;
  END IF;
END $$;

\echo '--- TRAVA 3: a trilha dos preservados continua intacta desde a Fase A ---'
DO $$
DECLARE n int;
BEGIN
  SELECT count(*) INTO n FROM audit_log;
  IF n <> 255 THEN
    RAISE EXCEPTION 'ABORTADO: audit_log tem % linhas, esperado 255 (a Fase A não terminou?)', n;
  END IF;
END $$;

\echo '--- REMOVENDO (as 67 tabelas com organization_id saem por ON DELETE CASCADE) ---'
DELETE FROM organizations WHERE id IN (SELECT id FROM alvo_orgs);

\echo '--- TRAVA 4 (pós-DELETE): o dado de trabalho sobreviveu inteiro? ---'
DO $$
DECLARE orgs int; cm int; dev int; trilha int; usuarios int;
BEGIN
  SELECT count(*) INTO orgs FROM organizations;
  IF orgs <> 2 THEN
    RAISE EXCEPTION 'ABORTADO: sobraram % organizações, esperado 2', orgs;
  END IF;
  SELECT count(*) INTO cm  FROM organizations WHERE id = '1bfa9a1f-a5ba-4717-9bbd-2b488d75da1f';
  SELECT count(*) INTO dev FROM organizations WHERE id = '7de52a4f-6fc8-47ac-a7ca-343061f25922';
  IF cm <> 1 OR dev <> 1 THEN
    RAISE EXCEPTION 'ABORTADO: CloudMountain=% CMCRM Dev=% — um dos tenants de trabalho sumiu', cm, dev;
  END IF;
  -- ⚠ Aqui NÃO se verifica o total da `audit_log`: o próprio DELETE dispara os triggers
  -- `audit_log_capture` que existem em dezenas de tabelas, e apagar 5198 organizações em
  -- cascata grava centenas de milhares de linhas novas — auditando a própria remoção. Exigir
  -- o total de volta em 255 seria exigir que o banco não registrasse o que acabou de fazer.
  -- (A primeira versão desta trava exigia isso, abortou a transação inteira, e estava certa em
  -- abortar: a asserção é que estava errada.)
  -- O que precisa sobreviver é a trilha DOS PRESERVADOS, e é isso que se verifica.
  SELECT count(*) INTO trilha FROM audit_log
   WHERE organization_id IN ('1bfa9a1f-a5ba-4717-9bbd-2b488d75da1f','7de52a4f-6fc8-47ac-a7ca-343061f25922');
  IF trilha <> 255 THEN
    RAISE EXCEPTION 'ABORTADO: a trilha dos preservados ficou com % linhas, esperado 255', trilha;
  END IF;
  -- A conta com TOTP que a suíte dirige vive no CMCRM Dev; sem usuário nenhum ali, a suíte
  -- perde o login e a limpeza teria quebrado o ambiente em vez de arrumá-lo.
  SELECT count(*) INTO usuarios FROM users WHERE organization_id = '7de52a4f-6fc8-47ac-a7ca-343061f25922';
  IF usuarios < 1 THEN
    RAISE EXCEPTION 'ABORTADO: CMCRM Dev ficou sem usuários — a conta com TOTP sumiu';
  END IF;
  RAISE NOTICE 'sobreviveram: 2 organizações, % usuários no CMCRM Dev, 255 linhas de trilha dos preservados', usuarios;
  DECLARE gerada int;
  BEGIN
    SELECT count(*) INTO gerada FROM audit_log
     WHERE organization_id NOT IN ('1bfa9a1f-a5ba-4717-9bbd-2b488d75da1f','7de52a4f-6fc8-47ac-a7ca-343061f25922');
    RAISE NOTICE 'auditoria gerada pela própria remoção (sai na Fase C): % linhas', gerada;
  END;
END $$;

\echo '--- O QUE FICOU ---'
SELECT 'organizações' AS o, count(*) FROM organizations
UNION ALL SELECT 'users',         count(*) FROM users
UNION ALL SELECT 'audit_log',     count(*) FROM audit_log
UNION ALL SELECT 'companies',     count(*) FROM companies
UNION ALL SELECT 'people',        count(*) FROM people
UNION ALL SELECT 'leads',         count(*) FROM leads
UNION ALL SELECT 'opportunities', count(*) FROM opportunities
UNION ALL SELECT 'tasks',         count(*) FROM tasks
UNION ALL SELECT 'approvals',     count(*) FROM approvals
UNION ALL SELECT 'approval_items',count(*) FROM approval_items
UNION ALL SELECT 'ai_runs',       count(*) FROM ai_runs
UNION ALL SELECT 'ai_action_undo_log', count(*) FROM ai_action_undo_log
UNION ALL SELECT 'communications',count(*) FROM communications
UNION ALL SELECT 'communication_messages', count(*) FROM communication_messages
UNION ALL SELECT 'meetings',      count(*) FROM meetings
UNION ALL SELECT 'documents',     count(*) FROM documents;
