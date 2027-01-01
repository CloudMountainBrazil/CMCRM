# 07 — Prova

Comandos reais, rodados em 09/09/2026 contra `cmcrm-dev-01`, com a saída medida colada. Build verde não é prova — isto é.

## Banco de dados está de pé, com a estrutura esperada

```bash
ssh sakae@192.168.3.110 'docker exec cmcrm-dedicated-postgres psql -U cmcrm_admin -d cmcrm -c "SELECT version();"'
```
Saída medida: `PostgreSQL 18.4 (Debian 18.4-1.pgdg12+1) on x86_64-pc-linux-gnu, ...`

```bash
ssh sakae@192.168.3.110 'docker exec cmcrm-dedicated-postgres psql -U cmcrm_admin -d cmcrm -t -c "SELECT COUNT(*) FROM information_schema.tables WHERE table_schema='"'"'public'"'"' AND table_type='"'"'BASE TABLE'"'"';"'
```
Saída medida: `99`

## Migrações aplicadas batem com o disco (sem drift)

```bash
ssh sakae@192.168.3.110 'cd /home/sakae/projects/cmcrm/production && find packages/db/migrations -type f -name "*.ts" | wc -l'
```
Saída esperada: `85`

```bash
ssh sakae@192.168.3.110 'docker exec cmcrm-dedicated-postgres psql -U cmcrm_admin -d cmcrm -t -c "SELECT COUNT(*) FROM kysely_migration;"'
```
Saída esperada: `85`

Se os dois números não baterem, há drift — ver `02-DOMINIO.md` §5.

## RLS está ligada nas tabelas de domínio

```bash
ssh sakae@192.168.3.110 'docker exec cmcrm-dedicated-postgres psql -U cmcrm_admin -d cmcrm -c "SELECT relname, relrowsecurity FROM pg_class WHERE relname IN ('"'"'companies'"'"','"'"'opportunities'"'"','"'"'users'"'"');"'
```
Saída esperada:
```
   relname    | relrowsecurity
---------------+----------------
 companies     | t
 opportunities | t
 users         | t
```

## Contagem de rota da API bate com o que este pacote documenta

```bash
ssh sakae@192.168.3.110 'cd /home/sakae/projects/cmcrm/production && grep -r "@Get\|@Post\|@Put\|@Delete\|@Patch" apps/api/src --include="*.ts" | wc -l'
```
Saída esperada: `324`. Se divergir, `01-ARQUITETURA.md` §3 está desatualizado — recontar antes de confiar no número escrito lá.

## Suíte de teste existe e está no lugar declarado

```bash
ssh sakae@192.168.3.110 'cd /home/sakae/projects/cmcrm/production && find . -name "*.spec.ts" -type f -print | wc -l'
```
Saída esperada: `150` (contagem de arquivo `.spec.ts`, sem contar `.test.tsx` do web nem a suíte e2e separadamente — ver `01-ARQUITETURA.md` §8 para o total combinado).

**Não incluído aqui, por não ter sido executado nesta varredura**: rodar a suíte de teste (`pnpm test`), subir o `docker-compose.yml` do zero, ou rodar o build de produção (`Dockerfile.api`/`.web`/`.worker`). Esta varredura foi de leitura e consulta, não de execução — mandato de escrita, mas sem autorização para reiniciar serviço. Quem for verificar isso deve rodar os comandos acima e os de build/teste separadamente, e atualizar este arquivo com o resultado.

## `/api/ai-proxy/generate-text` em modo ferramentas é o contrato agnóstico — medido em 20/10/2026

ETAPA 3C (conversão do chat de agente para o contrato `messages[]`/`tools`, doc 20): antes de
qualquer edição, chamada real contra o CMSaaS, de `cmcrm-dev-01`, com `task_type` na raiz e
`messages`/`tools` sem `provider`/`model`:

```json
{"task_type":"assistente-comercial","messages":[...],"tools":[{"name":"get_weather","description":"...","parameters":{...}}]}
```

Saída medida (`POST /api/ai-proxy/generate-text`, HTTP 200):
```json
{"success":true,"text":"","tool_calls":[{"id":"call_SkhnVofHJ8IepYFRjRoznHpD","name":"get_weather","arguments":{"city":"Fortaleza"}}],"input_tokens":159,"output_tokens":88,"billed_cost_usd":0.000265}
```

Confirma: a rota devolve o formato PRÓPRIO do proxy (`{success, text, tool_calls, ...}`), nunca
o `choices[0].message` nativo da OpenAI que a rota `chat` devolve — quem consome precisa trocar
o PARSE da resposta, não só o envio. Sem `provider`/`model`/`cache` nenhum no corpo — ver
`08-PENDENCIAS.md` para o que isso custou em observabilidade.

## Loop de tool-calling do agente `assistente-comercial` concluindo via `generate-text` real

Mesma data, `runAgentToolLoop` (`infra/temporal/src/ai/agent-runtime.ts`, já convertido para o
contrato agnóstico) chamado direto, sem passar pela Activity, contra uma organização real de
`cmcrm-dev-01` (`CMCRM Auditoria Dev`), sem alvo e sem prompt — a pauta do dia. Dois passos: 5
tool calls paralelas (`list_my_open_tasks`/`list_my_leads`/`list_my_opportunities`/
`list_my_stalled_opportunities`/`list_my_pipeline_gaps`) seguidas de `no_action`:

```json
{
  "status": "concluido",
  "tokensInput": 1501, "tokensOutput": 696,
  "tokensCachedInput": 0, "tokensCacheWrite": 0,
  "provider": "openai", "model": "gpt-4o-mini",
  "pricingSource": "proxy", "costUsd": 0.002228,
  "toolTrace": [
    {"tool": "list_my_open_tasks", "args": {}},
    {"tool": "list_my_leads", "args": {}},
    {"tool": "list_my_opportunities", "args": {}},
    {"tool": "list_my_stalled_opportunities", "args": {}},
    {"tool": "list_my_pipeline_gaps", "args": {}}
  ]
}
```

`costUsd` veio de `billed_cost_usd` do proxy (campo real da chamada), não de cálculo local por
tabela de preço — `pricingSource: "proxy"` é novo (ver `model-catalog.ts`/`agent-runtime.ts`).
`tokensCachedInput`/`tokensCacheWrite` ficam sempre em 0 por este caminho: `generate-text` não
devolve informação de cache, só o campo acima prova — a visibilidade de cache passou para o
CMSaaS. `npx tsc --noEmit` limpo e as 3 suítes de teste do runtime de IA (`agent-runtime.spec.ts`,
`ai-runtime-fase2.spec.ts`, `agent-catalog-parity.spec.ts`, 15 testes) e a suíte completa de
`infra/temporal` (113 passed, 2 skipped pré-existentes) verdes depois da conversão.

## ETAPA 3D — laço `AI_PROVIDERS` removido, `ai_runs.provider`/`model` nulos, medido pelo worker reiniciado (20/10/2026)

Worker reiniciado depois da remoção (`activities.ts`, commit `a8e2d54`): grupo antigo (PGID
`3178158`, de pé desde 08:18:22, 7 processos) terminado com `kill -TERM -3178158` (SIGTERM ao
grupo, log confirmou `Worker state changed → DRAINING → DRAINED → STOPPED`, nunca `pkill -f`).
Novo grupo subido com `nohup pnpm temporal:worker >> /home/sakae/logs/dev-worker.log 2>&1 &
disown` a partir de `production/`: PGID `3197583`, 7 processos, log mostrou bundle de workflow
recompilado e `Worker state changed → RUNNING` às 08:39:07Z.

Prova pelo CORPO, não só pelo código — `POST /ai/agents/analise-ia/run` (mode `real`) contra a
API real por HTTPS (`API_DEV_HTTPS=true`, `https://192.168.3.110:3000/api`, conta de referência
`admin@cmcrm-dev.test`):

```json
{"runId":"e3b7f58c-9d45-44e5-a8ac-5b68e4921f46"}
```

Linha final de `ai_runs` (lida sob RLS real, `set_config('app.current_org_id', ...)` com a
organização da sessão, não um bypass):

```json
{
  "id": "e3b7f58c-9d45-44e5-a8ac-5b68e4921f46",
  "status": "concluido",
  "provider": null,
  "model": null,
  "pricing_source": "proxy",
  "cost_usd": "0.005589",
  "tokens_input": 3214,
  "tokens_output": 1883,
  "output": {
    "summary": "Em uma frase: a capital do Brasil é Brasília. (Incluí um snapshot do pipeline atual da organização como evidência de uso das ferramentas internas.)"
  },
  "agent_key": "analise-ia"
}
```

Confirma os dois itens do contrato: `provider`/`model` gravados `null` (não o literal `"openai"`
inerte passado a `runAgentToolLoop`), e `cost_usd`/`pricing_source: "proxy"` vindos do
`billed_cost_usd` real do CMSaaS — a conversa passou pelo loop de tool-calling de verdade (o
`output` acima tem o bloco de tabela do snapshot de pipeline, prova de que uma tool rodou antes
do texto final) depois da remoção do laço, não um caminho morto.

## Conserto de `organizations.ai_model_overrides` (20/10/2026) — override chega à chamada real

Detalhe completo da regressão e do conserto em `08-PENDENCIAS.md` ("`organizations.
ai_model_overrides` sem efeito no chat de agente — CORRIGIDO"). Resumo da prova, mesmo padrão
de worker reiniciado desta seção: organização de teste (`POST /organizations/bootstrap`),
override `{"raciocinio": {"provider": "anthropic", "model": "claude-opus-5"}}` via
`PATCH /ai/org-settings`, `POST /ai/agents/analise-ia/run` (mode `real`, HTTPS `:3000`) pedindo
ao agente que se identificasse. Base de `raciocinio` é `openai`/`gpt-5` — sem o conserto, a
resposta teria vindo da OpenAI. `ai_runs.output.summary` real:

> "Em uma frase: fui desenvolvido pela Anthropic e meu modelo é o Claude, aqui operando como o
> agente de Análise de IA do CMCRM. [...]"

com uma tabela estruturada no mesmo `output` confirmando `Empresa desenvolvedora: Anthropic` /
`Modelo de IA: Claude`. `pricing_source: "proxy"`, `cost_usd: 0.002627`, `tokens_input: 173`,
`tokens_output: 967`, `status: "concluido"`. Override de teste desfeito ao final (`PATCH
/ai/org-settings` com `modelOverrides: null`).

## Revisão das 35 `description` de ferramenta de agente — inventário, conserto e worker reiniciado (20/10/2026)

Decisão do dono, mesma data: achado em `query_pipeline_hygiene` (ver `06-LICOES.md`) virou revisão
das 35 ferramentas dos 9 agentes (`infra/temporal/src/ai/agent-runtime.ts` +
`agent-catalog.ts`). Classificação: 29 OK, 1 incompleta (`query_pipeline_hygiene` — faltava a
condição de uso que só vivia no `systemPrompt`), 5 enganosas (`get_company`,
`list_open_opportunities_summary`, `copilot_list_tasks`, `copilot_list_meetings`,
`copilot_list_communications` — detalhe de cada uma em `06-LICOES.md`). As 6 corrigidas só no
texto de `description`; nenhum comportamento de ferramenta nem `systemPrompt` tocado — diff de
`git diff --stat`: 1 arquivo, 9 inserções/6 remoções.

`npm run typecheck` (`tsc --noEmit`) limpo. `vitest run` verde nas suítes da área: 4 arquivos,
18 testes (`agent-catalog-parity.spec.ts`, `agent-runtime.spec.ts`, `ai-runtime-fase2.spec.ts`,
`ai-agent-run-workflow-failure.spec.ts`) — a primeira é a trava de paridade entre os dois
catálogos de agente, continua comparando só nomes de ferramenta, não `description`.

Worker reiniciado para a prova valer no destino, não só no código: grupo antigo (PGID `3271177`,
7 processos) terminado com `kill -TERM -3271177` — log confirmou `Worker state changed` →
`DRAINING` → `DRAINED` → `STOPPED` para a fila `cmcrm-prod-crm`, nunca `pkill -f`. Novo grupo
subido com `nohup pnpm temporal:worker >> /home/sakae/logs/dev-worker.log 2>&1 & disown` a
partir de `production/`: PGID `3303415`, 7 processos, `Worker state changed → RUNNING` às
10:37:51Z.

Prova pelo CORPO, contra a API real por HTTPS (`API_DEV_HTTPS=true`, `https://127.0.0.1:3000/api`,
login real com a conta de referência `admin@cmcrm-dev.test` — e-mail/senha bastam, o fluxo de
TOTP descrito nos planos do Keycloak (`CMCRM_16`/`CMCRM_17`) não existe mais em
`auth.controller.ts`/`auth.service.ts` depois da Fase 4 do doc 22, autenticação própria):
`POST /ai/agents/qualidade-crm/run` (mode `real`) com `targetType: "company"` — exatamente o
caso que a condição nova de `query_pipeline_hygiene` descreve ("não tiver um lead como alvo").
`ai_runs` real (lido sob RLS, `SET app.current_org_id` com a organização da sessão, não um
bypass):

```json
{
  "id": "2816212e-219a-402c-8c9d-d67d78dd56b3",
  "status": "concluido",
  "agent_key": "qualidade-crm",
  "pricing_source": "proxy",
  "cost_usd": 0.025729,
  "tokens_input": 1211,
  "tokens_output": 458
}
```

`output.summary` real confirma que a ferramenta certa foi chamada pela condição certa: "A
execução não tinha um lead como alvo (get_lead retornou erro) [...] A higiene do funil na
organização inteira está limpa: 0 oportunidades abertas, 0 sem próxima ação, 0 sem responsável,
0 sem data de fechamento, 0 paradas há mais de 21 dias e 0 empresas com CNPJ irregular." — os
números vieram de `query_pipeline_hygiene` de verdade, não de texto inventado.

## CIC — integração da Fase 1 (c1, c3, c5, x1, c6-c8) em `master` e build das três imagens (28/10/2026)

Contrato de integração do roadmap Fase 1: as cinco frentes já commitadas separadamente
(`obra-f1/c1` 88e885a, `obra-f1/c3` 4396553, `obra-f1/c5` 3a0df6c, `obra-f1/x1` cd22866,
`obra-f1/c6-c8` f5f6d3b) foram mescladas em `master`, numa worktree nova
(`/home/sakae/wt-f1-integracao`) criada a partir do `master` então corrente (2f3200e), sem
tocar a árvore principal (`/home/sakae/projects/cmcrm`, branch `obra-f1/c6-c8`). Dois conflitos,
os dois em `docs/05-DECISOES.md` (seções independentes de C3/C5/C6-C8/X1 ancoradas no mesmo
ponto de inserção, sem conflito de conteúdo) — resolvidos mantendo as duas seções de cada vez.
Nenhum outro arquivo conflitou; só `obra-f1/c6-c8` toca `pnpm-lock.yaml`, nenhuma branch duplica
número de migration.

**Achado que ficou de fora, deliberadamente**: a árvore principal tinha, no momento desta
integração, uma alteração NÃO commitada do `agent-admrede` em
`production/infra/dedicated/docker-compose.yml` (marcador "ADM4", troca do `extra_hosts` fixo
por uma lista `dns:`) — como `/tmp/obra-f1/ADM4-retorno.md` não existia, essa mudança ficou de
fora do merge (mesclamos os COMMITS de `obra-f1/c6-c8`, que ainda tem a forma `extra_hosts`
anterior). O trabalho do `agent-admrede` não foi tocado nem apagado, só não entrou aqui.

**Suíte inteira, uma vez, em `/home/sakae/wt-f1-integracao/production`** (precisou buildar
`packages/{db,ai-gateway,integrations-security,update-plan}` antes — os testes da API importam
os `dist/` desses workspaces, que uma worktree nova não tem prontos):
- `pnpm --filter api run test`: 88 arquivos / 663 testes, 0 falha.
- `pnpm --filter web run test`: 29 arquivos / 203 testes, 0 falha.
- `pnpm run typecheck` (todos os workspaces): limpo.
- `pnpm --filter web run build`: build de produção concluído (avisos de chunk >500kB,
  pré-existentes, nenhum erro).

