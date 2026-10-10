# ADR 0002 — PostgreSQL 18 + RLS multi-tenant, Kysely, busca (FTS/trgm), auditoria e pgvector

**Status:** aceito
**Data:** 04 de agosto de 2026
**Spike:** Gate E, Spike 2 (`docs/CMCRM_09_PLANO_GATE_E_E_OPERACAO_v1.0.md` §3, Grupo 1 — Fundação) — critério de prova em `docs/CMCRM_06_INVESTIGACAO_E_DECISAO_DE_STACK_v1.0.md` §22 (Spike 02). Busca full-text e auditoria de negócio já fechadas como escopo obrigatório por `docs/CMCRM_07_REGISTRO_DE_DECISOES_v0.1.md` §2.19 (04/08/2026) — este spike as implementa e prova, não decide se entram.

---

## 1. Contexto

Este é o primeiro spike do Grupo 1 — Fundação (doc 09 §3): bloqueia Keycloak (Spike 3), Temporal (Spike 4) e todos os grupos seguintes, porque o modelo de dados multi-tenant é a base sobre a qual identidade e workflows duráveis se apoiam. Diferente do Spike 1 (que comparou duas tecnologias concorrentes), aqui o doc 06 §7 já havia escolhido PostgreSQL 18 + RLS + Kysely como baseline candidata — este spike não é sobre escolher entre alternativas, é sobre **provar que a baseline funciona de verdade**, com código real rodando, antes de autorizar o Gate F a construir os 26 módulos de produção (doc 06 §3.1) em cima dela.

O CMCRM até este spike só tem o protótipo navegável do Gate D (tela navegável de validação do Gate E) — nenhum backend real existe. Este spike não constrói o backend do Gate F; constrói um protótipo técnico isolado (o spike de banco de dados do Gate E, fora do build do app) que valida cada critério do doc 06 §22 com Postgres real, RLS real, dados reais — não é leitura de documentação nem um schema vazio.

## 2. Critérios avaliados (doc 06 §22, Spike 02)

Contexto de organização; queries; migrations; RLS; pooling; jobs; testes; pgvector; FTS; performance.

## 3. Investigação técnica realizada

Código no spike de banco de dados do Gate E (README lá aponta de volta para este ADR). Ambiente: Postgres real rodando em container Docker isolado (`cmcrm-spike02-postgres`, rede/porta/volume próprios — nunca o `twenty-db-1` do TwentyCRM de referência já rodando no mesmo host), não simulado, não em memória.

### 3.1 Ambiente

- Imagem `pgvector/pgvector:pg18` → **PostgreSQL 18.4** real (não uma versão aproximada).
- Extensões instaladas e usadas de verdade: `pg_trgm 1.6`, `unaccent 1.1`, `vector 0.8.6`.
- Achado de infraestrutura: as imagens oficiais do Postgres mudaram a convenção de volume a partir da 18 — `/var/lib/postgresql` (diretório pai), não mais `/var/lib/postgresql/data`. O `docker-compose.yml` com o mount antigo falha o healthcheck com um erro explícito do próprio Postgres explicando a mudança; corrigido no compose deste spike.
- Duas roles Postgres, nunca uma só: `cmcrm_migrator` (dono dos objetos, roda migrations, é o `POSTGRES_USER` do container — superuser) e `cmcrm_app` (`LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS`, criada por `scripts/bootstrap-roles.ts`, nunca dona de tabela). Isto não é só boa prática — é o que torna o teste de RLS válido: superuser e dono de tabela **sempre** ignoram RLS no Postgres, mesmo com `FORCE ROW LEVEL SECURITY`. Um teste automatizado (`rls-isolation.test.ts`) verifica em tempo de execução que `cmcrm_app` não é superuser nem dono — se algum dia isso regredir, a suíte inteira perde validade e o teste avisa.

### 3.2 Contexto de organização + RLS

Cada tabela de tenant (`organizations`, `users`, `companies`, `audit_log`, `company_embeddings`) tem `alter table ... enable/force row level security` e políticas por comando (`select`/`insert`/`update`/`delete`) comparando `organization_id` contra `current_org_id()` — uma função SQL que lê `current_setting('app.current_org_id', true)` (não lança erro se a GUC nunca foi setada, devolve `NULL`, e `organization_id = NULL` nunca é verdadeiro — falha fechado por padrão).

`organizations` é a única exceção estrutural: como ela **é** o tenant (não tem `organization_id` próprio), só tem política de `select`; criação de organização é operação privilegiada da role `cmcrm_migrator` (dona da tabela, ignora RLS), nunca da `cmcrm_app` — reflete doc 06 §7.6 ("service account sem confiar em tenant recebido do body").

