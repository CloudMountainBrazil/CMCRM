# Saneamento para produção — Fase 4 do doc 21, 22/08/2026

Os três `.sql` deste diretório são os scripts **exatos** que rodaram contra `cmcrm_prod` em
`cmcrm-dev-01` em 22/08/2026. Ficam versionados pelo mesmo motivo dos da Fase 8 do doc 19 e da
limpeza de 21/08: são a prova do escopo removido, são reexecutáveis (idempotentes — os alvos não
existem mais) e são o registro do método.

**Autorização**: o dono confirmou a lista de preservação no passo 1 desta fase, antes de qualquer
`DELETE`, com o inventário por tenant à vista.

## Resultado

| | antes | depois |
|---|---|---|
| banco `cmcrm_prod` | **36 MB** | **25 MB** |
| organizações | **320** | **2** |
| usuários | **391** | **4** |
| `taxonomy_terms` | 10.560 | 66 |
| `stages` | 2.244 | 14 |
| `permission_profiles` | 1.605 | 10 |
| `approval_tiers` | 960 | 6 |
| `communications` | 281 | 3 |
| `communication_messages` | 546 | 7 |
| `opportunity_stage_history` | 460 | 28 |
| `audit_log` | 15.027 | **255** |
| realm `cmcrm`: usuários | **3.726** | **3** |
| realm `cmcrm`: organizações | **3.028** | **2** |

Os dois tenants de trabalho sobreviveram inteiros: CloudMountain (2 usuários, 5 empresas, 8
oportunidades, 176 linhas de trilha) e CMCRM Dev (2 usuários, 3 empresas, 2 oportunidades, 79
linhas), com `admin@cmcrm-dev.test` ativo — a conta com TOTP que a suíte dirige. O login real por
Keycloak foi exercitado DEPOIS da limpeza dos dois lados e passou.

## O critério, e por que ele mudou desde 21/08

A limpeza de 21/08 casava um **padrão de nome** (10+ dígitos seguidos, o carimbo epoch que a
suíte gera por rodada). Aqui isso não serviria: **18 das 318 organizações removidas foram
nomeadas por gente** — "Painéis doc 21 doc21f1", "Espera e contato doc 21 f3v4" — e nenhum padrão
as pegaria. Ficariam para trás, e um critério que só limpa metade não é critério.

O critério desta fase é o inverso: **lista explícita de PRESERVAÇÃO, o complemento sai**. Uma
denylist erra em favor da destruição (basta um tenant real com nome infeliz); uma allowlist erra
em favor da preservação. A proteção que o padrão de nome dava — um tenant real futuro que ninguém
lembrou de listar — foi substituída pela **trava 1 da Fase A**: o total de organizações tem de ser
exatamente o que o dono aprovou (320). Um tenant criado entre a aprovação e a execução aborta a
transação em vez de sair calado junto com o lixo.

## O Keycloak, que nenhuma limpeza anterior tinha tocado

`POST /organizations/bootstrap` cria a organização e o administrador **no Postgres E no realm**.
As limpezas anteriores só olharam o Postgres, então o realm carregava o acumulado de todas as
rodadas desde sempre: **3.726 usuários e 3.028 organizações**, contra 391 e 320 no banco. A
diferença é a medida de quantas rodadas de suíte passaram por aqui sem que ninguém olhasse esse
lado.

A remoção foi por Admin API, com `apps/api/scripts/purge-test-tenants.ts`. A lista de preservação
do realm é **derivada do Postgres** (preserva quem tem conta num tenant preservado) — manter uma
segunda lista à mão seria uma segunda chance de errar.

## O que uma trava pegou, e o defeito que ela revelou

A primeira execução da purga do realm removeu os 3.723 usuários e então **falhou com `401` na
remoção das organizações**: o token de admin do realm `master` vive 60 segundos e a operação fazia
6.749 chamadas.

O que torna isso mais que um contratempo: `AdminClient.request()` devolve o status em vez de
lançar — deliberado, porque vários chamadores tratam `404` como "não existe". Numa remoção em
massa esse contrato vira armadilha: sem verificação, os `401` seguintes contariam como sucesso e o
relatório final diria "3.026 organizações removidas" sobre um realm intacto. A correção tem duas
partes, e as duas importam: renovação periódica do token (para não expirar) e `assertOk` (para que
um erro que passe assim mesmo pare o script em vez de virar sucesso silencioso).

