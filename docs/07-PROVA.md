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
