# Instalação por imagem (Bloqueador 1 da auditoria comercial, 18/09/2026)

Este roteiro é para quem **nunca viu este produto**, só tem as três imagens (`cmcrm-api`,
`cmcrm-worker`, `cmcrm-web`) e este arquivo. Não pressupõe o repositório clonado no host do
cliente — o repositório só existe onde as imagens foram construídas (ver `build.sh` e
`README-build.md`, Bloqueador 2).

Todo comando abaixo roda **no host da instalação**, dentro de `production/infra/dedicated/`
(a pasta onde `docker-compose.install.yml`, `check-release-env.sh` e as imagens carregadas
estão — o passo 2 explica como os três chegam lá, porque o host de instalação **não tem o
repositório**). Substitua todo valor entre `< >` — nada entre colchetes é um valor real.

## Índice

1. Requisitos do host
2. Como levar os arquivos de instalação e as imagens ao host
3. Como preencher a configuração
4. Como subir a stack
5. Como aplicar as migrations
6. Como criar a primeira organização
7. Como provisionar os agendadores
8. Como verificar que deu certo
9. Verificação final — de fora do host
10. TLS na instalação do cliente (recomendado)
11. Recuperação de acesso do administrador

---

## 1. Requisitos do host

- Linux com Docker Engine e o plugin Compose v2 (`docker compose version`, não o `docker-compose`
  antigo em Python).
- Referência medida na instalação de demonstração desta auditoria: 2 vCPU, 5 GB de RAM, 18 GB
  de disco (5 GB livres), Ubuntu 24.04, Docker 29.8.1, Compose v5.5.1 — suficiente para os seis
  serviços deste compose. Ambiente com volume real de dados pede mais disco para o Postgres,
  mas isso é dimensionamento por cliente, não requisito desta instalação mínima.
- Portas livres no host para a API e o web (padrão 3200 e 4273, configuráveis no passo 3).
- **Nenhuma dependência do repositório, Node, pnpm ou toolchain de build no host da
  instalação** — tudo isso já está dentro das três imagens.

## 2. Como levar os arquivos de instalação e as imagens ao host

**Achado desta instalação: o host de destino não tem o repositório, e o roteiro antigo
pressupunha que `docker-compose.install.yml` e `check-release-env.sh` já estavam nesta pasta —
sem dizer como chegam. Ambos são rastreados no repositório (`git ls-files` confirma), então
saem de onde `build.sh` rodou, pelo MESMO canal do tar de imagens (SCP, mídia, o canal que a
operação decidir):**

```bash
scp docker-compose.install.yml check-release-env.sh cmcrm-images-<TAG>.tar <usuário>@<host-do-cliente>:<pasta-de-instalação>/
```

Confirme que os três chegaram e que `check-release-env.sh` manteve o bit de execução (`scp`
preserva permissões; se não preservar, `chmod +x check-release-env.sh`):

```bash
ls -la docker-compose.install.yml check-release-env.sh cmcrm-images-<TAG>.tar
```

Com os arquivos no lugar, carregue as três imagens (`docker save` na máquina onde `build.sh`
rodou, já transferidas acima). Nesta pasta:

```bash
docker load -i cmcrm-images-<TAG>.tar
docker images --filter reference='cmcrm-*'
```

Espera-se ver as três linhas (`cmcrm-api`, `cmcrm-web`, `cmcrm-worker`) com a mesma `<TAG>`.
**Confira a revisão antes de prosseguir** — é o carimbo que liga a imagem ao commit real
(Bloqueador 2):

```bash
docker inspect --format '{{index .Config.Labels "org.opencontainers.image.revision"}}' cmcrm-api:<TAG>
```

O valor devolvido precisa ser o commit que a operação encomendou. Sem bater, pare e reporte —
não siga instalando uma imagem de origem incerta.

## 3. Como preencher a configuração

Três arquivos, nenhum deles versionado (não existem neste repositório por design — são
específicos de CADA instalação):

### 3.1 `.env` (variáveis do próprio compose)

```bash
install -m 600 /dev/null .env
```

Conteúdo (gere senha nova — **nunca reaproveite a senha de nenhum ambiente de
desenvolvimento**):

