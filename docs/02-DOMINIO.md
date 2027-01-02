# 02 — Domínio

Medido em 09/09/2026 no host `cmcrm-dev-01`, container `cmcrm-dedicated-postgres`, banco `cmcrm`, via `docker exec cmcrm-dedicated-postgres psql -U cmcrm_admin -d cmcrm`. **Este é o banco de desenvolvimento** — resultado abaixo é a estrutura real, mas os dados estão vazios (ver §2).

## 1. Engine

PostgreSQL 18.4 (Debian 18.4-1.pgdg12+1), imagem `pgvector/pgvector:pg18`. Comando: `SELECT version();`. Um único schema com objeto de aplicação: `public` (`\dn`).

## 2. Tabelas e contagem real

**99 tabelas** no schema `public`. Contagem real de linha em TODAS via:
```sql
SELECT table_name,
 (xpath('/row/cnt/text()', query_to_xml(format('SELECT count(*) AS cnt FROM %I.%I', table_schema, table_name), false, true, '')))[1]::text::bigint AS row_count
FROM information_schema.tables
WHERE table_schema='public' AND table_type='BASE TABLE'
ORDER BY table_name;
```

**Resultado: 97 tabelas com 0 linhas, 2 com dado** — `kysely_migration` (85 linhas, controle técnico de migração) e `platform_settings` (1 linha, configuração global). Nenhuma tabela de domínio de negócio (`organizations`, `users`, `companies`, `opportunities`, etc.) tem uma linha sequer neste ambiente.

Isto não é um erro de medição — foi contado, não estimado (o pedido original de medição pede explicitamente para não confiar em `n_live_tup`; aqui o `COUNT(*)` real bate com o que seria esperado de um banco de desenvolvimento recém-migrado, sem carga de dado de teste ou produção). **Consequência para quem lê este documento**: nenhuma afirmação de volume, distribuição ou cardinalidade real de dado pode ser feita a partir deste ambiente — apenas de estrutura (schema, chave, índice, RLS, migração).

## 3. Chaves, índices, constraints

**279 índices** (`SELECT tablename, indexname, indexdef FROM pg_indexes WHERE schemaname='public'`), **547 constraints** (`SELECT conrelid::regclass, conname, contype, pg_get_constraintdef(oid) FROM pg_constraint WHERE connamespace='public'::regnamespace`), dos quais aproximadamente 99 PRIMARY KEY, ~150 FOREIGN KEY, 30+ UNIQUE, ~268 NOT NULL.

Três tabelas centrais, medidas individualmente:

- **`companies`** — PK `companies_pkey(id)`; FK `companies_organization_id_fkey → organizations(id)` ON DELETE CASCADE; índice `companies_organization_id_idx`.
- **`opportunities`** — PK `opportunities_pkey(id)`; FK `opportunities_company_id_fkey → companies(id)` ON DELETE CASCADE; FK `opportunities_pipeline_id_fkey → pipelines(id)` ON DELETE SET NULL; FK `opportunities_created_by_user_id_fkey → users(id)` ON DELETE SET NULL; índices por `company_id`, `pipeline_id`, `created_by_user_id`.
- **`users`** — PK `users_pkey(id)`; FK `users_organization_id_fkey → organizations(id)` ON DELETE CASCADE; índice UNIQUE `users_email_organization_id_uidx` — o invariante "e-mail único dentro da organização, não globalmente" (duas organizações podem ter usuário com o mesmo e-mail; ver `03-FLUXOS.md`, fluxo de login).

## 4. Row-Level Security (multi-tenant)

`docs/adr/0002-postgresql-rls-multi-tenant.md` promete RLS forçada por `organization_id` como o mecanismo de isolamento entre tenants. Medido:

```sql
SELECT relname, relrowsecurity, relforcerowsecurity FROM pg_class
 WHERE relnamespace='public'::regnamespace AND relkind='r';
```

**84 de 99 tabelas com RLS habilitada.** As **15 sem RLS** são todas de sistema/plataforma, não de tenant: `hardware_samples`, `hardware_samples_hourly`, `job_runs`, `kysely_migration`, `kysely_migration_lock`, `platform_cmsaas_credential`, `platform_commands`, `platform_installation_status`, `platform_messages`, `platform_operators`, `platform_presales_pair`, `platform_settings`, `platform_update_history`, `platform_update_state`, `user_sessions`.

**Confirmado**: a promessa do ADR 0002 se sustenta na estrutura medida — toda tabela de domínio de negócio (companhia, pessoa, oportunidade, proposta, tarefa etc.) tem RLS ligada; as exceções são justamente as que não têm dono de tenant.

**218 políticas de RLS** (`SELECT tablename, policyname, cmd, roles, qual FROM pg_policies WHERE schemaname='public'`), padrão consistente de 3-4 por tabela (SELECT/UPDATE/DELETE filtram por `organization_id = current_org_id()`; INSERT confia no contexto já validado). Todas aplicadas à role `{public}` (qualquer conexão da aplicação, não uma role por tenant). `current_org_id()` lê a GUC de sessão `app.current_org_id`, gravada pela função `withTenant()` de `packages/db` antes de cada consulta — ver `03-FLUXOS.md` para o call site.

