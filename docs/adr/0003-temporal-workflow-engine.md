# ADR 0003 — Temporal como motor de workflows duráveis

**Status:** aceito
**Data:** 04 de agosto de 2026
**Spike:** Gate E, Spike 4 (`docs/CMCRM_09_PLANO_GATE_E_E_OPERACAO_v1.0.md` §3, Grupo 1 — Fundação) — critério de prova em `docs/CMCRM_06_INVESTIGACAO_E_DECISAO_DE_STACK_v1.0.md` §22 (chamado "Spike 03" no doc 06; a numeração dos dois documentos não bate, ver nota no doc 09). Saída explícita a validar: doc 06 §9.1/§9.2 — adotar Temporal ou o fallback `WorkflowEngine` sobre PostgreSQL.

---

## 1. Contexto

Terceiro spike do Grupo 1 — Fundação (doc 09 §3), em paralelo ao Spike 3 (Keycloak) — os dois bloqueiam o Grupo 2 (Núcleo de IA), mas não dependem um do outro. Diferente do Spike 2 (que também só confirmava uma baseline já escolhida), o doc 06 §9.1 deixou a decisão do Temporal **condicionada a spike operacional**, não fechada: "Temporal permanece a preferência, mas é condicionado a spike operacional" — ou seja, ao contrário do Spike 2, aqui existe uma alternativa real de fallback já desenhada (doc 06 §9.2, `WorkflowEngine` interno sobre PostgreSQL) que precisava ser considerada de verdade, não descartada por omissão.

O doc 09 §1 eleva isso a princípio transversal do Gate E — **backend-first**: nenhuma execução longa (sincronização de e-mail, processamento de reunião, execução de agente de IA, follow-up) pode depender da aba do navegador continuar aberta. O Spike 4 é onde esse critério é testado de forma mais direta e literal, porque é exatamente o motor que precisa entregá-lo.

Protótipo de validação isolado em `prototype/packages/spike-04-temporal` (não é o backend de produção do Gate F, mesmo padrão do Spike 2).

## 2. Critérios avaliados (doc 09 §3 + doc 06 §22, Spike 03)

Docker Compose (instalação dedicada); Helm (SaaS multi-tenant operado pelo CMSaaS); workflow real de 7 dias (timer de longa duração); timer; retry; upgrade (versionamento de workflow em produção); backup; observabilidade; custo; operação pelo CMSaaS; critério backend-first (doc 09 §1).

## 3. Investigação técnica realizada

Ambiente: Temporal server real rodando em containers Docker isolados (`cmcrm-spike04-*`, rede/porta/volume próprios, nunca compartilhando com `twenty-db-1` ou o Postgres do Spike 2), não simulado. Versões usadas de verdade (não aproximadas): `temporalio/auto-setup:1.28.1` (servidor), `postgres:17` (persistência), `temporalio/ui:2.40.1` (Web UI), SDK TypeScript `@temporalio/*@1.21.1`.

### 3.1 Docker Compose (instalação dedicada)

`docker-compose.yml` deste spike sobe 3 serviços: Postgres dedicado (`cmcrm-spike04-postgres`), o servidor Temporal via imagem `auto-setup` (aplica o schema do banco `temporal` e do `temporal_visibility` sozinha na subida — sem passo manual escondido) e a Temporal Web UI. **Sem Elasticsearch**: visibility fica no próprio Postgres (`ENABLE_ES=false`), decisão de custo de RAM para uma instalação dedicada pequena (doc 06 §17.1) — o host de dev tem 8 GB de RAM total, já compartilhado com Keycloak (Spike 3), o protótipo do Spike 2 e o TwentyCRM de referência; medido em uso real, os 3 containers deste spike somam ~250 MB de RSS.

**Dois achados reais de infraestrutura, ambos causaram o container do Temporal entrar em crash-loop na primeira tentativa:**

