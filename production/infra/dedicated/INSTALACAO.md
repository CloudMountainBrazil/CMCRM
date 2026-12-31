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
- Porta livre no host para o ponto de entrada único (padrão 80, configurável no passo 3) — API e web deixaram de publicar porta própria (achado 19/09/2026, CSP em tempo de build: ver seção "Por que isto funciona" no passo 8).
- **Relógio sincronizado por NTP** (`timedatectl show -p NTPSynchronized` deve dizer `yes`).
  Requisito, não recomendação, desde a integração com o CMIaM: a prova do login único tolera
  60 s de desvio entre o CMIaM e o CMCRM (30 s na API de máquina). Fora disso as duas pontas se
  recusam e ninguém entra pelo login único. O compose não garante relógio; é o host que garante.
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
# CMCRM_PORT=80
# CMCRM_BIND_ADDRESS=0.0.0.0
# Opcional — teto de corpo (em MB) que o `proxy` aceita por requisição. Só mexa aqui se
# `MAX_AGGREGATE_BYTES` mudar em apps/api/src/modules/shared/multipart-upload.ts (achado
# 23/09/2026: o default cobre os 60MB atuais desse teto com folga; ver comentário no `command`
# do serviço `proxy` em docker-compose.install.yml):
# CMCRM_PROXY_MAX_BODY_MB=64
# Hosts pelos quais o navegador abre o produto (FQDN do Caddy/proxy na frente, IP, nome do
# Tailscale), separados por vírgula, sem esquema nem porta. OBRIGATÓRIO em instalação atrás de
# proxy com nome: o `web` (nginx) confere o cabeçalho Host e responde 403 "Blocked
# request" na home para qualquer nome que não esteja aqui (achado 24/11/2026, demo nova).
# Vazio mantém só `localhost`. Lido em runtime — mudou, recrie só o `web`.
VITE_HOSTS_ALTERNATIVOS=<fqdn-da-instalacao>[,<outro-host>]
```

### 3.2 `api.env`

```bash
install -m 600 /dev/null api.env
```

Chaves obrigatórias para esta instalação subir e para os passos 5-6 funcionarem (mantenha o
mesmo NOME de cada chave do `api.env` de desenvolvimento; o VALOR é sempre novo):

```
PORT=3000
# Toda origem pela qual algum navegador vai abrir o produto — o único ponto de entrada
# agora é o `proxy` (achado 19/09/2026), então esta é a MESMA origem usada para a API.
WEB_ORIGIN=http://<host-ou-IP-do-cliente>:<CMCRM_PORT>
APP_DATABASE_URL=postgres://cmcrm_app:<SENHA NOVA>@postgres:5432/cmcrm
BOOTSTRAP_DATABASE_URL=postgres://cmcrm_bootstrap:<SENHA NOVA>@postgres:5432/cmcrm
MIGRATOR_DATABASE_URL=postgres://<POSTGRES_ADMIN_USER do .env>:<POSTGRES_ADMIN_PASSWORD do .env>@postgres:5432/cmcrm
# Achado desta instalação: o api.env de desenvolvimento nunca precisou desta chave porque o
# bootstrap de roles daquele ambiente já rodou uma vez, há muito tempo. scripts/bootstrap-
# roles.ts (passo 5) EXIGE as quatro URLs de uma vez — sem esta, ele recusa de cara.
# AUD13: esta credencial só roda no WORKER (purga do titular e varredura de retenção). Escreva-a
# aqui apenas para o passo 5 e APAGUE do api.env depois dele; ela precisa estar no worker.env (3.3).
RETENTION_DATABASE_URL=postgres://cmcrm_retention:<SENHA NOVA>@postgres:5432/cmcrm
FILESYSTEM_STORAGE_ROOT=/workspace/data/documents-storage
# OBRIGATÓRIA, mínimo de 32 caracteres — sem ela `session-token.service.ts` recusa iniciar
# (achado desta instalação: só apareceu no log de crash, nunca num erro de configuração). Gere
# com `openssl rand -base64 48` e cole o valor aqui, nunca no roteiro:
AUTH_JWT_SECRET=<GERAR COM: openssl rand -base64 48>
INTEGRATIONS_TOKEN_ENCRYPTION_KEY=<GERAR CHAVE NOVA>
# Cifra das conversas: chave própria. echo "v1:$(openssl rand -base64 32)"
MESSAGE_ENCRYPTION_KEYS=v1:<GERAR OUTRA CHAVE NOVA>
# Achado desta instalação: sem estas duas, a API usa o default de código `127.0.0.1:7233`, que
# está errado dentro da rede do compose — o `/api/health/readiness` (passo 8) passa a reportar
# o Temporal indisponível mesmo com o container `temporal` de pé. Dentro da rede do compose o
# endereço correto é o nome do serviço, não loopback:
TEMPORAL_ADDRESS=temporal:7233
TEMPORAL_NAMESPACE=default
DOTENV_CONFIG_QUIET=true
```

As integrações (`GOOGLE_*`, `MS_*`, `META_*`) seguem o mesmo `api.env` de
desenvolvimento como referência de NOME de chave — preencha só as que o contrato deste cliente
ativa; nenhuma delas é exigida para os passos 4-8 abaixo. A IA não tem chave própria: passa só pelo
proxy do CMSaaS, e sem CMSaaS a instalação fica sem IA.

**`CLAMAV_HOST`/`CLAMAV_PORT` NÃO entram nessa lista — não são integração opcional.** Achado
23/09/2026: a instalação de 19/09 tratava a varredura de vírus como se fosse uma (a chave
antiga, `CLAMAV_CONTAINER_NAME`, escolhia só QUAL container, nunca SE varria), mas
`scanDocumentActivity` é gate obrigatório de TODO documento enviado — sem ele de pé nenhum
documento sai de "processando". O serviço `clamav` deste compose (novo, ver
`docker-compose.install.yml`) já sobe com o nome e a porta que o código espera por padrão
(`clamav`, `3310`); deixe as duas chaves em branco no `worker.env`, elas só existem para o caso
raro de renomear aquele serviço.

### 3.3 `worker.env`

> **AUD13:** o `worker.env` leva `RETENTION_DATABASE_URL` (mesma senha do passo 5). Sem ela a purga do titular falha com "RETENTION_DATABASE_URL ausente". A API não usa essa credencial: não a deixe no `api.env` do runtime.

Mesmo tratamento: copie os NOMES de chave do `worker.env` de desenvolvimento
(`APP_DATABASE_URL`, `TEMPORAL_ADDRESS=temporal:7233`, `TEMPORAL_NAMESPACE=default`,
`FILESYSTEM_STORAGE_ROOT`, mais as integrações que o contrato ativa), com `APP_DATABASE_URL`
usando a MESMA senha nova de `cmcrm_app` preenchida em `api.env`.

**Inclua também `MESSAGE_ENCRYPTION_KEYS`, com o MESMO valor do `api.env`.** É o worker que
entrega a mensagem ao CMPCP e precisa decifrá-la; sem a chave nenhuma mensagem sai.

> **Loki é opcional.** Esta stack não traz Loki. Sem `CMCRM_LOKI_URL` no `worker.env`, o heartbeat
> pula a coleta de logs e registra "coleta de logs não configurada" (estado, não erro). Se o
> cliente tiver um Loki próprio, defina `CMCRM_LOKI_URL=http://<host>:3100`; se ele falhar, o erro
> diz host e causa (`ENOTFOUND`, `ECONNREFUSED`, `timeout`).