## 5. Migrações

Framework: Kysely Migrator. Tabela de controle: `kysely_migration` (colunas `name`, `timestamp`, PK `name`).

| | quantidade |
|---|---|
| Migrações em disco (`production/packages/db/migrations/*.ts`) | 85 |
| Migrações aplicadas no banco (`SELECT COUNT(*) FROM kysely_migration`) | 85 |
| Drift (disco sem banco, ou banco sem disco) | **0** |

Contexto: o branch (não mesclado) `eng/fase-04-drift-migrations-0064-0065` no histórico do repositório indica que já houve um drift conhecido nas migrações 0064-0065. O estado medido agora (09/09/2026, commit `4f9d2c8`) não mostra esse drift — as duas migrações estão em disco e aplicadas. Não foi possível confirmar, sem ler o conteúdo do branch, se ele já foi mesclado a este resultado ou se o drift nunca chegou a se manifestar neste ambiente — `[não verificado]` além da contagem 85/85 atual.

## 5-A. Conta, dono e as duas capacidades (obra 1, 16–17/11/2026; D-DONO-CONTA)

Adendo datado: as seções 1–6 são a medição de 09/09/2026. Esta seção descreve o modelo do dono da conta como ele está no `master` integrado da obra 1.

- **Dono da conta** = `companies.owner_user_id` (FK para `users`, anulável). **"Sem dono"** (D3) é `owner_user_id IS NULL`; conta arquivada não entra na fila. Um dono que depois ficou `inativo` NÃO conta como "sem dono": a conta continua com responsável até alguém trocá-lo.
- **Quem pode ser dono**: usuário **ativo do MESMO tenant**. A FK é checada pelo Postgres ignorando RLS (um UUID de outro tenant entrava calado), por isso a regra mora no serviço: `CompaniesService.assertOwnerAssignable` lê `users` dentro da sessão com RLS. `convite-pendente` não é dono válido (a tela e a API concordam: `listUsers()` só devolve ativos).
- **Duas capacidades**, na matriz que já existe (`permission_profiles.capabilities`, migration `0036`), sem tabela nova — migration `0120` + `CAPABILITY_CATALOG` + `SYSTEM_PROFILE_SEEDS`:

| capacidade | o que libera | quem tem por padrão |
|---|---|---|
| `companies.owner.reassign` | trocar ou limpar o responsável de uma conta que JÁ tem responsável | executivo, gestor, diretor, pré-vendas (backfill por capacidade: quem tinha `business.write` ganhou) |
| `companies.owner.queue` | ver e atender a fila "Contas sem dono" (contador e painel do Meu Dia, botão Atribuir) | executivo, gestor, diretor; pré-vendas, visualizador e perfis personalizados ficam sem |

  `org_admin` passa sempre nas duas. Atribuir conta SEM responsável exige só `business.write`. A `0120` é idempotente (`where not capabilities ? 'chave'`) e cria o índice parcial `companies_sem_dono_idx (organization_id, created_at desc) where owner_user_id is null and archived_at is null`.
- **Empresa acompanha (CRM-VIDEO3, 08/12/2026):** atribuir dono a uma oportunidade cuja empresa está sem dono dá a ela o mesmo dono, em todo caminho que grava `opportunities.owner_user_id` (`empresaAcompanhaDono`); empresa com dono não muda. É mais um gravador de `companies.owner_user_id`, além dos abaixo.
- **Quem grava `companies.owner_user_id`** (inventário fechado na I1): `CompaniesService.create`/`update` (com `assertOwnerAssignable`; `update` ainda exige `reassign` para trocar dono existente) e `UsersTeamsService.reassignPortfolio` (desativar/remover usuário com reatribuição: destino ATIVO e `reassign`). **Não gravam**: `importCsv` (o CSV não tem coluna de dono; a conta nasce sem dono), o enriquecimento por CNPJ, e o espelho do PreSales (`presales-inbound` insere com dono nulo DE PROPÓSITO, a conta entra na fila).

## 5-B. Escopo de dados do perfil — `permission_profiles.data_scope` (CMIaM F1, 18/11/2026)

Eixo independente das capacidades: as capacidades governam a AÇÃO; `data_scope` governa QUAIS LINHAS o perfil enxerga. Migration `0122`: `data_scope text not null` com `check (data_scope in ('legacy','own'))`.

| valor | quem tem | o que vê (no ramo final do recorte) |
|---|---|---|
| `legacy` | tudo o que existia antes da `0122` (inclusive personalizados e `diretor-comercial`) e os 5 perfis de sistema, sempre, também em organização nova | a organização inteira, como antes |
| `own` | perfil criado depois da `0122`, por qualquer caminho (default do banco), e usuário SEM perfil | só os próprios registros: sem equipe e sem `presales_user_id` |