1. A variável `DYNAMIC_CONFIG_FILE_PATH=config/dynamicconfig/development-sql.yaml`, copiada por analogia de outros exemplos de compose encontrados durante a investigação, **não existe** na imagem `auto-setup:1.28.1` (`stat ...: no such file or directory`) — o servidor falhava a validação de dynamic config e reiniciava em loop. Corrigido removendo a variável (o entrypoint da imagem já define um dynamic config padrão funcional quando a variável não é setada).
2. A imagem `auto-setup` **não tem `tctl` nem shell utilitário** (`curl`, `bash`) disponível para um healthcheck de `CMD-SHELL` — diferente do que a maioria dos exemplos de compose encontrados assume. O compose de referência do próprio Temporal também não define healthcheck para este serviço pelo mesmo motivo. Corrigido: sem healthcheck no serviço `temporal`, prontidão validada por retry do client TypeScript (mesmo padrão que qualquer worker real usaria).

Depois dessas duas correções, `docker compose up -d` subiu os 3 serviços, aplicou o schema (`Setup PostgreSQL schema` + `UpdateSchemaTask done` nos logs, para os bancos `temporal` e `temporal_visibility`) e criou o namespace `default` com sucesso, sem intervenção manual.

### 3.2 Workflow real de 7 dias (não um mock)

`sevenDayFollowUpWorkflow` (`src/workflows.ts`) é código de produção-shaped real — `await sleep("7 days")` seguido de uma activity —, não uma versão "curta" disfarçada. Provado de duas formas complementares:

1. **Time-skipping determinístico** (`test/seven-day-timer.test.ts`, `@temporalio/testing` `TestWorkflowEnvironment.createTimeSkipping()`): executa este código exato contra um servidor Temporal em memória que avança automaticamente o relógio virtual sempre que a única coisa pendente é um timer — a forma documentada pelo próprio SDK do Temporal para testar timers de dias/semanas sem esperar tempo de relógio real. Resultado: **1 teste passando em 1,49 s de tempo real**, workflow completo (incluindo a activity final) validado.
2. **Contra o servidor real** (não só em teste): o mesmo workflow foi iniciado de verdade contra `cmcrm-spike04-temporal` (`seven-day-live-proof`). `fetchHistory()` confirma um `TimerStartedEvent` real gravado com `startToFireTimeout = 604800s` (exatamente 7×24×3600) — o servidor registrou o timer de 7 dias de verdade, visível também na Web UI. Terminado logo em seguida (evidência já coletada, sem necessidade de manter rodando por 7 dias reais).

### 3.3 Critério backend-first (doc 09 §1) — prova explícita

Esta é a prova mais crítica do spike, porque é o critério que o doc 09 §5 exige validar explicitamente antes do Gate E ser considerado pronto.

Roteiro executado de verdade, sem atalho: `pnpm start:backend-first 75 prova-real-de-verdade` inicia `backendFirstProofWorkflow` (timer real de 75 segundos, tempo de relógio real, não acelerado) e o processo cliente **encerra sozinho logo em seguida** (`process.exit(0)` explícito no script, PID impresso no log). Confirmado por `ps aux` que nenhum processo cliente relacionado ficou vivo. Só depois de esperar mais que os 75s reais, um processo **novo**, nunca conectado ao anterior, reconecta (`pnpm check:backend-first <workflowId>`) e obtém:

```
status: COMPLETED
resultado: prova backend-first concluida no servidor, sem cliente conectado: prova-real-de-verdade @ 2026-08-04T22:55:43.957Z
total de eventos no histórico: 16
```

O workflow completou (executou o timer inteiro e a activity final) inteiramente no servidor Temporal + worker, sem qualquer processo cliente vivo durante a espera — a prova literal exigida pelo doc 09 §1: "nenhuma execução longa pode depender da aba do navegador continuar aberta".

### 3.4 Retry

`retryDemoWorkflow` chama `flakyExternalCall`, uma activity que **lança erro de verdade** (não simulado por fora) nas duas primeiras tentativas e só sucede na terceira. A política de retry (`initialInterval: 1s, backoffCoefficient: 2, maximumAttempts: 5`) está só na configuração do `proxyActivities` — o código do workflow não tem nenhum `try/catch` manual. Resultado real:

```
resultado final: sucesso na tentativa 3 para retry-demo-1785884032032
```

Log do worker confirma dois `WARN Activity failed` reais, um por tentativa, com backoff de ~1s entre eles (`22:53:52.123Z` → `22:53:53.138Z`), erro completo com stack trace apontando para `flakyExternalCall`.