**Achado desta instalação: inclua também `AUTH_JWT_SECRET`, com o MESMO valor gerado em
`api.env` (mesmo mecanismo de assinatura dos dois lados).** Sem ela `services-check.ts`
(agendador `ensure-heartbeat-schedule`, passo 7) não consegue medir autenticação e reporta
`unknown` para sempre no heartbeat que o CMSaaS enxerga — degradação silenciosa, nenhum erro
na tela.

```bash
install -m 600 /dev/null worker.env
```

### 3.4 Segredo do canal interno e conferência antes de subir

O processamento em segundo plano (`worker`) avisa a API quando algo muda (tela que se atualiza
sozinha, ação automática da IA). Os dois lados precisam do mesmo `CMCRM_WORKER_API_SECRET`; o script
gera e grava nos dois arquivos sem imprimir o valor, e repetir não troca nada. O endereço
(`CMCRM_INTERNAL_API_URL=http://api:3000`) já vem no compose.

```bash
sudo ./gerar-segredo-interno.sh
```

Instalação que já está no ar: rode o mesmo comando e depois `docker compose up -d api worker`.
Se faltar, o administrador vê o aviso em Administração › Saúde do Sistema e em Autonomia da IA.

```bash
./check-release-env.sh .env api.env worker.env
```

Precisa devolver `OK: nenhuma chave de desenvolvimento presente`. Se acusar
`ORGANIZATIONS_BOOTSTRAP_ALLOW_MULTIPLE`, remova a linha — com ela presente, a segunda chamada
de bootstrap (passo 6) cria organização duplicada em vez de recusar. Desde 03/12/2026 a própria API
recusa subir com essa chave `true` e `NODE_ENV=production` (erro na partida, mensagem nomeia a chave).

### 3.5 IP do cliente, segredos de emergência e integração com o CMIaM

**Segredos de emergência (toda instalação, antes do primeiro `up`).**

```bash
sudo ./gerar-segredos-cmiam.sh   # cria cmiam/contingency-pepper e contingency-limit-key e aponta o api.env
```