`org_admin` continua vendo tudo; os ramos de `gestor-comercial` e `pre-vendas` não mudaram. **CRM-B (06/12/2026, dono): `executivo-comercial` e `visualizador` deixaram de ver a organização e só enxergam o que é seu, MESMO com `data_scope = 'legacy'`** (o predicado vem do slug, via `permissions/row-scope.ts`, e vale para os 10 serviços de linha, a busca, o copiloto do Temporal e, para empresas e pessoas, `owner_user_id`). Empresas e pessoas dos demais perfis seguem sem recorte. Fora do escopo = 404. Predicado "próprio" por serviço: oportunidades/propostas/busca `opportunities.owner_user_id`; leads/busca `leads.owner_user_id`; tarefas e comunicações responsável OU criador; atividades e reuniões `created_by_user_id`; documentos `uploaded_by_user_id`. Em tarefas, `describeScope` devolve `carteira` para `own`. A cópia do copiloto (`infra/temporal/src/ai/copilot-scoped-tools.ts`, 4 ramos) segue a mesma regra e tem de ficar em sincronia.

Seeds e inserts de perfil de sistema (`insertSystemProfiles`, `seed-dev-tenant.ts`, fixtures de teste) gravam `legacy` explícito. `import-tenant-export.ts` grava `legacy` quando o export antigo não traz a chave. Não há campo de API nem de tela para mudar o escopo: perfil novo fica `own` até alguém mudar por SQL (ver `08-PENDENCIAS.md`).

**Ordem de deploy: a migration `0122` precede o código.** Código que lê `data_scope` sem a coluna derruba as consultas dos 14 pontos de recorte. `down()` remove a coluna e o código anterior volta a ver tudo no ramo final.

## 5-C. Base de integração com o CMIaM — migration `0123` (F3, 19/11/2026)

Todas por `organization_id`, RLS habilitada e forçada, no molde da `0084` (`password_history`). **AUSÊNCIA de linha em `iam_integration` vale `local`**: a migration não insere nada.

| Tabela | Para quê | Escrita |
|---|---|---|
| `iam_integration` | `integration_mode` (`local`/`preparing`/`managed`/`frozen`), `emergency_window_until`, `issuer`, `contract_version`. PK `organization_id` | só `cmcrm_iam_admin` |
| `iam_machine_key` | chave PÚBLICA de máquina (`x` da JWK Ed25519) por classe (`read`/`write`/`admin`/`contingency`), `not_before`/`not_after`/`revoked_at`. PK (org, `kid`); `public_key` ÚNICA no banco, inclusive revogada | só `cmcrm_iam_admin` |
| `iam_account_link` | réplica do vínculo `external_id` ↔ `users.id`, tabela lateral (`users` não ganha coluna). Migration `0170`: `last_login_at`, `auth_source`, `identity_status`, `identity_mfa_enrolled`, `identity_origin` (só leitura na tela). Migration `0173`: `master_offboarded_at` (conta mestre desligada por R06 e mantida; barra a senha fora da janela de emergência). Únicos (org, `local_user_id`) e (org, `external_id`); FK `ON DELETE CASCADE` | `cmcrm_app` (rotas futuras); `cmcrm_iam_admin` insere (`bootstrap-link`) |
| `iam_machine_jti` | `jti` já visto (replay), retenção até `exp + 90 s` | `cmcrm_app` |
| `iam_applied_operation` | idempotência com lease e `fencing_token`; `item_result` só com ids e códigos, nunca nome/e-mail; retenção 90 dias | `cmcrm_app` |

**Role `cmcrm_iam_admin`** (`NOSUPERUSER NOBYPASSRLS`, criada sem senha; `bootstrap-roles.ts` sincroniza `IAM_ADMIN_DATABASE_URL`): INSERT/UPDATE em `iam_integration` e `iam_machine_key`, INSERT em `iam_account_link` e `audit_log`, SELECT de 6 colunas de `users` (nunca `password_hash`). `cmcrm_app` só LÊ as duas primeiras (permission denied ao escrever).

**Auditoria**: `audit_log.actor_service` (nulo por padrão) alimentado pela GUC `app.current_actor_service` (`withTenant({ actorService })`); `changes` ganha `actor_machine`, `actor_human` e `os_operator` quando a GUC `app.current_actor_context` (JSON) os traz, só essas três chaves. **`audit_log_capture_users()` omite `name`, `email`, `phone` e `job_title` quando `actor_service = 'cmiam'`** (a trilha é imutável e sai no export: não há redação depois). `audit_log_capture()` e `audit_log_capture_company_people()` só ganham as duas colunas.

**Dado pessoal no audit_log (AUD9, migration 0139)**: `notes` dos produtos de empresa/oportunidade, `account_email` da agenda e `username` do e-mail personalizado são gravados como `"[omitido]"`; a purga do titular (LGPD) acha também por `user_id`/`person_id` em `changes`.

