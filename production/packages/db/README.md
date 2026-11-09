# packages/db

Migrations (Kysely) e bootstrap de roles do Postgres do CMCRM.

## Banco de teste compartilhado (porta 5546)

O container `cmcrm-test-postgres` (`docker-compose.test.yml`) usa `tmpfs` — os dados
não sobrevivem a um `down`. Ele é **compartilhado entre sessões/branches no mesmo host**
de dev. Se outra branch aplicou migrations que não existem na sua (ex.: você está em
`master` mas o banco tem uma migration de uma branch de feature ainda não mergeada),
`migrate:test:down-all` falha com `corrupted migrations: previously executed migration
X is missing` — o Kysely não consegue reverter uma migration cujo arquivo não está no
checkout atual.

**Antes de confiar no typecheck/testes locais**, se suspeitar de drift (migration
fantasma aplicada por outra sessão), resetar o banco do zero:

```
pnpm --filter db run db:test:reset
```

Isso derruba o container (descarta o tmpfs) e roda `test:setup` de novo — bootstrap de
roles + `migrate:test:up` — aplicando só as migrations presentes no checkout atual.
Nunca use `migrate:test:down-all` para consertar drift quando há migration ausente do
checkout: ele exige o arquivo da migration para gerar o down.

## Banco de teste por worktree (CMCRM-QAF2-INFRA)

O `container_name` (`cmcrm-test-postgres`), a porta (`5546`) e o nome do projeto Compose
(`cmcrm-test-db`, o `name:` no topo de `docker-compose.test.yml`) são fixos por padrão —
**nada muda para quem não define nada**. O problema só aparece quando duas worktrees/trilhas
(ex.: `qa-f2-cmcrm-t1` e `qa-f2-cmcrm-t2`) sobem o banco de teste ao mesmo tempo no mesmo
host.

**As TRÊS variáveis têm que mudar juntas** — `CMCRM_TEST_PG_PROJECT`,
`CMCRM_TEST_PG_CONTAINER_NAME` e `CMCRM_TEST_PG_PORT`. Trocar só `container_name`/porta e
deixar o nome do projeto igual NÃO isola nada: o Compose identifica "o container deste
serviço" pelo par (nome do projeto, nome do serviço — `postgres`), não só por
`container_name`. Com o projeto igual, o `docker compose up` de uma worktree reconhece o
container da OUTRA worktree como "a mesma instância desatualizada do serviço" e a RECRIA —
ou seja, destrói o container (e o `tmpfs`, dado de teste junto) que a outra trilha estava
usando. Isso aconteceu de verdade na F2 trilha 1 (08/11/2026): subir só com
`CMCRM_TEST_PG_CONTAINER_NAME`/`CMCRM_TEST_PG_PORT` novos, projeto igual, derrubou o
`cmcrm-test-postgres` padrão que a trilha 2 tinha no ar.

Para uma worktree rodar a sua própria instância, isolada, exporte ANTES de qualquer comando
`db:test:*`/`test:setup`/`test` desta worktree — porta e credenciais abaixo são as mesmas de
`.env.test`, só a porta muda, trocada em todas as `*_DATABASE_URL` de uma vez:

```
export CMCRM_TEST_PG_PROJECT=cmcrm-test-db-t2
export CMCRM_TEST_PG_CONTAINER_NAME=cmcrm-test-postgres-t2
export CMCRM_TEST_PG_PORT=5547
export MIGRATOR_DATABASE_URL=postgres://cmcrm_migrator:cmcrm_test_only_not_a_secret@127.0.0.1:5547/cmcrm_test
export APP_DATABASE_URL=postgres://cmcrm_app:cmcrm_test_app_not_a_secret@127.0.0.1:5547/cmcrm_test
export BOOTSTRAP_DATABASE_URL=postgres://cmcrm_bootstrap:cmcrm_test_bootstrap_not_a_secret@127.0.0.1:5547/cmcrm_test
export RETENTION_DATABASE_URL=postgres://cmcrm_retention:cmcrm_test_app_not_a_secret@127.0.0.1:5547/cmcrm_test

pnpm --filter db run db:test:up
pnpm --filter db run test:setup
pnpm --filter api run test
```

A rede (`cmcrm_test_db`, `name:` fixo no bloco `networks:`) não precisa ser parametrizada:
como o nome é explícito, o Compose a REUSA entre projetos diferentes em vez de recriar (só
avisa "exists but was not created for project ..." — sem efeito destrutivo, confirmado ao
testar os dois projetos ligados ao mesmo tempo).

Por quê funciona sem editar `.env.test` (arquivo commitado, continua valendo para quem não
exportou nada): o `dotenv` usado em `test/setup.ts` e nos scripts de `db` carrega
`.env.test` com `override: false` (padrão da lib) — uma variável já exportada no shell
NUNCA é sobrescrita pelo valor do arquivo. As guardas que abortam o teste se a URL não
apontar para a porta de teste (`test/setup.ts`, os specs de `infra/temporal/test/` e
`packages/db/test/migrations-roundtrip.spec.ts`) leem o mesmo `CMCRM_TEST_PG_PORT`, então a
guarda acompanha a porta exportada em vez de travar sempre em `5546`.

`CMCRM_TEST_PG_PROJECT`/`CMCRM_TEST_PG_CONTAINER_NAME`/`CMCRM_TEST_PG_PORT` só valem para o
`docker compose` subir o container; a URL de conexão (as quatro variáveis `*_DATABASE_URL`)
é quem decide a porta de verdade que a aplicação/testes usam — exporte as três junto com as
quatro, com o mesmo número de porta.

## Build stale de `dist/` mascarando o typecheck de `apps/api`

`apps/api` (e outros consumidores do workspace) importam os tipos de `db` via
`dist/index.d.ts` (`package.json` `"types"`), **não** de `src/types.ts` direto. Se
outra sessão rodou `pnpm --filter db run build` numa branch mais avançada (ex.: com uma
coluna nova de uma migration ainda não mergeada), o `dist/` gerado fica _à frente_ do
`src/` do seu checkout — e o `tsc --noEmit` de `apps/api` falha com um erro de tipo que
não existe no seu código-fonte (ex.: `Property 'X' is missing ... but required`), porque
está comparando contra um `Database` type de uma branch diferente. `dist/` é
gitignored, então `git status` não denuncia isso.

Se o typecheck do `api` falhar com uma propriedade que você não reconhece do seu
checkout, **antes de investigar código, reconstrua o pacote `db`**:

```
pnpm --filter db run build
```

Foi exatamente essa combinação (migration fantasma no banco de teste **+** `dist/`
stale de `db`) que causou o achado #9/§4.1 do doc 18 — nenhuma das duas causas era um
bug de código real.
