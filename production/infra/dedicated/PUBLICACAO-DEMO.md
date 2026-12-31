# Publicação no servidor de demonstração (cmcrm-demo-01, 192.168.3.192)

Processo que **não existia** até 23/09/2026 (achado da auditoria: nenhum script de deploy no
host, só `check-release-env.sh`, que é verificador). Este roteiro fecha esse buraco: leva um
commit do repositório até o `.192` sem apagar os quatro consertos que hoje só vivem na camada
gravável dos containers e sem versionar nem sobrescrever segredo.

**Pré-requisito ainda não satisfeito nesta entrega**: nenhuma sandbox de agente tem hoje
credencial SSH para `192.168.3.192` — nem em `~/.ssh/known_hosts`, nem no acervo de memória da
casa, nem em nenhum dos três hosts Proxmox conhecidos (não é VM/LXC deles: é bare-metal na
mesma rede, MAC AzureWave, confirmado por ARP). Quem for executar este roteiro precisa antes
resolver esse acesso (dono ou `adm-rede` com contrato do `agent-master` autorizando escrita de
chave em produção).

## 0. Reconciliação de configuração — decisão, ponto a ponto

O repositório (`/home/sakae/projects/cmcrm`, branch `master`) já é a fonte única para os
quatro pontos que a auditoria de 23/09 mediu divergentes do host. Nenhum diff era necessário
nesta entrega porque as quatro correções **já foram commitadas hoje**, antes desta tarefa
começar — o trabalho aqui é registrar a decisão e amarrar a publicação a ela.

| # | Ponto | Quem vence | Commit | Por quê |
|---|-------|-----------|--------|---------|
| a | `/home/sakae/cmcrm-data` bind mount (host) × volume nomeado `cmcrm_dedicated_data` (repo) | **repo** | `b5e8296` | Bind mount não é o defeito em si, mas o volume nomeado é o que o `docker-compose.install.yml` já documenta como causa raiz do ENOENT em `scanDocumentActivity`: sem ele, `api` e `worker` enxergavam cada um seu próprio `/workspace/data` isolado na camada de escrita. Nomear o volume também sobrevive a `--force-recreate`, o que um bind mount solto no host já fazia por acidente — a diferença real é que o repo agora *declara* isso, em vez de depender de alguém lembrar do bind mount certo em cada reinstalação. |
| b | `clamav` via `docker exec`/`docker cp` sem volume persistente (host) × `clamd` TCP 3310 com volume nomeado (repo) | **repo** | `63a317f` | O mecanismo do host exigia montar `/var/run/docker.sock` no `worker` — quem controla esse socket controla o host inteiro, privilégio incompatível com "varrer um PDF". `clamd` por TCP elimina essa superfície inteira e ainces é o mecanismo padrão da própria imagem oficial (`TCPSocket 3310` já ativo em `clamd.conf`). Volume nomeado evita repetir o download da base de vírus (minutos) a cada restart. |
| c | socket + CLI do Docker montados no `worker`, só no host | **repo (remover)** | `63a317f` (mesmo commit do ponto b) | Consequência direta da decisão (b): sem o mecanismo `docker exec`/`docker cp`, o `worker` não precisa mais do socket nem do CLI. Manter o socket montado depois de trocar o mecanismo seria abertura sem uso — pior tipo de risco, o esquecido. |
| d | `client_max_body_size` do proxy e `VITE_API_BASE_URL` só no repo, ausentes no arquivo em disco do host | **repo** | `8a82b86` (proxy) e `6136f47` (URL relativa) | O host roda imagens de 19/09 (`2f01ed9`), anteriores às duas correções — por isso o arquivo em disco não tem o que essas correções introduziram depois. Não é um caso de "o host sabe algo que o repo não sabe": é o host atrasado em relação ao código já corrigido. `client_max_body_size ${CMCRM_PROXY_MAX_BODY_MB:-64}m` resolve o 413 medido em upload real de PDF; `VITE_API_BASE_URL=/api` (caminho relativo) resolve o CSP bloqueando chamada HTTPS por preservar o esquema `http://` do build. |

**Onde o host está certo e o repo errado**: em nenhum dos quatro pontos. Os quatro casos são
o host atrasado (imagens de 19/09, compose editado à mão com `.bak` datados de 23/09) em
relação a um repositório que já absorveu as quatro correções reais medidas na própria auditoria
de demonstração. Por isso a Seção 2 abaixo trata a divergência como **o host será corrigido na
publicação**, não como merge de duas fontes.

## 1. O que a publicação precisa migrar (não é só trocar imagem)