**Cobertura da auditoria (AUD5, migration 0138)**: trigger também em `organizations` (INSERT/UPDATE), `password_policies`, `pipelines`, `stages`, `custom_field_definitions`, `custom_field_options`, `automation_rules`, `integration_custom_email_connections`, `integration_calendar_connections`, `company_products`, `opportunity_products`, `opportunity_stakeholders`; funções dedicadas tiram `password_encrypted`, os tokens/`oauth_state` da agenda e `action_payload.secretEncrypted`. Eventos explícitos `auth.local.*`, `privacy.export` e `platform.*` (`AuditEventService`). Mapa completo em `docs/tecnico/auditoria.md`.

**Exportação de tenant**: as cinco `iam_*` ficam em `EXCLUDED_TABLES_REASON` com motivo (estado desta instalação com este CMIaM; restore volta em `local` e exige novo pareamento). `iam_event_outbox`, `iam_login_tx` e demais do doc 04 do CMIaM chegam com as ondas seguintes.

## 5-D. `user_sessions.cmiam_sid` — migration `0124` (F3, M2-1, 19/11/2026)

Coluna `text` nula em `user_sessions`, mais índice parcial `user_sessions_cmiam_sid_idx (cmiam_sid) where cmiam_sid is not null`. Nula em toda sessão aberta pelo login local (todas as existentes). Só `AuthService.abrirSessaoCmiam` a preenche; `refresh()` a copia para a linha nova; `revogarPorCmiamSid` a usa para achar as sessões que o `backchannel-logout` do CMIaM manda encerrar. Guarda o `sid` CENTRAL, que nunca entra no JWT local (o `sid` do JWT é o `id` da linha). Sem RLS (como o resto de `user_sessions`, `0084`) e sem grant novo. `down` remove índice e coluna.

## 5-E. Saída global — migration `0126` (F3, M3-2, 19/11/2026)

Duas tabelas por organização, com a RLS do padrão (`current_org_id()`, forçada), sem grant a `cmcrm_iam_admin`:

- **`iam_ended_sid`** `(organization_id, sid)` PK, `ended_at`, `retain_until` (+30 dias): os `sid` centrais já encerrados. O `backchannel-logout` grava ANTES de revogar; o `callback` (M3-1) a consulta ao terminar de criar a sessão (V15 e a corrida do doc 01 §8, passo 7). `cmcrm_app`: select, insert, delete.
- **`iam_logout_outbox`** `(id uuid, organization_id, cmiam_sid)` com `unique (organization_id, cmiam_sid)`, `status` (`pending`|`done`|`expired`), `attempts`, `next_attempt_at`, `expires_at` (+24 h), `last_error` (código curto: `http_503`, `transport`, `tls`, `not_configured`; nunca corpo), `completed_at`. Além das quatro policies de tenant tem `iam_logout_outbox_select_scheduler` (SELECT, `app.is_scheduler`): é como o drenador descobre QUAIS organizações têm aviso devido; o único `withScheduler()` (em `cmiam-logout-outbox.service.ts`, na allowlist de `with-scheduler-allowlist.spec.ts`) lê só `organization_id`.
- **`iam_event_outbox`** (migration 0134, F4-C5) `(id, organization_id, event_id uuid, event_type, local_user_id, actor_local_user_id, occurred_at, payload jsonb, attempts, next_attempt_at, sent_at, last_error, cleared_at, created_at)`, `unique (organization_id, event_id)`, CHECK `event_type in (local_deactivation, local_erasure, catalog_changed)`. Fila de P07 para o CMIaM; só ids e códigos em `payload` (nunca nome, e-mail nem o texto livre do motivo). `local_deactivation` e `local_erasure` são gravados NA MESMA transação do efeito. `cleared_at` encerra a vida de um `local_deactivation` como origem do desligamento (reativação local ou por R03, eliminação): é ele que o alerta de reativação consulta, porque `reactivateUser` apaga `deactivated_by_user_id` e `deactivation_reason`. RLS por `current_org_id()` mais `select` do agendador (só `organization_id`). Fora do export do tenant (`EXCLUDED_TABLES_REASON`). Não se apaga (migration 0166): além de fila, é o registro de quem desligou ou eliminou quem e se o CMIaM foi avisado. Sem FK para `users`: a linha de `users` sobrevive à eliminação e o evento também.


## 5-E. Login único: `iam_login_tx` e `iam_jwks_cache` — migration `0125` (F3, M3-1, 19/11/2026)

