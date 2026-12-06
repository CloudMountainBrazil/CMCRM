# Build reproduzível e rastreável das imagens (Bloqueador 2)

Até aqui, o único lugar que construía as três imagens de produto era o `forge-01`, e o
caminho de lá é `docker build` sobre a pasta de trabalho — sem clone, sem `.git` dentro do
contexto. Resultado: nenhuma imagem em circulação hoje aponta para um commit real, e não dá
para provar de que código uma imagem em produção saiu. `build.sh` fecha isso: clona o
repositório num diretório temporário, faz checkout do commit pedido e builda as três imagens
a partir DAQUELE commit, com o commit completo gravado no próprio carimbo OCI da imagem.

## Como rodar

```bash
cd production/infra/dedicated
./build.sh              # builda o HEAD do repositório local
./build.sh <commit>      # builda um commit/ref específico
```

Sem argumento, builda o `HEAD` do repositório em que o próprio `build.sh` vive (resolvido por
`git rev-parse --show-toplevel`, não pelo diretório em que o script foi chamado). As três
imagens saem com duas tags cada — o commit curto (`git rev-parse --short`) e `latest` — e com
os labels OCI abaixo, tirados do commit de verdade, não da árvore de trabalho:

| Label                                  | Conteúdo                                          |
|-----------------------------------------|----------------------------------------------------|
| `org.opencontainers.image.revision`     | commit **completo** (40 caracteres)                |
| `org.opencontainers.image.source`       | `remote.origin.url` do repositório de origem       |
| `org.opencontainers.image.created`      | data/hora UTC do build, formato ISO-8601           |

O script sai com **0** só se as três imagens (`cmcrm-api`, `cmcrm-web`, `cmcrm-worker`)
construíram com sucesso. Qualquer etapa que falhar — commit/ref inexistente, clone, checkout,
ou o build de qualquer uma das três — faz o script sair diferente de zero dizendo qual etapa
quebrou (nunca um build parcial passando por sucesso). O diretório temporário do clone é
removido ao fim, inclusive em caso de erro (`trap ... EXIT`).

| Variável       | Para quê                                          | Padrão                             |
|-----------------|----------------------------------------------------|--------------------------------------|
| `SRC_REPO`      | repositório de onde clonar                        | raiz do git onde `build.sh` está   |
| `BUILDER_NAME`  | builder buildx a usar/criar (ver seção abaixo)    | `cmcrm-dedicated-buildx`           |
| `VITE_API_BASE_URL` | base da API embutida no bundle estático do `web` | `http://localhost:3200/api` (mesmo default do `docker-compose.yml` desta pasta) |
| `CMSAAS_LICENSE_PUBLIC_KEY` | chave pública Ed25519 do CMSaaS que o `cmcrm-worker` desta build vai aceitar como assinante da licença | **sem padrão** (obrigatória; o build falha sem ela, salvo `CMCRM_BUILD_DEV=1` no cmcrm-dev-01) |
| `CMCRM_BUILD_DEV` | `1` = usa a pública de dev (.102), lida do literal de `cmsaas-client.ts` do commit; só no host `cmcrm-dev-01`, nunca junto de `CMSAAS_LICENSE_PUBLIC_KEY`, **nunca na demo** | vazio |
| `CMCRM_BUILD_KEY_ONLY` | `1` = resolve/valida a chave, imprime o sha256 e sai sem construir (`test-build-key.sh`) | vazio |
| `CMSAAS_KEYSET_ROOT_PUBLIC_KEY` | chave pública Ed25519 (SPKI base64) da RAIZ do keyset de licença (D18); só assina keyset | vazio (raiz ainda não gerada; a cerimônia da Fase 3 informa) |
| `CMSAAS_KEYSET_RESERVE_PUBLIC_KEY` | idem, da raiz de reserva | vazio |

## Onde o `build.sh` grava o clone

O clone temporário fica em `$HOME/.cache/cmcrm-build/clone.XXXXXX` (ou em `$CMCRM_BUILD_DIR`) e o próprio script o apaga ao sair. Antes ele usava `/tmp`; desde 03/12/2026 o `/tmp` do host é isolado por sessão ssh e some quando a sessão fecha. Se o build roda em segundo plano (`nohup`, `&`) e a sessão que o iniciou fecha, o `/tmp` levava o clone junto. Regra de uso: rode o script inteiro dentro de UMA chamada ssh (ou em segundo plano com o log também fora de `/tmp`, por exemplo `$HOME/build-<commit>.log`).