```
POSTGRES_APP_DB=cmcrm
POSTGRES_ADMIN_USER=cmcrm_admin
POSTGRES_ADMIN_PASSWORD=<GERAR SENHA NOVA E FORTE>
CMCRM_IMAGE_TAG=<TAG das imagens carregadas no passo 2>
# Opcionais — só se a porta padrão colidir com outro serviço do host:
# CMCRM_API_PORT=3200
# CMCRM_WEB_PORT=4273
# CMCRM_BIND_ADDRESS=0.0.0.0
```

### 3.2 `api.env`

```bash
install -m 600 /dev/null api.env
```

Chaves obrigatórias para esta instalação subir e para os passos 5-6 funcionarem (mantenha o
mesmo NOME de cada chave do `api.env` de desenvolvimento; o VALOR é sempre novo):

```
PORT=3000
# Toda origem pela qual algum navegador vai abrir o produto — as duas pontas (aqui e o passo
# 6.2) precisam mudar juntas, ou o CORS barra a chamada depois da tela já ter carregado.
WEB_ORIGIN=http://<host-ou-IP-do-cliente>:<CMCRM_WEB_PORT>
APP_DATABASE_URL=postgres://cmcrm_app:<SENHA NOVA>@postgres:5432/cmcrm
BOOTSTRAP_DATABASE_URL=postgres://cmcrm_bootstrap:<SENHA NOVA>@postgres:5432/cmcrm
MIGRATOR_DATABASE_URL=postgres://<POSTGRES_ADMIN_USER do .env>:<POSTGRES_ADMIN_PASSWORD do .env>@postgres:5432/cmcrm
# Achado desta instalação: o api.env de desenvolvimento nunca precisou desta chave porque o
# bootstrap de roles daquele ambiente já rodou uma vez, há muito tempo. scripts/bootstrap-
# roles.ts (passo 5) EXIGE as quatro URLs de uma vez — sem esta, ele recusa de cara.
RETENTION_DATABASE_URL=postgres://cmcrm_retention:<SENHA NOVA>@postgres:5432/cmcrm
FILESYSTEM_STORAGE_ROOT=/workspace/data/documents-storage
# OBRIGATÓRIA, mínimo de 32 caracteres — sem ela `session-token.service.ts` recusa iniciar
# (achado desta instalação: só apareceu no log de crash, nunca num erro de configuração). Gere
# com `openssl rand -base64 48` e cole o valor aqui, nunca no roteiro:
AUTH_JWT_SECRET=<GERAR COM: openssl rand -base64 48>
SIGNED_URL_HMAC_SECRET=<GERAR SEGREDO NOVO>
INTEGRATIONS_TOKEN_ENCRYPTION_KEY=<GERAR CHAVE NOVA>
# Achado desta instalação: sem estas duas, a API usa o default de código `127.0.0.1:7233`, que
# está errado dentro da rede do compose — o `/api/health/readiness` (passo 8) passa a reportar
# o Temporal indisponível mesmo com o container `temporal` de pé. Dentro da rede do compose o
# endereço correto é o nome do serviço, não loopback:
TEMPORAL_ADDRESS=temporal:7233
TEMPORAL_NAMESPACE=default
DOTENV_CONFIG_QUIET=true
```

As integrações (`OPENAI_API_KEY`, `GOOGLE_*`, `MS_*`, `META_*`, `CLAMAV_CONTAINER_NAME`)
seguem o mesmo `api.env` de desenvolvimento como referência de NOME de chave — preencha só as
que o contrato deste cliente ativa; nenhuma delas é exigida para os passos 4-8 abaixo.

### 3.3 `worker.env`

Mesmo tratamento: copie os NOMES de chave do `worker.env` de desenvolvimento
(`APP_DATABASE_URL`, `TEMPORAL_ADDRESS=temporal:7233`, `TEMPORAL_NAMESPACE=default`,
`FILESYSTEM_STORAGE_ROOT`, mais as integrações que o contrato ativa), com `APP_DATABASE_URL`
usando a MESMA senha nova de `cmcrm_app` preenchida em `api.env`.

**Achado desta instalação: inclua também `AUTH_JWT_SECRET`, com o MESMO valor gerado em
`api.env` (mesmo mecanismo de assinatura dos dois lados).** Sem ela `services-check.ts`
(agendador `ensure-heartbeat-schedule`, passo 7) não consegue medir autenticação e reporta
`unknown` para sempre no heartbeat que o CMSaaS enxerga — degradação silenciosa, nenhum erro
na tela.