O script não troca arquivo que já existe e não imprime valor. Guarde a pasta `cmiam/` fora do backup
do banco. Sem os dois arquivos, `cmiam-integration mode managed` recusa a virada.

**IP do cliente atrás do `proxy` (recomendado em toda instalação).** Sem configuração, o `request.ip`
da API é o do contêiner do nginx: o limite global por IP (600 pedidos/60 s) e o de login (20 por
minuto por IP) viram um balde único para todos os usuários da instalação. Para a API enxergar o
cliente real, liste em `api.env` a sub-rede do compose — LISTA FECHADA de IPs/CIDRs, nunca `true`,
`*` nem `/0` (a API recusa subir com isso):

```bash
docker network inspect cmcrm_dedicated --format '{{(index .IPAM.Config 0).Subnet}}'
# api.env:
# TRUSTED_PROXIES=<a sub-rede impressa acima>
```

O nginx do compose ACRESCENTA o endereço de quem o chamou ao `X-Forwarded-For`
(`$proxy_add_x_forwarded_for`); a API desconta só os saltos da lista e fica com o primeiro
endereço não confiável lido da direita — o que o cliente forja à esquerda é ignorado. Se houver
OUTRO proxy na frente do nginx (Caddy ou balanceador do host), o IP dele também entra na lista;
senão `request.ip` fica no endereço desse proxy. Reinicie o `api` depois de mudar a lista.

Medido no cmcrm-dev-01 com o nginx deste compose (`apps/api/scripts/medir-ip-do-cliente.ts`):
sem a lista, `request.ip` era sempre o IP do nginx; com o IP do nginx ou com a sub-rede, passa a
ser o do cliente. **Limite da sub-rede:** um cliente que está DENTRO da própria sub-rede do compose
(outro contêiner, ou o gateway do host em acesso por `localhost`) também é "confiável" e consegue
forjar `X-Forwarded-For`; clientes de fora da sub-rede não. Para fechar esse caso, liste só o IP do
contêiner `proxy` (`docker inspect cmcrm-dedicated-proxy`), sabendo que ele muda se o contêiner for
recriado.

**Material do CMIaM.** Em `integration_mode='local'` (o padrão) nada abaixo é necessário. Para parear
com o CMIaM, coloque no mesmo diretório os dois arquivos abaixo, que o `api` lê em
`/etc/cmcrm/cmiam` (somente leitura, fora do banco e fora da imagem):

```bash
install -d -o 1000 -g 1000 -m 700 cmiam        # ou CMCRM_CMIAM_DIR=<outro caminho> no .env
install -o 1000 -g 1000 -m 644 <CA da instalação>   cmiam/cmiam-ca.pem
install -o 1000 -g 1000 -m 600 <chave Ed25519 do cliente> cmiam/cmiam-client.key
```

O dono é o uid 1000 porque a imagem roda como `USER node`; com outro dono e modo 600 a API não lê.
As variáveis `CMIAM_*` (caminhos acima, URLs do CMIaM, pinos SPKI) estão comentadas em
`apps/api/.env.example`. O `api` sobe com `UV_THREADPOOL_SIZE=8` (verificador scrypt de 128 MiB) e recusa subir com menos de 8. O pepper (`contingency-pepper`) tem 32 bytes crus (ou o texto hex/base64 deles) e modo 600; o `api` recusa arquivo legível por grupo ou outros. A `contingency-limit-key` (`CMIAM_CONTINGENCY_LIMIT_KEY_FILE`, mesmas regras de arquivo) é a chave do HMAC dos contadores de limite do login: com `CMIAM_BOUND_ORG` definido, sem ela a `api` não sobe (falha fechada; não há fallback para o segredo do JWT).
**HTTPS é pré-condição do modo `managed`** (seção 10): o cookie `__Host-cmiam_tx` e o pino SPKI
exigem TLS. O modo só muda pelo comando local `cmiam-integration` (veja `docs/04-INTEGRACOES.md`).

**Login único (M3-1).** Com `integration_mode='managed'`, `GET /api/auth/cmiam/start` abre a transação
(`iam_login_tx`, 10 min) e `POST /api/auth/cmiam/callback` troca o `code` UMA vez em `/oidc/token`
pelo canal fixado (CA + pino SPKI). O JWKS do CMIaM fica em `iam_jwks_cache` e se atualiza pelo aviso
R18 ou a cada ~10 min. Exigem `CMIAM_CLIENT_KEY_ID` além das variáveis do `.env.example`. A página
`/auth/cmiam/retorno` sai com `Referrer-Policy: no-referrer` por cabeçalho (plugin em
`web-nginx/40-cmcrm-nginx.sh` na instalação; `apps/web/vite.config.ts` no desenvolvimento). Em dev, `docker-compose.cmiam-dev.yml`
resolve os nomes da borda no `api` (`CMIAM_DEV_BORDA_IP` no `.env`).