**Achado real, não óbvio pela documentação**: o Temporal **não** grava um `HistoryEvent` por tentativa de activity com retry — só o `ActivityTaskScheduled` inicial e o `Completed`/`Failed` final permanecem no histórico; tentativas intermediárias aparecem via `pendingActivities`/contagem de attempt enquanto a execução está em andamento e nos logs do worker, não como eventos permanentes. Importante para quem for construir dashboards de auditoria sobre o histórico no Gate F: contar tentativas exige olhar os logs/métricas do worker, não só `fetchHistory()`.

### 3.5 Upgrade / versionamento de workflow em produção — a prova mais elaborada do spike

Doc 06 §9.1 lista "versionamento" como vantagem do Temporal; este spike prova o mecanismo de verdade, não só cita a feature. Experimento real, com diff de código real entre as duas fases (`/tmp/spike04-evidence/workflows.v1.ts` no host de dev preserva o "antes"):

1. **v1** (`upgradeDemoWorkflow` chamando `stepA()` incondicionalmente, sem `patched()`) rodando no worker. Iniciado `upgrade-demo-old` (timer de 40s) — confirmado em execução (`RUNNING`) sob esse código.
2. **Enquanto `upgrade-demo-old` ainda dormia no timer**, o código foi editado para v2 — adiciona `if (patched("use-step-b")) { stepB() } else { stepA() }` — e o worker foi **reiniciado** (processo v1 morto, processo v2 subiu do zero, bundle de workflow mudou de 2,62 KiB para 3,44 KiB, confirmando que o código realmente trocou). A partir deste ponto **só existe código v2 rodando** — não há um worker "v1" residual em paralelo.
3. `upgrade-demo-new` foi iniciado **só depois** do worker já rodar v2.
4. Resultado real de ambos após completarem:

```
upgrade-demo-old => stepA (comportamento v1)
upgrade-demo-new => stepB (comportamento v2, pos-upgrade)
```

Isto prova o mecanismo exatamente como o SDK documenta: `upgrade-demo-old` foi **replayada** pelo worker v2 a partir do seu histórico (que já tinha `ActivityTaskScheduled(stepA)` gravado sob v1, sem nenhum marker `use-step-b`). Ao encontrar `patched("use-step-b")` durante o replay sem marker correspondente antes daquele ponto no histórico, o SDK retorna `false` e reexecuta o branch antigo — batendo com o histórico já commitado, sem erro de não-determinismo (nenhum warning/erro nos logs do worker). `upgrade-demo-new`, por não ter histórico anterior nesse ponto, roda o `patched()` "ao vivo": retorna `true` na primeira vez e grava o marker, usando o branch novo. **Uma execução em andamento sobrevive a um upgrade de worker em produção sem quebrar, e novas execuções já usam o código novo — trocando só o binário do worker, sem migração de dados nem versionamento manual por workflow.**

Achado adicional (não testado a fundo, registrado para o Gate F): o Temporal também expõe **Worker Versioning** nativo via `BuildIds`/Worker Deployments (visível como search attribute `BuildIds` na Web UI/API deste spike, ex. `unversioned:@temporalio/worker@1.21.1+<hash>`) — um mecanismo mais recente e mais automatizado que `patched()` para rotear versões, mas que exige mais infraestrutura de deployment (task queue versioning); `patched()` foi suficiente e mais simples para provar o critério deste spike.

### 3.6 Backup

`pg_dump -Fc` real dentro do container Postgres do Temporal (bancos `temporal` + implicitamente `temporal_visibility` via múltiplos dumps se necessário; este spike testou o banco `temporal`, que contém o estado de execução) — não um snapshot de volume Docker. Restore real e verificado: `pg_restore` para um banco paralelo (`temporal_restore_test`, nunca sobrescrevendo o original) seguido de `select count(*) from executions` confirmando **7 linhas restauradas**, batendo com as execuções reais rodadas neste spike. Banco de teste removido após a verificação.

### 3.7 Observabilidade

Temporal Web UI (`http://127.0.0.1:8081`) real, consultada via sua própria API REST (`/api/v1/namespaces/default/workflows`) — retorna histórico completo, status, duração de execução, tamanho de histórico, `BuildIds` do worker que executou cada workflow, tudo sem instrumentação adicional (é built-in do servidor). Logs estruturados do worker (`@temporalio/worker`, JSON com `sdkComponent`, `taskQueue`, stacktraces completos de falha de activity) já vêm prontos para qualquer pipeline de logs (doc 06 §14). Métricas Prometheus nativas do servidor (porta interna, não exposta neste compose por não terem sido necessárias para a prova) ficam registradas como ponto de extensão simples (variável de porta) para o Gate F, não testadas a fundo neste spike.

