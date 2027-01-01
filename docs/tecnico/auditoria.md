# Auditoria (`audit_log`)

Fechamento da seção 5 do AUD1 (03/12/2026, decisão do dono "(b) Auditoria CMCRM"). Migration `0138`, serviço `AuditEventService`, retenção do log HTTP.

## Como funciona

- **Tabela** `audit_log`: `organization_id`, `actor_user_id`, `action`, `entity_table`, `entity_id` (uuid), `changes` (jsonb), `request_id`, `trace_id`, `actor_service`, `created_at`. RLS forçada por `organization_id = current_org_id()`. A aplicação só lê e insere; só a role `cmcrm_retention` apaga, pela política de retenção da organização.
- **Trigger de banco** (`audit_log_capture*()`): grava `insert`/`update`/`delete` com a fotografia `{old, new}` da linha, o ator (`app.current_actor_user_id`, posta por `withTenant()`) e a correlação. Funções dedicadas tiram o segredo da fotografia (`users`, `integration_*`, e na 0138 os e-mails/agendas próprios e as automações).
- **Registro explícito** (`modules/audit/audit-event.service.ts`): para o que não muda linha auditada, ou mora em tabela sem `organization_id`. `changes = {evento: {…escalares}}`. Só escalares; chave com nome de senha, token, segredo, hash, corpo ou payload é descartada. Falha de gravação **propaga** em exportação e em ação da plataforma (a operação não acontece sem rastro) e **é engolida e logada** em login, refresh e logout (auditar não derruba a entrada de ninguém).
- **Quem lê**: `GET /audit-log` (só `org_admin`) → tela Administração → Auditoria e a aba Histórico de Empresa e Oportunidade (o front só pede a trilha quando a sessão é de `org_admin`; sem isso a aba da empresa não existe e a da oportunidade mostra só as reaberturas); o export do tenant (`audit_log` está em `EXPORTED_TABLES`, com redação de `AUDIT_LOG_SENSITIVE_KEYS`); a varredura de retenção.

## Rótulos na tela

A linha gravada guarda códigos; a tela traduz (`apps/web/src/shared/codigos.ts` e `ACTION_LABEL`/`ENTITY_TABLE_LABEL` em `AdminAuditTrailPage.tsx`). `codigos.test.ts` percorre o código da API, do worker e as migrações e falha quando um tipo novo fica sem rótulo.

## Eventos explícitos (AUD5)

| ação | quando | ator | alvo (`entity_table` / `entity_id`) | detalhes |
|---|---|---|---|---|
| `auth.local.login` | login local aceito | a própria pessoa | `users` / usuário | método (senha, contingência, liberação), IP |
| `auth.local.login_failed` | senha errada ou conta desativada, e-mail existente | nenhum | `users` / conta | motivo, IP |
| `auth.local.refresh` | renovação de sessão | a pessoa | `users` / usuário | id da sessão, se é SSO, IP |
| `auth.local.refresh_reuse_detected` | refresh já rotacionado reapresentado | nenhum | `users` / usuário | id da sessão |
| `auth.local.logout` | logout | a pessoa | `users` / usuário | id da sessão |
| `auth.local.password_set` | troca, redefinição, convite | quem agiu | `users` / usuário | se exige nova troca, se foi outra pessoa |
| `privacy.export` | `POST /privacy/export`, **antes** de gerar o arquivo | quem pediu | `tenant_exports` / pedido | nada |
| `privacy.export.completed`, `.failed` | worker, ao terminar | quem pediu | `tenant_exports` / pedido | registros |
| `privacy.export.cancelled`, `.delivered` | cancelamento e download | quem fez | `tenant_exports` / pedido | nada |
| `platform.credential.updated` | `PUT /platform-operations/credential` | quem agiu | `platform_cmsaas_credential` / organização | — (nunca a chave) |
| `platform.connection.tested`, `platform.heartbeat.forced` | `POST /test-connection`, `/force-heartbeat` | quem agiu | `platform_commands` / organização | — |
| `platform.update.apply_now`, `.scheduled`, `.schedule_cancelled` | rotas de atualização | quem agiu | `platform_update_history` ou `_state` / organização | data agendada (o desfecho fica em `platform_update_history`) |

Desde o AUD6 o evento `platform.*` é gravado **antes** da ação e é obrigatório: se a gravação falhar, a ação não roda (como no export). Ele registra o pedido, não o desfecho. `entity_id` das ações `platform.*` é a organização de quem agiu: as tabelas `platform_*` são singletons de texto, sem `organization_id`, e a coluna do ledger é `uuid`.

**Limite conhecido**: login com e-mail que não existe não tem organização onde gravar; fica no limitador de tentativas e no log, não no ledger.

## Decisão tabela → coberta ou excluída (demo, 03/12/2026: 92 tabelas)

**Dado pessoal no ledger (AUD9, migration 0139)**: `company_products.notes`, `opportunity_products.notes`, `integration_calendar_connections.account_email` e `integration_custom_email_connections.username` entram em `old`/`new` como `"[omitido]"` (função `audit_omitir_pessoais`); o histórico foi regravado do mesmo jeito. `purgeSubjectAuditTrail` casa também `changes.old|new.person_id` e `user_id` com os ids do titular (`entityIds` + `localUserIds`). `opportunity_stakeholders` segue gravando `person_id` (pseudônimo): o purge o apaga junto com o titular.