```bash
install -m 600 /dev/null worker.env
```

### 3.4 Confira antes de subir

```bash
./check-release-env.sh .env api.env worker.env
```

Precisa devolver `OK: nenhuma chave de desenvolvimento presente`. Se acusar
`ORGANIZATIONS_BOOTSTRAP_ALLOW_MULTIPLE`, remova a linha — com ela presente, a segunda chamada
de bootstrap (passo 6) cria organização duplicada em vez de recusar.

## 4. Como subir a stack

```bash
docker compose -f docker-compose.install.yml up -d --wait
docker compose -f docker-compose.install.yml ps
```

Espera-se ver os seis serviços com `State` `running` (o `--wait` só devolve o prompt depois
que `postgres` reporta saudável e os demais subiram).

## 5. Como aplicar as migrations

Mesma sequência de `packages/db/package.json` (script `test:setup`): bootstrap de roles roda
**antes e depois** da migration — antes, para existir a role que a migration usa para
conectar; depois, para sincronizar a senha das roles estreitas que a própria migration acabou
de criar.

```bash
docker compose -f docker-compose.install.yml exec api sh -c "cd ../../packages/db && pnpm exec tsx scripts/bootstrap-roles.ts"
docker compose -f docker-compose.install.yml exec api sh -c "cd ../../packages/db && pnpm exec tsx scripts/migrate.ts up"
docker compose -f docker-compose.install.yml exec api sh -c "cd ../../packages/db && pnpm exec tsx scripts/bootstrap-roles.ts"
```

Espera-se, na segunda chamada, uma lista de migrations aplicadas terminando sem erro; nas duas
chamadas de `bootstrap-roles.ts`, uma linha por role confirmando criação ou senha sincronizada.

## 6. Como criar a primeira organização

`POST /organizations/bootstrap` é a única rota sem guard de sessão (não existe sessão antes do
primeiro tenant) e é single-shot — a segunda chamada dá 409. Rode uma vez:

```bash
curl -sS -X POST "http://localhost:<CMCRM_API_PORT>/api/organizations/bootstrap" \
  -H 'Content-Type: application/json' \
  -d '{
    "admin": { "nomeCompleto": "<nome do admin>", "email": "<email do admin>", "senha": "<SENHA NOVA, 8+ caracteres>" },
    "organization": { "nomeExibicao": "<nome fantasia>", "razaoSocial": "<razão social>", "cnpj": "<cnpj>", "pais": "BR", "fusoHorario": "America/Sao_Paulo", "moeda": "BRL" },
    "teams": [ { "nome": "<nome do primeiro time>" } ]
  }'
```

Espera-se `201`. Confirme o login — **o campo é `senha`, não `password`** (a API devolve 401
com `password`):

```bash
curl -sS -X POST "http://localhost:<CMCRM_API_PORT>/api/auth/login" \
  -H 'Content-Type: application/json' \
  -d '{ "email": "<email do admin>", "senha": "<a mesma senha de cima>" }'
```

Espera-se `200` com `accessToken`/`refreshToken` no corpo.

## 7. Como provisionar os agendadores

**Sem este passo o produto sobe e a tela carrega normalmente — e nenhuma das ausências abaixo
aparece em tela.** Sem o heartbeat não há licença (o CMSaaS nunca vê o produto vivo); sem a
retenção não há conformidade com a LGPD. Os 11 agendadores vivem em `infra/temporal/`, expostos
como scripts no `package.json` daquele pacote, e o worker já os carrega (mesma imagem,
`WORKDIR` naquela pasta) — rode um a um:

```bash
docker compose -f docker-compose.install.yml exec worker pnpm run ensure-schedule
docker compose -f docker-compose.install.yml exec worker pnpm run ensure-heartbeat-schedule
docker compose -f docker-compose.install.yml exec worker pnpm run ensure-retention-schedule
docker compose -f docker-compose.install.yml exec worker pnpm run ensure-hardware-sample-schedule
docker compose -f docker-compose.install.yml exec worker pnpm run ensure-hardware-rollup-schedule
docker compose -f docker-compose.install.yml exec worker pnpm run ensure-imap-poll-schedule
docker compose -f docker-compose.install.yml exec worker pnpm run ensure-calendar-poll-schedule
docker compose -f docker-compose.install.yml exec worker pnpm run ensure-health-snapshot-schedule
docker compose -f docker-compose.install.yml exec worker pnpm run ensure-account-health-schedule
docker compose -f docker-compose.install.yml exec worker pnpm run ensure-analysis-schedule-sweep
docker compose -f docker-compose.install.yml exec worker pnpm run ensure-digest-schedule
```