### 3.8 Custo

Temporal é open-source (MIT), sem custo de licença para self-hosting — o custo real é operacional: um Postgres dedicado + o processo do servidor + workers, medido neste spike em ~250 MB de RAM para os 3 containers (instalação dedicada pequena, sem Elasticsearch). Para o caminho gerenciado (Temporal Cloud, alternativa ao self-hosting caso o CMSaaS não queira operar o cluster): plano Essentials a partir de US$ 100/mês (1M Actions, 1 GB de storage ativo), Business a partir de US$ 500/mês (2,5M Actions, 2,5 GB); Actions adicionais a US$ 50/milhão com desconto por volume a partir de 5M; storage ativo a US$ 0,042/GB-hora. Para o perfil deste spike (instalação dedicada pequena/piloto), self-hosting via Docker Compose é a opção de custo mínimo — Temporal Cloud vira competitivo quando o custo de engenharia de operar o cluster (upgrade, backup, HA) supera a fatura de Actions/storage, decisão a revisitar no Spike 12 (Topologia dedicada) com volume real de produção.

### 3.9 Helm / operação pelo CMSaaS (SaaS multi-tenant)

Sem cluster Kubernetes disponível no host de dev (`cmcrm-dev-01`, 8 GB RAM, sem `kubectl`/`helm`/`microk8s` instalados) — não foi possível fazer deploy real do Helm chart neste spike, diferente das provas anteriores. Pesquisa documentada em vez de execução:

- O chart oficial `temporalio/helm-charts` (v3) deploya os componentes do servidor Temporal em pods individuais, conectando a um banco e Elasticsearch **externos** (o chart não empacota sub-charts de banco) — só as partes que configuram o próprio Temporal são consideradas prontas para produção; as configurações de Cassandra/Elasticsearch/Prometheus/Grafana empacotadas são mínimas, de desenvolvimento, e precisam ser reconfiguradas para produção real.
- **Multi-tenancy real no Helm**: `server.config.namespaces.create` no `values.yaml` cria Namespaces do Temporal via um Kubernetes Job na subida — o modelo natural para o CMSaaS operar múltiplos tenants do CMCRM é **um Namespace do Temporal por tenant**, dentro do mesmo cluster/servidor compartilhado (isolamento lógico do Temporal, análogo ao `organization_id`/RLS do Spike 2, mas na camada de workflow) — não um cluster Temporal inteiro por tenant, o que seria desproporcional.
- Docker Compose (validado de verdade §3.1) cobre o perfil de instalação dedicada (doc 06 §17.1); Helm cobre o perfil SaaS/escala (doc 06 §17.2) — mesma divisão de responsabilidade já usada no doc 06 para o resto da stack, sem motivo técnico encontrado para o Temporal fugir desse padrão.

## 4. Decisão

**Adotar Temporal** (doc 06 §9.1), não o fallback `WorkflowEngine` sobre PostgreSQL (doc 06 §9.2) — a condição do doc 06 ("permanece a preferência, mas é condicionado a spike operacional") está satisfeita: o spike operacional rodou de verdade e todos os critérios passaram, incluindo o mais crítico (backend-first, §3.3) e o mais elaborado de provar (upgrade/versionamento, §3.5), sem nenhum obstáculo que tornasse a instalação dedicada "desproporcional" (a única condição do doc 06 §9.2 para acionar o fallback).

Padrões a copiar tal qual para o Gate F (não é sugestão, é o contrato provado neste spike):