**Texto livre fora do ledger (AUD14, migration 0142)**: a auditoria passa a gravar `"[omitido]"` no lugar do valor de `activities.notes`, `tasks.description`, `opportunities.description`, `economic_groups.notes`, `economic_group_key_people.note`, `people.notes`, `companies.last_interaction_summary` e `data_subject_requests.subject_label`/`notes`. Uma função única, `audit_log_capture_omit()`, recebe os nomes das colunas por `TG_ARGV` e substitui o trigger genérico dessas tabelas (o evento do trigger é lido de `pg_get_triggerdef` e preservado). O histórico já gravado recebeu o mesmo marcador na própria migration (o `audit_log_guard_update` da 0141 fica desligado só dentro dela); quem, quando, id e operação ficam.

**Coberta por trigger (migration 0138)**: `organizations` (INSERT e UPDATE; contadores de uso de IA e enriquecimento saem da fotografia e mudança só deles não grava), `password_policies`, `pipelines`, `stages`, `custom_field_definitions`, `custom_field_options`, `automation_rules` (sem `action_payload.secretEncrypted`), `integration_custom_email_connections` (sem `password_encrypted`), `integration_calendar_connections` (sem tokens nem `oauth_state`), `company_products`, `opportunity_products`, `opportunity_stakeholders`.

Efeito na purga do titular (LGPD, `purgeSubjectAuditTrail`): criar uma organização grava `insert` em `organizations` com `entity_id` = id da organização. Não é dado do titular (casa por `entity_id`, `changes.local_user_id` ou `changes.external_id`), então a purga não o apaga e os testes que contam o `audit_log` de uma organização nova devem descontá-lo.

**Anonimização da pessoa (CRM-RES-A):** além dos identificadores, limpa `title`/`department` da pessoa e de `company_people` (migration 0157); pessoa com `anonymized_at` fica fora de lista, busca, organograma, candidatos a stakeholder e painel da conta.

**Anonimização do lead (CRM-R1b):** `LeadsService.list` e a busca global (`search.service` → `searchLeads`) filtram `anonymized_at is null`, como `people`; `anonymizeLead`/`anonymizePerson` zeram `custom_field_values.value_text` do registro (`clearCustomFieldText`) sem apagar a linha. O detalhe por id e a exportação LGPD seguem mostrando o anonimizado. Sem migration. Dado antigo: lead já anonimizado com texto em campo personalizado exige `UPDATE custom_field_values SET value_text = NULL` para `entity_type in ('lead','person')` com `anonymized_at` preenchido.

**Eliminação do titular: oculta, nunca apaga (migration 0165)**. Decisões do dono de 29/09 e 14/12/2026: ninguém apaga trilha. Esta seção substitui o que o AUD11, o CRM-AUDG e o CRM-AUDIT48c diziam sobre remoção de linhas.
- **Porta única.** `audit_log_subject_mask` (SECURITY DEFINER; `EXECUTE` só para `cmcrm_retention`), chamada por `purgeSubjectAuditTrail`. A linha fica com autor, data, ação, tabela e id do objeto.
- **Linhas do titular** (por `entity_id`, `local_user_id`, `external_id`, `user_id`/`person_id` nas `AUDIT_TABLES_SUBJECT_OWNED` e campos personalizados dele): todo texto e número vira `[oculto]`, menos ids, datas `*_at` e códigos (`status`, `role`, `kind`, `type`...).
- **Qualquer linha da organização**: o valor de texto que cite e-mail, telefone, nome completo, `external_id` ou CPF do titular vira `[oculto]`. Os identificadores são lidos das linhas dele, dentro do banco.
- **Autor.** Se o titular é uma conta, `actor_user_id` e o id dela em `changes` viram um pseudônimo (um por ocultação, sem tabela de correspondência). A tela mostra "Usuário removido". Ids de pessoa e de lead ficam. A FK `actor_user_id -> users` saiu: apagar usuário ou organização não zera o autor.
- **Registro.** Quando algo muda, a função grava na mesma transação a linha `privacy.subject_purge` com as contagens por tabela. Repetir não muda nada.
- **Guardas.** `DELETE` e `TRUNCATE` falham para qualquer role; `UPDATE` só por dentro da função. `audit_log_retention_purge` e `audit_log_subject_purge` não existem mais, e `audit_log` saiu do catálogo de retenção (políticas salvas foram desligadas).
- **Limites conhecidos.** Nome de uma palavra só é ocultado quando é o valor inteiro do campo. CPF que só aparece fora das linhas do titular não é conhecido pela função. Quem tem a conta dona do banco pode desligar as guardas. O `down` da 0165 reabre o `DELETE`.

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
| `custom_field_values` | volume de dado de negócio por registro; a definição do campo está coberta. **Residual aceito pelo dono em 06/12/2026 (EXT-CRM-08): fica sem trigger; achado fechado.** O valor é texto livre e pode ter dado pessoal; auditá-lo exigiria função que omitisse o valor (como 0139/0142) e pesaria na escrita |
| `calendar_events` | volume dirigido por sincronização externa |
| `notifications`, `user_ui_preferences`, `daily_briefings` | volume técnico ou preferência de tela |
| `opportunity_messages`, `opportunity_message_*`, `communication_messages`, `communication_message_attachments` | conteúdo de mensagem em volume; o corpo não deve ir ao ledger |
| `ai_analysis_*`, `ai_runs`, `enrichment_runs`, `automation_runs`, `sla_events`, `document_chunks`, `*_snapshots` | derivadas ou execuções técnicas |
| `opportunity_stage_history`, `opportunity_value_trail`, `presales_demand_events`, `presales_*` | já são ledgers próprios, com payload grande |
| `iam_*` | trilha própria (`auth.cmiam.*`, `contingency.*`) por INSERT explícito |
| `hardware_samples*`, `job_runs`, `kysely_migration*` | telemetria e controle de migration |

