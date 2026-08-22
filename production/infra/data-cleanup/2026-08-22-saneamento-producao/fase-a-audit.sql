-- =====================================================================================
-- FASE A — a trilha de auditoria das organizações removidas.
--
-- Roda ANTES da remoção das organizações, e separada dela, pelo motivo estrutural medido em
-- 21/08/2026 e registrado no README de `2026-08-21-lixo-de-suite/`: `audit_log.actor_user_id`
-- referencia `users` e NÃO TEM ÍNDICE (confirmado de novo em 22/08 — os quatro índices da
-- tabela são `id`, `(organization_id, created_at)`, `request_id` e `trace_id`). Cada usuário
-- removido em cascata força uma varredura sequencial da `audit_log` inteira. Com 15.027 linhas
-- e 389 usuários a varredura ainda é barata, mas o custo é quadrático e o método é o mesmo —
-- e é o método que fica versionado, não o número de hoje.
--
-- CRITÉRIO — a diferença desta limpeza para a de 21/08, e a razão de os scripts serem novos:
-- lá o alvo casava um padrão de nome (10+ dígitos seguidos, o carimbo epoch da suíte). Aqui
-- isso NÃO serve: 18 das 318 organizações que saem foram nomeadas por gente ("Painéis doc 21
-- doc21f1", "Espera e contato doc 21 f3v4") e não casariam com padrão nenhum. Preservar por
-- LISTA EXPLÍCITA e apagar o complemento é o único critério que cobre as duas populações, e é
-- o que a Fase 4 do doc 21 determina: uma denylist por nome erra em favor da destruição.
--
-- O que substitui a proteção que o padrão de nome dava (um tenant real futuro que ninguém
-- lembrou de listar): a TRAVA 1, que exige o total de organizações ser exatamente o que foi
-- inventariado e aprovado pelo dono. Um tenant criado entre a aprovação e a execução aborta a
-- transação, em vez de sair calado junto com o lixo.
--
-- PRESERVADOS (aprovação do dono em 22/08/2026, passo 1 da Fase 4 do doc 21):
--   CloudMountain  1bfa9a1f-a5ba-4717-9bbd-2b488d75da1f  — 2 usuários, 5 empresas, 176 linhas
--   CMCRM Dev      7de52a4f-6fc8-47ac-a7ca-343061f25922  — 2 usuários, 3 empresas,  79 linhas
-- =====================================================================================
\set ON_ERROR_STOP on
\set PRES_A '1bfa9a1f-a5ba-4717-9bbd-2b488d75da1f'
\set PRES_B '7de52a4f-6fc8-47ac-a7ca-343061f25922'

\timing on
BEGIN;

\echo '--- INVENTÁRIO ---'
SELECT 'organizações no banco'                AS o, count(*) FROM organizations
UNION ALL SELECT 'organizações preservadas',     count(*) FROM organizations WHERE id IN (:'PRES_A', :'PRES_B')
UNION ALL SELECT 'audit_log total',              count(*) FROM audit_log
UNION ALL SELECT 'audit_log dos preservados',    count(*) FROM audit_log WHERE organization_id IN (:'PRES_A', :'PRES_B')
UNION ALL SELECT 'audit_log org nulo',           count(*) FROM audit_log WHERE organization_id IS NULL;

\echo '--- TRAVA 1: o banco é o mesmo que o dono aprovou (320 organizações) ---'
DO $$
DECLARE n int;
BEGIN
  SELECT count(*) INTO n FROM organizations;
  IF n <> 320 THEN
    RAISE EXCEPTION 'ABORTADO: % organizações no banco, o inventário aprovado tinha 320 — alguém criou ou removeu tenant desde a aprovação. Refaça o inventário e reconfirme com o dono.', n;
  END IF;
END $$;

\echo '--- TRAVA 2: as duas organizações preservadas existem ---'
DO $$
DECLARE cm int; dev int;
BEGIN
  SELECT count(*) INTO cm  FROM organizations WHERE id = '1bfa9a1f-a5ba-4717-9bbd-2b488d75da1f';
  SELECT count(*) INTO dev FROM organizations WHERE id = '7de52a4f-6fc8-47ac-a7ca-343061f25922';
  IF cm <> 1 OR dev <> 1 THEN
    RAISE EXCEPTION 'ABORTADO: CloudMountain=% CMCRM Dev=% — a lista de preservação não bate com o banco', cm, dev;
  END IF;
END $$;

\echo '--- TRAVA 3: a trilha dos preservados está onde se espera (176 + 79 = 255) ---'
DO $$
DECLARE cm int; dev int;
BEGIN
  SELECT count(*) INTO cm  FROM audit_log WHERE organization_id = '1bfa9a1f-a5ba-4717-9bbd-2b488d75da1f';
  SELECT count(*) INTO dev FROM audit_log WHERE organization_id = '7de52a4f-6fc8-47ac-a7ca-343061f25922';
  IF cm <> 176 OR dev <> 79 THEN
    RAISE EXCEPTION 'ABORTADO: trilha preservada CloudMountain=% (esperado 176) CMCRM Dev=% (esperado 79)', cm, dev;
  END IF;
END $$;

\echo '--- TRAVA 4: nenhuma linha órfã (org_id nulo) seria varrida junto ---'
DO $$
DECLARE n int;
BEGIN
  SELECT count(*) INTO n FROM audit_log WHERE organization_id IS NULL;
  IF n <> 0 THEN
    RAISE EXCEPTION 'ABORTADO: % linha(s) de audit_log sem organização — escopo não previsto', n;
  END IF;
END $$;

\echo '--- REMOVENDO a trilha das organizações que saem ---'
-- Critério NEGATIVO de propósito (mesma razão de 21/08): sai tudo que não é dos preservados.
-- Nenhuma linha dos preservados pode escapar por erro de enumeração do complemento.
DELETE FROM audit_log
 WHERE organization_id NOT IN (:'PRES_A', :'PRES_B');

\echo '--- TRAVA 5 (pós-DELETE): sobrou exatamente a trilha dos preservados ---'
-- ⚠ Conferir a CONTAGEM, não a ausência de erro. Sob `force row level security` um DELETE sem
-- contexto de tenant afeta zero linha e retorna sem erro nenhum (`DELETE 0`), indistinguível de
-- um DELETE bem-sucedido. Este bloco é o que separa os dois casos. (A role que roda estes
-- scripts, `cmcrm_migrator`, é superusuária e bypassa RLS — mas a trava não depende disso.)
DO $$
DECLARE n int; cm int; dev int;
BEGIN
  SELECT count(*) INTO n FROM audit_log;
  IF n <> 255 THEN
    RAISE EXCEPTION 'ABORTADO: sobraram % linhas de audit_log, esperado 255', n;
  END IF;
  SELECT count(*) INTO cm  FROM audit_log WHERE organization_id = '1bfa9a1f-a5ba-4717-9bbd-2b488d75da1f';
  SELECT count(*) INTO dev FROM audit_log WHERE organization_id = '7de52a4f-6fc8-47ac-a7ca-343061f25922';
  IF cm <> 176 OR dev <> 79 THEN
    RAISE EXCEPTION 'ABORTADO: CloudMountain=% CMCRM Dev=% não são as 255 esperadas', cm, dev;
  END IF;
  RAISE NOTICE 'trilha preservada: CloudMountain=% CMCRM Dev=%', cm, dev;
END $$;

\echo '--- O QUE FICOU ---'
SELECT count(*) AS audit_log_restante FROM audit_log;