O helper `src/tenant-context.ts` (`withTenant()`) é o único ponto de entrada usado pelo app: abre uma transação Kysely e executa `select set_config('app.current_org_id', $1, true)` — nunca `SET LOCAL app.current_org_id = '${orgId}'` concatenado (doc 06 §7.2: "nenhuma string SQL montada com entrada"), porque `SET LOCAL` puro não aceita bind parameter.

**Prova de isolamento real** (`test/rls-isolation.test.ts`, 7 testes, 2 tenants de teste com dados reais):

- cada tenant só vê suas próprias empresas em query normal;
- **bug simulado**: uma query da aplicação sem nenhum `.where(organization_id)` — exatamente o erro que um dev cometeria — ainda assim não retorna nenhuma linha do outro tenant;
- sem contexto de tenant setado (`current_org_id()` = `NULL`), a query devolve 0 linhas, nunca erro, nunca vazamento — falha fechada;
- `INSERT` com `organization_id` de outro tenant é **rejeitado** com erro de RLS mesmo com o contexto de sessão correto (simula bug de confiar no body da requisição);
- `UPDATE`/`DELETE` cross-tenant afetam **0 linhas** silenciosamente (comportamento correto de RLS — não é erro, é filtro).

### 3.3 Pooling — o critério que mais frequentemente é feito errado

`test/pooling-context.test.ts` prova duas coisas com um pool `pg.Pool({ max: 1 })` (força reuso da mesma conexão TCP física entre transações, o pior caso de connection pooling):

1. **`withTenant()` é seguro** mesmo forçando reuso de conexão — duas transações sequenciais de tenants diferentes, mesma conexão física, cada uma só vê seus próprios dados.
2. **Prova do perigo, reproduzida de verdade, não só descrita**: um teste dedicado abre uma conexão do pool, seta o contexto com `set_config(..., false)` (nível de **sessão**, não `true`/local — o bug clássico de usar `SET` simples), faz commit e libera a conexão sem resetar. A "próxima requisição" (outra transação, sem setar contexto nenhum) reusa a mesma conexão física (pool de tamanho 1) e **enxerga o tenant da requisição anterior** — vazamento real e determinístico, não hipotético. É exatamente por isso que `withTenant()` usa `set_config(..., true)`: o valor é limpo automaticamente no fim da transação (commit ou rollback), então a conexão volta "limpa" ao pool.

### 3.4 Jobs fora de contexto HTTP

`src/jobs/reconciliation-job.ts` reaplica o mesmo `withTenant()`, recebendo só um `organizationId` (como um worker real receberia de uma fila/agendamento) — sem `req`, sem sessão, sem cookie. Executado de duas formas: dentro da suíte de testes (`jobs-and-audit.test.ts`) e como script standalone (`pnpm job:simulate <organizationId>`, rodado de verdade contra o tenant `acme` semeado). RLS funcionou identicamente — a garantia não está em nenhum middleware de request, está na transação Postgres, que é o critério backend-first do doc 09 §1.

### 3.5 Migrations

**Decisão: usar o migrator nativo do Kysely** (`kysely/migration`, `Migrator` + `FileMigrationProvider`), não uma ferramenta externa como `node-pg-migrate`. Motivo: doc 06 §7.2 já decidiu Kysely como query builder; usar seu migrator nativo evita uma segunda ferramenta/dependência para o mesmo trabalho, mantendo migrations como TypeScript revisável com `up`/`down` explícitos e SQL cru via `sql` tag quando necessário (RLS, roles, triggers — nada disso tem representação no schema builder do Kysely, então é raw SQL mesmo, como o doc 06 §7.2 prevê: "consultas complexas em módulos dedicados").

Achado real (não documentado no doc 06, que só citava "Kysely" genericamente): na versão instalada (0.29.4), `FileMigrationProvider`/`Migrator` **não são mais exportados pelo pacote raiz** `kysely` — precisam vir de `kysely/migration`. `import { Migrator } from "kysely"` falha em runtime com `SyntaxError` explícito. Corrigido em `scripts/migrate.ts`.

**Rollback provado, não assumido**: `pnpm migrate:down` reverteu a migration `0006_company_embeddings` sozinha (tabela sumiu do `\dt`, as outras 5 permaneceram); `pnpm migrate:up` reaplicou; `pnpm migrate:down-all` reverteu as 6 em sequência até restar só as tabelas de controle do Kysely.