O log de acesso do `proxy` NÃO grava a query do retorno do login único
(`/auth/cmiam/retorno?code=...&state=...`): essa rota usa um formato de log sem `$args`.

## 4. Como subir a stack

```bash
docker compose -f docker-compose.install.yml up -d --wait
docker compose -f docker-compose.install.yml ps
```

Espera-se ver os oito serviços com `State` `running` (o `--wait` só devolve o prompt depois
que `postgres` e `clamav` reportam saudáveis e os demais subiram).

**A PRIMEIRA subida demora minutos, não segundos — e é esperado.** O serviço `clamav` baixa a
base de vírus inteira (`main.cvd`/`daily.cvd`/`bytecode.cvd`, via `freshclam`) antes do `clamd`
aceitar conexão; `--wait` fica parado até isso terminar (o healthcheck da imagem dá até 10
minutos de folga antes de considerar falha — `docker compose logs -f clamav` mostra o
progresso se quiser acompanhar). Reinícios seguintes são rápidos: o volume
`cmcrm_dedicated_clamav_db` guarda a base entre subidas, só a instalação paga esse tempo.

**Log HTTP fora do contêiner (AUD5).** O proxy grava `access.log` e `error.log` em `CMCRM_LOG_DIR` (padrão
`/var/log/cmcrm`, pasta do host, sobrevive a recriação). Antes da primeira subida: `sudo install -d -m 750 -o root -g adm /var/log/cmcrm`
(diretório `750`, arquivos `640`; nunca `mkdir -p`, que cria `755`) e `sudo cp logrotate-cmcrm-proxy /etc/logrotate.d/cmcrm-proxy` (gira todo dia e guarda 90 dias, comprimido).
Instalação feita antes de 23/12/2026 precisa copiar o arquivo de novo e, uma vez, `docker restart cmcrm-dedicated-proxy`:
a regra antiga usava `docker kill`, e o proxy não voltava depois de reiniciar o servidor.
Confira com `sudo logrotate -d /etc/logrotate.d/cmcrm-proxy`. O log grava só o caminho (`cmcrm_sem_query`): `?code=` e `state` do OAuth não ficam nele.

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
chamadas de `bootstrap-roles.ts`, uma linha por role confirmando criação, senha inicial definida ou senha mantida.

**Sem internet.** Os três comandos não usam a rede: o `pnpm` vai dentro da imagem (desde
22/12/2026). Numa imagem anterior a essa data, o `pnpm` da API tenta baixar da internet; troque
`pnpm exec tsx` por `node_modules/.bin/tsx` nos três comandos (e no `migrate.ts down` de uma volta).
Para provar numa imagem recém-construída: `./test-offline-migrations.sh <imagem-api> <imagem-worker>`.

**O bootstrap confere a senha mantida** (desde 24/12/2026): se a do `.env` não conecta, ele falha com o nome da role. Passe `RETENTION_DATABASE_URL` com o valor do `worker.env` do ambiente, nunca outro.

**O bootstrap nunca troca a senha de role que já tem senha** (desde 06/12/2026). Numa reinstalação ou upgrade com `.env` diferente, as roles seguem com a senha que já valia e a API não cai. Para trocar a senha de propósito, rode o comando separado `pnpm exec tsx scripts/bootstrap-roles.ts --set-passwords` (no `packages/db`, ou `pnpm --filter db run roles:set-passwords`) e reinicie api e worker com a senha nova.

### Cifrar as mensagens gravadas antes da cifra

Só em instalação que já tinha mensagens antes da `MESSAGE_ENCRYPTION_KEYS`. Rode depois das migrations,
**dentro do contêiner `api`**, que tem a mesma chave e o mesmo banco do aplicativo. Nunca passe a chave
na linha de comando.

1. Confira que `api` e `worker` usam a mesma chave (as duas somas têm de ser iguais):

   ```bash
   for s in api worker; do docker compose -f docker-compose.install.yml exec -T $s sh -c 'printf %s "$MESSAGE_ENCRYPTION_KEYS" | sha256sum'; done
   ```

2. Liste as organizações:

   ```bash
   docker compose -f docker-compose.install.yml exec -T postgres sh -c 'psql -U "$POSTGRES_USER" -d "$POSTGRES_DB" -Atc "select id from organizations"'
   ```

3. Cifre, com um id por argumento:

   ```bash
   docker compose -f docker-compose.install.yml exec -T api sh -c "cd ../../packages/db && node_modules/.bin/tsx scripts/cifrar-mensagens.ts <organização>"
   ```

A saída traz a contagem em claro antes e depois. O comando sai com erro se a chave não abrir o que já está
cifrado ou se sobrar texto em claro. Interrompido, é só rodar de novo: continua de onde parou.

## 6. Como criar a primeira organização