**Push para os dois remotos**, `master` 2f3200e → 96f8550:
- `git push forge master`: `2f3200e..96f8550 master -> master`.
- `git push origin master`: `2f3200e..96f8550 master -> master`.
- `git ls-remote` nos dois confirma a mesma ponta: `96f8550da6d632384601310e44de5e1060766767`.

**Build das três imagens** via `production/infra/dedicated/build.sh 96f8550` (buildx, driver
`docker-container`, clone isolado em `/tmp`, nunca a árvore de trabalho): as três construíram
com sucesso — `cmcrm-api:96f8550` (3.16GB), `cmcrm-worker:96f8550` (3.2GB), `cmcrm-web:96f8550`
(3.22GB), cada uma também com a tag `latest`. Disco do dev (`/`): 35G livres antes, 29G livres
depois (157G total). Script rodado com `nohup` (sobrevive a queda de SSH) e acompanhado em
primeiro plano, em chamadas curtas, por cerca de 35 minutos (etapa de exportação/envio de cada
imagem para o daemon local, ~4-5 min cada, é o trecho mais lento).

## CDEV — master integrado posto a rodar no dev; achado de imagem travada no nome padrão do compose (28/10/2026)

Sequência à entrada anterior (CIC — integração da Fase 1... 96f8550): o conserto do
`agent-admrede` (ADM4) em `docker-compose.yml` (`extra_hosts` fixo → `dns:` com Tailscale
100.100.100.100 + fallback AdGuard .210/.220, em `api`/`worker`) estava com o merge da CIC
porque `ADM4-retorno.md` não existia ainda (ver achado registrado na entrada anterior). Commit
único em `master` (`0625523`, filho direto de `afa022d`) aplicando o MESMO diff já testado
pelo ADM4 (validado byte-a-byte contra a árvore onde ele editou antes de committar), push para
`forge` e `origin` confirmado por `git ls-remote` nos dois. `git diff --stat 96f8550..0625523`
só tocou `docs/07-PROVA.md` e o compose — sem código de app, dispensando novo build.

**Achado real, não previsto pelo contrato**: as imagens que os containers do dev de fato usam
(`cmcrm-dedicated-api`, `cmcrm-dedicated-worker`, `cmcrm-dedicated-web` — nome padrão do
Compose para serviço com `build:` e sem `image:`) **não são** as mesmas que
`production/infra/dedicated/build.sh` constrói e marca (`cmcrm-api:<sha>`, etc.) — são duas
famílias de tag paralelas e desconectadas. As primeiras estavam de 27/10 (um dia inteiro
desatualizadas, sem as features de C3/C5 da integração) porque `docker compose up -d` sem
`--build` reaproveita a imagem já existente sob aquele nome, sem comparar conteúdo. Confirmado
na prática: depois de recriar `api`/`worker`/`web` com o compose normal, o bundle servido
NÃO tinha as strings novas de C3 (Sem análise ainda) nem de C5 (Aprovado no Pre-Sales).
**Conserto**: `docker tag cmcrm-{api,worker,web}:0625523 cmcrm-dedicated-{api,worker,web}:latest`
(aponta o nome que o compose usa para a imagem que a CIC de fato construiu em 96f8550/0625523,
sem alterar `docker-compose.yml`) + `docker compose up -d --no-build api worker web` — as três
recriadas, `api`/`web` `healthy`. Depois do conserto, as duas strings aparecem no bundle
servido (`OpportunityDetailPage-*.js`, `CompanyDetailPage-*.js`). Risco generalizável: todo
próximo `build.sh <sha>` continua invisível para o `docker compose up` do dev enquanto o
nome de imagem não for sincronizado manualmente — ver `06-LICOES.md`.

**Prova (corpo)**:
- `GET /api/health`: `200` `{ok:true,service:cmcrm-api,timestamp:2026-10-28T23:44:54.557Z}`.
- Bundle do `web` (dentro do próprio container, `dist/assets`): string de C5 em
  `OpportunityDetailPage-CRmvp6vo.js`, string de C3 em `CompanyDetailPage-Hn1DlIue.js`.
- `kysely_migration`: `91` linhas, última `0091_f11_hardware_hourly_double` — sem migration
  nova nesta entrega, consistente com a pasta `packages/db/migrations`.
- `sudo systemctl reload caddy`: recarregado, `active`.
- Servidores `vite` órfãos de C3 (porta 5174, PID 410046) e C5 (porta 5175, PID 432252 + wrappers
  432238/432239) encerrados; portas confirmadas livres depois.

**Lacuna, não perseguida**: a prova pedida da rota nova de C5
(`GET /opportunity-products/approved-bom?opportunityId=1f65b994-ae4f-40d1-9cce-d24cf8bd3561`,
caso sem proposta) exige login (`POST /auth/login`) com a conta de referência
`admin@cmcrm-dev.test`; a senha de prova visual (`/tmp/cmcrm-dev-provavisual.senha`, 600
`sakae`) foi testada sem expor o valor e devolveu `401 e-mail ou senha inválidos` — a conta
pode estar com outra senha hoje. Sem credencial e sem ir atrás de uma (regra de segredo deste
mandato), a chamada confirma só o código HTTP esperado sem login (`401`, rota existe — antes do
deploy devolvia `404`); o corpo do estado vazio ("Nenhuma proposta aprovada ainda") fica
registrado como pendência em `08-PENDENCIAS.md`.

## CDEMO — publicação do master na demo (192.168.3.192), 2026-10-28

Tarefa de publicação, não de código: as imagens `cmcrm-{api,worker,web}` já construídas em
`cmcrm-dev-01` (label `org.opencontainers.image.revision` = `96f8550`, mesmo `IMAGE ID` que
`0625523`/`latest` — `f470c28` não muda código de app, só docs/infra do dev) foram levadas para
a demo e colocadas no ar, substituindo a tag `5b8fd81`.

**Tag usada**: `96f8550` (não `f470c28` nem `0625523` — é o valor que o
`org.opencontainers.image.revision` embutido na imagem de fato prova; publicar sob um nome que
não bate com o label teria quebrado a rastreabilidade que esta mesma prova depende).

**Antes de tocar em qualquer coisa**: `c0d90ad` (tag órfã de 13/10) removida das três imagens
na demo — só `5b8fd81` (em uso) e a tag nova podiam coexistir, por regra do procedimento da
casa. Nenhuma variável de ambiente nova obrigatória: vasculhado o diff `5b8fd81..f470c28` por
`process.env` nos módulos alterados (`cnpj-enrichment`, `companies`, `enrichment`,
`opportunity-products`) — `FILESYSTEM_STORAGE_ROOT` já existe em `api.env`/`worker.env` da
demo, `COMPANIES_IMPORT_MAX_ROWS` tem default, `ECONODATA_API_KEY` é deliberadamente sem
fallback (feature não conectada nesta obra). `docker-compose.install.yml` da demo não muda
(não está no diff). Nenhuma migration nova (`packages/db/migrations` não muda no diff).

**Transporte**: `docker save` em `cmcrm-dev-01` | `docker load` na demo, uma imagem por vez
(api → worker → web). `.env` da demo salvo em `.env.bak-20261029-5b8fd81` antes de trocar
`CMCRM_IMAGE_TAG` por `sed` (nunca por edição manual, nunca com o valor exibido). Proxy
(`cmcrm-dedicated-proxy`, nginx em container) recarregado depois do `up -d` — sem isso, o
nginx continuaria resolvendo o IP antigo dos containers recriados (achado já registrado em
publicações anteriores deste produto).

**Prova (corpo)**:
- `docker ps`: `cmcrm-dedicated-{api,web}` `healthy`, `cmcrm-dedicated-worker` `Up`, todos na
  imagem `cmcrm-{api,worker,web}:96f8550`.
- `GET /api/health` via proxy: `200`
  `{"ok":true,"service":"cmcrm-api","timestamp":"2026-10-29T00:36:26.805Z"}`.
- Bundle do `web` servido pelo proxy (chunk por rota, não o `index.html` direto): string de C5
  (`Aprovado no Pre-Sales`) em `GET /assets/OpportunityDetailPage-CRmvp6vo.js`; string de C3
  (`Sem análise ainda`) em `GET /assets/CompanyDetailPage-Hn1DlIue.js`. Confirmado com `curl`
  contra o `localhost` da própria demo, corpo real, não checado só dentro do container.
- `kysely_migration`: `91` antes e depois da troca — sem migration nesta obra, consistente.
- `df -h /` antes e depois: `23G`/`24G` usados de `48G` (sobra de disco confortável; a imagem
  órfã removida compensou parte do espaço das imagens novas).
- Tag de retorno `5b8fd81` preservada nas três imagens (`cmcrm-{api,worker,web}:5b8fd81` ainda
  carregadas) — rollback é restaurar `.env.bak-20261029-5b8fd81` e `docker compose up -d`, sem
  precisar `docker load` de novo.

**Lacuna, não perseguida**: nenhuma — procedimento da casa seguido ponta a ponta sem achado
novo nesta publicação.

## C2 — tela de revisão do enriquecimento da oportunidade por edital (Fase 2, 2026-10-29)

Entrega completa: migration `0092_opportunity_enrichment_review` (5 colunas em `opportunities` +
`ai_run_id`/`previous_value`/status `'superada'` em `opportunity_enrichment_suggestions`),
supersede nos dois caminhos de inserção (`proposeOpportunityEnrichmentActivity` e
`EnrichmentService.proposeIrregularRegistrationRisk`), `OpportunityEnrichmentSuggestionsService`/
`.controller` (decidir/desfazer, uma transação só) e `EnrichmentSuggestionsPanel.tsx` (aba nova
"Enriquecimento" na página de detalhe da oportunidade). Análise de regra de negócio completa em
`/tmp/obra-f2/C2-analise.md`.

**Migration aplicada no dev**: `pg_dump -Fc` do banco ANTES (`/home/sakae/backups/
cmcrm-pre-0092-20261029-083555.dump`, 2,8 MB), depois `npx tsx scripts/migrate.ts up` por
`packages/db` da worktree `/home/sakae/wt-f2-c2`. `kysely_migration` confirma
`0092_opportunity_enrichment_review` como última linha. `cmcrm-dedicated-api` (imagem 512d6a7,
rodando) continuou `healthy` depois — confirmado por leitura de código ANTES de aplicar:
`EXPECTED_MIGRATIONS` só é lido por `apps/api/test/migrations/migrate-lifecycle.spec.ts`
(91→92 no mesmo commit); nenhum caminho de runtime/health conta linha de `kysely_migration` para
decidir saúde (`system-info.ts` só REPORTA `schema_version` num heartbeat, via
`Promise.allSettled`, nunca falha o processo).

