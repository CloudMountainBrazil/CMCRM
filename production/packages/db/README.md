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

## Build stale de `dist/` mascarando o typecheck de `apps/api`

`apps/api` (e outros consumidores do workspace) importam os tipos de `db` via
`dist/index.d.ts` (`package.json` `"types"`), **não** de `src/types.ts` direto. Se
outra sessão rodou `pnpm --filter db run build` numa branch mais avançada (ex.: com uma
coluna nova de uma migration ainda não mergeada), o `dist/` gerado fica *à frente* do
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