Cada um é idempotente (reexecutar não duplica o Schedule) e espera-se, em cada linha,
`Schedule '<id>' criado` ou `já existe — nada a fazer`.

**Confira com `temporal schedule list`** — o Temporal fica só em loopback (passo 8 explica o
porquê), então rode isto no próprio host, contra a rede do compose:

**Achado desta instalação: a tag `temporalio/admin-tools:1.28.1` não existe no Docker Hub.**
A tag real correspondente ao servidor `temporalio/auto-setup:1.28.1` deste compose é
`1.28.1-tctl-1.18.4-cli-1.4.1`:

```bash
docker run --rm --network cmcrm_dedicated temporalio/admin-tools:1.28.1-tctl-1.18.4-cli-1.4.1 \
  temporal schedule list --address temporal:7233
```

Espera-se **11 linhas**, uma por agendador acima.

## 8. Como verificar que deu certo

1. `docker compose -f docker-compose.install.yml ps` — os seis serviços `running`, `api` e
   `postgres` como `healthy` (os únicos com `HEALTHCHECK` observável pelo Compose).
2. **Liveness** — `curl -sS http://localhost:<CMCRM_API_PORT>/api/health` — `200` com corpo
   indicando o processo de pé. **Isto NÃO prova dependência nenhuma**: responde `ok` mesmo com
   o Postgres ou o Temporal fora do ar (achado desta instalação, é o Bloqueador 6 fechado nesta
   auditoria — a sonda que mente). Quem prova dependência de pé é o **readiness**:
   `curl -sS http://localhost:<CMCRM_API_PORT>/api/health/readiness` — `200` só se Postgres e
   Temporal responderem de verdade (`503` e o corpo dizendo qual dependência falhou, caso
   contrário).
3. Abra `http://<host-ou-IP-do-cliente>:<CMCRM_WEB_PORT>` num navegador de fora do host e
   entre com o e-mail/senha do passo 6. **Por que isto funciona sem reconstruir a imagem**: o
   bundle do `web` foi construído com `VITE_API_BASE_URL=http://localhost:3200/api`, mas
   `apps/web/src/api/base-url.ts` troca em tempo de execução só o hostname pelo da própria
   página (preserva protocolo, porta `3200` e o caminho `/api`) — por isso a mesma imagem serve
   qualquer host, desde que a porta da API esteja alcançável do navegador de quem abre o
   produto. Se a tela carregar e travar na primeira chamada, confira `WEB_ORIGIN` (passo 3.2)
   contra a origem real usada no navegador — é a causa mais comum de CORS depois da tela já ter
   carregado.
4. A lista de 11 agendadores do passo 7 confere.
5. `./check-release-env.sh .env api.env worker.env` continua devolvendo `OK` (nenhuma chave de
   desenvolvimento foi reintroduzida durante a instalação).

Se os cinco itens acima baterem, a instalação está pronta para o primeiro uso.

## 9. Verificação final — de fora do host

Os passos 1-8 rodam de dentro do host (via `docker compose exec` ou `curl` em `localhost`) e
não provam que o cliente final alcança o produto. **Foi assim que provamos hoje que o produto
responde de verdade**: de uma máquina FORA do host de instalação (a estação de quem vai usar,
ou qualquer outra na mesma rede), sem `localhost`:

```bash
curl -sS http://<host-ou-IP-do-cliente>:<CMCRM_API_PORT>/api/health/readiness
curl -sS -o /dev/null -w '%{http_code}\n' http://<host-ou-IP-do-cliente>:<CMCRM_WEB_PORT>
```

Espera-se `200` no readiness (com Postgres e Temporal reportados de pé) e `200` no web.

**Por que a porta da API precisa estar alcançável do navegador do cliente, não só do host**: o
bundle do `web` (passo 8, item 3) descobre o endereço da API em tempo de execução trocando só o
hostname da própria página pelo mesmo, preservando a porta `<CMCRM_API_PORT>` do build
(`apps/web/src/api/base-url.ts`) — se essa porta não estiver aberta para quem abre o navegador,
a tela carrega e trava na primeira chamada, mesmo com os passos 1-8 todos verdes.


