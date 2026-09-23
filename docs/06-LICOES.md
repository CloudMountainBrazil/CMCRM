# 06 — Lições

Fonte: `docs/CMCRM_21_FEEDBACK_DONO.md` e `docs/engineering-control/00-matriz-de-achados.md`, ambos deste repositório. Datas conforme registradas nos documentos originais.

## Vulnerabilidades corrigidas (Fase 3 da auditoria de qualidade, ~11/08/2026)

Fonte: `docs/engineering-control/00-matriz-de-achados.md`.

### IDOR crítico em eventos de calendário — CMCRM-P3-001

- **O que quebrou**: qualquer usuário autenticado podia ler, editar ou apagar um evento de calendário de **outra** organização, informando o ID diretamente.
- **Sintoma visível**: nenhum, a não ser por auditoria deliberada — não há erro de aplicação, o endpoint respondia 200 normalmente para um recurso alheio.
- **Causa raiz**: a rota de `calendar-events` resolvia o registro por ID sem checar `organization_id` contra o tenant da requisição antes de operar.
- **Severidade**: Crítica. **Status**: corrigido, commit `64f2fb1`.
- **Teste que hoje pega**: `apps/api/test/integration/calendar-events-idor.spec.ts` (nome do arquivo confirmado no inventário de código, `01-ARQUITETURA.md` §8) — não lido linha a linha nesta varredura, mas presente e nomeado pelo próprio achado.

### Endpoint público de enriquecimento por CNPJ consumindo OpenAI sem limite — CMCRM-P3-002

- **O que quebrou**: `POST /cnpj-enrichment/extract` era acessível sem autenticação, consumindo a chave `OPENAI_API_KEY` sem limite de uso por chamador.
- **Sintoma visível**: custo de IA crescendo sem correlação com uso legítimo — não haveria erro funcional, só custo.
- **Causa raiz**: rota criada sem guard de autenticação.
- **Severidade**: Alta. **Status**: corrigido, mas com **duas regressões na mesma fase** — precisou de três commits (`c3f0969`, `5fdf553`, `339208a`) até fechar de fato. Isso por si é uma lição: a primeira correção não bastou.
- **Teste que hoje pega**: não identificado por nome nesta varredura — `[não verificado]`.

### Path traversal em upload de documento — CMCRM-P3-003

- **O que quebrou**: upload de documento permitia sobrescrever o arquivo de **outro** registro, manipulando o caminho do nome de arquivo.
- **Sintoma visível**: nenhum erro — o arquivo de outro registro simplesmente mudava de conteúdo.
- **Causa raiz**: caminho de destino do upload não sanitizado contra o ID esperado.
- **Severidade**: Alta. **Status**: corrigido, commit `5852d0c`.
- **Teste que hoje pega**: `apps/api/test/integration/documents-path-traversal.spec.ts` (nome confirmado no inventário de código).

## Gap estrutural: isolamento de tenant nunca testado — CMCRM-P2-002

- **O que quebrou (potencial, não um incidente já ocorrido)**: até a Fase 2 da auditoria de qualidade, o isolamento de tenant via RLS **nunca havia sido coberto por teste automatizado**, apesar de já existirem 23 specs e2e no repositório.
- **Como se detecta**: ausência confirmada por leitura da matriz de achados, não por reprodução.
- **Severidade**: Alta. **Status**: mitigado — novo spec de integração, `apps/api/test/integration/tenant-isolation.spec.ts` (nome confirmado no inventário de código), commit `b7a2cf5`.
- **O que nunca mais se faz**: escrever uma política de RLS sem um teste de integração real (não mock) que tente ler/escrever um registro de outra organização e espere falha.

## Feedback do dono (coleta 21/08/2026)

Fonte: `docs/CMCRM_21_FEEDBACK_DONO.md`. Estes quatro itens são de interface, não de segurança — nenhum tinha teste automatizado no momento do registro; **não verificado** se ganharam teste depois (não foi possível confirmar nesta varredura).