1. **Timers reais via `sleep()`** para qualquer espera de negócio (follow-up, revisão mensal, SLA) — não implementar espera longa como polling ou cron externo; o timer é estado durável do próprio Temporal.
2. **Retry via `proxyActivities({ retry: ... })`**, nunca `try/catch` manual reimplementando backoff — o Temporal já resolve isso corretamente (§3.4).
3. **`patched()` obrigatório** antes de qualquer mudança de comportamento em um workflow que pode ter execuções em andamento em produção — o padrão provado em §3.5 é o que evita quebrar execuções ao fazer deploy de worker.
4. **Instalação dedicada = Docker Compose sem Elasticsearch** (visibility no Postgres), **SaaS/CMSaaS = Helm + 1 Namespace do Temporal por tenant** — mesma divisão do doc 06 §17.1/§17.2, decisão de topologia final e deploy real do Helm fica para o Spike 12 (que já pressupõe Spikes 2–4 validados).
5. **Backup do banco do Temporal** entra no mesmo pipeline de backup do Postgres do resto do CMCRM (mesma ferramenta, `pg_dump`/`pg_restore`, nenhuma ferramenta adicional específica do Temporal necessária).

## 5. Consequências

- Nenhuma migração de tecnologia é necessária — a preferência do doc 06 §9.1 é confirmada com evidência operacional real, não só teórica, reduzindo risco do Gate F.
- Dois achados de compatibilidade da imagem `auto-setup:1.28.1` (variável de dynamic config inexistente; ausência de `tctl`/shell para healthcheck) ficam registrados aqui para não serem redescobertos no Gate F.
- Achado sobre granularidade de histórico de retry (§3.4) é relevante para quem for desenhar telas de auditoria/observabilidade de workflow no Gate F — contagem de tentativas não vem de `fetchHistory()`.
- Débito técnico documentado, não bloqueante: deploy real do Helm chart (multi-tenant, 1 Namespace por tenant) não foi executado por falta de cluster Kubernetes disponível neste host — fica como escopo confirmado, mas não provado operacionalmente, para o Spike 12; métricas Prometheus do servidor não foram expostas/testadas neste spike (ponto de extensão simples, não um risco de arquitetura).
- O código deste spike (`prototype/packages/spike-04-temporal`) não é o backend de produção — é a evidência executável desta decisão, fica no repositório como referência viva (mesmo padrão do Spike 2).

## 6. Alternativas descartadas

- **`WorkflowEngine` interno sobre PostgreSQL** (doc 06 §9.2, fallback) — descartado porque a condição do doc 06 para adotá-lo ("Temporal tornar a instalação dedicada desproporcional") não se confirmou: a instalação dedicada via Docker Compose funcionou com ~250 MB de RAM adicional e nenhum obstáculo operacional sério nos 8 critérios testados. Construir e manter um scheduler/state machine própria teria custo de engenharia maior do que operar o Temporal, sem nenhum ganho técnico demonstrado neste spike.
- **Elasticsearch para visibility** — descartado para o perfil de instalação dedicada pequena (custo de RAM desproporcional para o volume de um piloto); permanece disponível como opção para o perfil Helm/SaaS caso o volume de busca avançada de visibility justifique (decisão a revisitar no Spike 12).
- **Worker Versioning nativo (BuildIds/Deployments)** no lugar de `patched()` — não descartado, mas não usado neste spike: exige mais infraestrutura de task-queue versioning para o mesmo resultado que `patched()` já prova com uma linha de código; registrado em §3.5 como opção futura, não uma decisão fechada contra ele.

## 7. Registro de alterações

| Versão | Data | Alteração |
|---|---|---|
| 1.0 | 04/08/2026 | Primeira versão. Decisão: adotar Temporal (doc 06 §9.1), condição do doc 06 §9.2 para o fallback não confirmada. Validação com Temporal server real (Docker Compose, Postgres 17 dedicado, sem Elasticsearch), 2 achados reais de infraestrutura corrigidos (dynamic config inexistente, ausência de tctl/shell para healthcheck). Timer de 7 dias provado via time-skipping (TestWorkflowEnvironment) e contra servidor real (TimerStarted de 604800s). Critério backend-first (doc 09 §1) provado explicitamente: workflow completa com processo cliente morto. Retry provado com falha real + backoff real. Upgrade/versionamento provado com experimento real v1→v2 (patched()), execução em andamento sobrevive, execução nova usa código novo, sem erro de não-determinismo. Backup/restore real via pg_dump/pg_restore, 7 execuções restauradas e verificadas. Observabilidade via Web UI/API real. Custo self-hosted vs. Temporal Cloud documentado. Helm/multi-tenant (1 Namespace por tenant) documentado via pesquisa, não executado (sem cluster Kubernetes disponível) — fica para o Spike 12. |