## Sobre RLS, e por que as contagens aqui são confiáveis

As tabelas têm `force row level security`, e as policies comparam `organization_id` com
`current_org_id()`. Sem `app.current_org_id` na sessão, a comparação é nula e **um `DELETE` afeta
zero linha sem erro nenhum** — `DELETE 0`, indistinguível de sucesso.

Isso não afetou esta operação porque `cmcrm_migrator` é **superusuária** e bypassa RLS
(verificado, não presumido: sem contexto de tenant ela enxerga as 320 organizações). Mas os
scripts não dependem disso: cada fase confere a contagem afetada e o estado depois, e é a
verificação que garante o resultado, não o privilégio da role.

O mesmo fato tem o sinal trocado no **exportador**: `DataExportService` não filtra por
`organization_id` em lugar nenhum e confia na RLS para recortar o tenant. Exportar com a role
migrator produziria um arquivo do tenant A **com o dado de todos os outros dentro**.
`apps/api/scripts/export-tenant.ts` recusa rodar nesse caso, e a recusa é testada.

## O método, na ordem em que foi seguido

1. **Inventário** — contagem por tenant das 20 organizações sem carimbo epoch, agregado das 300
   com carimbo, mapa das 67 FKs para `organizations` (todas `on delete cascade`, incluindo as três
   tabelas estreadas pela Fase 3), e o inventário dos dois lados do Keycloak.
2. **Aprovação do dono** sobre a lista de preservação, com o inventário à vista.
3. **Backup em duas camadas**, ambas antes de qualquer `DELETE`:
   - `pg_dump -Fc -Z6` do banco inteiro — 3,0 MB, 74 tabelas com dados,
     `sha256 59eefcdba6a614251b0a9cb867d40d8508d91485e5010727690d6b07c5cfe96e`;
   - export por tenant pelo `DataExportService` do produto (366 e 150 linhas, 61 tabelas),
     **reimportado num banco descartável com o checksum conferindo** — que é onde apareceram os
     bugs do importador descritos abaixo.
4. **Ensaio com `ROLLBACK`** — cada fase rodou primeiro terminando em `ROLLBACK`, com o corpo
   verificado idêntico (`diff`) ao da execução real. Os números do ensaio bateram com os da
   execução nas três fases.
5. **`COMMIT`**, com `vacuum (full, analyze) audit_log` entre a Fase A e a B, e
   `vacuum (analyze)` no fim. Nunca `vacuum full` no banco inteiro.
6. **Keycloak** por Admin API, com a lista derivada do Postgres.
7. **Verificação** — login real com TOTP pelo navegador, e as 8 telas dos painéis abrindo com o
   tenant preservado, sem resposta 5xx e sem erro de console.

## Por que três fases, e não uma

Herdado da medição de 21/08, e a razão continua de pé: `audit_log.actor_user_id` referencia
`users` e **não tem índice** (os quatro índices da tabela são `id`,
`(organization_id, created_at)`, `request_id` e `trace_id` — reconferido em 22/08). Cada usuário
removido em cascata força uma varredura sequencial da `audit_log`. Apagar as linhas antes na mesma
transação não resolve: elas continuam **fisicamente** na tabela até um `vacuum`, e `vacuum` não
roda dentro de transação.

Com 15 mil linhas a Fase B levou 1,5s — o número de hoje não justificaria a separação. O método
sim: é ele que fica versionado, e é ele que segura quando a tabela voltar a crescer.

1. **Fase A** — `fase-a-audit.sql`: a trilha das organizações que saem (14.772 linhas). Seguida de
   `vacuum (full, analyze) audit_log`.
2. **Fase B** — `fase-b-orgs.sql`: as 318 organizações; as outras 67 tabelas saem por
   `on delete cascade` (1,5s).
3. **Fase C** — `fase-c-audit.sql`: a auditoria que a **própria remoção** gerou (16.507 linhas — os
   triggers `audit_log_capture` registram cada `DELETE` em cascata).