Trocar `docker-compose.install.yml` do host pelo do repositório, sem mais nada, quebra a
instalação: o volume nomeado `cmcrm_dedicated_data` começa vazio, e os documentos hoje gravados
no bind mount `/home/sakae/cmcrm-data` ficam invisíveis para o `api`/`worker` novos. É por
isso que este roteiro tem passo de migração de dado antes de trocar o compose (passo 5),
não só depois.

## 2. Processo, passo a passo

Rode tudo a partir de `production/infra/dedicated/` no repositório clonado no host de build
(`cmcrm-dev-01`, 192.168.3.110) para os passos 1-3, e no host de demonstração
(`192.168.3.192`) para os passos 4-9.

**Nota (29/10/2026):** este roteiro é o procedimento vigente de publicação na demo — quem for
publicar, dono ou agente autorizado para o ambiente, segue os passos abaixo na ordem. (A frase
anterior aqui — "nenhum passo deve ser executado nesta tarefa" — vinha da tarefa que escreveu
este documento em 23/09/2026, proibida de executar o próprio roteiro que estava descrevendo;
não é uma proibição permanente de publicar.)

**Nota (07/11/2026):** a mesma ressalva vale para a tarefa que adicionou o override de peer
CMSaaS (§2.7 abaixo, `docker-compose.cmsaas-peer.yml`) — preparou o compose/roteiro para a
publicação, validou com `docker compose config` contra um `.env` temporário fora do repo, mas
não executou nenhum passo deste roteiro em `192.168.3.192`. Vale só para aquela tarefa, não
para quem publicar depois.

### 2.1 Build (em `cmcrm-dev-01`)

**PASSO OBRIGATÓRIO — chave de licença do CMSaaS de DESTINO (lição de 12/11/2026).** A chave
pública que verifica a licença é embutida na imagem do **worker** por build-arg
(`CMSAAS_LICENSE_PUBLIC_KEY`, `Dockerfile.worker`). Desde 06/12/2026 **não existe chave padrão**: sem a variável, `build.sh` e o `Dockerfile.worker` FALHAM. Na demo use SEMPRE `CMSAAS_LICENSE_PUBLIC_KEY=<pública da demo>` (`key_vfuifq88l`) em toda publicação; `CMCRM_BUILD_DEV=1` é só do cmcrm-dev-01 e NUNCA vale na demo. Publicada a demo com a chave errada, a licença deixa de verificar **em silêncio** (`license_verified=f`; o "Licensed to"
perde a logo) e todos os containers continuam `healthy`. Para a demo, exporte a chave do
CMSaaS da demo (`cmsaas-demo-01`) **antes** do build:

```bash
export CMSAAS_LICENSE_PUBLIC_KEY='<chave pública Ed25519 base64 do CMSaaS de destino>'
```

Onde obter o valor (nunca cole a chave neste documento nem em log de sessão):

- a chave pública que o próprio CMSaaS de destino publica (peça a quem opera o `cmsaas-demo-01`); ou
- extraída do worker que já roda certo na demo (imagem anterior): leia o literal de
  `CMSAAS_LICENSE_PUBLIC_KEY` no arquivo fonte da imagem (o `Dockerfile.worker` indica o
  caminho, variável `ARQUIVO_CHAVE`) e atribua direto à variável, sem imprimir.

Confira que o worker construído tem a chave de destino (e não a padrão) antes de empacotar.
Prova final no §2.9, item 7.

```bash
cd /home/sakae/projects/cmcrm/production/infra/dedicated
./build.sh <commit-a-publicar>          # HEAD por padrão; passe o commit exato para rastreio
```

`build.sh` já resolve o achado do LXC: cria (se não existir) um builder buildx do driver
`docker-container` — `docker buildx create --name cmcrm-dedicated-buildx --driver
docker-container` — porque o driver `docker` clássico esbarra em `apparmor_parser: Access
denied. You need policy admin privileges` neste host, e `docker-container` roda o BuildKit
dentro de um container comum, sem precisar daquele perfil. Comando exato que funciona, já
embutido no script:

```bash
docker buildx build --builder cmcrm-dedicated-buildx --load \
  -f production/infra/dedicated/Dockerfile.api \
  -t cmcrm-api:<commit-curto> -t cmcrm-api:latest \
  --build-arg IMAGE_REVISION=<commit-completo> \
  --build-arg IMAGE_SOURCE=<remote.origin.url> \
  --build-arg IMAGE_CREATED=<ISO-8601 UTC> \
  <raiz-do-clone-temporário>
```

(repita para `Dockerfile.worker` e `Dockerfile.web` — `build.sh` já faz as três de uma vez)