Achado operacional relevante: `migrateToLatest()` roda **todas** as migrations pendentes numa única transação por padrão — se uma falhar no meio (como aconteceu durante o desenvolvimento deste spike, ver §3.7), **todas** as anteriores da mesma execução são revertidas junto, mesmo as que o log mostrou como `[ok]`. Isso é uma propriedade desejável (migração parcial nunca fica em estado inconsistente), mas exige entender que o array de resultados reflete "o que foi tentado", não "o que foi commitado" quando há erro na mesma leva.

### 3.6 Auditoria de negócio (doc 07 §2.19)

Trigger `after insert or update or delete on companies` grava em `audit_log` (`organization_id`, `actor_user_id` — nulo para jobs de sistema, `action`, `entity_table`, `entity_id`, `changes` em JSONB com `old`/`new`). Imutabilidade garantida em duas camadas: RLS sem política de `update`/`delete` (nega por omissão) **e** `GRANT` só de `select, insert` para `cmcrm_app` — testado explicitamente (`jobs-and-audit.test.ts`): tentativas de `UPDATE`/`DELETE` em `audit_log` pela role de aplicação falham com `permission denied`.

**Bug real encontrado e corrigido**: a primeira versão do schema tinha `audit_log.organization_id` com `references organizations.id on delete cascade`. Ao apagar uma organização de teste, o cascade apaga as `companies` daquele tenant, o que dispara o trigger de auditoria, que tenta inserir uma linha em `audit_log` referenciando a mesma organização que está sendo apagada **na mesma transação** — `violates foreign key constraint audit_log_organization_id_fkey`, reproduzido de forma determinística. Correção: `audit_log.organization_id` **não tem FK** para `organizations`. Isto não é só um workaround — é o padrão correto para ledgers de auditoria/compliance, que normalmente precisam sobreviver ao ciclo de vida da entidade que descrevem (uma trilha de auditoria não deveria depender de o registro operacional ainda existir). Documentado no código da migration `0005_audit_log.ts`.

### 3.7 Busca full-text (FTS) e similaridade (pg_trgm + unaccent)

`unaccent()` é `STABLE`, não `IMMUTABLE` (a busca de dicionário pode mudar em runtime), então não pode ser usada direto em índice de expressão nem coluna `GENERATED`. Solução padrão: função wrapper `f_unaccent(text)` fixando o dicionário e se declarando `IMMUTABLE` (seguro porque o dicionário nunca troca em produção).

**Dois bugs reais encontrados e corrigidos, ambos só aparecem no contexto de `CREATE INDEX`, não em uso normal da função**:

1. `select unaccent('unaccent', $1)` dentro do wrapper falhava com `function unaccent(unknown, text) does not exist` — mas só ao criar o índice `gin (f_unaccent(name) gin_trgm_ops)`; uma chamada direta a `f_unaccent()` fora de índice funcionava. Causa: `CREATE INDEX` faz *inlining* de funções SQL `IMMUTABLE` na hora de construir o índice, e a resolução de nomes durante esse inlining não usa o mesmo `search_path` da sessão (endurecimento pós-CVE-2018-1058 contra sequestro de `search_path`).
2. Corrigido o primeiro problema com cast explícito (`'unaccent'::regdictionary`), surgiu um segundo erro — `function unaccent(regdictionary, text) does not exist`, mesmo a função existindo (`\df unaccent` confirmava as duas sobrecargas). Só resolvido qualificando **função e literal**: `public.unaccent('public.unaccent'::regdictionary, $1)`.

Sem esse schema-qualificação completa, qualquer índice de expressão sobre `unaccent`/`pg_trgm` neste Postgres 18 falha silenciosamente na hora errada (só em `CREATE INDEX`, não em uso normal) — achado que vale para qualquer módulo futuro do Gate F que use os mesmos padrões de busca.

**Prova funcional** (`test/fts-trgm.test.ts`, 3 testes, dados com acento/cedilha reais — "Café Bom Dia", "Robótica"):

- FTS encontra `'robotica'` (sem acento) contra `'Robótica'` indexado;
- busca por segmento não vaza empresa de outro tenant com o mesmo segmento (RLS + FTS compostos);
- `pg_trgm` tolera erro de digitação/falta de acento (`'Cafe Bom Dia'` → acha `'Café Bom Dia Atacado'`, não confunde com `'Café Bom Dia Sul'` de outro tenant).

### 3.8 pgvector (uso futuro — memória/embeddings dos agentes, doc 06 §11)