- **`iam_login_tx`** (PK `organization_id + state_sha256`): a transação do `start` ao `callback`. Guarda só `SHA-256(state)` e `SHA-256(browser_binding)` (o valor do cookie `__Host-cmiam_tx`); `nonce` e `code_verifier` ficam em claro porque voltam ao CMIaM (PKCE) e à conferência da prova. `prompt` é `login` ou nulo; `return_to` já saneado; `expires_at` = criação + 10 min. A linha SAI no consumo (`delete ... returning`, só com o cookie certo) e o `start` apaga as vencidas na mesma ida.
- **`iam_jwks_cache`** (PK `organization_id`): `jwks` jsonb (`{"keys":[...]}`, uma ou duas chaves públicas) e `fetched_at`. Quem grava é o `JwksStore` do `CmiamOidcService`; o SDK só troca o cache por resposta do canal fixado e válida.
- RLS forçada, policies por `current_org_id()` (molde da `0123`); `cmcrm_app` lê e escreve nas duas (`iam_login_tx`: select/insert/delete; `iam_jwks_cache`: select/insert/update). Nenhuma das duas viaja no export do tenant (`EXCLUDED_TABLES_REASON`).
- `iam_ended_sid` NÃO é desta migration: é da `0126` (M3-2). O `callback` a consulta de forma tolerante (`undefined_table` = nenhum sid encerrado).

## 5-F. Contingência, parte 1 — migration `0128` (CMIaM F3, C-1, 19/11/2026)

Três tabelas por organização, RLS FORÇADA com a política `organization_id = current_org_id()` (padrão da `0123`/`0126`):

- **`iam_link_state`** (PK `organization_id`): o `LinkSnapshot` do SDK em colunas (`state` com CHECK nos sete estados do doc 02 §3.3, `since`, `consecutive_failures`, `first_failure_at`, `available_streak`, `refused_streak`, `ever_available`, `pending_items`, `reconciliation_confirmed`, `declared_since`, `declared_until`, `declared_used_ms`), mais `last_available_at`, `last_probe_at/class/reason` (só códigos curtos), `security_cursor` (texto decimal; CHECK `^(0|[1-9][0-9]{0,18})$`) e `last_feed_at`. Linha ausente vale `NORMAL`. `cmcrm_app` e `cmcrm_iam_admin` leem, inserem e atualizam; ninguém apaga.
- **`iam_availability_evidence`** (`evidence_id`, `observed_at`, `class` nula em declaração/reconciliação, `reason`, `duration_ms`, `kid`, `nonce_hash`, `state_from`, `state_to`, `failure_count`): UMA linha por MUDANÇA de estado (a sonda que não muda nada não grava). `kid` e `nonce_hash` ficam nulos: a `probeAvailability` do SDK não os devolve.
- **`iam_refusal_ledger`** (`id`, `local_user_id` FK `users` cascade, `external_id`, `refusal_code` CHECK nos cinco códigos do doc 02 §5, `identity_epoch`, `event_id`, `set_at`, `cleared_at`; único `(organization_id, event_id)`): recusas duráveis de pessoa vindas do feed P05. `cmcrm_app` lê, insere e atualiza (`cleared_at`); `cmcrm_iam_admin` só lê; ninguém apaga.
- **`cmcrm_iam_admin` ganha `insert` em `notifications`**, para o comando `cmiam-contingency declare` gravar o alerta crítico no sino sem passar pela API.
- Exportação de tenant: as três entram em `EXCLUDED_TABLES_REASON` (estado desta instalação com este CMIaM).

## 6. Comandos de prova (reprodutíveis)

```bash
ssh sakae@192.168.3.110 'docker exec cmcrm-dedicated-postgres psql -U cmcrm_admin -d cmcrm -c "SELECT COUNT(*) FROM opportunities;"'
# esperado: 0 (banco de desenvolvimento vazio)

ssh sakae@192.168.3.110 'docker exec cmcrm-dedicated-postgres psql -U cmcrm_admin -d cmcrm -c "SELECT COUNT(*) FROM kysely_migration;"'
# esperado: 85

ssh sakae@192.168.3.110 'docker exec cmcrm-dedicated-postgres psql -U cmcrm_admin -d cmcrm -c "SELECT relname, relrowsecurity FROM pg_class WHERE relname='"'"'companies'"'"';"'
# esperado: companies | t
```

Mais em `07-PROVA.md`.

## 5-F. Verificador de contingência — migration `0129` (F3, C-2a, 19/11/2026)

- **`iam_contingency_credential`** `(organization_id, local_user_id)` PK, RLS forçada (molde da `0123`): `alg` (`scrypt-n17-r8-p1-v1`), `salt` (bytea, 16 bytes), `verifier_mac` = `HMAC-SHA-256(pepper, h)` (o `h` do scrypt NUNCA é gravado), `pepper_id`, `identity_epoch` (>= 1), `mfa_required`, `issued_at`, `expires_at` (obrigatório; vale o menor entre o `expires_at` do item e `issued_at + verifier_ttl_days`, padrão 90), `last_used_at`. Separada de `users.password_hash`, que nunca é lido nem escrito neste fluxo. Fora do export do tenant (`EXCLUDED_TABLES_REASON`).
- **`iam_contingency_limit`** `(scope, key)` PK, janela fixa de 15 min: `scope` `ip` (tentativas), `identifier` (falhas; `key` = HMAC do e-mail normalizado, nunca o e-mail) e `global` (falhas da organização). Sem `organization_id` e sem RLS (como `user_sessions`: o identificador é resolvido antes de a organização ser conhecida e a tabela só guarda hash, IP e contagem). Incremento atômico (`insert ... on conflict do update`).
- **`user_sessions`** ganha `auth_method` (`cmiam_contingency` na sessão aberta pelo verificador; nulo no login de sempre) e `contingency_event_id`. `expires_at` já existia; a sessão limitada só grava um valor menor nele. `cmiam_sid` é da `0124`.