| item | sintoma | causa raiz apontada |
|---|---|---|
| F01 — gráfico de pipeline (Meu Dia) | corta informação, mostra só metade | `overflow-x-auto` cortando rótulo fora da caixa SVG |
| F02 — gráfico de previsão de fechamento | desproporcional em tela pequena | `aspect-[2/1]` sem teto de altura, piora com 1 barra só |
| F03 — botão "Enriquecer empresa" | invisível na lista, cinza na ficha | só habilita com CNPJ preenchido; tenants de teste do dono não tinham CNPJ |
| F04 — filtros do calendário | espaço vazio excessivo | layout original não compacta |

## O que ainda não tem teste, mesmo depois da auditoria

Fonte: `docs/engineering-control/00-matriz-de-achados.md`, achados classificados como **Aberto** (não corrigidos, não testados) na data da matriz:

- **CMCRM-P1-013** — 52 ternários aninhados em 24 arquivos (qualidade, não corrigido).
- **CMCRM-P1-014** — 23 funções com complexidade cognitiva acima de 15, pior caso 88 em `EmailQueueView.tsx` (qualidade, não corrigido).
- **CMCRM-P1-015** — 31 ocorrências de `react-hooks/set-state-in-effect` em 26 arquivos (qualidade, não corrigido).
- **CMCRM-P2-001** — `ApprovalsService.list()` com N+1 real, 150-400× mais lento sob carga (performance, não corrigido nesta matriz — `[não verificado]` se foi corrigido depois desta varredura).

Estes quatro são débito técnico conhecido e documentado — a ausência de correção **é** a informação, não uma omissão deste documento.

## Front montava a chamada de API em `http://` numa página `https://` — CMCRM-DEMO-23-09

- **O que quebrou**: a instalação real, aberta em `https://<host>/`, travava na primeira tela com "Algo deu errado nesta tela — não foi possível falar com o servidor". Achado hoje, 23/09/2026, na demo, com Playwright contra a instalação: zero requisições saíam (0 `requestfailed`, 0 resposta ≥400) — o navegador bloqueava ANTES do envio.
- **Sintoma visível**: console do navegador acusando violação de CSP: `connect-src 'self' http://localhost` não cobre `http://<host>/api/...`, esquema diferente do `'self'` da página `https`.
- **Causa raiz**: `VITE_API_BASE_URL` (assado no build, `VITE_*` não muda sem reconstruir) vinha `http://localhost/api` — URL ABSOLUTA. `apps/web/src/api/base-url.ts` trocava só o hostname pela rota atual, preservando o `http://` do valor configurado; `vite.config.ts` (`buildSecurityHeaders`) montava o CSP a partir do mesmo valor absoluto, embutindo `http://localhost` — resquício de desenvolvimento — no `connect-src` de toda instalação de cliente. `upgrade-insecure-requests` no CSP não resolve: o Chrome avalia `connect-src` contra a URL original em `http://`, antes de promover o esquema.
- **Severidade**: Crítica — produto inutilizável por HTTPS, o rumo natural de qualquer instalação real. **Status**: corrigido nesta entrega. `infra/dedicated/build.sh` passou a embutir `VITE_API_BASE_URL=/api` (caminho RELATIVO) por padrão; `base-url.ts` passa esse valor direto, sem tocar `window.location` — o navegador resolve contra a própria página, herdando esquema, host e porta sozinho, em HTTP ou HTTPS, sem configuração por cliente. Efeito colateral correto: como não há mais origem absoluta configurada, o CSP deixa de carregar `http://localhost` — `connect-src 'self'` passa a bastar (a API já está atrás do mesmo `proxy`, mesma origem).
- **Teste que hoje pega**: `apps/web/src/api/base-url.test.ts` — prova que caminho relativo, resolvido contra uma página `https://` e contra uma `http://`, herda o esquema de cada uma (o exato mecanismo do conserto), e que a configuração absoluta de desenvolvimento (API em porta própria) continua só trocando o hostname.
- **Mesmo padrão do PreSales (23/09/2026, achado do mesmo dia)**: o ambiente de desenvolvimento esconde a condição que o cliente vive — lá, um campo `null` indo para schema que só aceita string; aqui, `localhost` em HTTP mascarando um esquema fixo que quebra em HTTPS. Nenhum dos dois aparece rodando local.

## `proxy` da instalação por imagem recusava upload com 413, sem declarar teto de corpo — CMCRM-DEMO-23-09-B

