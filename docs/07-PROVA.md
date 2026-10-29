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