## Por que o builder precisa ser `docker-container`

O laudo da auditoria comercial registrava que "o host de desenvolvimento é um LXC e não
constrói imagem Docker". **Isso está errado** — medido ao vivo em 18/09/2026. O que falha é
só o caminho do driver `docker` clássico (o builder chamado `default`): o daemon tenta
carregar o perfil `docker-default` do AppArmor para o container do build, e o LXC não tem
privilégio de policy admin para isso:

```
apparmor_parser: Access denied. You need policy admin privileges
```

O driver `docker-container` do `buildx` não bate nessa parede porque o BuildKit roda DENTRO
de um container comum (sem pedir aquele perfil específico) em vez de dentro do daemon. Um
builder desse driver já constrói e roda imagem neste host sem tocar em AppArmor, no daemon ou
no LXC — não é um contorno frágil, é o caminho suportado pelo próprio Docker para hosts com
essa restrição.

`build.sh` nunca usa o builder `default`: ele confere se o builder de `$BUILDER_NAME` existe
(`docker buildx inspect`) e, se não existir, cria um do driver `docker-container`
(`docker buildx create --name "$BUILDER_NAME" --driver docker-container`). Não é preciso
nenhum passo manual antes de rodar o script pela primeira vez.

**Não conclua de novo que "este host não constrói"** — a conclusão certa, provada, é: o
driver `docker` clássico não constrói aqui, o driver `docker-container` do buildx constrói.

## Por que a chave pública do CMSaaS é ARG de build, não configuração de deploy

Prontidão comercial (19/09/2026): a demonstração do CMCRM apontada para o CMSaaS demo
(`192.168.3.138`) autenticava o heartbeat e recebia a licença, mas a assinatura Ed25519
**nunca verificava**, e o worker descartava a licença — comportamento CERTO, não um bug: os
dois lados mediram o mesmo canonical JSON, então a causa só podia ser um par de chaves
diferente. `saasmanager-01` (produção) e o CMSaaS demo assinam com pares distintos; o binário
do CMCRM só reconhecia a chave pública de produção, hardcoded em
`infra/temporal/src/platform/cmsaas-client.ts`.

A correção **não é** deixar essa chave configurável em tempo de execução (variável em
`worker.env`/compose, lida a cada heartbeat, como `CMSAAS_BASE_URL` já é). Se fosse, quem
controla a configuração do host do cliente controlaria a verificação inteira: bastaria apontar
`CMSAAS_BASE_URL` e `CMSAAS_LICENSE_PUBLIC_KEY` para um CMSaaS falso, com um par de chaves
próprio, para liberar módulo pago sem pagar — exatamente o ataque que a assinatura existe para
impedir. A chave IN-BINÁRIO é o que faz a demonstração deste bloqueador ter valor: ela provou
que uma licença de par errado é rejeitada, não aceita.

**Correção do que a primeira tentativa fez errado (19/09/2026):** a primeira versão desta
entrega fazia `Dockerfile.worker` gravar `CMSAAS_LICENSE_PUBLIC_KEY` do ARG numa variável de
ambiente DENTRO da imagem (`ENV`), lida por `cmsaas-client.ts` via `process.env` no
carregamento do módulo. **Isso não embutia nada**: `infra-temporal` roda por `tsx` (código
interpretado, nunca um `dist/` compilado) e `ENV` de imagem é sobrescrevível em runtime —
bastava um `-e CMSAAS_LICENSE_PUBLIC_KEY=...` no `docker run`/compose do host do cliente para
trocar a chave e fazer uma licença de um CMSaaS falso verificar. A prova veio da própria
demonstração: foi a chave hardcoded (não a ARG/ENV) que fez o CMCRM recusar a licença do
ambiente de demo.