Confira o carimbo antes de seguir — é o que liga a imagem ao commit real:

```bash
docker inspect --format '{{index .Config.Labels "org.opencontainers.image.revision"}}' cmcrm-api:<tag>
```

### 2.2 Empacotar e transferir

```bash
docker save cmcrm-api:<tag> cmcrm-worker:<tag> cmcrm-web:<tag> -o cmcrm-images-<tag>.tar
scp cmcrm-images-<tag>.tar production/infra/dedicated/docker-compose.install.yml \
    production/infra/dedicated/check-release-env.sh \
    root@192.168.3.192:/caminho/da/instalacao/
```

`docker-compose.install.yml` e `check-release-env.sh` **vão junto** — são versionados e é assim
que INSTALACAO.md §2 já documenta o canal (mesmo SCP das imagens). `api.env`, `worker.env` e
`.env` do host **não entram nesta lista** — eles nunca saem do host de demonstração, ver §2.5.

### 2.3 Backup antes de tocar em qualquer coisa (em `192.168.3.192`)

```bash
cd /caminho/da/instalacao
./backup.sh                              # dump do Postgres, ver README-backup.md
tar czf /home/sakae/backups-cmcrm/pre-publicacao-$(date +%Y%m%d%H%M).tar.gz \
    /home/sakae/cmcrm-data docker-compose.install.yml api.env worker.env .env *.bak
```

O segundo comando é o que falta hoje: backup do bind mount de documentos (fora do escopo de
`backup.sh`, que só cobre o Postgres) e dos quatro arquivos de configuração/ .bak que ninguém
sabe reconstruir. Sem isso, um passo errado adiante é irreversível.

**Prazo do `pre-publicacao-*` (EXT-CRM-03, decisão do dono, 06/12/2026): no máximo 7 dias depois
da publicação.** Ele guarda dado pessoal. O `sweep-manual-dumps.sh` apaga os dumps manuais
(`pre-*`, `aud*-bkp*`, `*.dump`, `*.sql(.gz)`, `*.tar.gz`) com mais de 7 dias, e nunca o `pre-*` mais
novo (o rollback vigente). Rode `./sweep-manual-dumps.sh /home/sakae/backups-cmcrm` para ver o que
sairia e, no fim da publicação validada, `./sweep-manual-dumps.sh --apply /home/sakae/backups-cmcrm`;
o `--apply` também fecha o diretório em 0700. Agende no host (cron diário):
`17 3 * * * /caminho/sweep-manual-dumps.sh --apply`. Prova: `./test-sweep-manual-dumps.sh`.

### 2.4 Carregar as imagens novas

```bash
docker load -i cmcrm-images-<tag>.tar
docker images --filter reference='cmcrm-*'
```

### 2.5 `api.env`/`worker.env`/`.env`/`shared.env` — como chegam ao host sem versionar e sem vazar

**Resposta direta ao critério de aceite (4): eles não chegam pela publicação — já estão lá, e
continuam.** São gitignored de propósito (`production/infra/dedicated/.gitignore`: `.env`,
`api.env`, `worker.env`, `shared.env`) porque contêm segredo específico desta instalação
(`AUTH_JWT_SECRET`, senhas de Postgres, chaves de integração). Este roteiro:

- `shared.env` existe e é usado em `cmcrm-dev-01` (desde 28/10/2026, `docker-compose.yml`: o
  compose de DESENVOLVIMENTO tem `env_file` de `api` e `worker` lendo `./shared.env` antes do
  arquivo próprio) para a credencial comum às duas aplicações (hoje, `APP_DATABASE_URL`).
  **O `docker-compose.install.yml` — o compose que esta publicação leva para a demo — não
  carrega `shared.env`**: `api` e `worker` nele declaram só `env_file: [./api.env]` e
  `[./worker.env]`, cada um sozinho (conferido direto no arquivo, 29/10/2026). Nesta
  configuração a credencial comum vive duplicada, com o MESMO valor, dentro de `api.env` e
  `worker.env` (conferido por hash em 29/10/2026) — não há `shared.env` a criar, copiar nem
  versionar para a demo enquanto ela rodar `docker-compose.install.yml`.
- **Nunca copia, nunca sobrescreve, nunca commita** esses quatro arquivos.
- Se a nova versão do compose introduzir uma chave nova obrigatória (não é o caso desta
  reconciliação — `CLAMAV_HOST`/`CLAMAV_PORT` são opcionais e o serviço `clamav` já sobe com
  nome/porta padrão que o código espera, ver INSTALACAO.md §3.2), a chave é adicionada **à
  mão, no host, por quem tem a sessão**, comparando nome (nunca valor) contra
  `production/infra/dedicated/.env`/`api.env`/`worker.env` de desenvolvimento em
  `cmcrm-dev-01` como referência de NOME — o mesmo padrão que INSTALACAO.md §3 já usa para
  instalação nova.