## Integridade do ledger depois da purga (AUD13)

`RETENTION_DATABASE_URL` mora no `worker.env` e é lida só por `getRetentionDb()` no worker; a API não a usa. `cmcrm_app` tem SELECT e INSERT no `audit_log`; `cmcrm_retention` só SELECT e o `EXECUTE` da função de ocultação (0165).

## Dumps, backups e restauração (AUD10)

A eliminação do titular (LGPD) apaga o dado do banco vivo e o oculta no `audit_log`. Os arquivos de backup guardam o estado de **antes** dela; o purge não alcança arquivo.

**Onde há cópia do banco e por quanto tempo**

| cópia | quem cria | retenção |
|---|---|---|
| `production/infra/dedicated/backup.sh` (`pg_dump` custom, conferido com `pg_restore --list`) | cron do host | automática: apaga `cmcrm-<banco>-*.dump` com mais de 14 dias (`CMCRM_BACKUP_RETENCAO_DIAS`) |
| dump antes de migration (plano do `update-plan`: `pg_dump` com o nome da referência de origem) e os `pre-<mudança>-<data>.dump/.sql.gz` tirados à mão antes de publicar (demo: `/home/sakae/backups-cmcrm`, `/root/backups-cm2`, ambos do root) | quem publica | varredura automática (EXT-CRM-03, decisão do dono, 06/12/2026): **no máximo 7 dias** depois da publicação. `production/infra/dedicated/sweep-manual-dumps.sh --apply` (cron diário) apaga `pre-*`, `aud*-bkp*`, `*.dump`, `*.sql(.gz)` e `*.tar.gz` com mais de 7 dias, nunca o `pre-*` mais novo (rollback vigente), e fecha o diretório em 0700. Quem publicou ainda apaga antes, após validar a migration |
| dumps antigos soltos na dev (`~/backups-cmcrm`) | manual | nenhuma; mesma regra: apagar |

Consequência: um titular eliminado continua legível em backup por até 14 dias no `backup.sh` e por até 7 dias num dump manual (o rollback vigente, o `pre-*` mais novo, fica até a publicação seguinte). Os `aud*-bkp` e `/root/backups-cm2` entram na mesma varredura: apontar `CMCRM_MANUAL_DUMP_DIRS` para os diretórios do host. A operação inventaria por nome, idade e tamanho, sem abrir o arquivo.

**Regra: a eliminação vale também quando um backup é restaurado (AUD12).** Restaurar um dump anterior a uma eliminação devolve o titular. O produto agora guarda cada eliminação num **livro-razão fora do Postgres** e tem um comando que reaplica, depois do restore, as eliminações posteriores ao dump.

### Troca de texto no esquecimento (26/12/2026)

- **Regra do nome** (`packages/db/src/erasure-text-match.ts`, a mesma na prévia, na troca e na conferência): e-mail e telefone saem sempre; o nome só sai inteiro. Não sai se outro cadastro tem o mesmo nome ou um nome que o contém, ou se a palavra ao lado parece sobrenome ou prenome.
- **Volume:** a troca roda sempre na requisição, numa transação. Acima de `ERASURE_MAX_CITATIONS` (5.000 registros) é recusada antes de começar.
- **Trilha:** as linhas que a troca grava nascem inteiras; a requisição as oculta depois do commit (`audit_log_subject_mask`, só `cmcrm_retention`). Não há ocultação pelo worker nem gatilho na inserção. Se a ocultação falhar, o cadastro já está anonimizado, a trilha ainda guarda o nome, o pedido fica pendente, a tela avisa (409) e a repetição conclui.
- **Medida (26/12, banco em memória, pedido inteiro):** 1.000 citações em 6,9 s; 10.000 em 66,5 s. O teto de 5.000 não foi medido em disco.
- **Demanda não entregue ao CMPCP:** a versão sem o nome fica em `erasure_demand_envelopes` e o gatilho `presales_demands_erasure_envelope` a aplica quando `delivery_status` vira `entregue`.
- **Limite:** o que for salvo depois da conferência não é procurado.

### Livro-razão das eliminações (AUD12)