A correção de verdade fixa o valor no único lugar que sobrevive a qualquer configuração de
deploy: o ARQUIVO FONTE, trocado DURANTE O BUILD. `cmsaas-client.ts` não lê `process.env` para
esta chave em nenhum caminho — o literal fica direto no código. `Dockerfile.worker` faz um
`sed` sobre esse arquivo fonte (depois do `COPY . .`, quando ele já existe na imagem),
trocando o literal de produção pelo valor do ARG `CMSAAS_LICENSE_PUBLIC_KEY`. Um `grep`
confere ANTES de trocar que o alvo bate com EXATAMENTE 1 ocorrência — a contagem usa
`| wc -l`, não `grep -c` (sem match, `grep -c` sozinho sai com status 1 e cortaria a cadeia de
`&&` antes do `if` de erro rodar) — e o `RUN` falha com mensagem clara se não bater, em vez de
gerar, em silêncio, uma imagem com a chave errada. Nenhum `worker.env` nem
`docker-compose*.yml` desta pasta declara essa variável — só quem reconstrói a imagem com um
`--build-arg` diferente muda a chave que aquele worker aceita, e depois do build não sobra
processo/variável de ambiente nenhum capaz de mudar o valor sem reconstruir. Cada imagem
continua confiando numa ÚNICA chave, escolhida no momento do build; o que muda é que agora
existe imagem separada por ambiente, em vez de uma chave só para todos.

**Sem chave de licença padrão (F3-1b6, 06/12/2026).** Cada imagem embute a pública do CMSaaS do
PRÓPRIO ambiente, e nenhum `build.sh`/`Dockerfile.worker` escolhe uma por você: sem a chave o build
falha (`build.sh` sai 6 antes de clonar; o `Dockerfile.worker` aborta antes do `pnpm install`).

| Ambiente | Como construir |
|---|---|
| CI / cliente / produção | `CMSAAS_LICENSE_PUBLIC_KEY=<pública de produção (Miami)>` (no CI, a variável do Forgejo do mesmo nome) |
| **Demo** | **SEMPRE** `CMSAAS_LICENSE_PUBLIC_KEY=<pública da demo>` (`key_vfuifq88l`) em toda publicação; `CMCRM_BUILD_DEV` **nunca** |
| dev (`cmcrm-dev-01`) | `CMCRM_BUILD_DEV=1 ./build.sh` (pública de dev, .102) |

    CMSAAS_LICENSE_PUBLIC_KEY="<chave pública base64 do CMSaaS de destino>" ./build.sh

Prova do mecanismo: `./test-build-key.sh` (sem variável → sai ≠ 0; com variável → o sha256 resolvido é o da
variável). Prova na imagem: o sha256 do literal em `cmsaas-client.ts` dentro dela (o `build-sign-worker.yml`
confere isso contra a variável a cada build).

## O filtro de build tem que seguir as dependências do serviço, não as de outro pacote

Achado real numa instalação em host limpo (18/09/2026), não no build: `cmcrm-worker:43089c0`
subiu, entrou em crash-loop e morreu com
`Error [ERR_MODULE_NOT_FOUND]: Cannot find module
'/workspace/production/infra/temporal/node_modules/update-plan/dist/index.js'`. O build da
imagem tinha passado limpo — **build verde não é artefato que funciona**, só apareceu porque
alguém instalou de verdade.

A causa era o filtro do `RUN pnpm ... build` do `Dockerfile.worker`: `--filter db... build`
compila `db` e as dependências **de `db`** (`integrations-security`), não as dependências do
pacote que a imagem realmente roda. O worker é o pacote `infra-temporal`, e ele importa de
**quatro** pacotes de workspace com `dist/` (`ai-gateway`, `db`, `integrations-security`,
`update-plan`) — o filtro antigo cobria só dois dos quatro. `update-plan` quebrou primeiro em
runtime; `ai-gateway` quebraria em seguida, do mesmo jeito.

Correção: `--filter infra-temporal^... build`. O sufixo `^...` seleciona só as
**dependências** do pacote informado, nunca o próprio pacote — necessário aqui porque
`infra-temporal` não tem script `build` (roda via `tsx`, não vira `dist/`). Se `infra-temporal`
ganhar novas dependências de workspace com build próprio, este filtro já as pega sem precisar
enumerar nome por nome; se ganhar um script `build` próprio, o filtro muda para `infra-
temporal...` (sem o `^`), incluindo o próprio pacote.

**Lição para o `Dockerfile.api` e qualquer imagem futura:** o filtro de build tem que
acompanhar as dependências reais do pacote que a imagem executa, não as de um pacote vizinho
que "parece" cobrir o caso. `pnpm --filter <pacote>... build` builda o pacote citado; só
`--filter <pacote>^... build` pega as dependências sem o pacote.