`POST /organizations/bootstrap` é a única rota sem guard de sessão (não existe sessão antes do
primeiro tenant) e é single-shot — a segunda chamada dá 409. Rode uma vez:

```bash
curl -sS -X POST "http://localhost:<CMCRM_PORT>/api/organizations/bootstrap" \
  -H 'Content-Type: application/json' \
  -d '{
    "admin": { "nomeCompleto": "<nome do admin>", "email": "<email do admin>", "senha": "<SENHA NOVA, política de fábrica: 12+ caracteres, com número e caractere especial>" },
    "organization": { "nomeExibicao": "<nome fantasia>", "razaoSocial": "<razão social>", "cnpj": "<cnpj>", "pais": "BR", "fusoHorario": "America/Sao_Paulo", "moeda": "BRL" },
    "teams": [ { "nome": "<nome do primeiro time>" } ]
  }'
```

**Instalação integrada ao CMIaM (sem senha):** envie `"modoIntegrado": true` no corpo e tire
`admin.senha`. Ninguém entra por senha nessa conta. Depois, nesta ordem:
`cmiam-integration mode preparing`, `keys add`, `bootstrap-link` e `mode managed`
(`docs/04-INTEGRACOES.md`). Se o CMIaM não
entregar a entrada, abra a janela (`cmiam-integration emergency-window open`) e defina a senha da
conta mestre com `scripts/f4-senha-do-master.ts --email=<mestre>` (sem `--senha`: a senha vai para
um arquivo 600).

**Virada (`mode managed`).** Rode `cmiam-integration cutover-report`: ele lista quem fica sem acesso
quem está sem acesso de emergência, quem foi desligado ou suspenso no CMIaM e ainda entra com a senha local,
e o que impede a virada (administrador sem vínculo ou sem material de emergência, falta de conta
mestre ativa, de chave `contingency`, de pepper, de chave de limite, de `CMIAM_PROBE_BASE_URL` ou do
feed de segurança lido nos últimos 5 minutos). O material de cada pessoa chega por R17, aceito já em
`preparing`, quando ela entra no CMIaM. Sem pendência, ele imprime a frase de
confirmação; ligue com `mode managed --confirmacao="SEM ACESSO: N (xxxxxxxx)"`. Se a lista mudar,
a frase antiga deixa de valer. Em `managed`, conta sem vínculo não entra.

Espera-se `201`. Confirme o login — **o campo é `senha`, não `password`** (a API devolve 401

**Política de senha do admin (padrão de fábrica):** mínimo de **12 caracteres**, com **ao menos um
número** e **ao menos um caractere especial** (pontuação ou símbolo; letra acentuada NÃO conta como
especial). Senha sem especial é recusada na criação do admin — o erro só aparece aqui, no
bootstrap. Maiúscula e minúscula não são exigidas por padrão. A política pode ser mudada depois,
na tela, por quem já é administrador (`packages/password-policy`).
com `password`):

```bash
curl -sS -X POST "http://localhost:<CMCRM_PORT>/api/auth/login" \
  -H 'Content-Type: application/json' \
  -d '{ "email": "<email do admin>", "senha": "<a mesma senha de cima>" }'
```

Espera-se `200` com `accessToken`/`refreshToken` no corpo.

## 7. Como provisionar os agendadores

**Sem este passo o produto sobe e a tela carrega normalmente — e nenhuma das ausências abaixo
aparece em tela.** Sem o heartbeat não há licença (o CMSaaS nunca vê o produto vivo); sem a
retenção não há conformidade com a LGPD. Os 17 agendadores vivem em `infra/temporal/`, expostos
como scripts no `package.json` daquele pacote, e o worker já os carrega (mesma imagem,
`WORKDIR` naquela pasta) — rode um a um:

```bash
docker compose -f docker-compose.install.yml exec worker pnpm run ensure-schedule
docker compose -f docker-compose.install.yml exec worker pnpm run ensure-heartbeat-schedule
docker compose -f docker-compose.install.yml exec worker pnpm run ensure-usage-batch-schedule
docker compose -f docker-compose.install.yml exec worker pnpm run ensure-ai-reconcile-schedule
docker compose -f docker-compose.install.yml exec worker pnpm run ensure-retention-schedule
docker compose -f docker-compose.install.yml exec worker pnpm run ensure-hardware-sample-schedule
docker compose -f docker-compose.install.yml exec worker pnpm run ensure-hardware-rollup-schedule
docker compose -f docker-compose.install.yml exec worker pnpm run ensure-imap-poll-schedule
docker compose -f docker-compose.install.yml exec worker pnpm run ensure-calendar-poll-schedule
docker compose -f docker-compose.install.yml exec worker pnpm run ensure-health-snapshot-schedule
docker compose -f docker-compose.install.yml exec worker pnpm run ensure-account-health-schedule
docker compose -f docker-compose.install.yml exec worker pnpm run ensure-analysis-schedule-sweep
docker compose -f docker-compose.install.yml exec worker pnpm run ensure-digest-schedule
docker compose -f docker-compose.install.yml exec worker pnpm run ensure-approval-deadline-sweep
docker compose -f docker-compose.install.yml exec worker pnpm run ensure-ai-run-expiration-schedule
# A-C-03: ANTES do próximo, em instalação que já está em uso, descarte o acúmulo de automações
# (ver o parágrafo abaixo). Em instalação nova o descarte conta zero e é inofensivo.
docker compose -f docker-compose.install.yml exec worker pnpm run discard-automation-backlog
docker compose -f docker-compose.install.yml exec worker pnpm run discard-automation-backlog -- --apply
docker compose -f docker-compose.install.yml exec worker pnpm run ensure-automation-sweep-schedule
# "Quando chegar a data" (de hora em hora): só enfileira; quem executa é o de cima.
docker compose -f docker-compose.install.yml exec worker pnpm run ensure-automation-date-sweep-schedule
```

