# Auditoria (`audit_log`)

Fechamento da seção 5 do AUD1 (03/12/2026, decisão do dono "(b) Auditoria CMCRM"). Migration `0138`, serviço `AuditEventService`, retenção do log HTTP.

## Como funciona

- **Tabela** `audit_log`: `organization_id`, `actor_user_id`, `action`, `entity_table`, `entity_id` (uuid), `changes` (jsonb), `request_id`, `trace_id`, `actor_service`, `created_at`. RLS forçada por `organization_id = current_org_id()`. A aplicação só lê e insere; só a role `cmcrm_retention` apaga, pela política de retenção da organização.
- **Trigger de banco** (`audit_log_capture*()`): grava `insert`/`update`/`delete` com a fotografia `{old, new}` da linha, o ator (`app.current_actor_user_id`, posta por `withTenant()`) e a correlação. Funções dedicadas tiram o segredo da fotografia (`users`, `integration_*`, e na 0138 os e-mails/agendas próprios e as automações).
- **Registro explícito** (`modules/audit/audit-event.service.ts`): para o que não muda linha auditada, ou mora em tabela sem `organization_id`. `changes = {evento: {…escalares}}`. Só escalares; chave com nome de senha, token, segredo, hash, corpo ou payload é descartada. Falha de gravação **propaga** em exportação e em ação da plataforma (a operação não acontece sem rastro) e **é engolida e logada** em login, refresh e logout (auditar não derruba a entrada de ninguém).
- **Quem lê**: `GET /audit-log` (só `org_admin`) → tela Administração → Auditoria e a aba Histórico de Empresa e Oportunidade; o export do tenant (`audit_log` está em `EXPORTED_TABLES`, com redação de `AUDIT_LOG_SENSITIVE_KEYS`); a varredura de retenção.

## Eventos explícitos (AUD5)

| ação | quando | ator | alvo (`entity_table` / `entity_id`) | detalhes |
|---|---|---|---|---|
| `auth.local.login` | login local aceito | a própria pessoa | `users` / usuário | método (senha, contingência, liberação), IP |
| `auth.local.login_failed` | senha errada ou conta desativada, e-mail existente | nenhum | `users` / conta | motivo, IP |
| `auth.local.refresh` | renovação de sessão | a pessoa | `users` / usuário | id da sessão, se é SSO, IP |
| `auth.local.refresh_reuse_detected` | refresh já rotacionado reapresentado | nenhum | `users` / usuário | id da sessão |
| `auth.local.logout` | logout | a pessoa | `users` / usuário | id da sessão |
| `auth.local.password_set` | troca, redefinição, convite | quem agiu | `users` / usuário | se exige nova troca, se foi outra pessoa |
| `privacy.export` | `GET /privacy/export`, **antes** de entregar o arquivo | quem exportou | `organizations` / organização | rota |
| `platform.credential.updated` | `PUT /platform-operations/credential` | quem agiu | `platform_cmsaas_credential` / organização | — (nunca a chave) |
| `platform.connection.tested`, `platform.heartbeat.forced` | `POST /test-connection`, `/force-heartbeat` | quem agiu | `platform_commands` / organização | — |
| `platform.update.apply_now`, `.scheduled`, `.schedule_cancelled` | rotas de atualização | quem agiu | `platform_update_history` ou `_state` / organização | data agendada (o desfecho fica em `platform_update_history`) |

Desde o AUD6 o evento `platform.*` é gravado **antes** da ação e é obrigatório: se a gravação falhar, a ação não roda (como no export). Ele registra o pedido, não o desfecho. `entity_id` das ações `platform.*` é a organização de quem agiu: as tabelas `platform_*` são singletons de texto, sem `organization_id`, e a coluna do ledger é `uuid`.

**Limite conhecido**: login com e-mail que não existe não tem organização onde gravar; fica no limitador de tentativas e no log, não no ledger.

## Decisão tabela → coberta ou excluída (demo, 03/12/2026: 92 tabelas)

**Dado pessoal no ledger (AUD9, migration 0139)**: `company_products.notes`, `opportunity_products.notes`, `integration_calendar_connections.account_email` e `integration_custom_email_connections.username` entram em `old`/`new` como `"[omitido]"` (função `audit_omitir_pessoais`); o histórico foi regravado do mesmo jeito. `purgeSubjectAuditTrail` casa também `changes.old|new.person_id` e `user_id` com os ids do titular (`entityIds` + `localUserIds`). `opportunity_stakeholders` segue gravando `person_id` (pseudônimo): o purge o apaga junto com o titular.