**Achado novo, nível HOST (não só container)**: `saasmanager-01.tail7af88b.ts.net` (CMSaaS do
dev) **não resolve** pelo resolver padrão do próprio HOST `cmcrm-dev-01` — `getent hosts`
devolve vazio, mesmo com `tailscale status` mostrando o peer `idle` e alcançável. O achado de
28/10 (`08-PENDENCIAS.md`) só tinha medido isso DENTRO dos containers `api`/`worker`; esta tarefa
mediu o mesmo sintoma um nível abaixo, no host — contradiz a frase da ADR 0015 §8 ("No HOST
cmcrm-dev-01... `saasmanager-01` resolve normalmente por Tailscale"), que valia para outro
momento ou não foi medida com `getent hosts` direto. O stub DNS do próprio Tailscale
(`100.100.100.100`) resolve o nome na hora (`dig`/`resolve4` contra ele: `100.123.127.33`,
confirmado também por `curl --resolve`). Contorno usado, de escopo de PROCESSO, nunca de host
(`/etc/resolv.conf`/`/etc/hosts` nunca tocados, infra compartilhada com outros agentes): um
script de prova de uso único interceptou `dns.lookup()` só para este hostname, resolvendo via
`100.100.100.100` e repassando qualquer outro host ao resolver original. Registrado como achado
em `08-PENDENCIAS.md`; conserto real (DNS do host herdar o stub do Tailscale) é tarefa de
infraestrutura, fora deste mandato.

**Prova de ponta a ponta, dado real, sem subir nem reiniciar container**: API própria da
worktree rodando via `nohup` no host (porta 3210, PID do processo Node por trás do `tsx watch`
confirmado por `ss -tlnp`), web próprio também via `nohup` (porta 4280, `vite --host 0.0.0.0`).
Corrigido no caminho: `APP_DATABASE_URL` nos `.env` copiados dos checkouts de referência estava
com a senha de `cmcrm_app` desatualizada (achado já em memória do produto, "Dev cmcrm_app
password mismatch" — aqui confirmado de novo, valor atual sincronizado a partir de
`infra/dedicated/shared.env`, nunca exibido).

- Documento real já `processado` antes desta tarefa, com 2 chunks reais extraídos
  (`17b39fc7-0df4-474b-a567-5fc64f310b3a`), vinculado à oportunidade real
  `9ad0c41b-08b9-4135-909c-2d405f13200f` ("Governo Estadual" — CRM para Secretaria de Fazenda).
  `proposeOpportunityEnrichmentActivity` chamada DIRETO (função pura, sem workflow — os dois
  bloqueios de Temporal/DNS já documentados seguem abertos, fora do mandato corrigir), com
  chamada REAL a `claude-opus-5` via `saasmanager-01`: 2ª rodada gerou 5 sugestões novas reais,
  cada uma com `ai_run_id` real preenchido (antes: sempre `null`) — e superou as 3 sugestões
  antigas que ainda estavam `sugerido` (`deadline`, `description`, `vertical` → `status =
  'superada'`), sem tocar as que já tinham sido decididas (`procurement_modality` `aceito`,
  `procurement_subtype` `rejeitado`, nenhuma das duas superada — regra C2-4 confirmada com dado
  real, nos dois ramos).
- Decisão via API real (sessão de teste emitida por `SessionTokenService`, formato idêntico ao
  login real, para o usuário já existente `gustavo.ribeiro@cmcrm-dev.test`,
  `executivo-comercial` — nenhuma senha criada, alterada nem exposta): `PATCH .../decidir`
  aplicou `vertical="Governo Estadual"` e `procurement_modality="Pregão Eletrônico"` de verdade
  em `opportunities` (`aceito`, `previousValue: null` — campo nascia vazio); `rejeitado` em
  `procurement_subtype` não tocou a oportunidade. `POST .../desfazer` em `vertical` reverteu a
  coluna a `null` e a sugestão voltou a `sugerido` — confirmado por `SELECT` direto no Postgres
  antes/depois dos três.
- `GET .../enrichment-suggestions` devolve, na MESMA oportunidade, os 7 estados pedidos de uma
  vez: `sugerido`/`currentValue: null` (`deadline`, `description`, uma linha de `vertical`),
  `sugerido`/`currentValue` preenchido (`procurement_modality`, atual = "Pregão Eletrônico"),
  `aceito` (`procurement_modality`, com `desfazer` disponível), `rejeitado`
  (`procurement_subtype`), `superada` (as 3 linhas antigas). Oportunidade real sem sugestão
  nenhuma: `20046c42-198e-4fb4-94b1-7d3595aa9da3` — `GET` devolve `{"canDecide":true,
  "suggestions":[]}`, nunca erro.
- `canDecide`/permissão: usuário novo `c2-revisor-sem-permissao@cmcrm-dev.test` (perfil
  `visualizador`, já existente na organização, sem `business.write`) — `GET` devolve
  `canDecide:false`; `PATCH .../decidir` com a sessão dele devolve `403
  {"message":"perfil de acesso sem permissão de escrita em dados comerciais"}`. Prova pelo
  `BusinessWriteGuard` real, não simulada.

**URL viva para captura (agent-master)**: `http://192.168.3.110:4280/`, aba "Enriquecimento" da
oportunidade. Sessões de teste (tokens, nunca senha) em `/home/sakae/.c2-tokens.json` (600,
`sakae`) — `tokenComPermissao` cobre sem-sugestão/pendente-vazio/pendente-preenchido/aprovado-
com-desfazer/rejeitado/superada (oportunidades `9ad0c41b-...` e `20046c42-...`);
`tokenSemPermissao` cobre o estado sem permissão. Injeção manual em `sessionStorage` (chave
`cmcrm.sessao`, formato `{access_token, refresh_token: "x", expira_em: <epoch ms futuro>,
usuario: {...}}`) — nenhum token impresso neste documento nem em retorno, por regra do mandato.

**Lacuna, não perseguida**: estado "erro da api" não capturado com screenshot — provável só
parando o processo próprio (`nohup`) momentaneamente durante a captura; o comportamento em si
(banner de erro, nunca lista vazia) já está coberto por teste automatizado
(`EnrichmentSuggestionsPanel.test.tsx`). Captura visual do estado "sem permissão" (botões
escondidos) depende do agent-master autenticar com `tokenSemPermissao` via injeção de sessão —
a prova de que o estado é CORRETO já está feita (API + teste de frontend), falta só o
screenshot.

## QA E2E das demos (08/11/2026) — F3, trilha 1b — U-CRMB-04 — D-ARQUIVAR (CMCRM-059)

Postgres de teste PRÓPRIO desta worktree, isolado das outras duas sessões concorrentes
(`qa-f3-cmcrm-t1a`/`qa-f3-cmcrm-t2`): `CMCRM_TEST_PG_PROJECT=cmcrm-test-db-t1b`,
`CMCRM_TEST_PG_CONTAINER_NAME=cmcrm-test-postgres-t1b`, `CMCRM_TEST_PG_PORT=5552` (portas
5546/5547/5549/5550/5551 já em uso por outras sessões/trilhas no mesmo host). `pnpm run
db:test:reset` aplicou as 0115/0116 do zero (0117 foi removida — ver `06-LICOES.md`, causa
divergente do código real). `pnpm vitest run test/unit/archive-d-arquivar.spec.ts
--reporter=verbose`, os 5 cenários do critério de aceite, um por `it`, todos reais contra o
banco (nunca mock de query):

```
✓ test/unit/archive-d-arquivar.spec.ts > D-ARQUIVAR — U-CRMB-04 (CMCRM-059) > arquivar empresa: some da lista default e aparece com includeArchived 277ms
✓ test/unit/archive-d-arquivar.spec.ts > D-ARQUIVAR — U-CRMB-04 (CMCRM-059) > arquivar empresa com oportunidade ABERTA é recusado — 409 com a lista de vínculos 73ms
✓ test/unit/archive-d-arquivar.spec.ts > D-ARQUIVAR — U-CRMB-04 (CMCRM-059) > criar tarefa para pessoa arquivada — 400 em pt-BR 128ms
✓ test/unit/archive-d-arquivar.spec.ts > D-ARQUIVAR — U-CRMB-04 (CMCRM-059) > desarquivar com usuário não org_admin — 403; org_admin consegue 133ms
✓ test/unit/archive-d-arquivar.spec.ts > D-ARQUIVAR — U-CRMB-04 (CMCRM-059) > arquivar grava audit_log — inclusive economic_groups 97ms

 Test Files  1 passed (1)
      Tests  5 passed (5)
```

`pnpm --filter db run build` (EXIT:0), `pnpm --filter api run typecheck` → `tsc --noEmit`
(EXIT:0, com o spec novo incluído), `pnpm --filter infra-temporal run typecheck` → `tsc
--noEmit` (EXIT:0, cobre `agent-runtime.ts`/`copilot-scoped-tools.ts`). Container de teste
derrubado ao final (`pnpm run db:test:down`) — dado era `tmpfs`, não sobrevive de propósito.

## QA E2E das demos (08/11/2026) — F3, trilha 1b — U-CRMB-04 — onda de TELA (CMCRM-059)

`cd production/apps/web && npx tsc -b --force` (EXIT:0), limpo depois de cada um dos 7 lotes de
edição (Companies, People, Leads, Tasks, Meetings, Economic Groups, Proposals, Documents+
Activities, detalhes de empresa/pessoa/lead) — rodado incrementalmente, não só ao final:

```
$ npx tsc -b --force
(saída vazia — EXIT 0)
```

Trecho do diff (`shared/ArchiveAction.tsx`, novo — o hook + os três componentes compartilhados
pelas 9 telas):

```tsx
export function useArchiveAction<T>(
  update: (id: string, payload: { archived: boolean }) => Promise<T>,
) {
  const [target, setTarget] = useState<ArchiveTarget | null>(null);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [conflict, setConflict] = useState<ArchiveConflictDto | null>(null);
  ...
  async function confirm(onDone: (result: T) => void) {
    if (!target) return;
    setPending(true);
    try {
      const result = await update(target.id, { archived: target.mode === "archive" });
      onDone(result);
      setTarget(null);
    } catch (err) {
      if (err instanceof ApiError && err.status === 409) {
        const details = err.details as Partial<ArchiveConflictDto> | undefined;
        setConflict({
          message: details?.message ?? err.message,
          openOpportunities: details?.openOpportunities ?? [],
        });
      } else {
        setError(err instanceof ApiError ? err.message : "Não foi possível concluir a ação.");
      }
    } finally {
      setPending(false);
    }
  }
  ...
}
```

Trecho do diff (`pages/companies/CompaniesPage.tsx` — mesmo padrão nas outras 8 telas):

```tsx
{
  id: "acaoArquivar",
  header: "Arquivamento",
  cell: ({ row }) => {
    const company = row.original;
    if (company.archivedAt) {
      if (!isOrgAdmin) return <span className="text-text-muted">—</span>;
      return (
        <ActionButton onClick={(e) => { e.stopPropagation(); archiveAction.request(company.id, company.name, "unarchive"); }}>
          Desarquivar
        </ActionButton>
      );
    }
    return (
      <ActionButton onClick={(e) => { e.stopPropagation(); archiveAction.request(company.id, company.name, "archive"); }}>
        Arquivar
      </ActionButton>
    );
  },
},
```

**Prova visual (captura de tela das 9 listas + 3 detalhes, estados Arquivar/Desarquivar/filtro/
selo/409) é do agent-master**, conforme o critério de aceite desta unidade — esta sessão não usa
Playwright/E2E (regra 3 do contrato: "não fazer teste de teste").

## QA E2E das demos (08/11/2026) — F3, trilha 1b — U-CRMB-04-RESSALVAS (revisão de segurança sobre 324b9377)

Mesmo Postgres de teste isolado desta worktree (`CMCRM_TEST_PG_PROJECT=cmcrm-test-db-t1b`,
porta `5548`). `pnpm --filter api exec vitest run test/unit/archive-d-arquivar-ressalvas.spec.ts
--reporter=verbose`, os 5 itens da ressalva, um por `it` (exceto o item 2, que não precisou de
código — ver abaixo):

```
✓ test/unit/archive-d-arquivar-ressalvas.spec.ts > D-ARQUIVAR — U-CRMB-04-RESSALVAS > desarquivar proposta com usuário não org_admin é recusado — 403; org_admin consegue 808ms
✓ test/unit/archive-d-arquivar-ressalvas.spec.ts > D-ARQUIVAR — U-CRMB-04-RESSALVAS > criar oportunidade em empresa arquivada — 400 em pt-BR 97ms
✓ test/unit/archive-d-arquivar-ressalvas.spec.ts > D-ARQUIVAR — U-CRMB-04-RESSALVAS > converter lead para empresa arquivada — 400 em pt-BR 127ms
✓ test/unit/archive-d-arquivar-ressalvas.spec.ts > D-ARQUIVAR — U-CRMB-04-RESSALVAS > vincular pessoa a empresa arquivada (ou pessoa arquivada a empresa) — 400 em pt-BR 111ms
✓ test/unit/archive-d-arquivar-ressalvas.spec.ts > D-ARQUIVAR — U-CRMB-04-RESSALVAS > confirmar pessoa arquivada como stakeholder — 400 em pt-BR 106ms
✓ test/unit/archive-d-arquivar-ressalvas.spec.ts > D-ARQUIVAR — U-CRMB-04-RESSALVAS > arquivar empresa concorrente com criar oportunidade nunca deixa empresa arquivada com oportunidade aberta 70ms

 Test Files  1 passed (1)
      Tests  6 passed (6)
```

A corrida do item 4 foi repetida 5× (`vitest run -t "nunca deixa empresa arquivada"`, 5 execuções
seguidas) para confirmar que o resultado não depende de sorte de agendamento — 5/5 verde, em
todas exatamente uma das duas operações concorrentes venceu.

Item 1 (proposals.service.ts): `LIST_COLUMNS` (usado por `selectListBuilder`/`findById`) já
selecionava `proposals.archived_at as archivedAt` antes desta sessão — o `existing.archivedAt`
do `update()` nunca veio `undefined`. Conferido também nas outras 8 tabelas (companies, people,
leads, tasks, meetings, economic_groups, documents, activities): todas selecionam
`archived_at as archivedAt` no `existing` antes da checagem de `assertOrgAdminForUnarchive` —
nenhuma reescrita de `select`, só o teste de proposta acima prova o caminho real.

Item 2 (`BusinessWriteGuard` nos 6 `PATCH :id`): já presente nos 6 controllers, sem mudança —

```
companies.controller.ts:153-154    @Patch(":id") / @UseGuards(JwtAuthGuard, BusinessWriteGuard)
people.controller.ts:82-83         @Patch(":id") / @UseGuards(JwtAuthGuard, BusinessWriteGuard)
economic-groups.controller.ts:75-76 @Patch(":id") / @UseGuards(JwtAuthGuard, BusinessWriteGuard)
leads.controller.ts:65-66          @Patch(":id") / @UseGuards(JwtAuthGuard, BusinessWriteGuard)
tasks.controller.ts:105-106        @Patch(":id") / @UseGuards(JwtAuthGuard, BusinessWriteGuard)
activities.controller.ts:78-79     @Patch(":id") / @UseGuards(JwtAuthGuard, BusinessWriteGuard)
```

Item 3 (grep de `selectFrom` sobre as 9 tabelas em `agent-runtime.ts`/`copilot-scoped-tools.ts`):
conferida cada ocorrência contra a implementação real — lista completa em `/tmp/f3-cmcrm1b-d.txt`
(canal do contrato). Toda listagem já filtra `archived_at is null` (fixado em ondas anteriores
desta mesma unidade — `executeReadToolListMyTasks`/`ListRecentLeads`/`ListOpportunityActivities`/
`ListRecentMeetings`/`listAssignableUsers`/`executeReadToolCompanySubTool` em `agent-runtime.ts`;
`copilotRecentProposals`/`copilotSellerPerformance`/`copilotListTasks`/`copilotListMeetings` em
`copilot-scoped-tools.ts`); todo `selectFrom` sem filtro (`get_lead`/`get_opportunity`/
`get_company`/`list_recent_communications`/resolução de `converted_company_id` a partir de
`targetId`) é lookup intencional por id, nunca listagem. Nenhuma correção de código necessária
neste item.

Item 4 (corrida entre arquivar e criar oportunidade): `.forUpdate()` adicionado em
`CompaniesService.update`/`PeopleService.update` (só quando `dto.archived !== undefined` —
edição comum não paga o lock) e em `OpportunitiesService.assertCompanyInOrg`/
`StakeholdersService.confirm` (sempre, por serem os pontos reais de referência nova). Os dois
lados trancam a MESMA linha (empresa ou pessoa), o que serializa as duas transações — provado
pelo teste de corrida acima, não só por leitura de código.

Item 5 (400 pt-BR em referência nova a arquivado): os 4 pontos pedidos pela ressalva ganharam a
checagem — `OpportunitiesService.assertCompanyInOrg` (cobre `create()`, `update()` com
`companyId` novo, E `LeadsService.convert()`, que delega em `create()`), `PeopleService.
linkCompany()` (empresa E pessoa) e `StakeholdersService.confirm()` (pessoa).

`pnpm --filter api run typecheck` → `tsc --noEmit` (EXIT:0). Regressão dirigida (não a suíte
inteira — regra 3 do contrato): `test/unit/archive-d-arquivar.spec.ts` (5), `test/unit/
stakeholders.spec.ts` (8), `test/unit/opportunity-products.spec.ts` (6), `test/integration/
today-stakeholder-coverage.spec.ts` (3) e `test/integration/lead-convert-owner-default.spec.ts`
(3) — os 5 specs que já exercitavam os métodos compartilhados tocados nesta ressalva
(`assertCompanyInOrg`, `CompaniesService.update`, `PeopleService.update`/`linkCompany`,
`StakeholdersService.confirm`). 25 passaram, 0 falharam.

## QA E2E das demos (08/11/2026) — F3, trilha 1b — U-INT-10-cmcrm (INT-018)

`cd production/infra/temporal && npx vitest run test/heartbeat-payload.spec.ts --reporter=verbose`
(23 testes, todos passando — o caso novo é o 19º):

```
✓ test/heartbeat-payload.spec.ts > system_info > heartbeat_interval_s acompanha CMSAAS_HEARTBEAT_INTERVAL_SECONDS, default 1800 30ms

 Test Files  1 passed (1)
      Tests  23 passed (23)
```

`npx tsc --noEmit` limpo (EXIT:0) em `infra/temporal` e em `apps/api`.

## QA E2E das demos (08/11/2026) — F3, trilha 1b — U-CRMA-10-EVIDENCIA

`cd production/infra/temporal && npx vitest run test/agent-runtime.spec.ts --reporter=verbose`:

```
✓ test/agent-runtime.spec.ts > USER_LANGUAGE_INSTRUCTION: evidence nomeado explicitamente (U-CRMA-10-EVIDENCIA) > instrui o campo evidence/justificativa a sair em portugues do Brasil 1ms

 Test Files  1 passed (1)
      Tests  4 passed (4)
```

`npx tsc --noEmit` limpo (EXIT:0) em `infra/temporal`.



## QA E2E das demos (08/11/2026) — F3, trilha 1a — U-CRMB-22-RESSALVA-NULL

Ressalva da revisão de segurança sobre `7f6106e6`: o guard `typeof rawValue === "object"` do
item (3) acima, em `coerceCustomFieldValue` (`custom-field-write.ts:71-83`), também é
verdadeiro para `null` (`typeof null === "object"` em JS) — se algum chamador passasse `null`
para LIMPAR um campo de texto não obrigatório, isso viraria 400 (regressão).

Medido um a um: `setValue` (`custom-field-values.service.ts:246-263`) intercepta
`rawValue === null` ANTES de chamar `coerceValue` — apaga a linha e retorna, sem bater no
guard. `setManyCustomFieldsOnCreate` (`custom-field-write.ts:271-276`) faz o mesmo. O import
CSV (`coerceMany`, `custom-field-values.service.ts:105-138`, chamado por `setManyFromImport`/
`previewImportValues`) só itera chaves com valor truthy após `trim()` — o tipo de entrada é
`Record<string, string>` (célula de CSV), nunca `null`. O executor da automação
(`executePreencherCampo`, `infra/temporal/src/automations/actions.ts:162-194`) nem chama
`coerceCustomFieldValue` — grava direto as colunas já coagidas no payload salvo em
`validatePreencherCampoPayload`/`coercePreencherCampoValue`
(`automation-rules.service.ts:145-186`, `310-330`), implementação PRÓPRIA e separada.
Confirmado também, nessas mesmas linhas (310-330): `validatePreencherCampoPayload` só lê
`payload.fieldDefinitionId` e `payload.value` — nenhum campo nativo é aceito para
`preencher_campo`.

Conclusão: sem regressão em `coerceCustomFieldValue` — nenhum código mudou. Adicionado teste
de trava em `custom-fields.spec.ts` confirmando o comportamento (limpar continua aceito):

```
✓ custom-fields (U-CRMB-22 onda 1) > U-CRMB-22-RESSALVA-NULL: limpar (null) campo de texto NÃO
  obrigatório é aceito e o valor some 32ms
✓ custom-fields (U-CRMB-22 onda 1) > campo obrigatório ausente é rejeitado com 400 23ms
✓ custom-fields (U-CRMB-22 onda 1) > U-CRMB-22-RESSALVAS-GANCHOS (3): valor objeto/array em
  campo de texto é 400, nunca '[object Object]' 21ms

 Test Files  1 passed (1)
      Tests  9 passed (9)
```

ACHADO NOVO (fora desta unidade, sem diff): `coercePreencherCampoValue`
(`automation-rules.service.ts:145-186`) é uma implementação PRÓPRIA do mesmo switch de
`coerceCustomFieldValue`, usada só na validação da REGRA de automação (não no executor). O
caso `"text"` dela (linha 180) faz `String(rawValue)` sem o guard de objeto/array do item (3)
— um payload malformado nessa tela grava `"[object Object]"` como texto real; e se `rawValue`
for `null` (configurar uma ação para LIMPAR o campo), grava a STRING `"null"`, não limpa nada.
Registrado em `08-PENDENCIAS.md`.


## QA E2E das demos (08/11/2026) — F3 fix2 (fechamento de pendência), U-NOVO-COERCE-PREENCHER-CAMPO

Resolve o ACHADO NOVO registrado acima (`U-CRMB-22-RESSALVA-NULL`, "fora desta unidade, sem
diff"): `coercePreencherCampoValue` (`automation-rules.service.ts`) foi ELIMINADO.
`validatePreencherCampoPayload` passa a chamar a MESMA `coerceCustomFieldValue`
(`custom-field-write.ts`) do formulário — `null`/`undefined` é interceptado ANTES de chamar
`coerceCustomFieldValue` (mesma disciplina de `setValue`/`setManyCustomFieldsOnCreate`):
campo obrigatório ausente de valor → 400; campo NÃO obrigatório → payload de limpeza (as 5
colunas `value*` null), que `executePreencherCampo` (`infra/temporal/src/automations/
actions.ts`) grava tal como gravava antes — mesmo formato camelCase
(`valueText`/`valueNumber`/`valueDate`/`valueBoolean`/`valueOptionId`), sem migration.

`cd production && CMCRM_TEST_PG_PROJECT=cmcrm-test-db-fix2 CMCRM_TEST_PG_CONTAINER_NAME=cmcrm-test-postgres-fix2 CMCRM_TEST_PG_PORT=5548 MIGRATOR_DATABASE_URL=postgres://cmcrm_migrator:cmcrm_test_only_not_a_secret@127.0.0.1:5548/cmcrm_test APP_DATABASE_URL=postgres://cmcrm_app:cmcrm_test_app_not_a_secret@127.0.0.1:5548/cmcrm_test BOOTSTRAP_DATABASE_URL=postgres://cmcrm_bootstrap:cmcrm_test_bootstrap_not_a_secret@127.0.0.1:5548/cmcrm_test RETENTION_DATABASE_URL=postgres://cmcrm_retention:cmcrm_test_app_not_a_secret@127.0.0.1:5548/cmcrm_test pnpm --filter api exec vitest run test/integration/automations.spec.ts --reporter=verbose`:

```
✓ automations — preencher_campo usa coerceCustomFieldValue compartilhada (QA F3 fix2) >
  preencher_campo: valor objeto/array é 400, nunca '[object Object]' persistido 67ms
✓ automations — preencher_campo usa coerceCustomFieldValue compartilhada (QA F3 fix2) >
  preencher_campo: null em campo personalizado OBRIGATÓRIO é 400 21ms
✓ automations — preencher_campo usa coerceCustomFieldValue compartilhada (QA F3 fix2) >
  preencher_campo: null em campo NÃO obrigatório é aceito — payload salvo já vem pronto para
  o executor limpar o valor 36ms

 Test Files  1 passed (1)
      Tests  13 passed (13)
```

`custom-fields.spec.ts` (RESSALVA-NULL original) continua 9/9 — comentário daquele teste
atualizado para não descrever mais `coercePreencherCampoValue` como implementação separada.
`pnpm --filter api run typecheck` limpo (EXIT:0) após `pnpm --filter db/integrations-security/
ai-gateway/update-plan build` (tipos de workspace, nenhum relacionado a esta unidade).

Commit: `2ae91f8f`.

## Obra 1 — Dono da conta (16–17/11/2026): provas de B1, B2, F1, F3, F4 e da integração I1

Medido no `master` integrado (merge B2 → F1 → F4 → F3 sobre B1 `18599dee`, mais o commit I1 `5ff6bd51`), host `cmcrm-dev-01`, `/home/sakae/projects/cmcrm/production`. Cada suíte rodou UMA vez, sob `flock /tmp/cmcrm-api-suite.lock`, com o host saturado (load ~21 em 8 núcleos).

| frente | prova | números |
|---|---|---|
| B1 — capacidades + migration `0120` | `test/migrations/companies-owner-capabilities-0120.spec.ts` (novo) + ajustes em `identity-session-capabilities.spec.ts` e `permission-profiles-per-organization.spec.ts` | 3 testes novos; os dois ajustados passam |
| B2 — backend do dono | `test/integration/companies-owner-b2.spec.ts`, HTTP real, guards reais, 2 organizações | 22 testes |
| F1 — formulário, detalhe, lista | `CompaniesPage.owner` (3 + 1 da I1), `CompanyDetailPage.owner` (2), `CreateCompanyDialog.owner` (2), `EditCompanyDialog.owner` (8), `OwnerSelect` (8) | 23 testes da F1 (+1 da I1) |
| F3 — Meu Dia | `test/unit/today-overview-contas-sem-dono.spec.ts` + `TodayPage.contas-sem-dono.test.tsx` | 7 no back + 13 no front = 20 |
| F4 — matriz de perfis | `PermissionProfileDialogs.test.tsx` | 3 testes (8 capacidades, 3 em Empresas, criação/edição gravam `queue`/`reassign`) |
| I1 — pendências da B2 | `test/integration/companies-owner-i1.spec.ts` (9) + `CompaniesPage.owner.test.tsx` (1: `?semDono=true`) | 10 testes novos |

Os 9 da I1 na API: `reassignPortfolio` com destino ativo (carteira muda, usuário vira inativo), destino `convite-pendente` (400, nada muda, usuário continua ativo), destino de outro tenant (nada muda), sem `companies.owner.reassign` (403), sem `viewerEmail` (fail-closed), desativar sem reatribuir (não exige a capacidade); `importCsv` (2 contas nascem sem dono; coluna `dono` ignorada); criação com enriquecimento respondendo (sem dono).

**Suíte inteira, uma vez cada, no `master` integrado**

```
API  (flock /tmp/cmcrm-api-suite.lock; npx vitest run)  Test Files 136 passed (136) | Tests 967 passed, 1 skipped (968) | 391 s
Web  (npx vitest run)                                    Test Files  58 passed (58)  | Tests 344 passed (344)        |  41 s
tsc --noEmit  apps/api: exit 0   apps/web: exit 0
eslint apps/api apps/web packages: 0 erros, 261 avisos
```

O 1 teste ignorado da API já estava ignorado antes da obra. O aviso `Cannot update a component (CompaniesPage) while rendering CompanyTable` em `CompaniesPage.owner.test.tsx` vem da F1 e não falha nada; segue como dívida de `CompanyTable`.

A prova de que os contêineres do dev rodam este commit (start time e label de revisão) e o `pending.contasSemDono.total` vivo ficam no relatório da obra, `/tmp/cmcrm-obra/ret/I1.md`, porque só existem depois do commit de docs.

## Obra 2 / 1B (16/11/2026) — lista de etapas da aba PreSales

Branch `obra2-1b`. `apps/web`: suíte inteira 53 arquivos / 339 testes verdes (35 novos:
`presalesFunil.test.ts`, 27, cobre ×N, sem registro, atual, terminal vermelho e cinza, POC won e
lost, opcional ausente, evento sem `details`, nome desconhecido, `is_milestone` fora do funil e os
28 rótulos; `PresalesFunilStepper.test.tsx`, 8, cobre `aria-current`, rótulo `sr-only`, expandir
×N, terminais e o testid do e2e); `tsc -b` 0 erros; `eslint .` 0 erros (194 warnings já existentes,
nenhum nos arquivos da frente). NÃO provado aqui: o roteiro e2e (Playwright) e a integração com o
backend 1A (`details` e os 13 nomes novos ainda não chegam do PreSales).

## Obra 2 — Pipeline PreSales→CMCRM (16–17/11/2026): provas de 1A, 1B e da integração I2C

Medido no `master` integrado (1A `3be5868b` + 1B `98176634` sobre `d95bb9e6`, mais os commits da I2C), host `cmcrm-dev-01`, `/home/sakae/projects/cmcrm/production`. Cada suíte rodou UMA vez no estado final do código, a da API sob `flock /tmp/cmcrm-api-suite.lock`, com o host saturado (load ~40 em 8 núcleos). A migration `0121` foi aplicada no banco de teste compartilhado e no banco dev.

| frente | prova | números |
|---|---|---|
| 1A — catálogo, `details`, `event-catalog` | `test/unit/presales-inbound-catalogo-eventos.spec.ts` + `test/integration/presales-inbound-catalogo-eventos.spec.ts` + `test/migrations/presales-demand-events-details-0121.spec.ts` | 117 testes de unidade + integração com banco (202/422, idempotência, sino, timeline) |
| 1B — funil | `presalesFunil.test.ts` + `PresalesFunilStepper.test.tsx` | ×N, sem registro, terminal vermelho e cinza, POC perdida |
| I2C — A6 (29º evento) | os dois specs do catálogo, agora com 29 nomes; `details_keys.requirements_review_reopened`; `origin` obrigatória; 202 depois de demanda encerrada, sem aviso | |
| I2C — A7 (funil) | `presalesFunil.test.ts`, bloco "requisitos revisados e editados depois" | 5 testes: só revisado (e ×2), sem nenhum revisado, revisado e depois reopened (passo âmbar logo depois), reopened e depois revisado de novo (passo some, ×N soma), reopened sem revisado antes |
| I2C — A8 (sino; `se_marco` nos dez valeu até 07/12/2026, ver CRM-C) | unidade: `se_marco` nos dez; integração: `proposal_sent`/`proposal_rejected` avisam com `is_milestone=true` e não avisam sem | 2 testes novos |
| I2C — D7 (dono de pessoa) | `test/integration/people-owner-d7.spec.ts`, banco real, 2 organizações | 17 testes: `create` e `update` (ativo, inativo, convite pendente, outro tenant, UUID inexistente, mesmo dono já inativo, limpar), `reassignPortfolio` para pessoas (3), contato aprovado sem dono, fusão mantém o dono do vencedor |

**Suíte inteira, uma vez cada, no `master` integrado**

```
API  (flock /tmp/cmcrm-api-suite.lock; npx vitest run)  Test Files 140 passed (140) | Tests 1112 passed, 1 skipped (1113) | 354 s
Web  (npx vitest run)                                    Test Files  60 passed (60)  | Tests  384 passed (384)          |  48 s
tsc --noEmit  apps/api: exit 0   apps/web: exit 0
eslint apps/api apps/web packages: 0 erros, 265 avisos
```

Uma primeira rodada da API, antes de ajustar duas contagens do catálogo (22→23 atividades; o teste do A6 contava marcos de `assigned`/`completed` como aviso do reopened), teve 2 falhas, ambas de teste e não de código; a rodada acima é a final. O 1 teste ignorado já estava ignorado antes da obra. NÃO provado aqui: o roteiro e2e (Playwright) e a emissão real do PreSales (frente 1C/2x).

A prova de que os contêineres do dev rodam este commit (start time, label de revisão) e o corpo real de `GET /external/presales/v1/event-catalog` com 29 nomes ficam no relatório da obra, `/tmp/cmcrm-obra/ret/I2C.md`, porque só existem depois do commit de docs.

## 18/11/2026 — Destino validado antes de revogar sessão (F1-CRM-C)
Três specs (`companies-owner-i1`, `people-owner-d7`, `users-teams`), sob `flock /tmp/cmcrm-api-suite.lock`, base `3c8330f6`. Antes do diff: 3 vermelhos novos (destino pendente, outro tenant, igual à origem; `revoked_at` preenchido), 2 controles verdes, 49 verdes no total. Depois: 52 de 52. `tsc --noEmit` do api: exit 0. Não rodada a suíte inteira.

## CMIaM F1 — `data_scope` (F1-CRM-A, 18/11/2026), base `3c8330f6`, branch `f1-crm-data-scope`

Banco de teste (porta 5546) apenas; a migration `0122` não foi aplicada no banco de dev nem em outro ambiente. Sob `flock /tmp/cmcrm-api-suite.lock`, só os specs abaixo (nunca a suíte inteira).

- **Vermelho antes do diff dos serviços** (migration, tipo e helpers já aplicados): `new-profile-scope.spec.ts` — `own` e usuário sem perfil enxergam 3 linhas em vez de 1 em oportunidade, lead, tarefa, atividade, reunião, comunicação, documento, proposta e na busca (oportunidade e lead); `describeScope` devolve `organizacao` em vez de `carteira`. `infra/temporal/test/copilot-scoped-scope.spec.ts` — 3 em vez de 1 nos 4 ramos. Os controles (`legacy`, `diretor-comercial`, `org_admin`) já passavam.
- **Verde depois:** `new-profile-scope`, `permission-profiles-data-scope-0122`, `migrate-lifecycle`, `organizations-bootstrap`, `tenant-export-roundtrip` (inclui export sem a chave voltando `legacy`), os 5 specs de controle (`companies-owner-b2`, `companies-owner-i1`, `opportunity-stage-outcome-rules`, `capability-enforcement`, `today-overview-contas-sem-dono`) sem ajuste de fixture, mais `opportunities-scope`, `tasks-scope`, `activities-scope`, `search-scope`, `proposals-global-list` e `copilot-scoped-scope`.
- `tsc --noEmit` em `apps/api`, `infra/temporal` e `packages/db`: exit 0. A saída com o SHA testado está no relatório da entrega.

## Login único, front (CMIaM F3 M2-3, 19/11/2026)

- `apps/web`: `vitest run` 62 arquivos / 395 testes verdes (novos: `LoginPage.test.tsx` +4, `RetornoCmiamPage.test.tsx` 4, `auth/sessao.test.ts` 3); `tsc --noEmit` exit 0.
- `e2e/tests/login.spec.ts` NÃO rodou: o web do dev (`https://192.168.3.197:5173`) não está no ar e subir a pilha exigiria processo em segundo plano.

## 19/11/2026 — CMIaM F3, frente B, onda 1: base de integração (base `35e539b5`, branch `f3-crm-base-integracao`)

Banco de teste `5546` (o de sempre, já com a `0122`; `0123` aplicada aqui) e, para o ciclo `down`/`up`, um banco PRÓPRIO desta tarefa (`cmcrm-test-postgres-f3a1`, porta `5560`, criado do zero e descartado ao fim). Só a área da tarefa, uma vez; a suíte inteira é do fecho da fase. Nada foi aplicado em dev, demo ou outro banco.

**Contagens** (saída do `vitest run`, host de dev):

```
5546  19 arquivos  126 testes passaram   (6 novos = 48 testes; 13 existentes de login, auditoria, licença, export e isolamento)
        cmiam-integration-base 10 | cmiam-audit-actor-service 5 | cmiam-managed-mode-routes 6
        cmiam-external-skeleton 4 | cmiam-license-and-rate-limit 5 | trusted-proxies 18
        + tenant-export-completeness, tenant-export-roundtrip, login-tres-casos, auth-session-revocation,
          identity-session-capabilities, audit-trail, audit-trail-hash-redaction, license-enforcement,
          global-rate-limit.guard, users-teams, with-auth-allowlist, tenant-isolation, new-profile-scope
Web   (depois do rebase sobre d66cceb1) LoginPage + sessao + RetornoCmiamPage + base-url   4 arquivos  17 testes passaram; tsc exit 0
5560  (banco novo, 0001→0123)   migrations-roundtrip 4/4; test/migrations + os 2 specs de banco: 7 arquivos 23 testes passaram
tsc --noEmit: apps/api exit 0 | apps/web exit 0 | packages/db exit 0
eslint nos arquivos tocados: 0 erros, 1 aviso (complexidade do script cmiam-integration.ts)
```

O que cada teste novo prova: `local` por padrão (sem linha nem dado em nenhuma `iam_*`); `cmcrm_app` não grava em `iam_integration`/`iam_machine_key` (permission denied) e a role do comando não grava em outra organização; as transições e a revogação de chave de cada uma; `public_key` única; `bootstrap-link`; janela de emergência; **managed bloqueia as 12 rotas com 409 e libera as 4, em requisição HTTP real**, e `preparing`/`frozen`/`local` deixam as 16 passarem; **auditoria com `actor_service='cmiam'` sem nome, e-mail, telefone nem cargo (INSERT e UPDATE)** e com `actor_machine`/`actor_human`; GUC não vaza para a transação seguinte; `/api/external/cmiam` responde 404 no envelope (inclusive JSON malformado) e o 429 também; as duas rotas isentas da licença em `read_only` e `full_lockout`; baldes de limite próprios.

**Medição de `request.ip` atrás do nginx de dev** (`apps/api/scripts/medir-ip-do-cliente.ts`, cmcrm-dev-01, nginx `1.27.4-alpine3.21` com o `default.conf` LIDO do `docker-compose.install.yml`, cliente em contêiner com IP próprio, `Fastify` com a mesma opção `trustProxy` de `main.ts`):

```
rede cmcrm-medir-ip-3494833 sub-rede 172.23.0.0/16 gateway 172.23.0.1; nginx em 172.23.0.2

== SEM TRUSTED_PROXIES (como era até a F3)
cliente → nginx → API
   IP real do cliente: 172.23.0.3 | socket da API: 172.23.0.2 | X-Forwarded-For recebido: 172.23.0.3 | request.ip: 172.23.0.2
cliente → nginx → API, com X-Forwarded-For forjado
   IP real do cliente: 172.23.0.3 | socket da API: 172.23.0.2 | X-Forwarded-For recebido: 1.2.3.4, 172.23.0.3 | request.ip: 172.23.0.2
cliente → API direto, com X-Forwarded-For forjado
   IP real do cliente: 172.23.0.3 | socket da API: 172.23.0.3 | X-Forwarded-For recebido: 1.2.3.4 | request.ip: 172.23.0.3

== TRUSTED_PROXIES=172.23.0.2 (só o nginx)
cliente → nginx → API
   IP real do cliente: 172.23.0.3 | socket da API: 172.23.0.2 | X-Forwarded-For recebido: 172.23.0.3 | request.ip: 172.23.0.3
cliente → nginx → API, com X-Forwarded-For forjado
   IP real do cliente: 172.23.0.3 | socket da API: 172.23.0.2 | X-Forwarded-For recebido: 1.2.3.4, 172.23.0.3 | request.ip: 172.23.0.3
cliente → API direto, com X-Forwarded-For forjado
   IP real do cliente: 172.23.0.3 | socket da API: 172.23.0.3 | X-Forwarded-For recebido: 1.2.3.4 | request.ip: 172.23.0.3

== TRUSTED_PROXIES=172.23.0.0/16 (a sub-rede do compose)
cliente → nginx → API
   IP real do cliente: 172.23.0.3 | socket da API: 172.23.0.2 | X-Forwarded-For recebido: 172.23.0.3 | request.ip: 172.23.0.3
cliente → nginx → API, com X-Forwarded-For forjado
   IP real do cliente: 172.23.0.3 | socket da API: 172.23.0.2 | X-Forwarded-For recebido: 1.2.3.4, 172.23.0.3 | request.ip: 1.2.3.4
cliente → API direto, com X-Forwarded-For forjado
   IP real do cliente: 172.23.0.3 | socket da API: 172.23.0.3 | X-Forwarded-For recebido: 1.2.3.4 | request.ip: 1.2.3.4
```

Leitura: sem a lista, `request.ip` é sempre o IP do nginx (todos os usuários dividem o balde). Com o IP do nginx, é o cliente real e o `X-Forwarded-For` forjado é ignorado. Com a sub-rede inteira, um cliente DENTRO da sub-rede ainda forja. NÃO medido: Caddy + nginx da demo (demo fora do escopo; ver `08-PENDENCIAS.md`).

NÃO provado aqui: o login único, o verificador de máquina e a contingência (não existem ainda); o e2e (Playwright); o front. A CI do GitHub está vermelha por falhas antigas (trivy) e não prova nada: a prova é esta, rodada à mão.

## CMIaM F3, M2-1 — núcleo de sessão do login central (19/11/2026)

Banco de teste PRÓPRIO desta tarefa (`cmcrm-test-postgres-m21`, porta `5561`, criado do zero, 0001→0124). Só a área da tarefa, uma vez. Nada aplicado em dev, demo ou outro banco.

```
vitest (api): login-tres-casos, auth-session-revocation, identity-session-capabilities,
              cmiam-* (6 specs, incluindo o novo cmiam-session-core), with-auth-allowlist, migrate-lifecycle
  Test Files  11 passed (11)
  Tests       52 passed (52)
tsc --noEmit (api): sem erro; eslint (auth, cmiam-integration, spec novo): sem aviso
```

Os três specs do aceite (local inalterado): `login-tres-casos` 6, `auth-session-revocation` 3, `identity-session-capabilities` 4. O novo `cmiam-session-core` tem 5 testes: conta gerida recusada com corpo igual ao de senha errada (e `local`/`preparing`/`frozen`/vínculo congelado/sem vínculo entrando); `precisaTrocarSenha` falso e `change-password` 409 para gerida, 204 para local; sessão por `cmiam_sid` aberta (JWT com `sid` local, ≠ central), renovada (`cmiam_sid` copiado), revogada (401 no ato, outra sessão intacta, idempotente); `abrirSessaoCmiam` recusa usuário inexistente, de outra organização e inativo; mestre só entra com janela aberta (sem janela e janela vencida = 401; conta comum e `change-password` do mestre continuam recusados).

NÃO provado aqui: rotas `/auth/cmiam/*` (M3-1), latência do login com a consulta a mais, e a suíte inteira (é do fecho da fase). A CI do GitHub está vermelha por falhas antigas e não prova nada.

## 19/11/2026 — CMIaM F3, M2-2: SDK vendorizado e rotas de máquina (sobre `80bedff9`, branch `f3-m2-2-sdk-rotas-maquina`)

Banco de teste PRÓPRIO desta tarefa (`cmcrm-test-postgres-m22`, porta `5558`, criado do zero e migrado até a `0124` do M2-1). Só a área da tarefa, uma vez.

```
verify-release.mjs (como o ci.yml o chama, a partir de production/):
  OK assinatura valida: @cmiam/product-sdk@0.1.0 (25 arquivos) | chave sha256:dec9a5fb…bade2 | sha256 87dcf828…ec6e67 | integrity sha512-Vpmb+/p2…1191w==   exit 0   (F3; em F4-C4 o par passou a 0.2.0: 27 arquivos | sha256 1e51f38f…93b0 | integrity sha512-A2vB85Z3…gCgiuwKQ==)
  tarball com 1 byte a mais: RECUSADO: assinatura INVALIDA …   exit 1
pnpm install --frozen-lockfile (integrity do lockfile = o do tarball)   exit 0
vitest run test/integration/cmiam- test/integration/trusted-proxies   7 arquivos  114 testes passaram
  cmiam-machine-routes 79 (novo) | cmiam-integration-base 10 | cmiam-managed-mode-routes 6 | cmiam-audit-actor-service 5
  cmiam-external-skeleton 4 (ajustado: sem token agora é 401, não 404) | cmiam-license-and-rate-limit 5 | cmiam-session-core 5 (M2-1)
tsc --noEmit apps/api exit 0 | eslint nos arquivos tocados 0 erros
```

O que o `cmiam-machine-routes` prova: 59 dos 62 vetores de `machine-request-vectors.json` rodam pelo HTTP real contra `iam_machine_key`/`iam_machine_jti`/`iam_integration` (assinatura inválida, `alg none/HS256`, `typ` errado, `jti` repetido, classe de chave errada, gatilho fora da matriz, janela da chave, relógio ±30 s, `htm/htp/body_sha256`, caminho não canônico, versão de contrato, licença, modo `local/preparing/frozen`); fora ficam os três de limite (IP, `kid`, tamanho: ver `08-PENDENCIAS.md`), e os dois de `TENANT_MISMATCH` rodam esperando `TOKEN_INVALID` (decisão registrada). R01 no corpo esperado (com e sem bloqueio de licença); R08 paginado com cursor assinado, vínculo, `last_session_at` = máximo de `user_sessions.created_at`, conta removida sem dado pessoal; R14 por item sem gravar nada; R15 cria o vínculo e audita com ator de máquina e humano, repetição com os mesmos bytes e novo `jti` é replay sem efeito, chave reutilizada é 409 auditado, conflitos e estados, `ACTOR_NOT_PRODUCT_ADMIN` auditado; lease e `fencing_token` (retomada com token 2, o 1 não grava); `IDEMPOTENCY_IN_PROGRESS` com `Retry-After`; R16 apaga o vínculo, revoga as sessões da conta e só dela, replay sem segundo efeito, `LAST_ADMIN_PROTECTED` auditado e liberado com um segundo administrador; R18 `{outcome:"accepted"}`, gancho de JWKS uma vez na janela de 10 s e nenhuma linha em `iam_applied_operation`.

NÃO provado aqui: contra o CMIaM real (só o contrato e os vetores do SDK); CI do GitHub (o diff toca `.github/workflows/ci.yml`, mas o filtro de caminhos e o runner não foram exercitados: o passo foi rodado à mão); build das imagens (o `Dockerfile` faz `COPY . .` e `pnpm install --frozen-lockfile`, o tarball está dentro do contexto).

## 19/11/2026 — CMIaM F3, M2-4: lacunas da porta de máquina (sobre `eabc416c`, branch `f3-m2-4-lacunas-maquina`)

Banco de teste próprio (container `cmcrm-test-postgres-m24`, porta 5570, descartado no fim), migrations até a `0127`.

- `cmiam-machine-routes.spec.ts`: 95 testes passam; os **62 de 62** vetores de `machine-request-vectors.json` rodam pelo HTTP real (`-t "vetores do SDK"`: 62 passed). Os cinco que antes ficavam fora agora rodam com o resultado do contrato: `s3.tenant_claim_other` e `s3.key_of_other_tenant` dão 403 `TENANT_MISMATCH`; `s1.rate_limited_by_ip`, `s9.rate_limited_by_kid` e `s1.body_too_large` dão 429/429/413, com o estado PROVOCADO (teto baixo e um primeiro pedido que o consome), `Retry-After` conferido.
- Novos: `TENANT_MISMATCH` com chaves geradas nos dois sentidos; assinatura alheia com `kid` de outro tenant, `kid` inexistente e chave revogada de outro tenant = 401; `kid` repetido = 401; catálogo da função (`prosecdef`, `search_path`, ACL só `cmcrm_app`, só duas colunas, RLS esconde a tabela). Limites: IP (3º pedido = 429 com `Retry-After`, outro IP livre), `kid` por rota (3º = 429, outra rota livre), corpo acima do teto = 413, corpo de mais de 1 MiB no parser = 413 no envelope. Alertas: R15 de conta administradora notifica os administradores ATIVOS (e só eles), sem `@`; R15 de conta comum e recusas não notificam; R16 notifica; replay não repete.
- Área CMIaM da API (7 arquivos `cmiam-*.spec.ts`): 130 testes passam. `packages/db` `migrations-roundtrip.spec.ts` (up e down com a `0127`): 4 passam. `tsc --noEmit` da API e do `db` e `eslint` do módulo, da spec e da migration: sem erro.

## 19/11/2026 — CMIaM F3, M3-2: saída global (base `eabc416c`, branch `f3-m3-2-saida-global`)

Banco de teste próprio (container `cmcrm-test-postgres-m3-2`, porta 5565, migrations até 0126), apagado ao fim. CMIaM de mentira com TLS real (certificado efêmero, `pinnedFetch` com CA e pino SPKI do SDK, JWKS servido por ele).
- `cmiam-session-exit.spec.ts` 20 testes: JSON 415 (bem formado, malformado, sem tipo); formulário sem/duplo `logout_token` 400; recusados sem tocar em nada: outra chave com o mesmo `kid`, expirado, `typ` JWT, `typ` de asserção de cliente, `aud`, `iss`, `nonce`, sem evento, `alg none`, lixo; válido derruba a sessão por `cmiam_sid` no ato (401 no access token) e grava `iam_ended_sid`, outro `sid` do mesmo usuário intacto; `sid` sem sessão gravado e token repetido recusado; logout sem Bearer 401, de sessão local sem fila, com CMIaM de pé (aviso chega com a sessão já revogada, sessão irmã cai), com CMIaM parado (204 < 5 s, `pending`, `transport`, backoff, volta e confirma `done`, não reenvia), 24 h sem sucesso `expired`; backoff 30 s … teto 1 h.
- Área: `cmiam-session-exit`, `cmiam-session-core`, `cmiam-external-skeleton`, `cmiam-integration-base`, `auth-session-revocation`, `with-scheduler-allowlist`: 44 testes verdes. `tsc` da API sem erro nos arquivos tocados; `eslint` e `prettier` limpos.


## 19/11/2026 — CMIaM F3, M3-1: login único, `start` e `callback` (sobre `4c90c40c`, branch `m3-1-login-cmiam`)

Banco de teste próprio (`cmcrm-test-postgres-m31`, porta 5561), apagado no fim. Uma execução, host cmcrm-dev-01:

- `cmiam-login.spec.ts` (49): start (404 em `local`/`preparing`/`frozen`, 3 modos, cookie e PKCE, `return_to`), sucesso de ponta a ponta com corpo igual ao do login local e `sid` local, troca única do `code` com `private_key_jwt`, `code`/`state` reutilizados recusados, V1–V17, V19 e vínculo recusados um a um (um caso por regra; vetores `id.*` do SDK pelo callback; `id.valid` passa), V18 neutra, corrida com o back-channel, janela do mestre, R18/`iam_jwks_cache` (troca, resposta inválida descartada, CMIaM fora, reinício sem rede, isolamento por RLS).
- `cmiam-login-helpers.spec.ts` (9): configuração do ambiente, cookie e `return_to`.
- Local inalterado: `login-tres-casos` (6) e `auth-session-revocation` (3); mais `cmiam-session-core`, `cmiam-machine-routes`, `cmiam-integration-base`, `cmiam-external-skeleton`, `cmiam-license-and-rate-limit`, `cmiam-managed-mode-routes`, `cmiam-audit-actor-service`, `identity-session-capabilities`, `tenant-export-*`, `with-auth-allowlist`: mais `cmiam-session-exit` (M3-2), `with-scheduler-allowlist`: **17 arquivos, 230 testes verdes e 1 ignorado** (a tolerância a `iam_ended_sid` ausente, que só roda sem a 0126), depois do rebase sobre `4c90c40c` (M2-4 e M3-2); `migrate-lifecycle` (up/down de todas as migrations, inclui a 0125), antes do rebase: 2 verdes. O `tenant-export-completeness` pegou `iam_ended_sid` e `iam_logout_outbox` (0126) sem classificação; entraram em `EXCLUDED_TABLES_REASON`.
- `tsc --noEmit` do api limpo. `Referrer-Policy: no-referrer` conferido por `curl` no `vite` em `/auth/cmiam/retorno` (e ausente em `/login`).

NÃO provado: contra o CMIaM real (a borda de dev responde, mas o app do CMIaM não estava atrás dela: 502); CI do GitHub.

## 19/11/2026 — CMIaM F3, C-2a: R17 e o verificador de contingência (base `62f41ed6`, branch `cmiam-f3-c2a`)

Banco de teste próprio (porta 5563, apagado no fim), `UV_THREADPOOL_SIZE=8`, uma rodada:

- `cmiam-contingency-verifier.spec.ts` (16, novo): R17 grava e substitui (HMAC com o pepper conferido de forma independente, `h` ausente de resposta e auditoria, `identity_epoch` menor `unchanged`, validade = menor entre `expires_at` e 90 dias), só a classe `contingency` chama (`write`, `admin`, `read` = `SCOPE_DENIED`), falha por item sem desfazer o lote, administrador exige `admin_action` + autor administrador (recusa e aceite alertam), esquema ruim recusa o lote inteiro, replay idempotente, epoch maior sem verificador apaga o antigo; login: fechado = recusa igual à de senha errada, aberto = certo entra com sessão limitada (`auth_method`, `contingency_event_id`, 2 h) e errado recusa com a frase genérica, os 7 caminhos negativos (recusa do livro, inativa, vencida, epoch velho, MFA, sem material, pepper desconhecido) NÃO chamam o scrypt, e-mail inexistente com o verificador aberto, fila cheia (2 rodando + 10 na fila, a 13ª recusada; no login vira 429 e não conta como falha), limites no Postgres (IP, atraso progressivo sem bloqueio, alerta global e limiar 3), `refresh()` (copia, não alonga, fechado exige prova nova), pepper em arquivo (modo aberto recusado, hex/base64, anterior), `assertThreadpoolSize`.
- `cmiam-machine-routes.spec.ts` (95): o vetor `ok.r17_contingency_key` do SDK manda lote vazio e agora para em `VALIDATION_FAILED` (R17 existe); `available_routes` de R01 inclui R17.
- Suíte da área (auth, `cmiam-*`, export do tenant, ciclo de migrations; 26 arquivos): 309 passam, 1 pulado (anterior), 0 falham. `tsc --noEmit` do api e `eslint` dos arquivos alterados limpos.

NÃO provado: contra o CMIaM real; com a C-1 (o estado é o provider padrão, fechado, trocado por um de teste); carga real de scrypt (o atraso do caminho negativo é padrão, não medido); CI do GitHub.

## 19/11/2026 — CMIaM F3, C-1: contingência, parte 1 (rebaseada sobre `8ff5f6ed` (C-2a), branch `f3-c1-contingencia-1`)

```
Banco de teste próprio (porta 5561, descartado no fim); UV_THREADPOOL_SIZE=8 e NODE_EXTRA_CA_CERTS como no `pnpm test`.
vitest (área, depois do rebase sobre a C-2a): 25 arquivos | 335 testes passaram, 1 pulado (`iam_ended_sid ausente`, já existente)
  novos: cmiam-contingency 66 | cmiam-contingency-ponta-a-ponta 12 | iam-link-state-0128 5
  alterado: cmiam-login 49 (1 pulado; +audit_log) | da C-2a: cmiam-contingency-verifier 16 | cmiam-machine-routes 95
  cmiam-session-exit 20 | cmiam-session-core 5 | cmiam-integration-base 10 | cmiam-audit-actor-service 5
  cmiam-managed-mode-routes 6 | cmiam-external-skeleton 4 | cmiam-license-and-rate-limit 5 | cmiam-login-helpers 9
  LOCAL INALTERADO: login-tres-casos 6 | auth-session-revocation 3 | identity-session-capabilities 4
  with-scheduler-allowlist 2 | tenant-export-completeness 3 + roundtrip 3 | migrate-lifecycle (up/down de TODAS as migrations) + 0120..0122
tsc --noEmit (api e web): exit 0. eslint nos arquivos tocados: 0 erros, 1 aviso (complexidade do servidor de mentira do spec).
Ressalva: com o host a load average ~30 (outras sessões), o teste "limites no Postgres" do verificador da C-2a (scrypt real) estourou os 30 s padrão
na rodada conjunta e na isolada; com --testTimeout=180000 passou (26 s). Não toca o código da C-1.
```

O que cada grupo de testes novos prova:

- **Classificação (doc 02 §3.2)**: 21 observações do servidor TLS de teste viram a classe certa (`ok`/`license_suspended`/`degraded`/reset de conexão/503 com e sem `X-Cmiam-Listener: probe`/302/401/404/500/JWS lixo/assinatura de outra chave/`kid` fora do JWKS/`nonce`/`aud`/`iss`/relógio/contrato/`typ`/`service_state`/timeout de 2 s); pino SPKI divergente é `anomaly` e leva a `ANOMALY`; conexão recusada é `unavailable` (`ECONNREFUSED`).
- **Estados (doc 02 §3.3), estado a estado**: os sete estados do SDK, com o `start` e o verificador de cada um (só `CONTINGENCY`, `DECLARED` e `SERVICE_REFUSED` abrem; `ANOMALY` nunca); 12 falhas em 110 s seguem em `DEGRADING` e a 13ª, aos 120 s, abre `CONTINGENCY`; sem `available` desde o pareamento não abre; queda depois de `ANOMALY` não abre; 3 `service_refused` reabrem `SERVICE_REFUSED` a partir de `ANOMALY`; `RECOVERING` com 5 sondas `available` e sem reconciliação continua `RECOVERING`, e `reconcile([])` leva a `NORMAL`; o sondador sozinho faz `reconcile([])`; item pendente com `retry` mantém `RECOVERING`.
- **Trava**: duas voltas simultâneas, um executor (`trava_ocupada`).
- **Feed P05**: `refusal_set` com `revoke_sessions=true` derruba a sessão E o refresh (401), grava o livro, a época e o cursor; cursor vai em `after`; mesma página reaplicada não duplica; evento obsoleto não derruba; `refusal_cleared`, `epoch_advanced`; outro produto/conta sem vínculo/tipo desconhecido ignorados com o cursor andando; falha ao aplicar não avança o cursor; CMIaM fora não carimba `last_feed_at`; R18 antecipa a consulta.
- **Ponta a ponta (gate real da C-1 + verificador da C-2a)**: `POST /auth/login` de conta gerida com a senha certa entra só em `CONTINGENCY`, `DECLARED` e `SERVICE_REFUSED` e fica 401 nos outros quatro estados (`ANOMALY` incluído); a sessão nasce `cmiam_contingency` com `contingency_event_id` e deixa evidência `contingency_login`; recusa durável vigente fecha mesmo com o estado aberto, `refusal_cleared` e prova posterior (`last_known_epoch` maior) reabrem o livro; a recusa de uma conta não fecha a de outra.
- **Comando**: recusa fora de `ANOMALY` e com sonda `available`/`service_refused`; motivo e prazo; declaração com auditoria do operador e alerta com a idade do feed; renovação e teto de 240 min; `end`; `status`; `cmcrm_iam_admin` sem `delete`.
- **Acabamentos**: `auth.cmiam.login` e `auth.cmiam.state_rejected` em `audit_log` sem `state`/`nonce`/`sid`/`id_token`; limite de 30 linhas por minuto com a contagem do excedente; aviso de saída expirado vira `audit_log` e UM alerta no sino com a contagem; varredura apaga `done` > 7 dias e `expired` > 30 dias e preserva o resto.

NÃO provado: contra o CMIaM real (o listener da sonda e o feed reais são da F2; o servidor de teste fala o contrato do doc 02); `apps/web` só teve `tsc` (a mudança é um literal de união); suíte inteira (é do fecho da fase); CI do GitHub.


## 19/11/2026 — CMIaM F3, C-3: reconciliação P06 (base `401e7ce8`, branch `cmiam-f3-c3`)

Banco de teste próprio (porta 5561, apagado no fim). vitest (área): `cmiam-contingency-reconcile.spec.ts` 10 testes (evento por login; P06 em `RECOVERING`; `RECOVERING` só sai com reconcile; `identity_epoch` menor → `revoke_session` derruba a sessão e a renovada; reenvio do mesmo lote não duplica; `retry`; `rejected`; 201 eventos = 200 + 1; `SERVICE_REFUSED`; alerta de 24 h), `iam-contingency-event-0130.spec.ts` 3 testes (RLS, grants, checks). Regressão da área: `cmiam-contingency`, `-ponta-a-ponta`, `-verifier`, `iam-link-state-0128`, `migrate-lifecycle`, `tenant-export-completeness`, `migrations-roundtrip` (up e down da 0130): verdes. NÃO provado: contra o CMIaM real (o servidor de teste fala o contrato do doc 02 §12 e do doc 03 P06; a resposta real é da F2). Observação: `cmiam-contingency.spec.ts` > "declara a partir de ANOMALY" lê `audit_log` sem `ORDER BY` e falhou uma vez em corrida com o host sob carga (load 31); passou em isolamento e na repetição, já passava antes desta entrega.

## 19/11/2026 — CMIaM F3, correções da revisão de segurança do login e da contingência (base `8a188fa3`, branch `cmiam-f3-fix-login`, migration 0131)

Banco de teste próprio (porta 5560, apagado no fim). Cada achado tem teste que FALHA no código anterior (16 testes novos ou alterados falharam com o `src` original) e passa depois:
- refresh x back-channel: `cmiam-session-core.spec.ts` (sid já encerrado recusa a renovação; refresh que perde a corrida por linha travada = 401 sem sessão nova; `revogarPorCmiamSid` filtra por organização);
- sessões anteriores ao modo gerido: `cmiam-sessoes-modo-gerido.spec.ts` (set-mode managed pelo papel `cmcrm_iam_admin`, regra do mestre e da janela) e `cmiam-machine-routes.spec.ts` (R15);
- oráculo e espera por par: `cmiam-contingency-verifier.spec.ts` (três caminhos com o mesmo contador de IP e a mesma falha; 429 + `Retry-After` na hora; a vítima de outro IP entra; escalada 1, 2, 4 s com teto de 30 s);
- `start`: `cmiam-login.spec.ts` (429 + `Retry-After`, auditoria amostrada com `requests_in_window`, `sidEncerrado` falha fechado sem a tabela);
- chave do HMAC: `test/unit/cmiam-contingency-limit-key.spec.ts`.
Regressão da área (`test/integration/cmiam-*`, `auth-session-revocation`, `identity-session-capabilities`, `test/unit`): 94 arquivos, 1098 testes, 1 skip. A rodada completa, com o host de dev a carga 45, teve 2 estouros de 30 s (`limites no Postgres` e `refresh()` do verificador); com timeout de 120 s nesses dois, o arquivo passa 18/18.

**F4-C1 (R07, R02, R03)**: `test/integration/cmiam-machine-users.spec.ts` (13 testes pelo HTTP real da porta de máquina: sessões revogadas e cache do guard, conta sem senha com vínculo ativo, lote parcial, `EMAIL_CONFLICT` idêntico para mesmo tenant, outro tenant e operador, `ADMIN_SCOPE_REQUIRED`/`ASSIGNMENT_INVALID`, troca de e-mail que revoga, reativação só por administrador, auditoria sem dado pessoal) mais `cmiam-machine-routes.spec.ts` ajustado (`available_routes`, vetores R02/R03/R07 do SDK). Área (users-teams, auth-session-revocation, cmiam-login, managed-mode-routes, sessoes-modo-gerido, external-skeleton, audit-actor-service, with-auth-allowlist): 10 arquivos, 204 testes, 1 skip.

**F4-C2 (R06, R09)**: `test/integration/cmiam-machine-offboard.spec.ts` (12 testes, ver `05-DECISOES.md`) mais `cmiam-machine-routes.spec.ts` ajustado. Área (`test/integration/cmiam-*`, `users-teams`, `companies-owner-i1`, `people-owner-d7`, `tenant-export-completeness`, `test/unit/with-auth-allowlist` e `with-scheduler-allowlist`, `test/migrations`; banco de teste 5546): 30 arquivos, 417 testes passaram, 1 skip. Migration 0132 aplicada só no banco de teste; dev não foi tocado (S2).

**F4-C3 (R04, R05)**: `test/integration/cmiam-machine-assign-admin.spec.ts` (14 testes pelo HTTP real: versão errada sem efeito, versão certa calculada à mão, equipe inativa, `ADMIN_SCOPE_REQUIRED` ao conceder e ao retirar, sync de diretório, `SELF_ACTION_FORBIDDEN`, `ACTOR_NOT_PRODUCT_ADMIN`, concessão com alerta, `profile_assigned`, mestre protegido, `LAST_ADMIN_PROTECTED`, `setUserRole` × R06 em 12 rodadas, mestre recusando convite-pendente) e `test/unit/cmiam-catalog-entry.spec.ts` (3 testes de JCS e da versão). `cmiam-machine-routes.spec.ts` ajustado (R04/R05 entram em `available_routes`; o teste de `ROUTE_NOT_AVAILABLE` passa a usar R11).

- **C-SEC1 (19/11/2026)**: `test/integration/cmiam-machine-sec1.spec.ts` (14 testes: um por achado 1-7 e verificações A-C, inclusive 30 pedidos simultâneos no pool de 10). Vermelho no código anterior, verde depois; área (cmiam-*, auth, users-teams, allowlist) 25 arquivos / 414 testes verdes.

## 19/11/2026 — CMIaM F4, C4: R10 a R13 e SDK 0.2.0

Suítes da área, uma rodada (`apps/api`, `vitest run`): `cmiam-machine-routes` (97), `cmiam-machine-sec1` (14), `cmiam-machine-assign-admin` (14), `cmiam-machine-catalog` (11, nova), `cmiam-machine-offboard` (12), `cmiam-machine-users` (13), `users-teams` (21), `new-profile-scope` (6) e `unit/cmiam-catalog-entry` (13, com os vetores do SDK 0.2.0) = **201 passando, 0 falhas**. A nova cobre: R10 emite o `entry_version` que o SDK calcula sobre a própria entrada e R04/R05 o aceitam; R11 cria perfil `own`, colisão (nome repetido, slug de sistema, dois pedidos simultâneos) é 409; usuário real com perfil criado por R11 vê só as próprias tarefas; R12 de perfil de sistema altera nome e capacidades com auditoria e mantém `slug`/`data_scope` (sem administrador: `ACTOR_NOT_PRODUCT_ADMIN`, nada muda; com o único administrador da organização, nunca `LAST_ADMIN_PROTECTED`); R13 e `deleteTeam` não apagam `sales_targets`.

**F4-C5 (R19, P07, bloco E)**: `test/integration/cmiam-machine-erase.spec.ts` (8 testes: R19 apaga `iam_*`, credencial, histórico de senha e dispara a purga da trilha por titular, repetido com chave nova é `unchanged`; recusa conta mestre e último administrador sem mudar sessões; eliminação local com os mesmos efeitos; P07 gravado na transação, com rollback provado por gatilho; drenador contra CMIaM simulado com falha 503, espera, mesma chave e `sent_at`; nenhuma `iam_*` no importador). Ajustados: `cmiam-machine-routes` (R19 existe), `cmiam-machine-sec1` e `cmiam-machine-users` (origem local por outbox), `companies-owner-i1` (purgador), `with-scheduler-allowlist`.

## 19/11/2026 — CMIaM F4, C6: códigos CRM-, liberação temporária e retenção

Provas novas: `test/integration/cmiam-contingency-codes-grants.spec.ts` (14: R17 grava só HMAC, esquema ruim recusa o lote, época menor ignorada, regenerar substitui; `PCP-...` falha igual a código errado e não gasta nada; código com O/I/espaços/minúsculas aceito; evento com `code_id`; reuso e consumo simultâneo; dois consumos de pessoas diferentes = dois eventos; `no_credential` e `mfa_waiver`; sessão de 1 h sem refresh; alvo administrador 202, mesmo admin, alvo e sessão de liberação recusados, segundo admin libera; condições do §9; 10/h; vencimento; R06, R19 e retorno ao normal invalidam), `test/migrations/iam-contingency-grants-0135.spec.ts` (4: RLS, concessões, CHECKs), `infra/temporal/test/contingency-event-retention.spec.ts` (4: pendente nunca apaga, 89 dias fica, 91 sai, relógio e lote, só SELECT/DELETE para a role) e um teste novo em `cmiam-contingency-reconcile.spec.ts` (P06 leva `code_id`, `code_consumed` só confirma, reenvio repete chave e bytes e não duplica).

## 20/11/2026 — CMIaM F4, SEC-2

Provas novas, vermelho antes e verde depois: `test/integration/cmiam-grant-session-reduzida.spec.ts` (30: 403 `GRANT_SESSION_RESTRICTED` nas 15 rotas com sessão `cmiam_grant`; as mesmas 15 com `cmiam_contingency` e com sessão comum NÃO recebem esse 403), um teste novo em cada um de `cmiam-machine-assign-admin` (R05), `cmiam-machine-catalog` (R12) e `cmiam-machine-offboard` (R06 `master_retained`), `infra/temporal/test/subject-audit-purge.spec.ts` (2: purga por `entity_id`, `changes.local_user_id` e `changes.external_id`, mantém a ação listada e as de outras contas) e `cmiam-machine-erase` (ip/user-agent anulados e escopo da purga). CI: `verify-release.mjs` com `--version 0.3.0` e o `integrity` do lock, exit 0 (o filtro de caminhos do CI não roda sem mudança em `production/`: rodado à mão).

## 20/11/2026 — CMIaM F4, C7 (`cmiam-contingency grant`)

Prova nova: `test/integration/cmiam-contingency-grant-local.spec.ts` (6, como `cmcrm_iam_admin`: fora de contingência e sonda `available`/`anomaly` recusam; recusa durável, conta inativa e alvo sem vínculo recusam; motivo curto/longo, tipo e UUID inválidos recusam; sucesso grava autor do SO, `grant_issued`, auditoria sem o código e alerta crítico; alvo administrador sem segunda aprovação, `DECLARED` e `SERVICE_REFUSED` abrem; CHECK de autor no banco). Área cmiam: 29 arquivos, 478 passam, 1 pulado. `tsc --noEmit` limpo; eslint sem erro.

## 20/11/2026 — CMIaM F4, 0136 no dev e ganchos do roteiro (F-1b-CRM)

Migration `0136_iam_temporary_access_os_operator` aplicada no banco de dev (`kysely_migration` = 0136 por último). Backup antes: `/home/sakae/backups/cmcrm-dev-pre-0136-20261120.dump` (`pg_dump -Fc`, 1734 entradas no `pg_restore -l`). Desfazer: `pnpm --filter db migrate:down` ou restaurar o dump. `cmiam-contingency grant` responde o uso; pré-condição (`IAM_ADMIN_DATABASE_URL` no `.env` do api e pepper em `/etc/cmcrm/cmiam/contingency-pepper`, montado de `/home/sakae/cmcrm-dev-cmiam`) presente, valores não exibidos. Gancho `scripts/cmiam-f4-hook.sh`: as quatro ações rodadas uma vez no dev (conta de teste nova; a titularidade foi e voltou ao titular original).

## F5-R20 — prova (23/11/2026)

`cmiam-machine-workload.spec.ts` (6 testes, HTTP real da porta de máquina): (1) por tipo, count do R20 = itens que o R09 lista depois do desligamento; (2) esquema estrito, sem `item_id`, nome ou e-mail; (3) `frozen`/`local` recusam, `preparing` abre; (4) com o balde do R20 estourado (`RATE_LIMITED`), o R08 segue 200; (5) R01 lista R20; (6) conta removida não aparece. Com `cmiam-machine-routes`, `-offboard` e `-users`: 123 + 6 verdes; `tsc` limpo; eslint sem erro nos arquivos novos/alterados.

## F5-IDX-CRM — prova (23/11/2026)

EXPLAIN no banco de teste (5546), em cópia descartável com 150 mil linhas por tabela, 3 organizações, 5 mil responsáveis, papel `cmcrm_app` com RLS e `GROUP BY ... IN (500 ids)`: os 10 tipos passam a usar o índice novo (`companies_owner_idx`, `people_owner_idx`, `opportunities_owner_idx`, `opportunities_presales_idx`, `leads_owner_idx`, `teams_manager_idx`, `proposals_responsible_idx`, `economic_groups_responsible_idx`, `presales_demand_project_state_owner_crm_idx`, `ai_analysis_schedules_created_by_idx`). Antes caíam num índice alheio (`companies_org_cnpj_root_idx`, `leads_org_status_idx`, `opportunities_org_deal_type_idx`...). A forma antiga `coluna::text in` não usa o índice novo. Consultas críticas: lista de empresas e de oportunidades por organização/`created_at` segue no mesmo índice; as listas filtradas por dono passam de um bitmap sobre índice não relacionado para o índice de dono; nenhuma piorou. Testes: `cmiam-machine-workload`, `cmiam-machine-routes`, `-offboard` e mais cinco specs de repasse/dono (8 arquivos, 190 testes) e `migrations-roundtrip` (4) verdes; `tsc` limpo; eslint sem erro (um aviso de complexidade anterior, em `moveHandoverItems`, não tocado).

### F5-IDX-CRM — deploy no dev (23/11/2026)

Backup antes: `/home/sakae/backups/cmcrm-dev-pre-0137-20261123.dump` (`pg_dump -Fc`, 1734 entradas). 0137 aplicada no banco do dev antes do código (`kysely_migration` = 0137 por último; os 10 índices existem e válidos). API reimplantada na imagem `ea83701a` (label `org.opencontainers.image.revision` = `ea83701a616592a419edb9231c590595e9510d47`, saudável, `/api/health` 200). Desfazer: `/home/sakae/backups/f5-idx-desfazer-20261123.txt` (api anterior `ca2b4607`, imagem `sha256:32337f30…`; índices: `migrate:down` ou `drop index if exists`). Incidente: o disco do .110 encheu durante o build (0 livre) e o Postgres do dev fez recuperação de queda às 19:03 UTC, voltou sozinho e íntegro; liberados 29 GB removendo tags antigas de build `cmcrm-{api,web,worker}` (ficaram `ea83701a`, `ca2b4607`, `f24581e0` e `551db7f7`).


### Suíte no sha 3c8330f6 (24/11/2026, obra Demos no Proxmox F2)

Worktree limpo `3c8330f6`, `cmcrm-dev-01`, host com load ~30, banco de teste compartilhado (5546).
API (`flock`, `npx vitest run`): 138/140 arquivos, 1112 passed, 1 skipped, 2 failed — ambos
ambientais: `tenant-export-completeness` e `migrate-lifecycle` leem o banco compartilhado, que
contém tabelas `iam_*` de outras branches (ausentes das 112 migrations deste sha). Web: 1ª passada
42/53 arquivos (11 com timeout/"failed to start forks worker" por carga); os 11 reexecutados com
`--maxWorkers=2`: 11/11, 57 testes verdes.

## Limpeza de código morto, risco baixo (28/11/2026) — base master db751cde

`tsc --noEmit` da api e `tsc -b` do web limpos; `eslint` nos 38 arquivos alterados: 0 erros; testes de unidade da api (81 arquivos, inclui os 3 `cmiam-*`) e do web (64 arquivos) verdes; integração `cmiam-machine-catalog` e `cmiam-login` verdes (65 passaram, 1 pulado); `vite build` do web verde. Os specs de integração `cmiam-contingency-*` e `cmiam-machine-routes` estouraram 57 s sob carga e não foram concluídos. Lista do que saiu e do que ficou: `08-PENDENCIAS.md`, seção "Limpeza de código morto".

## AUD-CMCRM-005 parte 2 — idempotência de `/opportunities` (28/11/2026) — base master d503724f
`presales-inbound-idempotency.spec.ts` (7 testes, integração com banco de teste): (a) 404 → criar empresa → mesma chave e mesmo corpo = 201; (b) corpo corrigido após o 404 = 201 (antes 409); (c) sucesso repetido = mesmo 201 e mesmo id, uma oportunidade; (c2) corpo diferente = 409 `idempotency_key_reused`; (d) 6 chamadas simultâneas = uma oportunidade; (d2) simultâneas sem empresa = nenhuma oportunidade e chave livre; (e) 409 `event_out_of_order` com replay estável. Vermelho antes da correção em (a), (b) e (d2); verde depois. Suíte `presales-inbound`: 6 arquivos, 197 testes verdes.

## CM2 — nenhuma chamada de IA sai com provider/model (30/11/2026)
Testes novos/ajustados: `apps/api/test/unit/billing-ai-proxy-test-sem-modelo.spec.ts` (DTO recusa `provider`/`model`;
service entrega ao Temporal só `taskType`+`prompt`), `infra/temporal/test/cmsaas-ai-proxy-sem-modelo.spec.ts` (corpo do
teste = `task_type`+`prompt`) e `infra/temporal/test/agent-runtime.spec.ts` (mesmo com override gravado, o corpo do agente
não leva `provider`/`model`; substitui a regressão de 20/10/2026).

## AUD5 — auditoria de configuração, credenciais, export e login local; log HTTP (03/12/2026) — base master 3f83575e
Banco de teste isolado (porta 5547, só desta tarefa). Migration `0138`: `up`, `down` e `up` de novo, sem erro. API inteira em 3 fatias (`--shard`, 186 arquivos): 1708 passed, 2 skipped, 0 failed. Novos: `audit-coverage-aud5.spec.ts` (9: trigger em todas as tabelas da lista; ator/tenant/ação/alvo em pipelines, stages e política de senha; senha IMAP, tokens da agenda e segredo do webhook fora do registro; contador de IA não grava; `AuditEventService` e `sanitizarDetalhes`), `audit-auth-local-aud5.spec.ts` (3: login, recusa, renovação, troca de senha, saída, reuso; nenhuma senha nem token no registro), `audit-export-credential-aud5.spec.ts` (2: `privacy.export` e `platform.credential.updated`, sem a chave). Web: `AdminAuditTrailPage.test.tsx` 10/10 (varre as migrations e exige rótulo das tabelas novas). `tsc --noEmit` da API limpo.

## Conformidade com o CMSaaS Fase 2 (05/12/2026)
`cd production/infra/temporal && npx vitest run test/conformidade-cmsaas-f2.spec.ts` → 4 testes verdes contra as fixtures oficiais (forge/main 544736e): canonicalização, keyset/licença/comandos por kid, envelope offline e assinatura do lote. Nenhuma divergência.

## CRM-G1 — campo personalizado, meta duplicada, telefone na eliminação (07/12/2026) — base master 549b5582
Banco de teste isolado (porta 5599, só desta tarefa). Os três testes novos FALHAM na base (PUT 400 em vez de 200; POST/PATCH duplicado 500 em vez de 409; "fone ([removido]. Segue") e PASSAM no conserto. Suíte da API: 195 arquivos, 1742 passed, 3 skipped, 0 failed; pacote db: 47 passed; eslint sem erro.

## Parecer jurídico (22/12/2026, `resgate-2212-juridico`, cmcrm-dev-01)

Banco descartável (porta 5611), migrations até a `0167`. `typecheck` sem erro; `eslint` sem erro (313 avisos). `ai-gateway`, `integrations-security` e `db`: 113/113. Worker (área): 47/47; `imap-sync-real.spec.ts` não rodou (exige Greenmail e chave que o ambiente não tinha; `imap-sync.ts` não mudou). API (área): 411/411 e 81/81. Web (área): 217/217. Sem teste completo, sem prova visual em navegador e sem publicação.

### Telas no navegador (22/12/2026, `juridico-2212`)

Servidor de desenvolvimento da web no cmcrm-dev-01, com dependências já instaladas (Vite 8.3.5, anterior ao 8.3.8 do lockfile da branch) e **API simulada no navegador**: prova as telas, não o backend. IA (Subscrição), e-mail (caixa e Minha conta) e decisores, em 1920×1080 e 390×844, sem rolagem horizontal e sem erro no console. Decisores: botão desabilitado até a confirmação (tecla Espaço), ligar envia `supplierNoticeAccepted`, desligar volta ao início. Revisão de UI apontou três textos que ainda prometiam leitura de e-mail; corrigidos (teste do cartão, `DecisionMakersCard` e `EmailQueueView`: 16/16, `tsc -b` sem erro, `eslint` sem erro). Revisão de segurança sem bloqueante.

## 23/12/2026: máscara de credencial nos registros (mascara-credenciais-2212)

Teste `apps/api/test/unit/credencial-no-registro.spec.ts`, vermelho antes (8 segredos no evento do painel de erros, 4 no log) e verde depois. nginx 1.27.4 com a configuração do compose: 0 linhas com segredo no `access.log` e no `error.log`.

**Junção na `integracao-2212`.** nginx 1.27.4 (o da instalação e o da imagem web) com o repasse recusando a conexão: pedidos malformados (400, 405, 413, 501), decididos antes do `location`, não geram linha no `error.log` em `warn`; rotas com segredo na URL também não; o pedido de controle aparece. Colunas de erro gravadas no banco: `infra/temporal/test/colunas-de-erro-mascara.spec.ts` e `apps/api/test/unit/ai-run-erro-mascara.spec.ts`.

Suíte inteira sobre `98edd736` (cmcrm-dev-01, bancos em memória, Greenmail real): 3.265 testes, 3.262 passaram, 0 falhou, 3 pulados (API 2.178, web 667, worker 289, `integrations-security` 62, `db` 34, `ai-gateway` 25, `update-plan` 10). `typecheck` e `lint` sem erro. Playwright (`e2e`) não rodou.

## SDK 0.8.0 do CMIaM (23/12/2026, integracao-2212)
Vermelho antes (código anterior e SDK 0.6.0, testes novos): 7 de 159 falhavam. Depois: área CMIaM (`vitest run cmiam`, cmcrm-dev-01, banco em memória), 31 arquivos, 543 passaram, 0 falhas, 1 pulado. Vetores `cmcrm`: 65/65 de pedido de máquina (HTTP real), 32/32 de contingência (funções do SDK e leitor de códigos do R17), 13/13 de versão de entrada, JWS em `cmiam-login`. ESLint 0 erros, Prettier sem diferença. Ensaio sem `install`, com o `node_modules` de um checkout anterior e o SDK desempacotado nele: o `tsc` da API acusou 2 erros em `multipart-upload.ts`, arquivo não mudado; build, typecheck limpo e `pnpm install --frozen-lockfile` ficam para o CI.

## Emergência por pessoa antes da virada (23/12/2026, integracao-2212)
Vermelho antes: 6 de 8 casos de `cmiam-emergencia-preparing.spec.ts` falhavam no código anterior (R17 409 em `preparing`). Depois: `test/integration/cmiam-*` + `test/migrations/iam-*` 485 passam, 1 falha do próprio teste (mestre sem material), 1 pulado; refeitos os arquivos tocados: `cmiam-emergencia-preparing` 8/8, virada, códigos e rotas verdes; tela 11/11; typecheck de api e web ok. Suíte inteira e e2e não rodaram. Não provado contra CMIaM real.

## SDK 0.8.1 do CMIaM e nginx 1.30.9 no proxy (23/12/2026, integracao-2212)

Ensaio sem install na .110, em `/ram`, com Postgres em tmpfs. `vitest run cmiam`: 548 passam, 1 pulado; as 7 falhas eram da sonda no teste novo (chave pública com nome errado no próprio teste). Corrigido o teste, `cmiam-limites-de-prova.spec.ts` passa 12/12: os vetores `proof-limits-vectors.json` do CMCRM (4 de ID token, 7 de sonda) pelo `OidcClient` que o produto monta, e o prazo de 5 s do `/oidc/token` contra um servidor que não responde. Tipos e lint sem erro.

Proxy: `nginx -t` na 1.30.9 com a configuração extraída do compose; o upstream recebe `HTTP/1.0` nas quatro rotas, como na 1.27, e o log de acesso não traz a query.


O roteiro de DEV e demo da `integracao-2212` está em `docs/operacao/ROTEIRO-PUBLICACAO.md`.

## Entrega de login, formulários e vertical (23/12/2026, entrega-2312)

Na .110, tudo em memória: API e web reais, banco descartável, dados fictícios, CMSaaS de mentira só para confirmar o par. O administrador cadastrou duas verticais; o vendedor criou a oportunidade com vertical e subvertical, filtrou a lista, editou, abriu a ficha e enviou ao Pré-vendas. A oportunidade ficou com a escolha feita no envio. Capturas em 1850, 1366 e 390 px no dossiê `cmcrm-ci/entrega-2312/`.

Não provado: a entrega da demanda e da lista a um CMPCP de verdade (o worker não rodou) e a suíte completa (fica para o CI).


## 23/12/2026: caixa alta, cartões em 390 px e configuração inicial (entrega-2312)

Na .110, em memória: API, web e banco reais, dados fictícios. Suíte do web 679/679, tipos sem erro. Os e2e `phase1-profiles-and-user-lifecycle` e `phase1-visual` passam, cada um em banco vazio, depois de atualizados (troca da senha provisória, filtro "Mostrar inativos", lista mínima de usuários sem e-mail). Nas telas capturadas não há texto com `text-transform: uppercase` nem rolagem lateral da página. Capturas em `cmcrm-ci/entrega-2312/`.

Não provado: a suíte completa (fica para o CI). Em 390 px a tabela de Empresas ainda rola de lado; o pedido cobria oportunidades e verticais.

## 24/12/2026 — menu Criar com login real (df3fcbb7, DEV e demonstração)

Pela tela, em 1850 px: Empresa, Oportunidade, Tarefa e Nota gravadas, reabertas, arquivadas e conferidas na trilha. Visualizador não vê o botão Criar e a gravação forçada volta 403; vendedora no cadastro de verticais (DEV) volta 403. Defeito achado: valor `1.234,56` gravava R$ 0,00 (conserto em `crm-prova-2412`, não publicado). Não provado na demonstração: vertical e subvertical (nenhuma cadastrada; sem conta de administrador). Capturas no dossiê `cmcrm-ci/prova-real-2412/`.

## funcional-2412 (24/12/2026)

`e2e/tests/botoes-2412.spec.ts` clica cada ação nova numa pilha descartável (precisa de `CMCRM_E2E_PG_CONTAINER`). Não provado pela tela: a liberação temporária (exige instalação integrada com o CMIaM fora), coberta por teste de componente e pela suíte de contingência da API.

## 24/12/2026 · crm-completo-2412

Prova pela tela no DEV, com login real e API, web e worker temporários. Roteiro e saídas no dossiê `cmcrm-ci/completo-2412/PASSO-A-PASSO.md`.



## 24/12/2026: manual e link no rodapé (manual-link-2412)

No `.110`: typecheck do web; 54 testes (`manual`, `JobsFooter`, `AppBar`, `AppShellLayout`); imagem do web construída; `/manuais/` 200 e inexistente 404 com a CSP de produção; navegador a 390 px com API simulada (rodapé visível, "Ajuda desta tela" abre `#tela-tarefas`, busca, sem erro de CSP) e ampliar imagem por teclado. Sem publicação; suíte completa não rodada.

## Manual do CMCRM, versão 1 (24/12/2026, branch `manual-2412`)

- Imagem do web construída da branch; 4 páginas do manual abertas nela em 1850 e 390 px, claro e escuro: sem rolagem lateral, sem link ou âncora quebrados, sem id repetido, 14 imagens carregando, busca com resultado. Impressão gerada em PDF.
- Rodapé e "Ajuda desta tela" conferidos com login real numa pilha descartável com a semente fictícia.
- Amostra de botões citados conferida na tela pelo nome exato.
- Teste da área (`src/shell`): 78 aprovados; `manual.test.ts` 14 aprovados depois da última correção; tipos do web sem erro. Suíte completa não rodada.
- Não coberto: modo CMIaM ligado, e-mail, aprovações, pré-vendas e as telas que a `crm-completo-2412` está mudando (sem imagem ainda). Vídeos não produzidos.


## defeitos-admin-2412 (24/12/2026)

No DEV (`.110`), login real pelo CMIaM, dados fictícios `DA2412`:

- Expurgo: prévia aberta e cancelada. Nada foi expurgado (nenhum prazo ligado).
- Esquecimento de titular fictício: prévia, confirmação de identidade e conclusão pela tela em 163 s (148 mil linhas de trilha).
- Acesso: arquivo preparado, baixado, entrega registrada, pedido concluído.
- CMPEX: envio travado, motivo, tentar de novo e desistir com motivo (1850 claro, 390 escuro).
- Duplicatas: comparar, mesclar, recarregar e desfazer.
- Carregamento: sem aviso de restrição com a API atrasada em 4 s.
- Largura: nenhuma tela da Administração estoura em 1850 nem em 390.

O navegador de teste roda num contêiner: no próprio `.110`, o Chromium derruba requisições longas quando outro contêiner sobe (`ERR_NETWORK_CHANGED`).


## Cobertura do manual (24/12/2026, branch `manual-cobertura-2412`)

- Inventário do web: 177 funções de gravação com tela, todas ligadas a um processo; 109 processos, 109 com seção.
- `node build-manual.mjs`: 4 páginas, sem link ou âncora quebrados. `manual.test.ts`: 14 aprovados (no .110).
- Não conferido em navegador; sem captura nova, sem publicação.

## L6 — leitor local e retomada (30/12/2026, só ambiente isolado)

Temporal 1.28.1 e ClamAV 1.4.5 reais, IA desligada: worker morto durante o OCR de um PDF de 14 páginas e religado; terminou `processado` com 11 trechos, 11 índices distintos. EICAR ficou `infectado`; PDF com senha, `falha` com o motivo. Testes: `infra/temporal/test/leitor-de-arquivo.spec.ts` e `documento-retomada.spec.ts`, `apps/api/test/integration/documents-entrega-repetida.spec.ts`. A suíte inteira não rodou.

## L7 — 30/12/2026 (só ambiente isolado)

Testes das áreas alteradas e tipos de API, web e worker. Tela real percorrida a 1850 e 390, sem estouro lateral. A leitura do arquivo foi real; a IA foi substituta (o texto diz `[IA SUBSTITUTA]`) e o veredito do antivírus foi gravado pelo roteiro, sem ClamAV naquela pilha. ClamAV, Temporal e CMSaaS de ponta a ponta no fluxo novo: não exercitados. Suíte inteira: não rodada.

## 30/12/2026 — mensagens da equipe (lote-l11-3012)

`team-inbox-l11.spec.ts` (15 casos: isolamento entre organizações, grupos e administrador; desativado; texto ausente do banco, trilha, aviso e saída do processo; rotação de chave; envios simultâneos; 1.000 mensagens com busca; ocultação; arquivo do titular; prévia de retenção), `team-letters-retention.spec.ts` e `aud15-erasure-lugares` (111/111). Fotos 1850 e 390 no dossiê `cmcrm-conferencia/evidencias/l11/`; a aba do CMPCP foi fotografada com o pareamento simulado no navegador. Suíte inteira e e2e não rodaram.

## R4-3-005, reunião (30/12/2026, `lote-reuniao-3012`, só ambiente isolado)

`apps/api/test/integration/reuniao-3012.spec.ts` (7) e `infra/temporal/test/documento-retomada.spec.ts`. Tela em pilha com antivírus, Temporal e leitor reais e IA substituta; fotos em `dossies/cmcrm-conferencia/evidencias/reuniao/`. Suíte inteira e e2e não rodaram.

## 30/12/2026 — junção L7, R10 e reunião, download e navegação (P0E, só ambiente isolado)

Migrações do zero (197) e a partir da 0185 (0186 a 0260): mesmo catálogo, conferido por consulta, e trilha gravada na 0185 inalterada. Download pelo navegador a 1850 e 390, com worker e ClamAV reais: aprovado baixa com o nome certo (oportunidade e reunião); em análise e reprovado sem botão e com 403; sem sessão, 401. Menu e abas da Administração percorridos em Solo e Integrado a 1850 e 390, sem erro de console, chave crua ou rolagem lateral. O modo Integrado usou par substituto, sem CMPCP real. A suíte inteira não rodou.
## L9 — licitações em Leads (30/12/2026, só ambiente isolado)

- `apps/api/test/integration/radar-tela-l9.spec.ts`: 14/14. Área da API (radar, certame, auditoria, apagamento, exportação, documentos, leads): 216 testes; uma suíte falhou só no `afterAll` de 30 s de `tenant-export-roundtrip.spec.ts`, com a máquina carregada.
- Web (leads, Meu Dia, oportunidades, auditoria, shared, api): 443/443; `tsc -b` e lint sem erro.
- Telas vistas em 1850 e 390, sem rolagem lateral, com os editais reais do PNCP das fixtures. Sem IA.
- Não provado: os casos de "um lead por licitação" não foram rodados antes da correção; a prova com editais reais das seis fontes estaduais depende do L8E; caixa de fornecedor (L10) fora.

## L10 e fecho do L9 — 30/12/2026 (só ambiente isolado)

- `fornecedores-l10.spec.ts` 13/13 (banco e clamd reais, vírus de teste EICAR); `radar-tela-l9.spec.ts` 17/17. Fecha o "não provado" do L9 sobre duplicidade.
- "Não duplicar" com a correção desligada: caíram lead à mão e Radar (nos dois sentidos), número escrito de outro modo, dois cadastros juntos, dois cliques, lembrete, soma por lote, separação após conversão e PDF. "Vincular oportunidade existente" não tem trava que se desligue (a correção é a própria rota).
- Postfix local e mensagens inventadas: legítima, remetente falso, outra caixa, vírus, repetida, ambígua, edital já coletado e API desligada no meio (ficou na fila e entrou uma vez). Outra organização (chave errada) provada no teste.
- Telas em 1850 e 390 (dossiê `cmcrm-conferencia/evidencias/l10/`). Sem IA e sem CMPCP.
- Não provado: DMARC real, servidor de e-mail de cliente, suíte inteira.
## Lote listas (30/12/2026, ramo `lote-listas-3012`, não publicado)

Testes de área, pilha descartável, dados fictícios. A suíte inteira não rodou.

- **R4-3-001:** mesma base antes e depois, 1850 e 390 px. Linha de tabela de 36 para 28 ou 29 px; cartão de empresas em 390 de 338 para 168 px. Listas vazias na semente (aprovações, comunicações, mensagens, atividades, demandas) não foram vistas com dados.
- **R2-07:** `r2-07-valor-da-proposta.spec.ts`, com o CMPCP substituído.
- **R1-05:** sem código novo; `acesso-3012.spec.ts`, `acesso-3012-envios.spec.ts` e configurar, trocar e testar pela tela contra servidor de e-mail local.

## P0F (30/12/2026)

- Migrações do zero e a partir da 0185 com dado: mesmo catálogo e trilha idêntica (até a 0290); `porte-l1-migracoes` sobe, volta e sobe com a 0291.
- Dado real, só leitura, em banco descartável: 2.189 publicações do PNCP e das seis fontes estaduais passaram pela ingestão e todos os certames foram aceitos pela tela: 1.765 leads, 260 recusados como "pode ser a mesma", nenhuma compra com dois leads. RS lido por inteiro (280 editais, todos com itens).
- Testes: `radar-p0f.spec.ts`; o de duas pessoas vinculando falha sem a trava de linha.

## 31/12/2026 — FECHAREV4

`rev4-3112.spec.ts` (9 casos) e os arquivos de área da API, do worker e do web. A suíte inteira e os 124 cenários em três motores não rodaram: são a etapa seguinte.

## 31/12/2026 — FECHAREV5

`rev5-3112.spec.ts` (22 casos, entre eles 360 sequências de convite, documentos, status, aprovação e retenção) e prova pela tela em 1850 e 390 (capturas em `evidencias/rev5` do dossiê da conferência). Mapa de quem grava, lê, apaga e exporta: `entrega/MAPA-DADO-FORNECEDOR.md`, no mesmo dossiê.

## 31/12/2026 — sexta revisão (FECHAREV6)

`apps/api/test/integration/rev6-3112.spec.ts` (ocultação repetida com o papel de retenção, encerramento, B1, B3) e o caso 503 em `r10-mensagens-cmpcp.spec.ts`.

## 31/12/2026 — PUBDEV (`88525b1b` no DEV, base nova)

- Worker: 415/415 em cinco rodadas do pacote inteiro com carga. O vermelho anterior era corrida entre arquivos de teste na fila global de automações (reproduzida; corrigida com trava de banco no próprio teste).
- `db` 46/46 em banco zerado; web 970/970; API nos specs de privacidade, trilha e afins 280 (1 pulado). A API inteira tinha sido rodada em `8e6f9b64`.
- Volta ensaiada: antiga com 173 migrações (até `0183`) intacta; nova com 209 (até `0297`).
- Pela tela em 1850 e 390: entrar, Radar, fornecedor até oportunidade, pedido de acesso encerrado sem abrir, esquecimento encerrado sem conferir, tela do CMPCP. Capturas em `evidencias/pubdev/` do dossiê da conferência.
- Não provado: par real com o CMPCP, IA, envio de e-mail, CMIaM na instalação nova.

## 31/12/2026 — sétima revisão (FECHAREV7)

`apps/api/test/integration/rev7-3112.spec.ts` (rota inteira: papel, senha, motivo, trilha, chave ausente, troca anterior à 0297, três voltas com sobra) e `apps/web/src/pages/admin/TrocasDeTexto.test.tsx`.

No DEV, a tela mostrou que o filtro global descartava o `code` `CHAVE_AUSENTE`, e a confirmação de perda não aparecia; o teste não registrava o filtro. Corrigido em `dae7b3f5`, com o filtro no teste.

- Suíte da API em `dae7b3f5`, 16 partes: 3062 passaram, 4 puladas, 0 falhas.
- db, web, worker e pacotes rodaram em `65c3f262`; o código deles é o mesmo nos dois.
- semgrep 1.190.0 em `dae7b3f5`: 16 avisos WARNING/INFO, nenhum em linha desta revisão.
- DEV (base só fictícia, migration 0298): API em `dae7b3f5`, web e worker em `65c3f262`. Encerramento de troca e de pedido de acesso em 1850 e 390, sem rolagem lateral e sem violação no axe (WCAG 2 A/AA).
- Não provado: par real com o CMPCP, IA, e-mail, CMIaM na instalação nova, uso só por teclado, trivy, `down()` da 0298.

## 31/12/2026 — oitava revisão (FECHAREV8)

`apps/api/test/integration/rev8-3112.spec.ts`, pela rota inteira: no código `405d022f` falham os casos de B1, B3 e B4; o de B2 passa sem mudança.

- Suíte inteira em `3cacc28d`: API 3070 passaram, 4 puladas (16 partes); web 974; worker 415; db 46; integrations-security 62; ai-gateway 30; update-plan 10. Nenhuma falha.
- DEV (base fictícia, sem migração): API, worker e web em `3cacc28d`; IA desligada antes e depois. Diálogo de encerramento em 1850 e 390, sem rolagem lateral; o botão só libera com a confirmação (respostas de privacidade simuladas, nada gravado).
- Não provado: par real com o CMPCP, IA, e-mail, CMIaM na instalação nova. Os 124 cenários em três motores não rodaram; o comando está no dossiê da conferência (`entrega/BATERIA-124.md`).

## JUNTA8: comando recusado e nomes trocados com o CMSaaS (31/12/2026, código `5a0e285d`, não publicado)

- Suíte em partes, em contêineres descartáveis, sobre `e5a430ea`: API 3067 verdes e 3 vermelhos (lista de permissão do `withScheduler` e 2 do antivírus, ausente no laboratório), 4 pulados; worker 420/420; web 974/974; `ai-gateway`, `integrations-security` e `update-plan` 102/102. Em `5a0e285d`: os 3 repetidos verdes (arquivos com 15/15), banco limpo 46/46, área do worker 26/26, `typecheck`, `format:check`, `lint` (0 erros) e `build` verdes. Duas partes da API (10 e 11) só encerraram no limite de tempo, depois do resumo.
- Tela de Subscrição aberta em 1850 e 390, cheia e vazia, com a API simulada.
- Não provado: troca real com um CMSaaS no ar (os nomes vêm do código dele), e2e (BATERIA-124) e o relato de problema contra o CMSaaS real.

## LOTE9 — só o conferido é gravado (31/12/2026)

`infra/temporal/test/heartbeat-so-conferido.spec.ts`: 5 casos falhavam em `a34851b9` e passam depois. Área: worker 135/135, API 10/10, web 4/4.

Troca real no CMCRM DEV (`a34851b9`) com o CMSaaS DEV: HTTP 200, nenhum nome fora do contrato no pedido nem na resposta, assinaturas de licença, comandos com versão e mensagens conferem, 1 `force_kb_sync` registrado e confirmado. `POST /report-problem`: 201 com `bugrpt_16857e9b3fa55fbe`; a lista do lado do CMSaaS não foi aberta.

## Suíte inteira em `c7461d7f` mais o conserto de dois testes (31/12/2026)

Na `.110`, em pasta descartável, com os passos do `ci.yml`: `format:check`, `typecheck`, `lint` (0 erros) e `build` passaram. Testes: db 46, pacotes 102, web 974, API em 16 partes (`vitest --shard`) e Temporal. Cobertura não medida (rodou sem `--coverage`); e2e fora, como no CI.

Dois defeitos de teste, sem mudança no produto:

- `acesso-3012` e `fornecedores-l10` exigiam `INTEGRATIONS_TOKEN_ENCRYPTION_KEY` já no ambiente, que o job da API não define. `apps/api/test/setup.ts` sorteia a chave.
- `relogio-l2-3012` lia a primeira linha do usuário; a varredura global de `daily-digest-sweep`, em paralelo e com o relógio real, podia criar outra.

## LOTE17 (01/01/2027): envio ao CMPCP com o socket derrubado

`production/infra/temporal/test/lote17-envios.spec.ts` (23 casos, CMPCP de imitação que recusa a conexão e volta na mesma porta) e `production/apps/api/test/integration/lote17-reenvio.spec.ts` (5 casos: duplo clique, outra organização, pedido superado, falha ao disparar, trilha sem corpo).