## 10. TLS na instalação do cliente (recomendado)

Este roteiro sobe a stack em HTTP puro (passo 4), e foi assim que a instalação de demonstração
desta auditoria (`cmcrm-demo-01`, 192.168.3.190, 19/09/2026) rodou até o fim. **O produto
funciona sem TLS** — nenhum passo deste roteiro depende de HTTPS para completar. Mas TLS não é
cosmético aqui: este produto trata dado pessoal, e servir um cliente só por IP em HTTP puro
paga um preço medido nesta instalação, e outro que ainda não apareceu por sorte:

- **Medido**: o navegador registra, no console, o aviso
  `The Cross-Origin-Opener-Policy header has been ignored, because the URL's origin was
  untrustworthy. Please deliver the response using the HTTPS protocol.` O aviso está
  **correto** — a API define o cabeçalho COOP, e todo navegador recusa aplicá-lo fora de um
  contexto seguro. Ele some sozinho quando a origem passa a ser HTTPS; não há nada a corrigir
  no produto.
- **Estrutural, não medido nesta instalação porque não apareceu**: contexto não seguro
  desliga qualquer API do navegador que exija HTTPS (`isSecureContext`). Hoje o produto não
  depende de nenhuma delas para carregar — achado corrigido no commit `75d082c` —, mas isso
  descreve o estado atual do código, não uma garantia permanente: a próxima funcionalidade que
  precisar de uma dessas APIs vai falhar em silêncio até esta instalação ter TLS.

**Recomendação**: coloque TLS na frente desta instalação antes de entregar a um cliente que
trata dado pessoal. Este roteiro não prescreve COMO — proxy, certificado e renovação são
decisão de quem opera o host, e nada disso foi testado nesta auditoria. O que este roteiro
pode afirmar é o requisito de alcance: **as duas portas que o cliente final usa precisam estar
atrás de TLS acessível pelo navegador dele** — a do `web` e a da `api` (não só uma) —, porque o
front descobre o endereço da API trocando apenas o hostname pelo da própria página, preservando
protocolo, porta e caminho (passo 8, item 3). Colocar TLS só num dos dois lados deixa o outro
fora do contexto seguro, e o aviso de COOP acima continua aparecendo.

## 11. Recuperação de acesso do administrador

A recuperação de senha deste produto é **administrativa**: quem perde a senha fala com quem
administra a organização (rota que `UsersTeamsService.redefinirSenha` atende) — não existe
"esqueci minha senha" por e-mail, porque o produto não tem remetente de sistema.

**Se quem perde a senha é o próprio administrador master, não sobra ninguém dentro do produto
para redefini-la.** Medido nesta instalação: uma sessão com troca de senha pendente é barrada
nas próprias rotas de administração, então um administrador master nessa condição não consegue
se socorrer sozinho pela tela. Num cliente com um único administrador, isso tranca a instalação
inteira.

Para exatamente este caso existe `apps/api/scripts/f4-senha-do-master.ts`, dentro da própria
imagem `cmcrm-api` (mesmo container do passo 5). Ele define a senha de um usuário **já
existente**, identificado por e-mail — não cria administrador novo —, valida a senha contra a
política real da organização dele e derruba as sessões abertas ao final. Roda a partir do host
de instalação, sem precisar de outra sessão já autenticada:

```bash
docker compose -f docker-compose.install.yml exec api pnpm exec tsx scripts/f4-senha-do-master.ts --email=<email do admin master>
```

Sem `--senha=`, o script sorteia uma senha que cumpre a política, imprime-a **uma única vez**
(não é recuperável depois disso) e força a troca no próximo acesso. Passando
`--senha='<valor>'` a senha escolhida é definida sem ser ecoada; junte `--sem-forcar-troca`
para não exigir troca no próximo acesso de quem digitou a própria senha.

**Recomendação: logo depois do bootstrap (passo 6), crie um segundo administrador para a
organização.** Com dois administradores, a perda de senha de qualquer um dos dois se resolve
pelo caminho normal do produto — o outro redefine pela tela —, sem depender de acesso ao
servidor nem do script acima. O script continua existindo para o caso dos dois se perderem
juntos, mas deixa de ser o ÚNICO caminho de volta.