Tabela `company_embeddings` (1536 dimensões — compatível com `text-embedding-3-small`, maior candidato realista entre os adapters do doc 06 §11.2; troca de modelo no futuro é migração de coluna, não replanejamento de schema), índice HNSW (`vector_cosine_ops`, preferido a IVFFlat porque não exige treinar contra volume mínimo) e RLS igual às demais tabelas.

**Prova mais rigorosa que "a busca retorna resultado"**: o teste (`test/pgvector.test.ts`) monta de propósito um vetor no tenant B que é o **match global mais próximo possível** (distância coseno 0 contra o vetor de consulta) e confirma que a busca ANN escopada ao tenant A nunca o retorna — mesmo sendo, comprovadamente (o teste consulta e confirma a distância 0 do lado do tenant B), o melhor resultado que uma busca global ingênua encontraria. RLS filtra *depois* do ranking por similaridade ser semanticamente calculado, não antes — e o resultado final está correto mesmo assim.

### 3.9 Performance com volume realista

Volume semeado (`pnpm seed:volume`, `scripts/seed-volume.ts`): **5 tenants × 30.000 empresas = 150.000 linhas em `companies`**, **150.032 linhas em `audit_log`** (via trigger, automático), **5.000 embeddings** (1.000 por tenant) — não um schema vazio. Tempo de seed: ~5s por tenant para as empresas, ~5–7s por tenant para os embeddings, total ~55s no host (`cmcrm-dev-01`, 8 GB RAM).

Tamanhos reais pós-carga: `companies` 82 MB, `audit_log` 109 MB, `company_embeddings` 80 MB (dos quais o índice HNSW sozinho é 39 MB para 5.000 vetores de 1536 dimensões — dado real para dimensionar capacidade quando o volume de embeddings de produção for decidido).

`EXPLAIN (ANALYZE, BUFFERS)` real contra o tenant `perf-tenant-1` (30.000 empresas), resultado completo no spike de banco de dados do Gate E (`perf/RESULTS.md`):

| Consulta | Plano | Tempo real |
|---|---|---|
| Listagem paginada (tela Empresas) | Index Scan em `companies_org_created_idx` | 0,2 ms |
| FTS termo comum ("logistica", ~1/4 das linhas) | Seq Scan (correto — termo pouco seletivo) | 0,13 ms |
| FTS por CNPJ exato (1 linha) | Bitmap Heap Scan via índice de organização + filtro | 8 ms |
| Trigram termo comum ("Acme Comercio") | Index Only Scan (org) + filtro trigram | 137–150 ms |
| Trigram nome exato de 1 empresa | Index Only Scan (org) + filtro trigram | 151 ms |
| Busca semântica pgvector (HNSW, ANN) | Bitmap Heap Scan via índice de organização + HNSW | 7–12 ms |
| Trilha de auditoria (tela 360) | Index Scan em `audit_log_org_created_idx` | 0,04 ms |

Achado honesto que vale registrar: mesmo após `ANALYZE` (necessário — sem isso o planner usa estatísticas obsoletas pós-`COPY`/insert em massa, item que precisa entrar no pipeline de seed/migração de produção), o planner **não combina** o índice B-tree de `organization_id` com os índices GIN (`pg_trgm`/FTS) via `BitmapAnd` nos casos testados — prefere escanear via o índice de organização e aplicar o filtro de busca depois, mesmo em consultas seletivas. Isso não é um bug: é uma decisão de custo do planner (ler ~1000 páginas de heap sequencialmente venceu, no cálculo dele, um `BitmapAnd` de dois índices neste volume/distribuição). O pior caso medido (busca trigram ampla, ~150 ms) ainda é aceitável para uma tela interativa, mas fica registrado como item de tuning a observar em volume de produção real — não bloqueante para este spike, que exigia provar "performance com volume realista", não otimizar cada plano.

### 3.10 Testes automatizados

`vitest` (mesma versão já usada em `apps/web`/`packages/design-system`/`packages/mock-data`, `4.1.10` — não uma versão isolada). 5 arquivos, **17 testes, todos passando**, todos contra Postgres real (nenhum mock de banco):

```
✓ test/jobs-and-audit.test.ts (3 tests)
✓ test/pooling-context.test.ts (2 tests)
✓ test/rls-isolation.test.ts (7 tests)
✓ test/pgvector.test.ts (2 tests)
✓ test/fts-trgm.test.ts (3 tests)
```

