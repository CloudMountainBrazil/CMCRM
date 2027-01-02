# Operação

## Publicar uma versão

1. **Build rastreável**: `production/infra/dedicated/build.sh [commit]` clona o repositório num diretório temporário, faz checkout do commit e constrói as três imagens a partir dele. Cada imagem sai com tag do commit curto e `latest`, e com o commit completo no label `org.opencontainers.image.revision`. Detalhes em [README-build.md](../../production/infra/dedicated/README-build.md).
   **Chave de licença (desde 06/12/2026):** não há padrão. `build.sh` exige `CMSAAS_LICENSE_PUBLIC_KEY=<pública do CMSaaS do ambiente>` (demo: sempre a da demo) ou, só no `cmcrm-dev-01`, `CMCRM_BUILD_DEV=1`; sem isso o build falha. Detalhe em `production/infra/dedicated/README-build.md`.
2. **Versão em execução**: prove-a pelo label `org.opencontainers.image.revision` do container, não pelo `git log`.
3. **Levar ao host**: imagens carregadas e `docker compose -f docker-compose.install.yml up -d`. Para trocar só `api` e `web`, recrie esses serviços e recarregue o nginx do `proxy`, que guarda em cache o IP antigo dos containers.
4. **Migrações**: `bootstrap-roles.ts`, `migrate.ts up`, `bootstrap-roles.ts`, como na instalação. Em upgrade o bootstrap não troca senha de role existente; troca de senha é `pnpm --filter db run roles:set-passwords`. **Sem internet:** o `pnpm` vai dentro das imagens da API e do worker (`COREPACK_HOME` na imagem, `COREPACK_ENABLE_NETWORK=0`), e nenhum passo de migração baixa nada. Em imagem anterior a 22/12/2026 (numa volta de versão, por exemplo), use `node_modules/.bin/tsx` no lugar de `pnpm exec tsx` dentro de `packages/db`.
   - `migrate.ts` espera no máximo 5 s por uma tabela ocupada (`lock_timeout`) e 5 min por comando (`statement_timeout`). Ao estourar, o lote inteiro é desfeito e tentado de novo até 5 vezes (pausas de 2 a 32 s), com a linha `[espera] ...` na saída. Se todas falharem, sai com erro e nada fica aplicado: encerre a transação longa e rode de novo.
5. **Demonstração**: o roteiro está em [PUBLICACAO-DEMO.md](../../production/infra/dedicated/PUBLICACAO-DEMO.md) e [INSTALACAO-DEMO-VM-NOVA.md](../../production/infra/dedicated/INSTALACAO-DEMO-VM-NOVA.md).

**Ordem obrigatória (desde `00086425`):** o CMSaaS `e88b5b21` ou posterior é publicado **antes** do CMCRM. Detalhe em [Plano de Produção, §1.4](../CMCRM_14_PLANO_PRODUCAO_v1.0.md).

Antes de publicar, atualize README, `docs/` e o CHANGELOG.

A imagem do web tem dois estágios (`Dockerfile.web`): Node, pnpm e `node_modules` ficam só no estágio de build; a imagem final é um nginx sem root (porta 4173) com o `dist`. A configuração nasce na subida do contêiner (`infra/dedicated/web-nginx/40-cmcrm-nginx.sh`) e traz os cabeçalhos de segurança, a checagem de Host (`VITE_HOSTS_ALTERNATIVOS`), o fallback da SPA e o proxy de `/api` (`VITE_DEV_API_TARGET`). O nginx do `web` não grava log de acesso, para não registrar `code` e `state` do login.

## Integração contínua

Os workflows ficam em `.forgejo/workflows`: `ci.yml` (testes, tipos e lint), `quality-pr.yml`, `pr-extra.yml`, `trivy-image.yml` (varredura de imagens), `build-sign-api.yml`, `build-sign-web.yml` e `build-sign-worker.yml` (build e assinatura), `staging-health.yml`, e as homologações `homolog-zap.yml`, `homolog-k6.yml` e `homolog-front.yml` (em modo aviso). O CI roda no Forgejo. O GitHub é só espelho e não executa Actions.

`homolog-zap` roda às 05:00 UTC e `homolog-k6` às 06:20 UTC. Os horários valem a partir do que está na `master`. Quando um dos dois falha, o passo final abre ou atualiza a issue `[esteira-aviso] <workflow> falhou (CMCRM)`, com a rodada, o passo e a hora. A issue não se fecha sozinha. Se a falha for no próprio checkout, ou se o job estourar o tempo ou for cancelado, o aviso pode não sair. O `homolog-k6` registra a contagem das falhas por rota e código HTTP.