- **O que grava:** uma linha por eliminação de pessoa, lead ou usuário (tela, pedido LGPD e R19): `seq`, `ts`, `org`, `tipo` (`pessoa`/`lead`/`usuario`), `id` do titular, `pedido` (id do pedido, quando há), `origem` (`eliminacao` ou `reaplicacao`), `prev` e `hash`. **Só ids**: nenhum e-mail, telefone nem nome. Repetir a eliminação não duplica a linha.
- **Onde:** volume Docker próprio `cmcrm_dedicated_erasure_ledger`, montado **só no worker** em `/var/lib/cmcrm/erasure-ledger` (diretório 0700, arquivos 0600, dono `node`). A `api` não monta o volume; ela pede a gravação e a leitura ao worker (workflows `recordErasureLedgerWorkflow` e `readErasureLedgerWorkflow`). O worker é quem tem a role de retenção, então o acesso ao livro é o do papel de retenção. O volume não entra no `pg_dump` nem no restore do Postgres.
- **Integridade:** append-only (arquivo aberto só em `O_APPEND`, com trava); cada linha leva o hash da anterior e `hash = HMAC-SHA256(chave, prev|campos)` (sem chave, SHA-256 puro, que detecta erro mas não adulteração refeita). **A chave é um arquivo, não uma variável (AUD14):** `ERASURE_LEDGER_HMAC_KEY_FILE` aponta para um segredo montado só no worker (`/run/secrets/erasure_ledger_hmac_key`; no host, `root:root` 0444 em diretório 0700 de root, EXT-CRM-01). No host da demo: `/etc/cmcrm/secrets/erasure-ledger-hmac.key`, dono `root:root`, modo 0444 (07/12/2026; antes era `1000:1000`, e o uid 1000 do host da demo é o usuário `sakae`, então o isolamento por uid não existia), diretório 0700 do root, montado pelo `CMCRM_ERASURE_KEY_FILE` do `.env` do compose. Ela NÃO está no `worker.env`, no volume do livro, no `pg_dump` nem no backup do livro (`backup-erasure-ledger.sh` copia só o volume); a `api` não a monta. Arquivo indicado e ilegível derruba o worker na chamada (não cai em SHA-256 em silêncio). A variável antiga `ERASURE_LEDGER_HMAC_KEY` segue aceita só para dev e teste; o arquivo tem precedência. A cópia de recuperação da chave é guardada pela operação em outro host (não está neste repositório nem em backup do registro); sem ela o livro existente não se verifica. Linha alterada, apagada ou reordenada quebra a cadeia: a verificação roda antes de toda gravação e de toda leitura, e o livro adulterado **recusa** gravar e reaplicar. Verificação por comando: `pnpm run verify-erasure-ledger` no worker confere a cadeia inteira (sai 1 se quebrada ou com chave ilegível; imprime só contagem e o prefixo do hash do head). Cortar as últimas linhas só aparece comparando o `head` (seq + hash da última linha) com o backup.
- **Rotação e retenção:** segmentos `erasure-ledger-NNNNNN.jsonl`, novo a cada 1 MiB, com a cadeia atravessando os segmentos. Retenção **5 anos** (o livro é pequeno, ~250 bytes por eliminação); nada o apaga sozinho. Deve durar mais que qualquer dump que ainda possa ser restaurado.
- **Backup próprio:** `production/infra/dedicated/backup-erasure-ledger.sh` copia o volume (tar, 0600, com `.sha256`) para `CMCRM_LEDGER_BACKUP_DIR` (padrão `/root/cmcrm-erasure-ledger-backup`, 0700), fora do ciclo de 14 dias do `backup.sh`; agendar diário (na demo: `/usr/local/sbin/cmcrm-backup-erasure-ledger`, cron `/etc/cron.d/cmcrm-erasure-ledger` às 03:30). Restaurar o livro: desempacotar o tar de volta em `/var/lib/cmcrm/erasure-ledger` do worker.
- **Limite:** a linha é gravada logo DEPOIS do commit da eliminação (o id só existe aí). Uma queda do processo entre o commit e a gravação deixa a eliminação sem linha; a resposta da tela/rota falha (503 na eliminação de usuário) e repetir a eliminação grava a linha. O livro prova o que foi eliminado, mas não substitui o backup: o valor do titular eliminado nunca entra nele.

### Depois de um restore: `reapply-erasures`

1. Restaure o dump num banco novo e promova (ver [operação](operacao.md)). Com o worker de pé.
2. No contêiner da API (`/workspace/production/apps/api`): `./node_modules/.bin/tsx scripts/reapply-erasures.ts --desde <instante-do-dump-em-ISO>` (o nome do dump de `backup.sh` traz a data; `pg_restore -l` mostra "Archive created at"; na dúvida use um instante anterior: o comando é idempotente). `--simular` só lista.
3. O comando lê do livro (via worker, cadeia verificada) as eliminações posteriores ao instante, e para cada uma: pessoa/lead anonimizados (com a varredura do texto livre) ou usuário eliminado (`eraseUserAccount`, sessões revogadas), mais a purga da trilha no `audit_log`. Os identificadores do titular são lidos da linha restaurada; o livro não os guarda.
4. **Idempotente:** quem já está eliminado (`anonymized_at`, `status = removido`) ou nem existe no dump é pulado e **nada é gravado**; rodar de novo não muda nada. O que foi de fato reaplicado entra no livro com `origem = reaplicacao` e na saída (`reaplicada`/`ja-eliminado`/`ausente`, tipo, organização, id).
5. Limites da reaplicação de **usuário**: as equipes que o usuário gerenciava ficam sem gestor (o substituto escolhido na eliminação original não está no livro) e o evento `local_erasure` para o CMIAM não é reemitido (o CMIAM já o recebeu). O pedido em `data_subject_requests` de uma eliminação posterior ao dump não existe no banco restaurado; o livro é a prova.
6. Prova: teste `apps/api/test/integration/aud12-erasure.spec.ts` (pg_dump real, eliminação, pg_restore real num banco novo, comando, titular de novo eliminado; segunda execução sem efeito; linha adulterada detectada).

**Se o banco já foi sobrescrito antes do AUD12** (eliminações sem linha no livro): vale o procedimento antigo — extrair, antes de restaurar, os pedidos `esquecimento`/`concluido` e os `cmiam.user.erase` do `audit_log` e reaplicá-los pelo fluxo do produto.

## Varredura do texto livre na eliminação (AUD12)

A eliminação (pessoa, lead e usuário) lê os identificadores **do titular** na linha dele antes de apagá-los (e-mails, telefones e nome; do lead, o `channel_handle` e o nome do contato) e troca só o trecho por `[removido]` no texto livre da **mesma organização**, na mesma transação (`packages/db/src/erasure-text-scrub.ts`). Nunca procura "qualquer e-mail, telefone ou nome".