**Automações: descarte o acúmulo antes de ligar o agendador (A-C-03, decisão do dono,
06/12/2026).** O outbox `automation_runs` recebe um registro a cada gatilho desde o primeiro dia,
mas só o agendador `cmcrm-automation-sweep` o consome. Numa instalação feita pelo roteiro antigo
(que não tinha essa linha), o acúmulo pode ter semanas; ligar o agendador sem tratar isso dispara
de uma vez webhooks, e-mails, notificações e tarefas retroativos. `discard-automation-backlog`
sem argumento só conta os pendentes (anote o número); com `--apply` marca o acúmulo como expirado
(`status = 'falhou'`, `error` começando em "expirado: acúmulo anterior à ativação"), sem executar
ação nenhuma. Só então rode `ensure-automation-sweep-schedule`. Os runs descartados continuam
consultáveis. Não há migration: o CHECK da tabela não tem um status "expirado".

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

Espera-se **17 linhas**, uma por agendador acima.

## 8. Como verificar que deu certo

1. `docker compose -f docker-compose.install.yml ps` — os oito serviços `running`, `api`,
   `postgres` e `clamav` como `healthy` (os únicos com `HEALTHCHECK` observável pelo Compose;
   `proxy` também carrega um, ver comentário dele no compose).
2. **Liveness** — `curl -sS http://localhost:<CMCRM_PORT>/api/health` — `200` com corpo
   indicando o processo de pé. **Isto NÃO prova dependência nenhuma**: responde `ok` mesmo com
   o Postgres ou o Temporal fora do ar (achado desta instalação, é o Bloqueador 6 fechado nesta
   auditoria — a sonda que mente). Quem prova dependência de pé é o **readiness**:
   `curl -sS http://localhost:<CMCRM_PORT>/api/health/readiness` — `200` só se Postgres e
   Temporal responderem de verdade (`503` e o corpo dizendo qual dependência falhou, caso
   contrário).
3. Abra `http://<host-ou-IP-do-cliente>:<CMCRM_PORT>` (ou `https://`, se houver TLS na
   frente) num navegador de fora do host e entre com o e-mail/senha do passo 6. **Por que isto
   funciona sem reconstruir a imagem**: achado 19/09/2026 — o CSP do `web` nasce em tempo de
   build a partir de `VITE_API_BASE_URL` (`web-nginx/40-cmcrm-nginx.sh`), então antes daquele
   conserto uma imagem construída para `localhost:3200` bloqueava, no navegador, qualquer
   outro endereço, mesmo com `apps/web/src/api/base-url.ts` trocando o hostname certo em
   runtime. O `proxy` (serviço novo do compose) resolve isto servindo `web` e `api` na MESMA
   origem — `/` para o web, `/api` para a api. Achado 23/09/2026, na demo, com o produto
   servido por HTTPS: `VITE_API_BASE_URL=http://localhost/api` (porta PADRÃO) ainda carregava
   um esquema `http://` fixo — `base-url.ts` só trocava o hostname, preservando protocolo,
   porta e caminho — e o CSP bloqueava a chamada antes de sair (connect-src não cobria o
   esquema divergente). O build passou a usar `VITE_API_BASE_URL=/api`, caminho RELATIVO: o
   navegador resolve contra a própria página, herdando esquema, host e porta sozinho, então a
   mesma imagem funciona em qualquer host do cliente, em HTTP ou HTTPS, sem reconstrução, e
   `connect-src 'self'` do CSP passa a bastar. Se a tela carregar e travar na primeira chamada,
   confira `WEB_ORIGIN` (passo 3.2) contra a origem real usada no navegador — é a causa mais
   comum de CORS depois da tela já ter carregado.
4. A lista de 17 agendadores do passo 7 confere.
5. `./check-release-env.sh .env api.env worker.env` continua devolvendo `OK` (nenhuma chave de
   desenvolvimento foi reintroduzida durante a instalação).