Os dois entram pelo CMIaM, como uma pessoa: `start` no CMCRM, `authorize` e login no CMIaM, volta e `callback` no CMCRM (`scripts/ci/esteira_homolog_entrada.py`). É um login por papel em cada rodada. Depois dele a sessão é renovada só no CMCRM, o ZAP não alcança o CMIaM e ninguém chama logout. A sessão fica em `.sessao.json` (0600), apagada no fim.

A conta comum (`ZAP_USER_USER`, `ZAP_USER_PASS`) é obrigatória. A de administrador (`ZAP_ADMIN_USER`, `ZAP_ADMIN_PASS`) é opcional. Sem ela, o relatório declara "páginas de administração não cobertas", a foto da configuração não é tirada e a IA da demonstração não é desligada. Se a IA estiver ligada ou não puder ser confirmada desligada, o ZAP só rastreia e faz a varredura passiva, sem ataque ativo, e registra o aviso. Credencial de administrador preenchida que não entra reprova a rodada.

A rodada reprova se a entrada falhar, se algum papel não visitar página interna (`/health` não conta) ou se a sessão cair no meio. O passo `autoteste` prova esses casos contra um CMCRM e um CMIaM falsos (`scripts/ci/teste_esteira_homolog.py zap|k6`).

Para rodar: `ZAP_BASE_URL` é a origem canônica do CMCRM (a mesma de `CMIAM_REDIRECT_URI`) com `/api`; a origem do CMIaM vem de `.esteira/homolog.json` (`login.cmiam_origem`); runner que não resolve os nomes usa as variáveis `ESTEIRA_ALVO_IP` e `ESTEIRA_CMIAM_IP`.

## Saúde

| Verificação | Rota | Significado |
|---|---|---|
| Liveness | `GET /api/health` | O processo está de pé. Responde `ok` mesmo com Postgres ou Temporal fora |
| Readiness | `GET /api/health/readiness` | `200` só se Postgres e Temporal respondem. `503` informa qual falhou |
| Hardware | `GET /api/system-health/hardware` | Amostra de recursos do host, para administradores |

Na interface, **Administração → Auditoria e Diagnóstico** mostra a saúde do sistema. O rodapé de jobs mostra o andamento das tarefas em segundo plano.

Os agendadores do Temporal são parte da saúde. Se o heartbeat para, o CMSaaS deixa de ver a instalação viva. Se a retenção para, o expurgo da LGPD não acontece. Confira a lista de agendadores na UI do Temporal depois de toda instalação. O agendador `cmcrm-iacache-usage-batch` envia ao CMSaaS o uso feito direto no provedor (IAcache); ele só envia depois de um heartbeat bem-sucedido. Linhas `state = 'dead'` em `ai_offline_outbox` são itens que o CMSaaS recusou, com o motivo em `dead_reason`.

## Logs

- Logs da API e do worker: `docker compose -f docker-compose.install.yml logs -f api` (e `worker`, `proxy`, `clamav`). O compose de instalação limita a rotação de log do Temporal a 50 MB por arquivo, 3 arquivos.
- Formato JSON (Pino). Nível e destino por `LOG_*`.
- Erros: GlitchTip, pelo DSN configurado em `GLITCHTIP_DSN` e `VITE_GLITCHTIP_DSN`.
- Pilha opcional (`production/infra/observability`): Grafana, Tempo, Loki e Prometheus. Ela não vem na instalação do cliente.
- Auditoria de negócio: **Administração → Auditoria e Diagnóstico** (tabela `audit_log`, imutável para a aplicação).

## Backup e restauração

`production/infra/dedicated/backup.sh` gera um `pg_dump` em formato custom do banco `cmcrm`, confere o arquivo com `pg_restore --list` e apaga dumps com mais de 14 dias (`CMCRM_BACKUP_RETENCAO_DIAS`). Sai com código 0 só se o dump é confiável. O script não agenda a si mesmo: coloque-o no cron do host, por exemplo diariamente às 03:00.

Restaure sempre num banco novo, compare as tabelas e só então promova, com o produto parado e um segundo backup do estado atual. O passo a passo, com os comandos, está em [README-backup.md](../../production/infra/dedicated/README-backup.md). Backup dos documentos enviados (volume `cmcrm_dedicated_data`): a confirmar, o `backup.sh` cobre só o banco.