**Regra de casamento:** e-mail inteiro, sem diferenciar maiúscula (`mariana@x.com` não é `ana@x.com`; `ana@x.com.br` não é `ana@x.com`); telefone por dígitos (≥ 8), tolera até 2 separadores entre dígitos e `+55`/`55` na frente, e não casa se colado a outro dígito; nome só **completo** (≥ 2 palavras e ≥ 5 letras), palavra inteira, sem diferenciar maiúscula, espaços flexíveis. Nome de uma palavra só nunca é procurado. Limites: acento conta ("José" não casa "Jose"); um nome maior que contenha o nome completo do titular ("Maria Silva Santos" para "Maria Silva") tem o trecho trocado.

**Varridas (têm `organization_id`, RLS e a auditoria não guarda o valor ou a tabela não é auditada):** `company_products.notes`, `opportunity_products.notes` (a auditoria os omite, 0139), `account_objections.text`, `calendar_events.description` e, desde o AUD14, `activities.notes`, `tasks.description`, `opportunities.description`, `economic_groups.notes`, `economic_group_key_people.note`, `people.notes` (de qualquer pessoa da organização, não só do titular) e `companies.last_interaction_summary` (a auditoria os omite, 0142), mais `opportunity_value_trail.note`. O relatório de cada eliminação traz `freeTextScrubbed` (linhas alteradas por tabela, sem texto).

Dois casos não são `UPDATE` da aplicação: `economic_group_key_people` não dá UPDATE à role `cmcrm_app` (0016), então a linha é relida, apagada e reinserida com o MESMO id e o texto trocado; `opportunity_value_trail` é só-inserção, então o texto novo é enfileirado em `erasure_value_trail_scrub` (no banco, na mesma transação) e o worker, pela role `cmcrm_retention` — a única com `UPDATE (note)` nessa tabela (0142, policy por organização) —, aplica a fila e a esvazia dentro da activity `purgeSubjectAudit`, que roda depois de toda eliminação (pessoa, lead, usuário) e da reaplicação. O texto não passa pelo Temporal (o histórico dele não é criptografado). Se o worker falhar, a fila fica e a próxima eliminação da organização a aplica; repetir a eliminação também. Duas eliminações seguidas partem do texto já enfileirado, então a segunda não desfaz a primeira.

**Pedido de eliminação sem o nome (AUD14).** Ao concluir (e em `anonymizeContact`), `data_subject_requests.subject_label` vira `[removido]` em todos os pedidos do mesmo titular; os já concluídos foram limpos pela 0142. Pedido pendente mostra o nome até ser concluído. O pedido guarda `subject_id`.

**Resto do texto (25/12/2026, consertado, não conferido):** a lista completa, coluna a coluna, é `OTHER_PLACES` em `packages/db/src/erasure-text-scrub.ts` (texto, lista e JSON). `ai_analysis_turns`, `ai_saved_analyses` e `copilot_messages` não aceitam UPDATE: a linha é apagada e reinserida com o mesmo id. Colunas `aviso` só são contadas (outro cadastro de pessoa, quadro societário, enriquecimento de empresa, `sla_events.detail`, `opportunity_stage_history`, arquivos e texto extraído deles). Homônimo (pessoa, usuário ou lead com o mesmo nome) desliga a troca pelo nome; primeiro nome sozinho só vira aviso. **A auditoria de várias dessas tabelas guarda o valor anterior da troca**; a trilha não é tocada e só a retenção por prazo a anonimiza. Omitir esses valores exigiria migração de gatilhos (não feita).

**Texto livre que existe e NÃO é varrido (lista para decisão do dono; ver o parágrafo acima, que prevalece):**
- (Fechado no AUD14: `activities.notes`, `tasks.description`, `opportunities.description`, `economic_groups.notes`, `economic_group_key_people.note`, `people.notes`, `companies.last_interaction_summary` e `opportunity_value_trail.note` agora são varridos e a auditoria omite o valor.)
- Conteúdo extenso gerado ou importado: `meetings.transcript_text`/`briefing_summary`, `readai_meetings.summary`, `document_chunks.text`, `copilot_messages.content`, `opportunity_messages.body`, `communication_messages.body` (as comunicações do titular são apagadas), `ai_*`, `presales_demand_*`, `custom_field_values.value_text`.
- (Fechado no AUD14: `data_subject_requests.subject_label` vira `[removido]` ao concluir.)

## Volume e desempenho

Demo em 03/12/2026: 99 linhas, 200 kB. Cada trigger novo é um INSERT de 0,5 a 2 kB na mesma transação, em tabelas de configuração. O único ponto de volume é o refresh local: cerca de 30 linhas por dia por usuário ativo, 400 B cada. A retenção do `audit_log` é a política da organização (`data_retention_policies`).

## Log HTTP do proxy

O nginx do `docker-compose.install.yml` grava o acesso e o erro também em `${CMCRM_LOG_DIR:-/var/log/cmcrm}` no host (`access.log`, `error.log`), além do contêiner. O `logrotate-cmcrm-proxy` (instalar em `/etc/logrotate.d/cmcrm-proxy`) gira todo dia e guarda **90 dias**, comprimido (o repositório não tinha regra de retenção de log HTTP; 90 dias é o prazo do contrato AUD5). Desde o AUD6 **todo** o server usa o formato `cmcrm_sem_query` (`$uri`, sem `?args`, sem referer): o `?code=` e o `state` do callback OAuth de integrações e do login único não ficam no `access.log`. O `error_log` não tem formato configurável e, em erro de upstream, o nginx cita a requisição com a query; por isso ele fica em nível `warn` e não deve ser tratado como livre de parâmetros.