## 5-F. Eventos de contingência — migration `0130` (CMIaM F3, C-3, 19/11/2026)

- **`iam_contingency_event`** `(organization_id, contingency_event_id)` PK, RLS forçada, `cmcrm_app` com select/insert/update. Ninguém tem delete: é registro e não expira (migration 0166). Uma linha por login pelo verificador (`login_success`), por código consumido (`contingency_code_used`, com `code_id`) e por liberação (`grant_issued`, `grant_used`) — F4-C6; `local_deactivation`, `state_transition` e `login_failure_summary` seguem sem emissor: `local_user_id`, `identity_epoch` (a do verificador usado, é ela que P06 envia), `evidence_id` (a evidência gravada na mesma transação), `occurred_at`, `outcome` (`success`, o resultado local), `retry_count`, `reconcile_outcome` + `reconciled_at` (nascem juntos; check de banco: só os cinco `outcome` confirmantes), `alerted_at` (alerta de 24 h). Índice parcial dos pendentes (`reconciled_at is null`).
- `contingency_event_id` é o `item_ref` de P06 e o `user_sessions.contingency_event_id`: a sessão limitada se acha pelo evento. Só id, código e época; nunca senha, `h`, e-mail ou nome. Fora do export do tenant (`tenant-export.ts`, com o motivo).

## 5-G. Códigos de contingência, liberação temporária e retenção — migration `0135` (CMIaM F4, C6, 19/11/2026)

- **`iam_contingency_code`** `(organization_id, code_id uuid)` PK, `unique (organization_id, code_mac)`, `local_user_id` (FK `users`), `code_mac bytea` (= `HMAC-SHA-256(pepper, h)`; o `h` é zerado e o código nunca é gravado), `pepper_id`, `identity_epoch`, `used_at`. RLS forçada, `cmcrm_app` com select/insert/update/delete. Quem grava: R17 (`contingency_codes: [{code_id, h}]`), que SUBSTITUI todos os códigos da conta (regenerar sobe a época e invalida os anteriores; item com época menor que a guardada é ignorado).
- **`iam_temporary_access`** `(id uuid)` PK, `local_user_id`, `grant_type` (`mfa_waiver`|`no_credential`), `granted_by_local_user_id` (nulo na liberação local) e `granted_by_os_operator` (um dos dois, CHECK da 0136), `second_approver_local_user_id`, `target_is_admin`, `code_mac`/`pepper_id` (HMAC do `grant_code`, nulos até a aprovação), `reason` (10 a 500), `expires_at` (vale para o código E para a aprovação pendente), `approved_at`, `used_at`, `revoked_at`. CHECKs: quem libera ≠ alvo; aprovador ≠ quem libera ≠ alvo e só com `target_is_admin`, código gravado e `approved_at`; `code_mac` nulo só quando o alvo é administrador. Índice por (organização, administrador, `created_at`) para o teto de 10/h.
- **`iam_contingency_event`**: nova coluna `code_id` (CHECK: `contingency_code_used` exige `code_id`; P06 sempre o envia) . A retenção de 90 dias que esta migration criou foi retirada em 22/12/2026 (migration 0166): o evento não se apaga, pendente ou confirmado.
- Fora do export do tenant (`tenant-export.ts`, com o motivo). R06 revoga as liberações não usadas e apaga os códigos; R19 (`eraseUserAccount`) apaga os dois; o retorno ao normal expira as liberações e derruba as sessões `cmiam_grant` (`invalidarAcessoDeContingencia`, `encerrarLiberacoes`).

- **Índices de responsável (0137, F5-IDX-CRM)**: `(organization_id, <coluna do responsável>)` nas dez tabelas de `DEFS` que não tinham (ver `05-DECISOES.md`); sustentam R06, R08, R09 e R20.

## 5-H. Valor em mais de uma moeda (CRM-FINAL4, 08/12/2026)

- Sem câmbio no produto (nem taxa configurada, nem cotação), `opportunities.value` só se soma com valores da MESMA moeda (`opportunities.currency`). Regra única em `apps/api/src/modules/shared/moeda.ts`: `totaisPorMoeda` (um total por moeda, exposto como `…ByCurrency`) e `somaNaMoedaBase`/`valorNaMoedaBase` (só BRL, para os campos numéricos antigos, gráficos, razões e metas em R$).
- O estado da proposta do Pre-Sales vive em `proposals/presales-estado.ts` (envelope + eventos `proposal_submitted`/`proposal_ready`); a lista de propostas e o resumo da oportunidade (`latestProposalPresalesEstado`) usam o mesmo fragmento. O texto de `latest_proposal_summary` é só o que foi gravado.