## Os dois bugs que o backup encontrou

O export/import nunca tinha sido exercitado contra um tenant **real**. Foi, e quebrou duas vezes:

1. **Drift de schema** — `users.is_master_email` existe no banco e **não existe em migration
   nenhuma desta branch**. As migrations `0064_master_email` e `0065_readai_calendar_match` estão
   aplicadas em `cmcrm_prod` mas vivem só em branches `eng/*` que nunca chegaram a `master`. Um
   banco criado a partir das migrations do repo **não reproduz o schema desta instalação** — o
   import falha, e um deploy limpo falharia igual. Está no §4.3 como pendência aberta; a prova de
   backup foi feita restaurando o schema real do próprio dump.
2. **Ciclo de FK sem tratamento** — `companies.economic_group_id` aponta para `economic_groups`
   (posição 30 da ordem de import) e `economic_groups.controlling_company_id` aponta de volta para
   `companies` (posição 4). Não há ordem topológica possível, e o importador só adiava as colunas
   de `users`. O teste de ida e volta não pegava porque o tenant sintético dele não tem grupo
   econômico ligado a empresa — só um tenant real tem. A varredura sistemática que a correção
   motivou achou **mais dois** vínculos na mesma situação, ainda não estourados:
   `people.reports_to_person_id` e `sales_targets.parent_target_id`. Os três foram corrigidos
   junto, generalizando o mecanismo que existia só para `users`.

## O que NÃO foi tocado, e por quê

- **A trilha dos dois preservados** (255 linhas). Auditoria de tenant real não entra em limpeza.
- **As contas de serviço do realm.** Ficam fora do escopo explicitamente no script — na prática a
  Admin API não as devolve em `/users`, mas depender de comportamento não documentado para não
  apagar a credencial da própria aplicação seria uma aposta ruim.
- **O banco do Temporal** e os **traces do Tempo**, os maiores consumidores de disco do host.
  Continuam fora de escopo, com método próprio (retenção é configuração, não `DELETE`), como já
  registrado em 21/08.
- **O tenant `CMCRM Dev`**, que a Fase 4 cogitava remover. Fica: é onde vive a conta com TOTP que
  a suíte dirige. Só sai com autorização explícita do dono.

## A causa raiz, e o que passou a existir por causa dela

A suíte e2e aponta para a stack de **desenvolvimento** (`:5173`/`:3000` → `cmcrm_prod` na 5545), e
não para o `cmcrm-test-postgres` dedicado da 5546. 49 dos specs chamam
`POST /organizations/bootstrap`, nenhum remove o que criou. Só a Fase 3 encheu 9 vezes numa tarde.

Das três saídas avaliadas, o dono escolheu a **purga periódica**. As outras duas foram medidas e
descartadas por motivos concretos, não por preguiça:

- **apontar a suíte para a 5546** exigiria API e web dedicados contra ela **e um Keycloak de teste
  com realm próprio** — sem ele, o bootstrap continuaria enchendo o realm e a limpeza resolveria
  só metade;
- **teardown por spec** esbarra em duas paredes: não existe rota de remoção de organização (e o
  bootstrap já é a única rota sem sessão do produto — criar uma rota destrutiva ao lado dela é
  superfície nova), e o runner não tem credencial de banco, deliberadamente. Além disso as specs
  de captura do doc 21 **reaproveitam** o tenant entre execuções, e um teardown cego quebraria
  essa propriedade.

O custo da escolha é conhecido e está aceito: **o lixo existe entre duas execuções do timer.**

O que passou a existir:

- `apps/api/scripts/purge-test-tenants.ts` — a purga dos dois lados, com ensaio por padrão;
- `infra/data-cleanup/preserve-tenants.txt` — a lista de preservação, versionada;
- `infra/data-cleanup/purge-e2e-tenants.sh` — o envelope que junta os dois `.env`;
- `infra/data-cleanup/systemd/` — `cmcrm-purge-e2e.timer`, semanal (segunda, 04:00), instalado e
  exercitado uma vez sob systemd.

⚠ **Criou um tenant que deve sobreviver? Acrescente o id em `preserve-tenants.txt`, no mesmo
commit.** O timer não pergunta.