Exportação e importação de uma organização inteira: `POST /privacy/export` (o worker gera o arquivo; baixa-se em `GET /privacy/export/:id/file`) e `scripts/import-tenant-export.ts`.

## Publicar a migration 0146 (donos dos registros antigos)

A `0146_owner_backfill_sem_dono` preenche o dono de registros que não têm. Não apaga nada, mas muda dado de negócio: tire o backup antes.

1. **Backup antes de aplicar:** `pg_dump -Fc` do banco `cmcrm` para um arquivo `pre-0146-<data>.dump` e `pg_restore --list` nele para conferir. Apague o dump quando a migration estiver validada.
2. **Aplicar:** `migrate up`, como as demais. O dono da conexão precisa ser superusuário ou ter `BYPASSRLS` (a migration recusa e para, sem alterar nada, se não for).
3. **Relatório:** `select organization_id, entity_table, destination, count(*) from owner_backfill_log group by 1, 2, 3 order by 1, 2, 3;` mostra quantos registros foram por entidade e por destino (`criador` ou `admin`). O que ficou sem destino e o que não tem autor aparecem na linha `action = 'owner_backfill'` do `audit_log` de cada organização (`changes`).
4. **Rollback:** `migrate down` (um passo) devolve a vazio só os registros cujo dono ainda é o gravado em `owner_backfill_log` (quem foi reatribuído por uma pessoa depois fica como está) e remove a tabela. Para desfazer parcialmente, use o log antes do `down`: `entity_table`, `entity_id`, `owner_column` e `new_owner_user_id` trazem tudo. Para voltar ao estado exato de antes, restaure o dump do passo 1.

## Chave do livro das eliminações

O HMAC do livro-razão das eliminações (AUD12) usa uma chave em arquivo montado só no worker: `CMCRM_ERASURE_KEY_FILE` no `.env` do compose aponta o arquivo do host (**dono `root:root`, modo 0444**, em diretório 0700 do root, ex.: `/etc/cmcrm/secrets`: o contêiner, uid 1000, lê o arquivo montado; dono o uid 1000 seria o usuário de login do host na demo, e o isolamento por uid não existiria. `check-release-env.sh` reprova dono não-root ou modo mais aberto que 0444. Mudar dono/modo não muda o conteúdo, então a cadeia se preserva: recrie só o worker e confira com `docker compose -f docker-compose.install.yml exec worker pnpm run verify-erasure-ledger`; sem ler a chave o worker cairia em SHA-256 puro e a cadeia nova quebraria com a antiga). Não a ponha no `worker.env`, no volume do livro nem junto de backup do Postgres ou do livro. Trocar a chave invalida a cadeia existente: só com a cópia de recuperação. Detalhe em [auditoria](auditoria.md).

## Dumps manuais e agendadores de automação (CRM-J)

- **Dumps manuais, no máximo 7 dias (EXT-CRM-03).** `production/infra/dedicated/sweep-manual-dumps.sh [--apply] [diretório...]` (cron diário, `--apply`) apaga `pre-*`, `aud*-bkp*`, `*.dump`, `*.sql(.gz)` e `*.tar.gz` com mais de 7 dias (`CMCRM_MANUAL_DUMP_RETENCAO_DIAS`), nunca o `pre-*` mais novo de cada diretório (rollback vigente) e nada fora desses nomes. Sem `--apply` só lista. Diretórios em `CMCRM_MANUAL_DUMP_DIRS` (separados por `:`). O `--apply` fecha o diretório em 0700 (o `backups-cm2` estava 755). Prova: `test-sweep-manual-dumps.sh`.
- **Agendador de automações (A-C-03).** São 16 agendadores (`pnpm run ensure-*` em `infra/temporal`). `cmcrm-automation-sweep` e `cmcrm-ai-run-expiration` faltavam no roteiro. Em instalação em uso, rode antes `discard-automation-backlog` (conta) e `discard-automation-backlog -- --apply` (marca o acúmulo de `automation_runs` pendentes como expirado, sem executar), depois `ensure-automation-sweep-schedule`. Roteiro em `INSTALACAO.md` §7.
- **Verificar o livro das eliminações:** `pnpm run verify-erasure-ledger` no worker.
- **Restart (C-CRM-OPS-02).** Todo serviço de longa duração dos compose do repositório declara `restart: unless-stopped` (teste `compose-restart-policy.spec.ts`), inclusive o `proxy`. Um contêiner parado à mão com `docker stop` não volta no reinício do host (é o desenho do `unless-stopped`): suba com `docker compose up -d`, não com `docker stop`/`docker start` avulsos. `docker kill --signal=...` tem o mesmo efeito, mesmo quando o contêiner continua rodando: para mandar o nginx reabrir o log, use `docker exec cmcrm-dedicated-proxy nginx -s reopen`.