## Interruptor dos decisores (migration `0167`, 22/12/2026)

`organizations.enrichment_decision_makers_enabled` (booleano, padrão `false`): permite importar pessoas da Econodata. Ligar grava em `audit_log` o evento `enrichment.decision_makers.notice_accepted` (ator, `created_at` e `notice_version`), na mesma transação; o texto de cada versão é o de `DecisionMakersCard.tsx` no git (`DECISION_MAKERS_NOTICE_VERSION`). A mesma migration apaga de `platform_iacache` a chave do provedor e o par X25519; `ai_offline_outbox` não muda.

## Vertical e subvertical (migrations `0174`/`0175`, 23/12/2026)

`verticals` e `subverticals` são o catálogo comercial de cada organização: a classificação do **negócio**, sem relação com o setor e o segmento da empresa. `opportunities.vertical_id`/`subvertical_id` apontam para ele por chave composta com `organization_id`, então o banco recusa item de outra organização e subvertical de outra vertical. `first_used_at` é marcado por gatilho; item marcado não se exclui. `vertical_catalog_state` guarda a versão da lista e o resultado do último envio ao CMPCP. As três tabelas têm RLS forçada e gatilho de trilha; o estado do envio não é exportado. A coluna de texto `opportunities.vertical` permanece como histórico.

Para a tela de cadastro, `GET /verticals/usage` devolve quantas oportunidades usam cada item e `POST /verticals/link` com `{text, verticalId}` liga um texto antigo ao item escolhido (sem corpo, liga todos os de nome igual); ambos só do administrador.

Vertical é opcional no cadastro e obrigatória no envio ao CMPCP (422 `VERTICAL_CATALOG_EMPTY` sem nenhuma cadastrada, `VERTICAL_REQUIRED` sem escolha válida). O aditivo do CMPEX herda as duas da venda de origem.

## Automação por data (migrations `0176`/`0177`, 23/12/2026)

- `automation_rules.trigger_type` aceita `chegar_data`; `trigger_field` guarda o campo de data e é obrigatório nesse tipo.
- `trigger_days` (`bigint`, de -3650 a 3650): dias em relação à data; negativo é antes.
- `trigger_activated_at`: desde quando a regra vale; nada que venceu antes disso dispara.
- Uma ação por regra, registro, campo e valor da data (índice único de `automation_runs`).

## Vínculo pessoa-empresa (24/12/2026)

`company_people`: o papel da API atualiza `title`, `department` (0157), `is_current` e `link_type` (0178). Vincular de novo a mesma empresa atualiza o vínculo.

## Sinal de vida da instalação (migration `0179`, 24/12/2026)

`platform_installation_status.heartbeat_failures` e `heartbeat_failing_since`: verificações seguidas sem sucesso e desde quando. Nulo é zero. A contagem é `bigint`: chega do `pg` como texto e quem lê converte.

## Data de fechamento para metas e relatórios (26/12/2026)

`closingDates()` (`production/packages/db/src/closing-date.ts`) é a regra única, usada por todas as contas de ganho e perda por período (metas, relatórios, sugestões de análise, ranking do Meu Dia, inteligência e saúde da conta, série de taxa de vitória e ranking de contas da IA). `updated_at` nunca serve de data de fechamento. Ganho conta no último ganho: a entrada mais recente em etapa ganha vinda de fora dela (passar de uma etapa ganha para outra não muda a data). Perda conta na primeira entrada em etapa perdida. Vale o dia do registro. Perdido, reaberto e ganho conta no ganho; ganho, reaberto e ganho de novo conta no novo ganho (decisão do dono, 26/12/2026).

## Corte de mês, trimestre e ano

Metas, relatórios de fechamento e de atividade, evolução da taxa de vitória, sugestões de análise e as ferramentas de IA cortam o período no fuso da organização (`organizations.timezone`, padrão `America/Sao_Paulo`). A função é única: `production/packages/db/src/periodo.ts`. A tela de Relatórios abre a atividade por vendedor no mês desse fuso, e o Meu Dia escolhe e ordena as metas pelo dia nele. Cota e orçamento de IA e cota de enriquecimento seguem em UTC.

## Reserva de saldo de IA (migração 0193)

`ai_budget_reservations`: uma linha por chamada tarifada (`operation_key`), com o ciclo de origem, o valor reservado, o cobrado e o estado (`aberta`, `incerta`, `liquidada`, `cancelada`). Só valores e identidade, sem conteúdo. Com RLS e trilha; fora da exportação da organização. A 0215 acrescenta o teto usado (`quote_id`), o reenvio autorizado (`resend`), a cobrança sem resposta (`lost`) e o limite opcional em reais (`organizations.ai_monthly_budget_brl`).

