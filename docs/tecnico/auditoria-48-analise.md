# CRM-AUDIT48, fase 1: análise antes do diff (09/12/2026)

Decisão do dono (EXT-CRM-08): "Todas as 48" tabelas sem gatilho de auditoria passam a gravar no `audit_log`. Esta análise foi feita num Postgres descartável com as 153 migrations (base `5c51809e`). **A fase 2 está implementada (CRM-AUDIT48b, migration 0154, ver `auditoria.md`, seção "Cobertura total das tabelas de tenant"): decisão do dono em 09/12/2026, "Todas as 48" = as 55, com `SECURITY DEFINER`, id sintético para `iam_*`, colunas sensíveis omitidas e `slim` nas cinco de alto volume. O texto abaixo é a análise que levou a essas proteções.**

## 1. A lista exata

Consulta ao catálogo: tabelas de `public` sem nenhum gatilho cuja função seja `audit_log_capture*`. Resultado: **70 tabelas**. Dessas, 15 não têm `organization_id` (o RLS do `audit_log` exige `organization_id = current_org_id()` e a coluna é `NOT NULL`): `platform_*` (9), `hardware_samples*` (2), `job_runs`, `rate_limit_counters`, `iam_contingency_limit`, `ai_offline_outbox`. Não são tabelas de tenant, ficam fora, como na 0138. Sobram **55 tabelas de tenant** (fora `audit_log`, que é o próprio ledger). O "~48" do contrato é essa conta com outra fronteira; a lista real é esta.

| tipo | tabelas | n |
|---|---|---|
| Negócio | `account_visits`, `opportunity_message_threads`, `opportunity_enrichment_suggestions`, `custom_field_values`, `presales_demands`, `presales_demand_cancellations`, `presales_demand_documents`, `presales_demand_project_state`, `presales_proposal_document_history`, `presales_proposal_provenance` | 10 |
| Configuração / preferência | `ai_analysis_schedules`, `user_ui_preferences` | 2 |
| Conteúdo de conversa e documento | `opportunity_messages`, `opportunity_message_attachments`, `communication_messages`, `communication_message_attachments`, `ai_analysis_threads`, `ai_analysis_turns`, `document_chunks` | 7 |
| Ledger próprio (já é histórico append-only) | `opportunity_stage_history`, `opportunity_value_trail`, `presales_demand_events`, `iam_refusal_ledger`, `iam_contingency_event` | 5 |
| Técnica: execução, fila, cache, controle | `ai_runs`, `automation_runs`, `enrichment_runs`, `sla_events`, `notifications`, `daily_briefings`, `account_health_snapshots`, `account_intelligence_snapshots`, `pipeline_health_snapshots`, `calendar_events`, `presales_inbound_idempotency`, `erasure_value_trail_scrub`, `owner_backfill_log`, `iam_event_outbox`, `iam_logout_outbox`, `iam_ended_sid`, `iam_machine_jti`, `iam_login_tx`, `iam_jwks_cache`, `iam_availability_evidence` | 20 |
| Segredo ou credencial | `user_sessions`, `password_history`, `iam_contingency_code`, `iam_contingency_credential`, `iam_temporary_access`, `iam_machine_key`, `iam_applied_operation` | 7 |
| Estado de integração CMIaM | `iam_integration`, `iam_link_state`, `iam_account_link`, `iam_handover_parked` | 4 |

## 2. Como o gatilho atual funciona

- `audit_log_capture()` (0013/0123): `AFTER INSERT OR UPDATE OR DELETE ... FOR EACH ROW`, **invoker** (sem `SECURITY DEFINER`). Grava `action` (`insert`/`update`/`delete`), `entity_table`, `entity_id = coalesce(new.id, old.id)`, `changes = {old, new} || audit_actor_context()`, `actor_user_id` (`app.current_actor_user_id`), `actor_service`, `request_id`, `trace_id`. A linha inteira vai para `changes`.
- Variantes dedicadas (0088/0090/0138/0139/0142) tiram coluna (`- 'col'`) ou caminho de jsonb (`#-`) e trocam texto livre por `"[omitido]"`.
- Guardas (0141, 0149): `UPDATE` só de `changes` por `cmcrm_retention`; `DELETE` só pelas funções `audit_log_retention_purge` e `audit_log_subject_purge` (SECURITY DEFINER, GUC `cmcrm.audit_retention`); `TRUNCATE` sempre recusado. Nada disso muda.
- Consequência do gatilho ser invoker: o INSERT no `audit_log` roda com a role de quem escreveu a linha, sob o RLS dela. Quem não tem `INSERT` em `audit_log` ou escreve sem tenant corrente **falha com 42501 e derruba a operação**. Só `cmcrm_app`, `cmcrm_bootstrap` e `cmcrm_iam_admin` têm `INSERT`; `cmcrm_retention` não.

## 3. Risco de volume (estimativa por leitura do código; não se mediu a demo, fora do mandato)

Cada linha mexida vira 1 linha no `audit_log` (0,5 a 2 kB; mais se a linha for larga). O ledger é só-inserção e a retenção é por tenant, não por tabela.

