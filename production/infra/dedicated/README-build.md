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