**Coberta por trigger (migration 0138)**: `organizations` (INSERT e UPDATE; contadores de uso de IA e enriquecimento saem da fotografia e mudança só deles não grava), `password_policies`, `pipelines`, `stages`, `custom_field_definitions`, `custom_field_options`, `automation_rules` (sem `action_payload.secretEncrypted`), `integration_custom_email_connections` (sem `password_encrypted`), `integration_calendar_connections` (sem tokens nem `oauth_state`), `company_products`, `opportunity_products`, `opportunity_stakeholders`.

Efeito na purga do titular (LGPD, `purgeSubjectAuditTrail`): criar uma organização grava `insert` em `organizations` com `entity_id` = id da organização. Não é dado do titular (casa por `entity_id`, `changes.local_user_id` ou `changes.external_id`), então a purga não o apaga e os testes que contam o `audit_log` de uma organização nova devem descontá-lo.

**Coberta por evento explícito**: `user_sessions` (login, refresh, logout, reuso), `password_history` (`auth.local.password_set`), `platform_cmsaas_credential`, `platform_update_state`, `platform_update_history`, `platform_commands` (rotas de `/platform-operations`), exportação do tenant.

**Excluída, com motivo**:

| tabela | motivo |
|---|---|
| `audit_log` | é o próprio ledger |
| `user_sessions` (por trigger) | rotação a cada refresh e `refresh_token_hash`; a trilha é por evento |
| `password_history` (por trigger) | só hash; a trilha é o evento `password_set` |
| `platform_settings` | nenhuma rota de escrita; só a migration grava |
| `platform_messages`, `platform_installation_status`, `platform_presales_pair`, `platform_operators` | gravadas pelo heartbeat/CMSaaS, sem rota de usuário |
| `organizations` (DELETE) | a limpeza de tenants de teste apaga fora do tenant e o RLS do ledger recusaria |
| `custom_field_values` | volume de dado de negócio por registro; a definição do campo está coberta |
| `calendar_events` | volume dirigido por sincronização externa |
| `notifications`, `user_ui_preferences`, `daily_briefings` | volume técnico ou preferência de tela |
| `opportunity_messages`, `opportunity_message_*`, `communication_messages`, `communication_message_attachments` | conteúdo de mensagem em volume; o corpo não deve ir ao ledger |
| `ai_analysis_*`, `ai_runs`, `enrichment_runs`, `automation_runs`, `sla_events`, `document_chunks`, `*_snapshots` | derivadas ou execuções técnicas |
| `opportunity_stage_history`, `opportunity_value_trail`, `presales_demand_events`, `presales_*` | já são ledgers próprios, com payload grande |
| `iam_*` | trilha própria (`auth.cmiam.*`, `contingency.*`) por INSERT explícito |
| `hardware_samples*`, `job_runs`, `kysely_migration*` | telemetria e controle de migration |

## Volume e desempenho

Demo em 03/12/2026: 99 linhas, 200 kB. Cada trigger novo é um INSERT de 0,5 a 2 kB na mesma transação, em tabelas de configuração. O único ponto de volume é o refresh local: cerca de 30 linhas por dia por usuário ativo, 400 B cada. A retenção do `audit_log` é a política da organização (`data_retention_policies`).

## Log HTTP do proxy

O nginx do `docker-compose.install.yml` grava o acesso e o erro também em `${CMCRM_LOG_DIR:-/var/log/cmcrm}` no host (`access.log`, `error.log`), além do contêiner. O `logrotate-cmcrm-proxy` (instalar em `/etc/logrotate.d/cmcrm-proxy`) gira todo dia e guarda **90 dias**, comprimido (o repositório não tinha regra de retenção de log HTTP; 90 dias é o prazo do contrato AUD5). Desde o AUD6 **todo** o server usa o formato `cmcrm_sem_query` (`$uri`, sem `?args`, sem referer): o `?code=` e o `state` do callback OAuth de integrações e do login único não ficam no `access.log`. O `error_log` não tem formato configurável e, em erro de upstream, o nginx cita a requisição com a query; por isso ele fica em nível `warn` e não deve ser tratado como livre de parâmetros.

**Permissões do diretório (AUD6).** O diretório nasce `750 root:adm` e os arquivos `640 root:adm`: `sudo install -d -m 750 -o root -g adm /var/log/cmcrm`. O `logrotate-cmcrm-proxy` recria os arquivos com `create 0640 root adm`.

**Teto do audit de autenticação (AUD6).** `POST /auth/login` (10 por minuto por e-mail, 20 por IP) e `POST /auth/refresh` (`RefreshRateLimitGuard`: 5 por minuto por token, 30 por IP) têm limite; um anônimo não enche o `audit_log` de um tenant com `auth.local.login_failed` nem com `auth.local.refresh_reuse_detected`.