**Permissões do diretório (AUD6).** O diretório nasce `750 root:adm` e os arquivos `640 root:adm`: `sudo install -d -m 750 -o root -g adm /var/log/cmcrm`. O `logrotate-cmcrm-proxy` recria os arquivos com `create 0640 root adm`.

**Teto do audit de autenticação (AUD6).** `POST /auth/login` (5 falhas por conta e 20 por IP em 15 min, contadas no banco, 429 com `Retry-After`; CRM-D) e `POST /auth/refresh` (`RefreshRateLimitGuard`: 5 por minuto por token, 120 por IP, também no banco) têm limite; um anônimo não enche o `audit_log` de um tenant com `auth.local.login_failed` nem com `auth.local.refresh_reuse_detected`.

## Leitura na tela (CRM-FINAL1, 08/12/2026)

- Ação sem rótulo cai por PREFIXO (`auth.cmiam.` → "Entrada pelo CMIaM recusada", `auth.local.`, `platform.`, `cmiam.refused.`, `contingency.`); `auth.cmiam.login` tem rótulo próprio. A varredura de rótulos só vê literais: nome montado no código (`auth.cmiam.${evento}`) precisa do prefixo. Nada é apagado nem filtrado: as linhas continuam na trilha.
- Evento `auth.*` no registro de usuário: a coluna Registro mostra o ator (quem entrou).
- Campo do diff sem rótulo: o nome da coluna em palavras (`rotuloDoCampo`), nunca "Outro campo". Lista e objeto viram texto; as fichas mostram o valor inteiro (`formatFieldValue(..., limite)`).
- `GET /ai-runs` devolve `targetName` (oportunidade, empresa ou lead; `null` se apagado ou fora do alcance sob RLS), e a Auditoria de IA não pede mais cada alvo por id.

## Cobertura total das tabelas de tenant (CRM-AUDIT48b, migration 0154, 09/12/2026)

Decisão do dono (EXT-CRM-08, "Todas as 48"): as **55** tabelas de tenant que ainda não deixavam linha em `audit_log` passam a gravar (a conta do pedido era ~48; a lista real, com a fronteira "tem `organization_id`", são 55; análise em `auditoria-48-analise.md`). Ficam de fora só as 15 sem `organization_id` (`platform_*`, `hardware_samples*`, `job_runs`, `rate_limit_counters`, `iam_contingency_limit`, `ai_offline_outbox`), que não são de tenant.

**Uma função para as 55: `audit_log_capture_ext()`** (`packages/db/migrations/0154_audit_coverage_all_tenant_tables.ts`).
- `SECURITY DEFINER`, dono = quem roda a migration (o dono de `audit_log`), `SET search_path = pg_catalog, public`, sem SQL dinâmico: só `to_jsonb(linha) - text[]` com argumentos fixos do `create trigger` (`TG_ARGV`: colunas omitidas, colunas da chave, modo `full`/`slim`). O INSERT em `audit_log` roda com o privilégio do dono; por isso a purga LGPD e a retenção (`cmcrm_retention`, que não tem INSERT em `audit_log`) e o `cmcrm_iam_admin` passam. Como o dono está sob FORCE RLS, a migration cria `audit_log_owner_definer_insert` (INSERT só para o dono, `organization_id is not null`). A guarda da 0149 (DELETE/TRUNCATE) e a da 0141 (UPDATE) não mudam: só `audit_log_retention_purge` e `audit_log_subject_purge` apagam.
- **Tenant vem da linha**, nunca de `current_org_id()`: escrita sem tenant definido (login, backchannel do CMIaM) não falha por RLS. Linha sem `organization_id` **não é auditada** e a transação segue (hoje as 55 têm a coluna NOT NULL; é cinto e suspensório, coberto por teste).
- **Tabelas `iam_*` sem `id uuid`** (14: `iam_account_link`, `iam_applied_operation`, `iam_availability_evidence`, `iam_contingency_code`, `iam_contingency_credential`, `iam_contingency_event`, `iam_ended_sid`, `iam_handover_parked`, `iam_integration`, `iam_jwks_cache`, `iam_link_state`, `iam_login_tx`, `iam_machine_jti`, `iam_machine_key`): `entity_id` sintético e estável = **UUID v5** (SHA-1, `pgcrypto`) de `tabela ␟ chave1 ␟ chave2…` (␟ = `chr(31)`), namespace fixo `6f1b3c54-0154-4a8e-9d2b-c0a5e7f48e10`. Função `audit_synthetic_entity_id(tabela, chaves[])`. O id não revela a chave (hash de uma via); `organization_id` é o da própria linha. A migration cria `pgcrypto` se faltar e o `down` só a remove se foi ela quem criou.
- **Colunas sensíveis fora de `changes`** (a chave some, nunca o valor): constante única `TABELAS_AUDITADAS` na migration (campo `omite`). Critério: hash/nonce/verificador/`*_mac`/sal/vetor (`refresh_token_hash`, `password_hash`, `nonce`, `code_verifier`, `state_sha256`, `browser_binding_sha256`, `return_to`, `code_mac`, `salt`, `verifier_mac`, `public_key`, `jwks`, `jti`/`sid`, `fencing_token`, `embedding`); conteúdo de conversa e documento (`body`, `body_html`, `content`, `text` de `document_chunks`, assunto, endereços de e-mail, `sheet`/`envelope`/`objective` da demanda, prompt, título); texto livre e nome de pessoa (`custom_field_values.value_*`, justificativas, notas, `owner_name`, `approved_by_name`, `user_agent`, `ip`); referência interna (`*_storage_key`, nome de arquivo, `idempotency_key`). Quando uma mudança toca coluna omitida, `changes.omitted_columns` lista só os **nomes** (ex.: `["refresh_token_hash"]` numa rotação de sessão). Um teste varre o catálogo e falha se uma coluna de nome sensível das 55 ficar fora da lista. Outro teste olha o **tipo**: toda coluna `bytea`/`jsonb`/`json` das 55 ou está em `omite` ou está numa lista explícita de permitidas no teste (hoje só `account_health_snapshots.metrics` e `pipeline_health_snapshots.metrics`: números e booleanos calculados pelo worker, sem texto livre). Coluna nova desses tipos reprova o teste até alguém decidir e registrar o motivo. `user_ui_preferences.value` (blob livre validado só no serviço) fica OMITIDA.
- **Alto volume (`slim`)**: `user_sessions`, `document_chunks`, `calendar_events`, `notifications`, `ai_runs` gravam, no UPDATE, **só as colunas que mudaram** (e nada se nada mudou); INSERT/DELETE gravam a linha sem as colunas omitidas (nunca `embedding`, conteúdo ou texto).
- **Leitura**: rótulos pt-BR das 55 em `ENTITY_TABLE_LABEL` e nomes em `NOME_POR_TABELA` (tela de trilha); seis tabelas com `user_id` do titular entram em `AUDIT_TABLES_SUBJECT_OWNED` (eliminação LGPD: `account_visits`, `daily_briefings`, `notifications`, `password_history`, `user_sessions`, `user_ui_preferences`); a exportação do tenant continua exportando `audit_log` inteira, com a mesma redação de chaves.
- **Eliminação por titular (CRM-AUDIT48c, migration 0155)**: as linhas novas guardam o titular em `changes.old|new` e, nas `iam_*`, com `entity_id` sintético. A 0155 acrescenta a `audit_log_subject_purge` o casamento por `changes.old|new.local_user_id` e `.external_id` (antes só o nível de cima, formato das auditorias R02 a R07); as tabelas com `user_id` já eram cobertas por `AUDIT_TABLES_SUBJECT_OWNED`. Sem isso a linha de `iam_handover_parked`, `iam_refusal_ledger` etc. sobrava só com o id trocado por pseudônimo. A função continua sendo a única forma de apagar o `audit_log` por titular (a guarda 0149 não mudou). Teste: `infra/temporal/test/audit48c-subject-purge.spec.ts`.