6. **Corpo grande passa pelo `proxy`** (achado 23/09/2026: instalação real recusou um PDF de
   4,1MB com `413`, antes de chegar na API — o `proxy` deste compose não declarava
   `client_max_body_size` e o padrão do nginx é 1MB; a tela de Documentos promete "até 25 MB
   por arquivo"). Este teste não precisa de sessão autenticada — o objetivo é só provar que o
   `proxy` deixa o corpo passar; qualquer resposta que NÃO seja `413` já prova isso, porque
   `413` é rejeitado pelo `proxy` antes de a requisição chegar na `api`:

   ```bash
   dd if=/dev/urandom of=/tmp/cmcrm-upload-check.bin bs=1M count=25 2>/dev/null
   curl -sS -o /dev/null -w '%{http_code}\n' \
     -X POST http://localhost:<CMCRM_PORT>/api/documents \
     -F "file=@/tmp/cmcrm-upload-check.bin;filename=check.pdf;type=application/pdf"
   rm /tmp/cmcrm-upload-check.bin
   ```

   Espera-se `401` (sem token de sessão, a API recusa por autenticação — mas isso já prova que
   o corpo de 25MB atravessou o `proxy`). Um `413` aqui é o mesmo defeito de 23/09/2026 de
   volta: confira `client_max_body_size` no `command` do serviço `proxy`
   (`docker-compose.install.yml`) e a variável `CMCRM_PROXY_MAX_BODY_MB` do `.env` (passo 3.1).

7. **Documento processa de ponta a ponta, não só devolve `200` no upload** (achado
   23/09/2026: uma instalação real passou por TODOS os itens 1-6 acima com o workflow de
   documento 100% quebrado — nenhum deles chega a exercitar o caminho documento→worker.
   `POST /documents` sobe o arquivo e devolve `201` mesmo que o `worker` nunca consiga lê-lo
   depois: o upload só grava e enfileira o workflow `document-processing-*` no Temporal, quem
   processa é a activity `scanDocumentActivity`, do lado do `worker`, minutos ou segundos
   depois — se `api` e `worker` não compartilham o volume de `/workspace/data` (achado do
   mesmo dia, ver `docker-compose.install.yml`), a atividade falha as 3 tentativas com ENOENT
   e o `201` do passo 6 já mentiu). Use o admin do passo 6:

   ```bash
   TOKEN=$(curl -sS -X POST "http://localhost:<CMCRM_PORT>/api/auth/login" \
     -H 'Content-Type: application/json' \
     -d '{ "email": "<email do admin>", "senha": "<senha do admin>" }' | \
     grep -oP '"accessToken":"\K[^"]*')

   # PDF mínimo válido (1 página em branco, xref correto) — verificado nesta entrega com o
   # mesmo pdfjs-dist que a API usa (apps/api/src/modules/cnpj-enrichment/pdf-cnpj-extractor.ts).
   base64 -d > /tmp/cmcrm-doc-check.pdf <<'PDF_B64'
   JVBERi0xLjQKMSAwIG9iago8PCAvVHlwZSAvQ2F0YWxvZyAvUGFnZXMgMiAwIFIgPj4KZW5kb2JqCjIgMCBvYmoKPDwgL1R5cGUgL1BhZ2VzIC9LaWRzIFszIDAgUl0gL0NvdW50IDEgPj4KZW5kb2JqCjMgMCBvYmoKPDwgL1R5cGUgL1BhZ2UgL1BhcmVudCAyIDAgUiAvTWVkaWFCb3ggWzAgMCAyMDAgMjAwXSAvUmVzb3VyY2VzIDw8ID4+ID4+CmVuZG9iagp4cmVmCjAgNAowMDAwMDAwMDAwIDY1NTM1IGYgCjAwMDAwMDAwMDkgMDAwMDAgbiAKMDAwMDAwMDA1OCAwMDAwMCBuIAowMDAwMDAwMTE1IDAwMDAwIG4gCnRyYWlsZXIKPDwgL1NpemUgNCAvUm9vdCAxIDAgUiA+PgpzdGFydHhyZWYKMjAzCiUlRU9GCg==
   PDF_B64
   DOC_ID=$(curl -sS -X POST "http://localhost:<CMCRM_PORT>/api/documents" \
     -H "Authorization: Bearer $TOKEN" \
     -F "file=@/tmp/cmcrm-doc-check.pdf;filename=check.pdf;type=application/pdf" | \
     grep -oP '"id":"\K[^"]*' | head -1)
   rm /tmp/cmcrm-doc-check.pdf

   for i in $(seq 1 30); do
     STATUS=$(curl -sS "http://localhost:<CMCRM_PORT>/api/documents/$DOC_ID" \
       -H "Authorization: Bearer $TOKEN" | grep -oP '"status":"\K[^"]*')
     echo "tentativa $i: $STATUS"
     [ "$STATUS" != "processando" ] && break
     sleep 2
   done
   ```

   Espera-se `status` terminar em **`processado`** (o PDF acima é minúsculo de propósito, só
   para provar o caminho — `numPages`/`embeddedChunks` no corpo da resposta podem sair baixos
   ou zero). Qualquer coisa diferente de `processado` é falha: `falha` ou `infectado` pedem
   `docker compose -f docker-compose.install.yml logs worker` para ver a causa; ficar preso em
   `processando` além da janela do loop acima é o mesmo ENOENT de 23/09/2026 batendo de novo —
   confira `volumes:` de `api` e `worker` em `docker-compose.install.yml`. **Segundo defeito da
   mesma cadeia, achado no mesmo dia:** se o log do worker mostrar erro de conexão para
   `clamav:3310`, confira `docker compose -f docker-compose.install.yml ps clamav` — se ainda
   estiver subindo (`health: starting`), é a base de vírus da primeira subida baixando (passo
   4); espere e rode o loop de novo antes de investigar mais.

Se os oito itens acima baterem, a instalação está pronta para o primeiro uso.

## 9. Verificação final — de fora do host

Os passos 1-8 rodam de dentro do host (via `docker compose exec` ou `curl` em `localhost`) e
não provam que o cliente final alcança o produto. **Foi assim que provamos hoje que o produto
responde de verdade**: de uma máquina FORA do host de instalação (a estação de quem vai usar,
ou qualquer outra na mesma rede), sem `localhost`:

```bash
curl -sS http://<host-ou-IP-do-cliente>:<CMCRM_PORT>/api/health/readiness
curl -sS -o /dev/null -w '%{http_code}\n' http://<host-ou-IP-do-cliente>:<CMCRM_PORT>
```

Espera-se `200` nos dois — o mesmo endereço, porque desde o conserto de 19/09/2026 (CSP em
tempo de build, ver passo 8 item 3) `web` e `api` vivem atrás do MESMO ponto de entrada
(`proxy`, `/` e `/api`). Só essa porta única precisa estar alcançável do navegador do cliente,
não só do host: se ela não estiver aberta para quem abre o navegador, a tela carrega e trava na
primeira chamada, mesmo com os passos 1-8 todos verdes.

## 10. TLS na instalação do cliente (recomendado)

Este roteiro sobe a stack em HTTP puro (passo 4), e foi assim que a instalação de demonstração
desta auditoria (`cmcrm-demo-01`, 192.168.3.190, 19/09/2026) rodou até o fim. **O produto
funciona sem TLS** — nenhum passo deste roteiro depende de HTTPS para completar. Mas TLS não é
cosmético aqui: este produto trata dado pessoal, e servir um cliente só por IP em HTTP puro
paga um preço medido nesta instalação, e outro que ainda não apareceu por sorte:

**Onde o TLS entra, desde o conserto de 19/09/2026**: o serviço `proxy` do compose já é o
único ponto de entrada do cliente final (`/` para o web, `/api` para a api) — é ele quem
termina TLS, não `web` nem `api` individualmente. Trocar o `listen 80` do bloco `server` (no
`command` do serviço `proxy`, `docker-compose.install.yml`) por `listen 443 ssl` com
`ssl_certificate`/`ssl_certificate_key` apontando para um certificado montado por volume
resolve as duas pontas de uma vez, porque as duas já respondem pela MESMA origem.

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
trata dado pessoal. Este roteiro não prescreve o certificado nem a renovação — decisão de
quem opera o host, e nada disso foi testado nesta auditoria. O que este roteiro pode afirmar é
o requisito de alcance, agora mais simples do que antes: como `web` e `api` vivem atrás do
MESMO `proxy` (achado 19/09/2026), **uma única porta em TLS já cobre as duas** — não existe
mais o risco antigo de colocar TLS só de um lado e deixar o outro fora do contexto seguro; o
aviso de COOP acima some assim que essa porta única passar a ser HTTPS.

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

Sem `--senha=`, o script sorteia uma senha que cumpre a política, grava-a num arquivo de permissão 600
(só o caminho é impresso; leia, entregue e apague o arquivo) e força a troca no próximo acesso. Passando
`--senha='<valor>'` a senha escolhida é definida sem ser ecoada; junte `--sem-forcar-troca`
para não exigir troca no próximo acesso de quem digitou a própria senha.

**Recomendação: logo depois do bootstrap (passo 6), crie um segundo administrador para a
organização.** Com dois administradores, a perda de senha de qualquer um dos dois se resolve
pelo caminho normal do produto — o outro redefine pela tela —, sem depender de acesso ao
servidor nem do script acima. O script continua existindo para o caso dos dois se perderem
juntos, mas deixa de ser o ÚNICO caminho de volta.