## Segurança operacional

- Nenhuma chave de desenvolvimento em instalação real: `check-release-env.sh` barra.
- A UI do Temporal em `infra/temporal` não tem autenticação e expõe dados de todas as organizações. Não a publique fora do loopback.
- O Swagger (`/api/docs`) fica desligado quando `NODE_ENV=production`.

## Semente de demonstração

Cenário fictício para vídeo e capturas, idempotente: [semente-de-demonstracao.md](semente-de-demonstracao.md).

## Credencial nos registros (23/12/2026)

Tudo o que o produto escreve como registro passa por `packages/integrations-security/src/redaction.ts`: saem a query de qualquer URL, o token do webhook do Read.ai no caminho, `Authorization`, cookie, `x-pair-key` e campos com nome de senha, token, segredo ou chave. Ao criar rota que receba segredo na URL, acrescente-a também ao nginx de `docker-compose.install.yml` (`map` e `location` com `error_log ... crit`) e ao da imagem web (`web-nginx/40-cmcrm-nginx.sh`). Registro gravado antes desta correção continua como está até sair pela retenção de cada destino.

### Proxy do host com log de acesso (Caddy)

O Caddy redige sozinho só `Cookie`, `Set-Cookie`, `Authorization` e `Proxy-Authorization`; a chave do par (`x-pair-key`) sai em claro. Todo bloco `log` de um Caddy na frente do CMCRM precisa deste filtro (provado no Caddy 2.6.2):

```
log {
    output file /var/log/caddy/acesso.log
    format filter {
        wrap json
        fields {
            request>headers>X-Pair-Key delete
            request>headers>X-Api-Key delete
            request>headers>X-Cmcrm-Worker-Secret delete
            request>uri regexp (\?.*|webhooks/read-ai/.*) REDACTED
        }
    }
}
```

## Automação "chegar a data" (23/12/2026)

`cmcrm-automation-date-sweep` roda de hora em hora (`AUTOMATION_DATE_SWEEP_INTERVAL_SECONDS`, padrão 3600) e só enfileira em `automation_runs`; a ação sai pelo `cmcrm-automation-sweep`. "Hoje" é o dia no fuso da organização. Uma regra ou organização que falhar registra `[automation-date-sweep] ...: <erro>` no log do worker, não interrompe as outras e é tentada de novo na hora seguinte. Recupera até 3 dias parados. Teto de 50 disparos por regra a cada varredura.

## Endereço do login único e senha de retenção (24/12/2026)

- O login pelo CMIaM fecha só na origem de `CMIAM_REDIRECT_URI` (o cookie `__Host-cmiam_tx` é do nome que o gravou). `GET /api/auth/cmiam/modo` devolve essa `origem`, e a tela aberta por outro nome vai para lá. Com janela de emergência aberta, fica onde está.
- `RETENTION_DATABASE_URL` vive no `worker.env` e é usada pela ocultação de titular. Depois de publicar, o `bootstrap-roles` com esse valor precisa terminar sem erro.

## Troca do SDK do Temporal 1.21.1 para 1.28.0 (24/12/2026)

Ensaiado contra o servidor `temporalio/auto-setup:1.28.1` descartável: agendamentos criados e disparados com o SDK antigo, dois temporizadores e uma atividade interrompidos, worker trocado. No SDK novo os 16 agendamentos concluem, as três execuções seguem e os históricos antigos passam no replay. O SDK 1.21.1 também lê os históricos gravados pelo novo (56 de 56), então a volta é pela imagem anterior. O ensaio usou atividades simuladas nas três execuções interrompidas e banco sem dado de integração.

O SDK 1.28.0 exige `protobufjs` 8 e `long` como dependências pares (o pnpm instala sozinho; estão no lockfile).

## Limite de chamadas de IA por execução