- **O que quebrou**: instalação real recusou upload de um PDF de 4,1MB na tela de Documentos da Oportunidade, com `HTTP 413`, antes de a requisição chegar na API. A tela anuncia "até 25 MB por arquivo".
- **Sintoma visível**: `413` imediato, sem log de aplicação — porque a API nunca chegou a ver a requisição.
- **Causa raiz**: o `command` do serviço `proxy` em `infra/dedicated/docker-compose.install.yml` gera `/etc/nginx/conf.d/default.conf` só com `proxy_pass`/`proxy_set_header`, sem `client_max_body_size` — o padrão do nginx é 1MB. Vale para HTTP por IP e para HTTPS, porque não depende de proxy externo: é o próprio `proxy` do produto que corta. Em desenvolvimento a API é acessada direto, sem este `proxy` no caminho, então o defeito nunca apareceu ali.
- **Achado durante a varredura, mais estreito que o 413**: mesmo depois de declarar o teto, um valor ingênuo de 25MB (o número que a tela mostra) continuaria contradizendo a própria API — `readUploads()` (`apps/api/src/modules/shared/multipart-upload.ts`) aceita até 25MB **por arquivo**, mas até `MAX_AGGREGATE_BYTES` = 60MB **por requisição em lote** (a mesma tela de Documentos manda vários arquivos anexados de uma vez numa única requisição multipart). Um `client_max_body_size` de 25MB teria corrigido o sintoma medido (um PDF só) e deixado o mesmo `413` esperando o próximo lote de vários arquivos.
- **Segundo achado da mesma varredura, dentro da API**: `DocumentsService.upload()` (`apps/api/src/modules/documents/documents.service.ts`) guardava um teto PRÓPRIO, `MAX_UPLOAD_BYTES = 10 * 1024 * 1024`, mais estreito e nunca atualizado quando o teto de negócio (`platform_settings.upload_max_bytes_ceiling`) subiu para 25MB — rejeitava em silêncio qualquer arquivo entre 10 e 25MB mesmo já validado por `readUploads()`. Removido: o limite de negócio já é aplicado uma vez, no lugar certo.
- **Severidade**: Alta — bloqueia upload de arquivo em QUALQUER instalação por imagem, não um caso de borda. **Status**: corrigido nesta entrega. `client_max_body_size` (e `proxy_read_timeout`/`proxy_send_timeout`/`client_body_timeout`, ausentes também) declarados em `location /api/`, valor derivado de `CMCRM_PROXY_MAX_BODY_MB` (padrão 64, `.env` da instalação — ver `infra/dedicated/INSTALACAO.md` §3.1) para cobrir os 60MB de `MAX_AGGREGATE_BYTES` com folga, e não um segundo literal solto. Teto duplicado e desatualizado de `DocumentsService.upload()` removido.
- **Teste que hoje pega**: `infra/dedicated/INSTALACAO.md` §8, item 6 novo — passo do roteiro de instalação que sobe um corpo de 25MB contra `/api/documents` através do `proxy` e espera qualquer resposta que não seja `413` (não precisa de sessão autenticada; o objetivo é provar que o `proxy` deixa o corpo passar). Nada em `apps/api/test` cobre isto porque os testes de integração da API não passam pelo `proxy` — só a instalação real tem o `proxy` no caminho, mesmo padrão dos outros dois achados desta entrada.
- **Terceiro caso do mesmo tipo no mesmo dia**: `WEB_ORIGIN` preso ao IP da LAN, `VITE_API_BASE_URL` com esquema fixo (achado acima) e agora o teto de corpo do `proxy` — todos com a MESMA forma: a tela afirma uma coisa e a infraestrutura do próprio produto afirma outra, e nenhum aparece em desenvolvimento porque o ambiente de desenvolvimento pula exatamente a peça que quebra (aqui, o `proxy`). Ver `08-PENDENCIAS.md` para a sugestão, ainda não implementada, de uma verificação de instalação que compare sistematicamente o que a UI promete com o que a infraestrutura aceita.

## `api` e `worker` sem armazenamento compartilhado — nenhum documento processava, todo documento se perdia — CMCRM-DEMO-23-09-C