- `check-release-env.sh .env api.env worker.env` roda **antes** de qualquer `up` (passo 2.7)
  para garantir que nenhuma chave de desenvolvimento (`ORGANIZATIONS_BOOTSTRAP_ALLOW_MULTIPLE`,
  `API_DEV_HTTPS`, `VITE_DEV_HTTPS`) foi introduzida por engano.
- **`TEMPORAL_ADDRESS` (achado 28/10/2026 em `cmcrm-dev-01`, `08-PENDENCIAS.md`)**: faltava em
  `api.env` — a chave só existia hardcoded para o `temporal-ui` no compose, nunca para `api`/
  `worker`. Mesmo caso do `CLAMAV_HOST`/`CLAMAV_PORT` acima (chave nova obrigatória): confirme
  que o `api.env` da demo já declara `TEMPORAL_ADDRESS=temporal:7233` (mesmo nome de
  serviço/porta do `docker-compose.install.yml`) antes de publicar — se faltar, some do mesmo
  jeito que faltou em dev, e qualquer workflow do Temporal iniciado pela `api` falha ao
  conectar.

### 2.6 Migrar o dado do bind mount para o volume nomeado (ponto de reconciliação `a`)

Com a stack **ainda de pé na configuração antiga** (não pare nada ainda):

```bash
docker volume create cmcrm_dedicated_data
docker run --rm -v /home/sakae/cmcrm-data:/from -v cmcrm_dedicated_data:/to alpine \
  sh -c 'cp -a /from/. /to/'
docker run --rm -v cmcrm_dedicated_data:/to alpine sh -c 'du -sh /to && find /to -maxdepth 2'
```

Confira que a contagem/tamanho bate com `/home/sakae/cmcrm-data` antes de seguir. Só depois
disso o `docker-compose.install.yml` novo (que referencia o volume nomeado, não o bind mount)
pode substituir o do host.

### 2.7 Trocar o compose e subir a stack nova (ordem importa)

```bash
mv docker-compose.install.yml docker-compose.install.yml.pre-publicacao.bak
mv docker-compose.install.yml.novo docker-compose.install.yml   # o que veio do repo, passo 2.2
echo "CMCRM_IMAGE_TAG=<tag>" >> .env    # ou edite a linha existente — nunca duplique a chave

# Peer CMSaaS (ponto de reconciliação 3, `/tmp/cmcrm-reconciliacao-compose-20261107.md` §3):
# o extra_hosts que a demo usava hardcoded (`MANUT-20261022/CMCRM-PAIR`, editado à mão no
# compose antigo) agora é um override versionado no repo, `docker-compose.cmsaas-peer.yml`,
# que só entra se declarado. Duas variáveis novas no `.env` desta instalação (nunca no
# compose, nunca commitadas) — mesmos valores que o compose antigo tinha fixos:
cat >> .env <<'ENVEOF'
CMSAAS_PEER_HOST=cmsaas-demo-01.tail7af88b.ts.net
CMSAAS_PEER_IP=100.105.149.6
ENVEOF

./check-release-env.sh .env api.env worker.env      # tem que sair "OK"

# AUD6: log HTTP do proxy fora do contêiner. Diretório 750 root:adm (nunca `mkdir -p`, que cria 755);
# os arquivos nascem 640 pelo logrotate (`create 0640 root adm`). Só o caminho vai ao log, sem query.
sudo install -d -m 750 -o root -g adm /var/log/cmcrm
sudo install -m 644 logrotate-cmcrm-proxy /etc/logrotate.d/cmcrm-proxy
for f in access error; do [ -e /var/log/cmcrm/$f.log ] || sudo install -m 640 -o root -g adm /dev/null /var/log/cmcrm/$f.log; done   # nginx criaria 644

docker compose -f docker-compose.install.yml -f docker-compose.cmsaas-peer.yml up -d --wait
docker compose -f docker-compose.install.yml -f docker-compose.cmsaas-peer.yml ps
```