A tabela `ai_execution_calls` guarda `execution_id` (`workflowId/runId`) e `calls`. Execução parada no limite aparece em Execuções de IA como "Parada no limite". O teto é `LIMITE_DE_CHAMADAS_DE_IA` em `packages/ai-gateway/src/gateway.ts`.

## Senha das caixas pessoais (migração 0212, 30/12/2026)

- A atualização grava vazio em `password_encrypted` das linhas pessoais (`user_id` preenchido) de `integration_custom_email_connections`. Não tem volta: a descida da migração não devolve a senha.
- A linha da organização (`user_id` nulo), as mensagens, o histórico e a trilha não mudam. Rodar de novo não altera nada.
- Conferência na trilha: ação `privacy.mailbox_password_erased`, uma por organização, com `quantidade`.

## Radar (coleta no PNCP)

Saída HTTPS da API para `pncp.gov.br`, um pedido por segundo. `GET /radar/profile` mostra `dadosDe` (nulo enquanto alguma busca não alcançou o dia de hoje) e o código do último erro (`PNCP_HTTP_429`, `PNCP_FORA_DO_AR`, `PNCP_PAGE`, `PNCP_SCHEMA`). Nada precisa ser apagado para retomar. O portal é lento: cerca de 10 s por edital medidos em 30/12/2026.

## Leitor local de arquivos (L6, 30/12/2026)

`infra/temporal/src/documents/reader.py`, chamado pelo worker depois do antivírus, num processo sem rede (seccomp), com 768 MiB e teto de CPU; duas leituras por worker. O tipo vem do conteúdo.

| Limite | Valor |
|---|---|
| Arquivo | o limite de envio da organização (100 MiB no leitor) |
| PDF | 300 páginas lidas; acima disso, leitura parcial |
| Imagem | 32 megapixels |
| Planilha | 100 abas, 100 mil células (20 mil linhas com 4 colunas passam; 26 mil são recusadas) |
| ZIP (docx/xlsx) | 2.048 entradas, 64 MiB abertos, razão 250 |
| Texto | 2 milhões de caracteres |
| Tempo | 240 s por arquivo |

Dependências na imagem: python3 (Pillow, openpyxl, xlrd, defusedxml), poppler-utils, tesseract (por, eng, osd), antiword, libseccomp2. O build roda `reader.py --check`.

**Texto em imagem, medido em arquivos gerados (não em fotos de câmera real):** 100% das palavras em digitalização, foto inclinada até 40°, deitada, de cabeça para baixo e baixa resolução; 95% com desfoque leve; 90% em foto torta com sombra e ruído. Falha em: sombra pesada (77%), reflexo sobre o texto (74%), ruído forte (49%), desfoque forte (31%). Manuscrito não foi testado.

**Retomada:** o texto é gravado numa transação só; a API repede a cada 30 s o documento em `processando` cujo prazo venceu (`documents.dispatch_due_at`).

**Antes de publicar:** documentos que já estão em `processando` sem `dispatch_due_at` não entram nessa retomada.

**Limite conhecido:** o processo do leitor roda com o mesmo usuário do worker. Ele não tem rede nem variáveis de ambiente, mas não há isolamento de sistema de arquivos.

## Registro da reunião (migração `0260`, 30/12/2026)

Aditiva: colunas em `meetings`, `documents` e `tasks`, um índice único e a troca do gatilho de auditoria de `meetings` para omitir `notes_text`, `outcome` e `suggestions`. Não exige variável nova. O `down` remove as colunas e o conteúdo delas; a trilha fica.
### Portais estaduais

Saída HTTPS para `sistemas.tcepe.tc.br`, `api.dados.pb.gov.br`, `dados.tce.rs.gov.br`, `dados.ba.gov.br`, `www.compras.rj.gov.br`, `dados.es.gov.br` e `one.s3.es.gov.br`. O RS lê os dois anos, até cerca de 350 MB a 260 KB/s: a primeira carga pode passar de 20 minutos e o código `RS_CARREGANDO` é esperado. `<UF>_COLUNAS`, `_SCHEMA`, `_ZIP` ou `_TRUNCADO` = a fonte mudou: nada entra e o que já existe fica. Na BA, erro de certificado: conferir o intermediário no campo AIA; nunca desligar a verificação.

## Migração `0291` (P0F)

Aditiva: três colunas em `proposals`.

## Volta de versão com texto cifrado: proibida