- **O que quebrou**: upload de PDF pela tela de Documentos da Oportunidade. O arquivo sobe (`201`), o workflow `document-processing-*` inicia no Temporal, e a activity `scanDocumentActivity` (`infra/temporal/src/activities.ts:891`) falha as 3 tentativas com `ENOENT: no such file or directory, open '/workspace/data/documents-storage/<org>/documents/<doc>/<arquivo>'`. Achado hoje, 23/09/2026, numa instalação real feita a partir do roteiro oficial — a instalação, de 19/09/2026, **nunca havia processado um documento sequer**, porque ninguém tinha subido arquivo até hoje.
- **Causa raiz**: `docker inspect` de `cmcrm-dedicated-api` e `cmcrm-dedicated-worker` mostrava **zero mounts** nos dois. `docker-compose.install.yml` não declarava volume para `/workspace/data` em nenhum dos dois serviços — cada container gravava/lia na própria camada de escrita, isolada da do outro. `api` grava o documento no caminho de `FILESYSTEM_STORAGE_ROOT` (`api.env`/`worker.env`: `/workspace/data/documents-storage`) do lado dela; `worker` procura o MESMO caminho do lado dele, vazio. O `Dockerfile.api` já antecipava a correção (`RUN mkdir -p /workspace/data && chown -R node:node ... /workspace/data`, comentário do próprio arquivo: "idempotente sobre o mount, esteja ele montado ou não") — só faltava o compose declarar o volume.
- **Segunda consequência, pior que a primeira**: sem volume, todo documento enviado vive só na camada efêmera do container. Recriar o container — `docker compose up -d --force-recreate`, atualização, promoção de artefato — apaga os documentos dos clientes, sem aviso e sem recuperação.
- **Mesmo gap em `docker-compose.yml`** (o compose canônico de desenvolvimento desta mesma pasta): idêntica ausência de volume em `api`/`worker`. Não corrigido só na instalação por imagem — corrigido nos dois, porque o próprio `docker-compose.install.yml` documenta a intenção de "não divergir do ambiente já provado" e deixar só um corrigido teria feito exatamente isso divergir.
- **Severidade**: Crítica — bloqueia a funcionalidade de documentos por completo em qualquer instalação por este compose, e arrisca perda de dado do cliente em qualquer recriação de container. **Status**: corrigido nesta entrega. Volume nomeado `cmcrm_dedicated_data`, montado em `/workspace/data` em `api` e `worker`, MESMO caminho, nos dois compose (`docker-compose.install.yml` e `docker-compose.yml`).
- **Varredura por outros caminhos sem volume**: os únicos dois caminhos de dado-em-disco além do Postgres (que já tinha volume) são `FILESYSTEM_STORAGE_ROOT` (agora coberto) e `LOG_FILE_PATH` (opcional, ausente de `api.env`/`worker.env` desta instalação — se algum dia for ativado, precisa do mesmo tratamento). `NODE_EXTRA_CA_CERTS` (`worker.env`) aponta para um certificado assado na IMAGEM em tempo de build, não escrito em runtime — não é o mesmo tipo de risco.
- **Teste que hoje pega**: `infra/dedicated/INSTALACAO.md` §8, item 7 novo — sobe um PDF real autenticado e faz polling de `GET /documents/:id` até o `status` sair de `processando`, esperando `processado`. Os seis itens anteriores do roteiro (incluindo o item 6, upload de corpo grande) passavam com este defeito ativo, porque nenhum deles espera o workflow terminar — só o `201`/`401` do upload. **Este é o achado de processo mais importante do dia**: nenhuma verificação existente exercitava o caminho documento→worker até o fim.
- **Quarto caso do mesmo tipo no mesmo dia**: `WEB_ORIGIN` preso ao IP da LAN, `VITE_API_BASE_URL` com esquema fixo, o `proxy` sem `client_max_body_size` coerente, e agora o volume ausente — os quatro têm a MESMA forma, o ambiente de desenvolvimento esconde a condição que o cliente vive (lá, código roda fora de container ou tudo no mesmo processo, ou em `localhost`; aqui, `api` e `worker` de desenvolvimento tinham o MESMO gap de volume, só nunca apareceu porque documento nunca foi testado de ponta a ponta em nenhum dos dois ambientes). A diferença deste caso para os outros três: não é só tela-vs-infraestrutura, é **serviço-vs-serviço** — dois containers da própria aplicação que se supõem compartilhar um dado e não compartilhavam nada. Ver `08-PENDENCIAS.md`.