Reprodução: o `README.md` do spike de banco do Gate E documenta a sequência completa (`db:up` → `bootstrap:roles` → `migrate:up` → `seed:tenants` → `pnpm test`). `pnpm typecheck` (`tsc --noEmit`, mesmas `strict`/`noUncheckedIndexedAccess`/`noUnusedLocals` do `tsconfig.base.json` do monorepo) passa limpo.

## 4. Decisão

**Confirmar a baseline do doc 06 §7 — PostgreSQL 18 + RLS + Kysely — sem nenhuma mudança de stack**, com os seguintes padrões daqui para o Gate F (não é sugestão, é o contrato provado neste spike):

1. **Contexto de tenant** sempre via `withTenant()` (transação Kysely + `select set_config('app.current_org_id', $1, true)`), nunca `SET` de sessão, nunca string concatenada. Padrão a copiar tal qual para o backend real, não reinventar.
2. **RLS obrigatório e forçado** (`enable` + `force row level security`) em toda tabela com `organization_id`, com política por comando (`select`/`insert`/`update`/`delete`), nunca só `select`. A role de aplicação do backend real **precisa** ser `NOSUPERUSER NOBYPASSRLS` e não dona das tabelas — isto é um requisito de segurança testável (e testado), não uma sugestão de configuração.
3. **Migrations via `Migrator`/`FileMigrationProvider` nativos do Kysely** (`kysely/migration`), SQL revisável, `up`/`down` obrigatórios em toda migration.
4. **`pg_trgm` + `unaccent` + FTS nativo** entram desde já (doc 07 §2.19), com a função wrapper `f_unaccent` schema-qualificada exatamente como descrito em §3.7 — copiar o padrão, não repetir a investigação.
5. **`audit_log` sem FK para `organizations`** — ledger de auditoria independente do ciclo de vida do schema operacional.
6. **`pgvector` com HNSW/cosine** faz parte do schema desde já; decisão de modelo/dimensão de embedding real fica para o Spike 5 (AI runtime), mas o schema já suporta.
7. **`ANALYZE` após carga em massa** entra como etapa obrigatória de qualquer pipeline de seed/migração de produção (achado de §3.9).

## 5. Consequências

- Nenhuma migração de tecnologia é necessária — Postgres 18 + Kysely + RLS confirmados, reduz risco do Gate F.
- Débito técnico documentado, não bloqueante: tuning fino de índice combinado (organização + GIN) fica para quando houver volume de produção real para medir; a decisão de purga real de tenant (GDPR/hard delete) precisa de um fluxo deliberado (provavelmente desabilitando o trigger de auditoria explicitamente ou arquivando antes), não um `DELETE CASCADE` ingênuo — este spike só resolveu o cascade para o propósito de limpar tenants de teste.
- Dois achados de compatibilidade Postgres 18 (convenção de volume Docker; `search_path` durante inlining de `CREATE INDEX`) e um de API do Kysely 0.29 (`kysely/migration`) ficam registrados aqui para não serem redescobertos no Gate F.
- O código deste spike (banco de dados, Gate E) não é o backend de produção — é a evidência executável desta decisão. Fica no repositório como referência viva (mesmo padrão do trial removido no ADR 0001, mas aqui mantido porque a decisão foi *adotar*, não descartar).

## 6. Alternativas descartadas

- **node-pg-migrate** (ou outra ferramenta de migration externa) — descartada porque duplicaria uma capacidade que o Kysely já nativo já cobre (§3.5), sem ganho técnico demonstrado.
- **Prisma / Drizzle** como query builder — já descartadas em doc 06 §7.3/§7.4; este spike não encontrou motivo técnico para reabrir a decisão (RLS, migrations e SQL avançado continuam sendo os pontos fracos deles frente a Kysely).
- **IVFFlat** (pgvector) — preterido a HNSW por não exigir treinar o índice contra um volume mínimo antes de ficar útil, o que é uma vantagem operacional real quando o volume de embeddings de produção ainda é desconhecido (doc 06 §8.4 não define volume-alvo).

## 7. Registro de alterações

| Versão | Data | Alteração |
|---|---|---|
| 1.0 | 04/08/2026 | Primeira versão. Decisão: confirmar PostgreSQL 18 + RLS + Kysely como baseline. Validação com Postgres real (container isolado), 2 tenants de isolamento + 5 tenants/150 mil linhas de performance, 17 testes automatizados passando, 4 bugs reais encontrados e corrigidos (audit_log FK cascade, unaccent em índice de expressão × 2 variantes, API de migration do Kysely 0.29), EXPLAIN ANALYZE real, prova de vazamento de pooling reproduzida e corrigida. |
