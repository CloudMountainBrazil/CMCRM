-- =====================================================================================
-- Fase 8 do doc 19 (decisão D05) — limpeza dos registros de teste do tenant CloudMountain.
--
-- AUTORIZAÇÃO: dada explicitamente pelo dono, com este escopo (só CloudMountain) e com a
-- instrução de PRESERVAR as duas conversas que contêm dado pessoal real.
--
-- CRITÉRIO — nenhum registro sai por "parecer" de teste. Cada um tem marcador objetivo:
--   (a) companies.origin começa com 'e2e-'  → semeadura declarada de suíte
--   (b) domínio .invalid                    → RFC 2606/6761: TLD reservado, nunca resolve;
--                                             só existe em teste, por definição
--   (c) leads.channel_handle 'lead-teste-<epoch>-<n>' → carimbo de tempo de suíte
--   (d) a conversa f3a01000-…, DECLARADA no §5.3.9 como semeada para prova visual
--   (e) mensagens que dizem no próprio corpo que são simulação de SPF/DKIM
--
-- FICA DE FORA, por decisão do dono:
--   • d49f7001 — três alertas REAIS do Google, chegados por IMAP numa caixa real
--   • f6aa690b — corpo "teste", mas carrega assinatura pessoal real (nome e telefone)
--   • audit_log — trilha de auditoria não se apaga em limpeza de dado; ela é, inclusive,
--     onde esta limpeza fica registrada
--
-- Os alvos são MATERIALIZADOS antes de qualquer DELETE: `companies → communications` é
-- ON DELETE SET NULL, então apagar as empresas primeiro apagaria o próprio critério que
-- seleciona as conversas, no meio da transação.
-- =====================================================================================
\set ON_ERROR_STOP on
\set ORG '1bfa9a1f-a5ba-4717-9bbd-2b488d75da1f'

BEGIN;

CREATE TEMP TABLE alvo_empresas ON COMMIT DROP AS
  SELECT id, name FROM companies
   WHERE organization_id = :'ORG' AND (origin LIKE 'e2e-%' OR name LIKE '%.invalid');

CREATE TEMP TABLE alvo_pessoas ON COMMIT DROP AS
  SELECT id, name FROM people
   WHERE organization_id = :'ORG' AND array_to_string(emails, ',') LIKE '%.invalid%';

CREATE TEMP TABLE alvo_leads ON COMMIT DROP AS
  SELECT id, channel_handle FROM leads
   WHERE organization_id = :'ORG' AND channel_handle ~ '^lead-teste-[0-9]+-[0-9]+$';

CREATE TEMP TABLE alvo_conversas ON COMMIT DROP AS
  SELECT DISTINCT c.id, c.channel FROM communications c
   WHERE c.organization_id = :'ORG'
     AND ( c.company_id IN (SELECT id FROM alvo_empresas)
        OR c.id::text LIKE 'f3a01000%'
        OR EXISTS (SELECT 1 FROM communication_messages m
                    WHERE m.communication_id = c.id AND m.body LIKE '%SPF/DKIM%') );

\echo '--- ALVOS MATERIALIZADOS ---'
SELECT 'empresas' AS alvo, count(*) FROM alvo_empresas
UNION ALL SELECT 'pessoas', count(*) FROM alvo_pessoas
UNION ALL SELECT 'leads', count(*) FROM alvo_leads
UNION ALL SELECT 'conversas', count(*) FROM alvo_conversas
UNION ALL SELECT 'mensagens (cascata)', count(*) FROM communication_messages
                                              WHERE communication_id IN (SELECT id FROM alvo_conversas);

\echo '--- TRAVA: nenhuma conversa preservada pode estar entre os alvos ---'
DO $$
DECLARE preservadas int;
BEGIN
  SELECT count(*) INTO preservadas FROM alvo_conversas
   WHERE id::text LIKE 'd49f7001%' OR id::text LIKE 'f6aa690b%';
  IF preservadas > 0 THEN
    RAISE EXCEPTION 'ABORTADO: % conversa(s) com dado pessoal real entraram no escopo', preservadas;
  END IF;
END $$;

\echo '--- TRAVA: o dado de trabalho tem de sobreviver ---'
DO $$
DECLARE restantes int;
BEGIN
  SELECT count(*) INTO restantes FROM companies
   WHERE organization_id = '1bfa9a1f-a5ba-4717-9bbd-2b488d75da1f'
     AND id NOT IN (SELECT id FROM alvo_empresas);
  IF restantes <> 5 THEN
    RAISE EXCEPTION 'ABORTADO: sobrariam % empresas, esperado 5', restantes;
  END IF;
END $$;

\echo '--- REMOVENDO ---'
DELETE FROM communications WHERE id IN (SELECT id FROM alvo_conversas);
DELETE FROM companies      WHERE id IN (SELECT id FROM alvo_empresas);
DELETE FROM people         WHERE id IN (SELECT id FROM alvo_pessoas);
DELETE FROM leads          WHERE id IN (SELECT id FROM alvo_leads);

\echo '--- O QUE FICOU ---'
SELECT 'empresas' AS o, count(*) FROM companies      WHERE organization_id = :'ORG'
UNION ALL SELECT 'pessoas',   count(*) FROM people          WHERE organization_id = :'ORG'
UNION ALL SELECT 'leads',     count(*) FROM leads           WHERE organization_id = :'ORG'
UNION ALL SELECT 'conversas', count(*) FROM communications  WHERE organization_id = :'ORG'
UNION ALL SELECT 'mensagens', count(*) FROM communication_messages WHERE organization_id = :'ORG'
UNION ALL SELECT 'oportunidades', count(*) FROM opportunities WHERE organization_id = :'ORG'
UNION ALL SELECT 'tarefas',   count(*) FROM tasks           WHERE organization_id = :'ORG'
UNION ALL SELECT 'reunioes',  count(*) FROM meetings        WHERE organization_id = :'ORG'
UNION ALL SELECT 'audit_log', count(*) FROM audit_log       WHERE organization_id = :'ORG';

COMMIT;