## Scan de documento sem container e sem acesso ao Docker — segundo defeito da mesma cadeia — CMCRM-DEMO-23-09-D

- **O que quebrou**: com o volume do caso anterior já corrigido, o mesmo PDF de teste avançou e parou num defeito novo — `scanDocumentActivity` (`infra/temporal/src/activities.ts:891`) falhava com `Error: spawn docker ENOENT`. Achado na mesma instalação de 19/09/2026, no mesmo dia, ao reexercitar o item 7 do roteiro depois do primeiro conserto — confirma que os dois defeitos são da MESMA cadeia (documento→worker→varredura), um escondendo o outro.
- **Causa raiz, três partes**: (1) o mecanismo de scan (`clamav-docker-scan.ts`, removido nesta entrega) era `docker cp` + `docker exec clamdscan` contra um container chamado `cmcrm-prod-clamav` — que `docker-compose.install.yml` nunca declarava, nem o canônico de desenvolvimento (`docker-compose.yml`) desta mesma pasta; (2) o container `worker` não tinha o CLI do Docker instalado nem o socket `/var/run/docker.sock` montado — não teria como falar com o container mesmo que ele existisse; (3) `CLAMAV_CONTAINER_NAME` só escolhia QUAL container varria, nunca SE varria — sem chave para desligar ou simular a varredura, e ela é gate obrigatório de todo documento, não uma integração opcional (o roteiro de instalação, §3.2, listava a chave junto de `OPENAI_API_KEY`/`GOOGLE_*`/`MS_*`/`META_*`, "preencha só as que o contrato ativa" — categoria errada).
- **Decisão de desenho, não só conserto**: dar ao `worker` o socket do Docker do host resolveria o sintoma, mas é privilégio alto — quem controla aquele socket controla o host inteiro, para varrer um PDF. Trocado o mecanismo: `clamd` (imagem oficial `clamav/clamav:1.4.5`) já escuta TCP na porta 3310 por padrão — o `worker` fala com ele pela rede do compose (protocolo INSTREAM, `infra/temporal/src/scan/clamav-network-scan.ts`, novo), sem Docker nenhum de permeio. `CLAMAV_CONTAINER_NAME` (worker/imap-sync) virou `CLAMAV_HOST`/`CLAMAV_PORT`, com default (`clamav`/`3310`) que já bate com o nome do serviço novo — nenhuma instalação precisa preencher nada.
- **Efeito colateral do serviço novo**: a PRIMEIRA subida do `clamav` baixa a base de vírus inteira (`freshclam`) antes de aceitar conexão — minutos, não segundos. `docker-compose.install.yml` cobre isso com `start_period: 10m` no healthcheck e um volume (`cmcrm_dedicated_clamav_db`) que persiste a base entre reinícios, e `INSTALACAO.md` §4 agora avisa disso ANTES de alguém achar que a instalação travou.
- **Severidade**: Crítica — mesma classe do achado anterior, bloqueia a funcionalidade de documentos por completo em qualquer instalação por este compose. **Status**: corrigido nesta entrega. Serviço `clamav` declarado, mecanismo de scan trocado para TCP, `INSTALACAO.md` §3.2/§4/§8 atualizados.
- **Teste que hoje pega**: o mesmo item 7 do roteiro (`INSTALACAO.md` §8, criado no achado anterior) — a verificação de ponta a ponta que provou o primeiro defeito da cadeia também provou este. Nenhum teste automatizado (`apps/api/test`, `infra/temporal`) cobre scan de vírus real nos dois casos — é o mesmo achado de processo do caso anterior, reforçado: só a verificação de instalação de ponta a ponta exercita este caminho.
- **Quinto caso do mesmo tipo no mesmo dia**: `WEB_ORIGIN`, `VITE_API_BASE_URL`, `client_max_body_size`, o volume ausente e agora o scan sem container — todos com a MESMA forma, o ambiente de desenvolvimento esconde a condição que o cliente vive (aqui, nem o `docker-compose.yml` canônico de desenvolvimento jamais declarou um `clamav` — a varredura real nunca rodou em desenvolvimento também, só nunca ninguém tinha ido atrás). Ver `08-PENDENCIAS.md`.