Depois que uma versão com a cifra das mensagens (0200 em diante, incluindo o texto da mensagem de fornecedor) gravar dado, **não volte o código para uma versão anterior a ela**. O código antigo não decifra: o esquecimento não acha o nome dentro do texto cifrado e conclui como se não houvesse citação, e a exportação leva o texto cifrado. A migração 0200 recusa a volta quando há mensagem cifrada, mas voltar só a imagem não passa por ela, e a coluna do fornecedor não entra nessa conferência. A falha se corrige para a frente, com uma versão nova.

## DEV (cmcrm-dev-01) desde 31/12/2026: instalação nova

O DEV roda `00086425` (01/01/2027, banco em `0300`) numa instalação separada, em `/home/sakae/cmcrm-dev-v2` (projeto Compose `cmcrm-dev-v2`), com base, volumes, rede e chaves próprios e só dados inventados. Ligado ao CMSaaS DEV e ao CMPCP DEV; IA desligada na organização; sem CMIaM, sem caixa externa; a coleta do Radar está desligada. Publicar uma versão nova é montar as três imagens, trocar a etiqueta no `docker-compose.yml` e rodar `docker compose up -d api worker web`.

- Volta de `00086425` para `2633a56f`: só as três imagens. A coluna da `0300` aceita nulo e o código anterior não a usa; não rode `migrate.ts down`.
- O CMSaaS do DEV (`7e8032c3`) não assina comandos, mensagens nem notas. Aceito no DEV; a Subscrição avisa.
- Endereço: `https://cmcrm-dev-01.tail7af88b.ts.net`. Contas `@exemplo.invalid`; senhas em `/home/sakae/cmcrm-dev-v2/acesso/senhas.txt` (0600).
- **Voltar** para a versão e a base anteriores (`6b161cf9`, livro `0183`): `./voltar.sh`. **Avançar** de novo: `./avancar.sh`. Nada é apagado.
- Nunca aponte o código antigo para a base nova, nem rode `docker compose up` da instalação antiga com a nova no ar (mesmas portas 3200 e 4273).
- As variáveis `CMSAAS_BASE_URL` e `CMSAAS_INSTALLATION_API_KEY` ficam em `shared.env`. Elas habilitam a IA pelo CMSaaS: a trava é a IA desligada na organização.

## Envios ao CMPCP (LOTE18)

O worker entrega a fila `presales_update_sends` a cada 3 s, sem Temporal. Item aberto é o de `done_at` nulo; `stopped_at` preenchido é recusa definitiva e só sai por "Enviar de novo" (Administração, Integrações, aba CMPCP). `send_error` traz o motivo. Falha do próprio entregador aparece no log do worker. O concluído há mais de 90 dias sai sozinho da fila (migração `0304`); a trilha fica. Erro do arquivo ou do disco (`ENOENT`, `EACCES`, `EPERM`, `EISDIR`, `EIO`, `ESTALE`) é relido até 10 vezes (cerca de 36 min) antes de parar; `EMFILE`, `ENOMEM` e erro sem código repetem sem teto. Nos do arquivo: consertando o disco nesse prazo, sai sozinho; depois, use "Enviar de novo". Pasta de guarda inacessível ou vazia não para nada. A falha de uma organização (fila, verticais ou retenção) vai uma vez para o log, aparece para o administrador dela na aba CMPCP e não para as outras. O aviso sai quando nenhum worker tem testemunho válido dele (`vistas`, migração `0307`). Para voltar a imagem anterior à `0307`, rode antes o `migrate:down` dela: a função da fila passa a marcar item em posse, o que a imagem antiga não lê. A volta da migração `0303` se recusa enquanto houver envio aberto na fila. A imagem anterior roda sobre o banco novo, mas não entrega o que estiver nesta fila fora das atualizações.

**Aviso ao responsável** (`infra/temporal/src/presales/aviso-cmpcp-fora.ts`). Quando um item de um negócio chega a 3 tentativas sem resposta do CMPCP, ou com erro dele, o responsável recebe uma notificação (`source_table` `cmpcp_fora`, `source_id` = oportunidade); quando o que esperava é entregue, outra (`cmpcp_entregue`). A decisão sai da fila e das notificações, sob trava por organização. Negócio sem responsável não gera aviso; o total continua na aba CMPCP.

**Passagem de etapa repetida.** Quem conta linhas de `opportunity_stage_history` usa `passagemNaoRepetida` (pacote `db`): ignora a linha igual à anterior (mesma origem e destino) gravada há menos de 5 s. Nada é apagado.