**Por que um override, e não `extra_hosts` direto em `docker-compose.install.yml`**: a demo é
a única instalação, hoje, que precisa falar com um peer CMSaaS por MagicDNS — dev usa `dns:`
(ver `docker-compose.yml`) e uma instalação de cliente sem essa integração não precisa de
nada disto. `docker-compose.cmsaas-peer.yml` fica fora do compose canônico para que nenhum IP
de peer entre versionado por padrão e para que quem não declara `CMSAAS_PEER_HOST`/
`CMSAAS_PEER_IP` no próprio `.env` continue exatamente como hoje — `docker compose -f
docker-compose.install.yml config -q` sem o override não muda em nada. Depois deste passo,
todo comando `docker compose` desta instalação (passos 2.8/2.9, manutenção futura) deveria
repetir os mesmos dois `-f`; `exec`/`ps` ainda funcionam com um só, porque atuam sobre
containers já em execução pelo nome do projeto, não recomputam o `extra_hosts` — mas manter os
dois evita confundir o operador sobre qual config está de fato valendo.

Ordem que o próprio compose já garante via `depends_on`/`condition: service_healthy`:
`postgres` → `temporal`/`clamav` → `api`/`worker` → `web` → `proxy`. O `clamav` novo baixa a
base de vírus inteira na primeira subida (minutos, não segundos — `--wait` cobre isso, até 10
minutos de `start_period`).

### 2.8 Migrations e agendadores

```bash
docker compose -f docker-compose.install.yml exec api sh -c "cd ../../packages/db && pnpm exec tsx scripts/bootstrap-roles.ts"
docker compose -f docker-compose.install.yml exec api sh -c "cd ../../packages/db && pnpm exec tsx scripts/migrate.ts up"
docker compose -f docker-compose.install.yml exec api sh -c "cd ../../packages/db && pnpm exec tsx scripts/bootstrap-roles.ts"
```

Idempotente — não recria organização nem usuário existente. Os 17 agendadores (INSTALACAO.md
§7) só precisam ser reprovisionados se a imagem nova mudou algum deles; rodar de novo não
duplica (`ensure-*` é idempotente).

**Agendador de automações (A-C-03).** Se `temporal schedule list` não mostrar
`cmcrm-automation-sweep`, a demo foi instalada pelo roteiro antigo: rode, nesta ordem,
`discard-automation-backlog` (só conta), `discard-automation-backlog -- --apply` (marca o acúmulo
como expirado) e `ensure-automation-sweep-schedule` (INSTALACAO.md §7). Ligar sem descartar dispara
de uma vez webhooks e tarefas retroativos. Faça o mesmo com `ensure-ai-run-expiration-schedule`.

### 2.9 Verificar que deu certo

Reusa INSTALACAO.md §8/§9 sem modificação — é o mesmo produto, agora em imagem nova:

1. `docker compose -f docker-compose.install.yml ps` — oito serviços `running`, `api`/
   `postgres`/`clamav`/`proxy` `healthy`.
2. `curl -sS http://localhost/api/health/readiness` — `200`.
3. Upload de 25MB não dá `413` (prova o `client_max_body_size` novo, INSTALACAO.md §8 item 6).
4. Um documento real termina em `status: processado`, não preso em `processando` nem `falha`
   (prova o volume compartilhado + `clamd`, INSTALACAO.md §8 item 7).
5. De uma máquina FORA do host: `curl -sS http://192.168.3.192/api/health/readiness` — `200`
   (INSTALACAO.md §9).
6. `docker inspect --format '{{index .Config.Labels "org.opencontainers.image.revision"}}' cmcrm-api:<tag>`
   bate com o commit publicado.
7. **Licença verificada — só `healthy` não prova.** Depois do **heartbeat seguinte** do worker ao
   CMSaaS, confirme `license_verified=t` (tela de assinatura do admin, ou a linha da plataforma
   no banco: `SELECT license_verified, license_valid_until` da tabela lida por
   `license-block-mode.ts`) e o "Licensed to" com a logo. `license_verified=f` com tudo
   `healthy` = worker construído com a chave errada (§2.1): refaça o worker com a chave de destino.

Se qualquer item falhar: **não apague** `docker-compose.install.yml.pre-publicacao.bak` nem o
volume `cmcrm_dedicated_data` recém-migrado — rollback é restaurar o `.bak`, religar ao bind
mount original (que o passo 2.6 nunca apagou, só copiou) e voltar às imagens antigas
(`cmcrm-*:2f01ed9`, ainda carregadas no host).

## 3. O que este roteiro não cobre (fora de escopo desta entrega)

TLS (INSTALACAO.md §10, nunca configurado nesta demo), rotação do `.bak` acumulado (5 arquivos
datados de 23/09 — decisão de retenção não pedida nesta tarefa) e o Postgres do Forgejo sem
backup verificado (achado aberto separado, não tarefa deste agente).