## Anexo que nasce no lead (migração 0195)

`documents.lead_id` é opcional. Na conversão o mesmo registro ganha empresa e oportunidade: não há cópia nem novo envio. Só os arquivos marcados no envio ao CMPCP atravessam, inclusive como texto e como leitura da IA.

## Foto do cadastro, nascimento e redes (migrations `0218`/`0219`, 30/12/2026)

- `record_photos`: uma foto por pessoa, empresa ou grupo (`num_nonnulls = 1`), com RLS forçada. `image` e `thumb` são JPEG em base64, recodificados no servidor, sem metadado; a trilha registra o evento e mascara o conteúdo. Some junto com o cadastro (cascade) e no apagamento do titular. Na fusão de duplicados, o registro que fica sem foto herda a do outro.
- `people.birth_day`, `birth_month`, `birthday_reminder`, `social_links`. `birth_date` só é preenchido quando há ano. O lembrete é calculado na leitura (7 dias; 29/02 vale 28/02 fora de ano bissexto): nada é agendado nem enviado.
- `photo_url` deixou de ser preenchido pelo enriquecimento.

## Etapa usada não muda de tipo (30/12/2026)

`PATCH` da etapa responde 409 quando muda o tipo de uma etapa que já tem histórico de negócios. A data de um ganho antigo depende desse tipo (`closingDates()`). Para mudar o funil, cria-se uma etapa e movem-se os negócios.

## Mensagens da equipe (L11, 30/12/2026)

`team_letters` guarda cada mensagem, cifrada, com `recipient` (conversa a dois) ou `group_id` (grupo), nunca os dois. `team_groups` tem nome e dono; `team_group_members` tem entrada (`joined_at`) e saída (`left_at`). Quem lê: os dois da conversa, ou o participante atual do grupo, só o que chegou depois da entrada. É o RLS que decide; o papel de administrador não tem policy. Ocultação e expurgo declaram `app.privacy_operation`.

## Registro da reunião (migração `0260`, 30/12/2026)

`meetings` ganha `situation` (`agendada`, `realizada`, `nao_realizada`, `cancelada`), `outcome`, `notes_text` e `suggestions`. `status` segue sendo o processamento da gravação. `documents.meeting_id` liga o arquivo à reunião, e quem não vê a reunião não vê o arquivo. `tasks.meeting_id` e `tasks.meeting_action_key` têm índice único por organização: a chave sai do trecho que sustenta a ação, não do título.

## Ordem da origem (0293)

`presales_proposal_provenance` guarda `changed_at` (instante do fato no CMPCP) e `chain_id` (cadeia da proposta); `presales_demand_project_state` guarda `changed_at`. Todos opcionais.

## Valor da oportunidade e proposta liberada (TELAFIX, 30/12/2026)

Regra do dono: com proposta liberada (do CMPCP, `sent`, `accepted` ou `expired`, com preço, não descartada), só outra proposta liberada muda `opportunities.value` e a moeda. A trava fica em `value-trail/value-lock.ts`, chamada pela trilha e pela troca de moeda (409 `VALUE_LOCKED_BY_PROPOSAL`). Proposta criada no próprio CRM não grava valor e não trava. Sem proposta liberada, a estimativa continua editável, porque o ganho exige valor.

Retenção (0294): `radar_entries` (sem lead, por `checked_at`, com `radar_pending`), `supplier_events` (decididos, com `supplier_isolated`) e `document_reviews`; política desligada e sem prazo por padrão.

## LOTE24 (02/01/2027): CBS e IBS da proposta e chaves de criação

- `proposals.ibs_cbs` e `proposal_items.ibs_cbs` (0308, jsonb, nulo = não veio): `{ marca: "informativo" | "soma ao preco", cbs, ibs, ibs_uf?, ibs_mun? }`, valores na moeda da proposta. "soma ao preco" já está em `line_total`/`total_value`; o CMCRM nunca soma. `cbs_value`/`ibs_value` continuam como eram.
- `chaves_de_criacao` (0309, RLS forçada): organização, usuário, chave, rota e hash do corpo. Guarda da resposta só identificadores, números e booleanos; linha com mais de um dia é apagada no pedido seguinte da mesma pessoa. Fora do pacote de exportação; inserção e exclusão vão para a trilha.

## LOTE25 (02/01/2027): marca da chave de criação e retrato parado

- `chaves_de_criacao` ganha (0310) `dono` (processo com o pedido), `visto_em` (sinal a cada 5 s), `gravada_em` e `criados` (`[{t, id}]` das linhas inseridas, tiradas da trilha). Os dois últimos são escritos na mesma transação da criação.
- `presales_update_sends`: atualização parada há mais de 90 dias fica com `body` nulo; `stopped_at`, `send_error` e a linha ficam, sem prazo.