### Volume medido (banco descartável, 09/12/2026) e crescimento por dia
Tamanho real da linha de `audit_log` por operação (`pg_column_size`, sem índices; os 4 índices somam ~25%):

| tabela (slim) | INSERT | UPDATE típico | observação |
|---|---|---|---|
| `user_sessions` | 520 B | 270–280 B | rotação = 1 UPDATE (revoga) + 1 INSERT ≈ 800 B; o hash nunca entra |
| `document_chunks` | 504 B | — | chunk com texto de 1,2 kB e vetor de 1536: antes seriam ~14 kB; agora 504 B |
| `calendar_events` | 800 B | 536 B | UPDATE só com horários e `external_updated_at` |
| `notifications` | 472 B | 216 B | marcar como lida grava só `read_at` |
| `ai_runs` | 824 B | 464 B | entrada de 20 kB e saída de 8 kB não entram |

Estimativa de crescimento para **100 usuários ativos** (premissas a conferir na demo: 30 rotações de sessão por usuário/dia; 20 documentos/dia de ~300 chunks; 50 eventos de agenda alterados por usuário/dia; 20 avisos por usuário/dia; 200 execuções de IA/dia): sessões ≈ 2,4 MB/dia; chunks ≈ 3,0 MB/dia (só nos dias de carga de documento); agenda ≈ 2,7 MB/dia; avisos ≈ 1,4 MB/dia; IA ≈ 0,3 MB/dia. Total das cinco ≈ **10 MB/dia** (≈ 3,6 GB/ano) mais o ~25% de índice; as outras 50 tabelas são de baixo volume (linhas de 200–800 B por ação humana ou tick). O custo vai até o prazo da política de retenção do tenant (`audit_log_retention_purge`).

### Prova
`apps/api/test/integration/audit-coverage-0154.spec.ts` (amostra por tipo com ator; colunas sensíveis fora; escrita sem tenant; dono do `audit_log` sem bypass de RLS; purga LGPD/retenção com os gatilhos ligados) e `apps/api/test/migrations/audit-coverage-0154.spec.ts` (up/down/up em banco novo: o `down` remove só os 55 gatilhos, a função, o ajudante, a policy do dono e, se criou, `pgcrypto`; não toca senha de role).

## Cadeia de hashes e linha do tempo do negócio (14/12/2026, migration 0158)