- **`user_sessions`**: rotação a cada refresh (~30 por dia por usuário ativo, já medido no AUD5), 2 linhas por rotação (UPDATE/INSERT), com `refresh_token_hash`.
- **`document_chunks`**: dezenas a centenas de linhas por documento, cada uma com `embedding` (centenas de floats em jsonb, ~12 kB) e `text`. Um documento de 100 páginas passa de 5 MB de `audit_log` numa transação.
- **`calendar_events`**: sincronização externa grava em lote (centenas por sincronização por usuário), repetida a cada ciclo.
- **`notifications`**, **`sla_events`**, **`ai_runs`**, **`automation_runs`**, **`enrichment_runs`**: 1 a N linhas por ação de usuário ou por tick, dirigidas por sistema.
- **`presales_inbound_idempotency`**: 1 linha por chamada de entrada do CMPCP, com `request_hash`.
- **`iam_machine_jti`** (1 por chamada de máquina), **`iam_login_tx`** (1 por login SSO, com `nonce` e `code_verifier`), **`iam_ended_sid`**, **`iam_jwks_cache`** (renovação), `iam_*_outbox`: tráfego de segurança com trilha própria (`auth.cmiam.*`, `contingency.*`).
- **Snapshots** (`account_health`, `account_intelligence`, `pipeline_health`) e `daily_briefings`: recalculados por lote e por dia.
- Baixo volume, sem risco: as 12 tabelas de negócio/configuração da primeira e segunda linhas da seção 1.

## 4. Colunas sensíveis (ficariam FORA de `changes`)

`user_sessions.refresh_token_hash`; `password_history.password_hash`; `iam_login_tx.nonce`, `code_verifier`; `iam_contingency_code.code_mac`; `iam_contingency_credential.salt`, `verifier_mac`; `iam_temporary_access.code_mac`; `iam_machine_key.public_key`; `iam_applied_operation.fencing_token`; `iam_availability_evidence.nonce_hash`; `document_chunks.embedding`, `text`; `opportunity_messages.body`; `communication_messages.body`, `body_html`; `ai_analysis_turns.content`; `custom_field_values.value_*` (texto livre, pode ter dado pessoal); `opportunity_enrichment_suggestions` (valor sugerido); `presales_*.document_storage_key` e `idempotency_key` (referência interna). Todas têm de sair por função dedicada, como na 0138. As tabelas de segredo puro não ganham nada com gatilho: a fotografia seria só `id` e hora.

## 5. Onde o gatilho é tecnicamente inseguro (exige decisão)

1. **Escritor sem permissão no `audit_log`.** `cmcrm_retention` apaga `erasure_value_trail_scrub` e `iam_contingency_event` e altera `opportunity_value_trail.note`. Com gatilho invoker, a purga LGPD e a retenção passariam a falhar com 42501. Contornar exige `SECURITY DEFINER` na função, que muda a superfície de segurança do ledger.
2. **PK que não é `id uuid`.** 14 das 18 `iam_*` não têm coluna `id` (chave composta, texto ou `evidence_id`) (`sid`, `jti`, `kid`, `organization_id`); `audit_log.entity_id` é `uuid NOT NULL`. Não há como registrar sem inventar um id.
3. **Escrita fora de tenant.** O `iam_*` é escrito por `cmcrm_iam_admin` antes de existir sessão (backchannel, login), sem `current_org_id()`: o INSERT no `audit_log` é recusado pelo RLS e o login quebra.
4. **Volume.** `document_chunks`, `calendar_events`, `user_sessions` e a lista técnica da seção 3 multiplicam a escrita do banco sem informação útil para quem lê a trilha.
5. **Cascata.** `DELETE` de organização (limpeza de tenant de teste) dispararia centenas de gatilhos fora do tenant e o RLS recusaria; a 0138 já excluiu o DELETE de `organizations` por isso.

## 6. Quem lê o `audit_log` e o que muda

- **Tela de trilha** (`GET /audit-log`, `AdminAuditTrailPage`): cada tabela nova precisa de rótulo em `NOME_POR_TABELA`, senão volta "Registro sem nome". Trilha mais volumosa pesa na paginação e no filtro por tabela.
- **Exportação do tenant** (`tenant-export.ts`): `audit_log` já é exportada inteira, com redação de `AUDIT_LOG_SENSITIVE_KEYS`; tabela nova não entra no `EXPORTED_TABLES`. O teste `tenant-export-completeness` não muda. Mais linhas, export maior.
- **Eliminação LGPD** (`purgeSubjectAuditTrail`, `audit_log_subject_purge`): casa por `entity_id`, `local_user_id`, `external_id` e, só nas tabelas de `AUDIT_TABLES_SUBJECT_OWNED`, por `person_id`/`user_id` em `changes`. Tabela nova que guarda dado de pessoa precisa entrar nessa lista ou o titular sobra no ledger.
- **Retenção** (`audit_log_retention_purge`): apaga por idade e tenant; o crescimento só vira custo até o prazo da política.
- **Texto livre** na fotografia exige varredura de eliminação (`erasure-text-scrub`) ou omissão; a regra da casa é omitir.

## 7. Recomendação

Cobrir já, na 0154, as **12 tabelas de negócio e configuração** (seção 1, duas primeiras linhas), com função dedicada que omite `custom_field_values.value_*`, `presales_*.document_storage_key`, `idempotency_key` e o valor de `opportunity_enrichment_suggestions`. Volume baixo, sem escritor de role restrita, `id uuid`.

Não cobrir por gatilho as outras 43, com o motivo de cada grupo na seção 5: ledgers próprios, técnica de volume, segredo e CMIaM (trilha por evento explícito, já existente). Para "quem mudou o quê" nelas, a resposta é o ledger da própria tabela ou o evento explícito.

A pergunta ao dono: manter "todas as 55" mesmo assim exigiria SECURITY DEFINER no gatilho, id sintético para `iam_*` e aceitar o crescimento da seção 3, ou aceitar a recomendação de cobrir as 12 e documentar as 43 como cobertas por trilha própria.