**Cadeia.** Gatilho `BEFORE INSERT` em `audit_log` (`audit_chain_before_insert`): ponto único por onde passam os gatilhos das ~55 tabelas (0013/0154) e os INSERT explícitos (`AuditEventService`, CMIaM, retention-sweep, perfis). Por organização: pega a linha de `audit_chain_head` com `FOR UPDATE`, numera (`chain_seq`), grava `prev_hash` e calcula `row_hash = sha256([prev_hash, chain_seq, id, organization_id, actor_user_id, action, entity_table, entity_id, changes, created_at, request_id, trace_id])`. A primeira linha da organização aponta para `audit_chain_genesis(org)`.
- **Marco.** A migration não reescreve linha nenhuma: cada organização existente ganha uma linha `audit.chain.started` com `linhas_anteriores` e `ultima_linha_anterior`. Organização nova começa na sequência 1.
- **Concorrência.** O `FOR UPDATE` da cabeça serializa as gravações da mesma organização até o commit; outras organizações não esperam. Impasse (`40P01`) é possível se duas transações travarem as mesmas linhas de negócio em ordem inversa; o Postgres derruba uma, como em qualquer impasse.
- **Mudanças legítimas.** Desde a 0165 nada é removido, nem por prazo (`0168`) (as lápides antigas em `audit_chain_tombstone` continuam valendo); `audit_log_guard_update` marca `chain_amended = true` nas linhas ocultadas. Linha marcada não tem o conteúdo recalculado na verificação; o encadeamento pelos hashes gravados continua conferido.
- **Verificação.** `audit_chain_verify()` (SECURITY DEFINER, presa à organização do contexto) confere: início esperado, sequência sem lacuna ou repetição, `prev_hash` igual ao `row_hash` anterior, conteúdo igual ao hash e cabeça igual ao último registro (cauda removida). Rota: `GET /api/audit-log/chain/verify` (`OrgAdminGuard`) → `{ ok, checked, headSeq, headHash, firstBrokenSeq, reason, removedByRetention, anonymized, beforeChain, chainStartedAt }`.
- **Limite.** Quem tem a conta dona do banco reescreve a cadeia inteira. A âncora é o `headHash`: guarde-o fora do banco (cofre, e-mail do dono) para provar o que existia naquele momento.
- **Exportação.** `EXCLUDED_COLUMNS.audit_log` tira as colunas da cadeia; `audit_chain_head` e `audit_chain_tombstone` entram em `EXCLUDED_TABLES_REASON` e fora da cobertura do 0154. Índice novo `audit_log_org_entity_idx (organization_id, entity_id, created_at desc)`.
- **`down`.** Remove gatilho, funções, tabelas, índices e colunas da cadeia e devolve as guardas ao corpo da 0141/0149. As linhas `audit.chain.started` ficam (trilha não se apaga); um novo `up` grava outro marco.

**Linha do tempo do negócio.** `GET /api/opportunities/:id/timeline` (`JwtAuthGuard`, mesmo recorte de visibilidade de `GET /:id`; 404 fora do escopo). `OpportunitiesService.listTimeline` lê `audit_log` de `opportunities`, `proposals` e `approvals` da oportunidade e passa pela função pura `marcosDoNegocio` (`opportunity-timeline.ts`), que só emite os marcos de negócio: criação (origem `presales`/`cmpcp` = "criada pelo Pré-vendas"), etapa, ganha/perdida/reaberta (com o motivo), troca de responsável, proposta criada/enviada/aceita/recusada/descartada/arquivada, aprovação pedida/concedida/recusada/encaminhada. Resposta: `{ items: [{ id, at, kind, title, detail, actorName }] }`, do mais recente ao mais antigo, teto de 1000 linhas de auditoria.


## Eliminação LGPD interrompida depois do commit (15/12/2026)
Se a purga da trilha ou o livro-razão falha depois de a anonimização ter commitado, o pedido guarda a marca `fase: anonimizado-purga-pendente` com os ids a purgar. A retentativa (`executeForgetRequest` ou nova anonimização direta do mesmo titular) retoma da purga, sem anonimizar de novo, e só então conclui o pedido e grava o livro. Nenhum caminho novo apaga trilha: a purga é a mesma de antes, por titular.

Homônimo vale também para a eliminação de usuário (`countNamesakes`): com outro cadastro de mesmo nome, só e-mail e telefone são trocados. A janela de remoção avisa antes de confirmar (`GET /users/:id/remove-preview`, só administrador). A prévia do esquecimento ignora as conversas que o próprio pedido apaga.

## Contador de chamadas de IA por execução (0185)

`ai_execution_calls` deixa linha em `audit_log` (`insert`, `update` e `delete`) pelo `audit_log_capture_ext`, com `entity_id` sintético da chave (`organization_id`, `execution_id`). A tabela não guarda conteúdo nem dado pessoal.

## Conferência por finalidade (R5-03, R5-04, R5-05, R11 — 30/12/2026)

| O que o parecer cita | Situação nesta base |
|---|---|
| `bids`, `bid_origins`, `bid_lots`, `bid_leads`, `bid_doubts`, `document_reviews`, `radar_*`, `supplier_inbox`, `supplier_events`, `team_letters` | Trilha sem conteúdo de aviso, proposta, envelope, justificativa, texto informado no lead e endereço da caixa. Domínios confiáveis, perfil do Radar (modo automático e responsável) são registrados desde a 0292. Arquivo do titular alcança o que é dele; menção vira aviso. Esquecimento troca também `bids.informed`. **Sem retenção** para `radar_*`, `supplier_*` e `document_reviews`: não há regra de prazo definida. |
| `ai_execution_calls` | Auditada desde a 0185: organização, hora, contagem, sem conteúdo. Autor é o sistema (o contador é do worker). |
| Conversas comerciais (`opportunity_messages`) | Trilha sem corpo, remetente e prévia (0154). Cifradas (0200), com retenção própria desligada. |
| Exportação da organização | Inclui as conversas comerciais, legíveis. Após esquecimento pela tela de Retenção, o arquivo pronto é descartado. A eliminação de usuário (tela de Usuários) também o descarta. |
| Arquivo do titular | Pessoa, lead e usuário. Menção em conversa comercial: só a contagem, para revisão. |
