# ADR 0012 — Topologia dedicada (Docker Compose) vs. Kubernetes/Helm (SaaS multi-tenant)

**Status:** aceito
**Data:** 05 de agosto de 2026
**Spike:** Gate E, Spike 12 — **último spike do Gate E** (`docs/CMCRM_09_PLANO_GATE_E_E_OPERACAO_v1.0.md` §3, Grupo 4 — Plataforma e operação) — critério de prova em `docs/CMCRM_06_INVESTIGACAO_E_DECISAO_DE_STACK_v1.0.md` §22, "Spike 12 — Topologia dedicada" — numeração dos dois documentos conferida, batem (mesmo hábito seguido em todos os spikes anteriores). Fecha também o item 15 ("SaaS/dedicada") da lista de 20 ADRs obrigatórios do doc 06 §23.

---

## 1. Contexto

Último spike do Gate E, condicionado — como o próprio doc 09 §3 explicita — a "os Spikes 2-4 estarem validados": não é uma decisão nova de arquitetura de dados, é sobre como **empacotar** o que os Spikes 2 (PostgreSQL + RLS, ADR 0002), 3/Keycloak (ADR 0004) e 4/Temporal (ADR 0003) já decidiram separadamente. Os três já estão concluídos e validados — o pré-requisito estava satisfeito antes deste spike começar.

Dois dos três ADRs de fundação já tinham, cada um a seu modo, adiantado metade da decisão deste spike e explicitamente diferido a outra metade para cá:

- **ADR 0004 (Keycloak) §3.6/§5** já fechou a topologia de identidade: SaaS = 1 realm compartilhado + Keycloak Organizations por tenant; dedicado = **instância Keycloak inteira separada**, nunca um realm extra dentro da instância compartilhada.
- **ADR 0003 (Temporal) §3.9/§5** já pesquisou (sem poder executar, por falta de cluster Kubernetes no host de dev) a topologia SaaS — Helm chart oficial, 1 Namespace do Temporal por tenant dentro do mesmo cluster — e registrou explicitamente: *"decisão de topologia final e deploy real do Helm fica para o Spike 12"*.
- **ADR 0002 (Postgres + RLS)** não trata dedicado vs. SaaS como uma decisão à parte, porque não precisa: o modelo RLS por `organization_id` é o mesmo nos dois perfis — a diferença entre "1 cliente" e "N clientes" é só quantas linhas de tenant existem, não uma mudança de schema ou de infraestrutura.

Este spike consolida essas três peças (mais o próprio empacotamento, que nenhum dos três tratou sozinho) numa decisão de topologia única e num protótipo de validação executável: `prototype/packages/spike-12-topologia-dedicada`.

**Diferença deliberada em relação aos Spikes 7-11**: não depende de nenhuma credencial de terceiro nem de nenhum outro repositório (exceto o reaproveitamento, não a criação, do cliente de governança CMSaaS do Spike 11) — é sobre empacotamento e infraestrutura, não integração externa.

**Fidelidade do teste — decisão registrada, não um atalho silencioso**: o critério "provar em VM limpa" (doc 06 §22) pede um sistema operacional realmente limpo. Provisionar uma VM/LXC nova no Proxmox `home-core-01` para isso foi considerado e descartado por decisão do proprietário do produto (05/08/2026, ver changelog) em favor de simular "limpo" dentro do próprio `cmcrm-dev-01`: um projeto Docker Compose isolado (nome de projeto, rede e volumes próprios, nunca reaproveitando os do Spike 2/3/4) — mais rápido, sem consumir infraestrutura Proxmox extra, mas **não é literalmente um SO limpo**. Registrado aqui como limitação de fidelidade, não escondido.

## 2. Critérios avaliados (doc 06 §22, Spike 12)

Setup; atualização; rollback; backup; restore; diagnóstico; CMSaaS; modo sem internet controlado.

O critério backend-first (doc 09 §1) **não se aplica a este spike** — conferido nas duas listas do próprio doc 09, que divergem entre si (§1: "2, 3, 4, 6, 7, 8 e 10"; §5: "4, 5, 7, 8, 9 e 10", achado já registrado no ADR 0011 §2/§8, ainda não corrigido no doc 09) — nenhuma das duas inclui o Spike 12, e faz sentido: este spike não introduz nenhuma execução longa nova, só empacota infraestrutura já decidida.

## 3. Investigação técnica realizada

Ambiente: `docker-compose.yml` real em `prototype/packages/spike-12-topologia-dedicada`, executado de verdade em `cmcrm-dev-01` (containers `cmcrm-spike12-*`, rede/volume próprios). Para caber nos 8 GB de RAM do host junto com o resto do ambiente de dev, os protótipos isolados dos Spikes 2/3/4 (`cmcrm-spike0{2,3,4}-*`) foram parados (`docker compose down`, sem `-v` — volumes preservados, nenhum dado perdido) durante a janela de teste deste spike; nada foi destruído.

### 3.1 Decisão de empacotamento: 1 Postgres, 3 bancos lógicos

Diferente dos protótipos isolados dos Spikes 2/3/4 (1 Postgres por serviço, adequado para validar cada peça sozinha), a instalação dedicada real deste spike consolida num **único servidor Postgres** (`pgvector/pgvector:pg18`, mesma imagem do Spike 2) os 3 bancos lógicos que os três consumidores precisam: `cmcrm` (app, RLS), `keycloak` (banco pré-criado via `init/01-create-keycloak-db.sh`) e `temporal`/`temporal_visibility` (criados pelo próprio `auto-setup`, que já tem `CREATEDB` via o usuário admin compartilhado). Reduz de 3 processos Postgres para 1 no footprint de uma instalação pequena (doc 06 §17.1), sem mudar o modelo de isolamento lógico (RLS, Spike 2, inalterado) — é empacotamento, não uma decisão de dados nova, exatamente como o doc 09 §3 antecipou.

**Achado real** (não um passo óbvio, causou a primeira tentativa de `setup` falhar): o script de init do Postgres rodava `psql --username "$POSTGRES_USER"` sem `--dbname` explícito — o `psql` conecta por padrão num banco com o **mesmo nome do usuário**, que não existe (`FATAL: database "cmcrm_admin" does not exist"`), não no `POSTGRES_DB` configurado. Corrigido adicionando `--dbname "$POSTGRES_DB"` explícito; documentado no próprio script para não ser redescoberto no Gate F.

### 3.2 Setup

`pnpm run setup` sobe os 3 serviços a partir de volumes novos (`docker compose up -d --wait`) e verifica de ponta a ponta: Postgres responde (`SHOW server_version` → 18.4), o banco `keycloak` existe e tem o realm `master` padrão (1 realm), Temporal responde e o namespace `default` está `REGISTERED` (client TypeScript real, `@temporalio/client`). Resultado real, sem intervenção manual além de copiar `.env.example` para `.env`:

```
[setup] Postgres (cmcrm) respondendo, versão: 18.4 (Debian 18.4-1.pgdg12+1)
[setup] Keycloak inicializado, 1 realm(s) no banco (master padrão)
[setup] Temporal respondendo, namespace default: state=1 (1=REGISTERED)
[setup] OK — instalação dedicada de ponta a ponta operacional a partir de volumes novos.
```

### 3.3 Diagnóstico

`pnpm run diagnose` roda 8 checagens (status/health de cada container via `docker compose ps --format json`, query real no Postgres, uso de disco do volume, descoberta OIDC do Keycloak, `describeNamespace` do Temporal) e sai com código != 0 se qualquer uma falhar — pensado para rodar em cron/systemd timer numa instalação real, ou alimentar o heartbeat do CMSaaS (§3.6). Todas as 8 checagens OK, incluindo `postgres:disk-usage-volume` (83 MB numa instalação recém-criada).

### 3.4 Backup e restore

`pnpm run backup` roda `pg_dump -Fc` para os 4 bancos lógicos (`cmcrm`, `keycloak`, `temporal`, `temporal_visibility`) — 1 pipeline, não um mecanismo por serviço, consequência direta da decisão de empacotamento em §3.1. `pnpm run restore` restaura cada dump em `<banco>_restore_test`, em paralelo ao original (não sobrescreve nada), mesma cautela do Spike 4. Resultado real: `keycloak_restore_test` com 89 tabelas, `temporal_restore_test` com 37, `temporal_visibility_restore_test` com 3 — todas restauradas e contadas via query real, não só "o comando não deu erro". `cmcrm_restore_test` restaura com 0 tabelas, esperado: o banco da app está vazio porque o backend de produção (Gate F) ainda não existe — o pipeline de backup/restore em si está provado, o schema para exercitá-lo de verdade vem depois.

### 3.5 Atualização e rollback

Troca real de imagem do Keycloak, **26.4 → 26.5 → 26.4** (duas tags publicadas de verdade, conferidas via `docker manifest inspect` antes do teste), usando `docker compose up -d --no-deps --wait keycloak` com `KEYCLOAK_IMAGE_TAG` sobrescrita só na chamada, sem editar `.env`. Funciona porque nenhum dos 3 serviços guarda estado no próprio container — tudo vive no Postgres compartilhado (§3.1) — então trocar a tag e recriar só aquele container é seguro nas duas direções. Prova real: contagem de realms (`SELECT count(*) FROM realm`) idêntica antes e depois em ambas as operações (1 realm, o `master` padrão) — dado não se perde nem na atualização nem no rollback.

```
[update] depois: imagem=quay.io/keycloak/keycloak:26.5, 1 realm(s)
[update] OK — Keycloak atualizado para 26.5, dado íntegro (1 realm(s)).
[rollback] depois: imagem=quay.io/keycloak/keycloak:26.4, 1 realm(s)
[rollback] OK — Keycloak revertido para 26.4, dado íntegro (1 realm(s)).
```

### 3.6 CMSaaS — reaproveitamento literal do Spike 11

O critério "CMSaaS" deste spike é sobre a instalação dedicada se conectar ao CMSaaS (heartbeat, licenciamento) — o mesmo hook que qualquer topologia (dedicada ou SaaS) precisa chamar, porque a direção é sempre instalação → CMSaaS, nunca o inverso (`heartbeat.ts` real, on-prem atrás de NAT/firewall, ADR 0011 §6). `scripts/cmsaas-heartbeat.ts` deste spike **importa e reusa** `cmsaasGovernanceClient.ts` do Spike 11 como dependência de workspace (`spike-11-openapi-client`), não uma reimplementação — mesmo cliente, mesma assinatura HMAC, mesma CA interna (`internal-ca.crt`, copiado do Spike 11).

Chamada real contra `https://saasmanager-01/api/heartbeat`, sem API key válida (nenhuma instalação real do CMCRM está registrada no CMSaaS ainda — pendência administrativa cross-project #5, doc 09 §4, mesma limitação do ADR 0011 §7):

```
[cmsaas:heartbeat] HTTP 401 de https://saasmanager-01/api/heartbeat
[cmsaas:heartbeat] erro (esperado sem API key real): {"success":false,"message":"API key required."}
```

Prova conectividade real (TLS/CA interna + assinatura HMAC + rota client-initiated) a partir do pacote da instalação dedicada — o mesmo caminho de erro real já validado pelo Spike 11, agora exercitado de dentro do contexto de empacotamento deste spike. Caminho de sucesso só é exercitável quando uma instalação real for registrada (fora do escopo técnico de qualquer spike).

### 3.7 Modo sem internet controlado

**Não** desligar a internet real do host: derrubaria SSH e outros serviços do `cmcrm-dev-01` (TwentyCRM, sessões de outros trabalhos) — blast radius inaceitável para uma prova de spike. Em vez disso, `scripts/offline-mode.ts` usa o mecanismo nativo do Docker (`docker network create --internal`, rede sem rota de saída) e conecta temporariamente Postgres e Keycloak a essa rede junto com um container de prova descartável — reproduz exatamente o cenário real de um cliente que segmenta/firewalla a instalação dedicada, não uma aproximação. Cleanup automático (idempotente) desfaz tudo ao final, nenhuma mudança permanente.

Resultado real:

```
OK  postgres:5432 (core do CMCRM, mesma rede interna)  esperado=reachable    curl: (52) Empty reply from server
OK  keycloak OIDC discovery (mesma rede interna)        esperado=reachable    sucesso
OK  internet (1.1.1.1:443, sem rota de saída)           esperado=unreachable  curl: (7) Failed to connect
OK  CMSaaS (saasmanager-01, sem rota de saída)          esperado=unreachable  curl: (28) Resolving timed out
```

Postgres e Keycloak seguem respondendo sem nenhuma rota de saída para a internet; só o que depende do CMSaaS (heartbeat/ai-proxy, licenciamento) fica inalcançável. **Achado real que fecha o critério**: a própria spec OpenAPI do CMSaaS (reverse-engineered no Spike 11, `GET /heartbeat/license-status`) já documenta *"válido por 24h de fail-open grace"*, e o código real do PreSales (`fleetLicense.ts` em `home-comercial-01`, `checkLicenseEnforcement`) implementa esse fail-open de fato: sem cache, com cache expirado, ou com assinatura inválida, a resposta é sempre `{ blocked: false, readOnly: false }` — só um status `suspended` explícito, assinado e dentro da validade bloqueia algo. Uma instalação dedicada do CMCRM herda esse mesmo contrato quando registrada como instalação gerenciada: uma queda de internet controlada não trava a operação, só atrasa a atualização de licença/telemetria/config de IA até a rota voltar.

### 3.8 Kubernetes/Helm (perfil SaaS) — decisão sem execução, mesma limitação já registrada no ADR 0003

Sem cluster Kubernetes disponível em `cmcrm-dev-01` (mesma constatação do ADR 0003 §3.9: sem `kubectl`/`helm`/`microk8s`) — não foi possível fazer deploy real de nenhum Helm chart neste spike. **Achado adicional, novo deste spike**: o próprio CMSaaS (`saasmanager-01`, operador real do fleet management multi-tenant) **não roda em Kubernetes hoje** — `fleet-manager.service` é um serviço systemd chamando um binário Node, com Postgres e Redis em containers Docker soltos (`fleet-manager-postgres-1`, `fleet-manager-redis-1`), sem `kubectl` instalado no host. Isso não é uma limitação deste spike, é evidência de que o operador real do futuro SaaS do CMCRM **ainda não precisou de Kubernetes** para operar multi-tenant em produção — reforça a decisão abaixo de não adotar Helm/K8s por padrão, só quando um gatilho concreto aparecer.

Decisão de topologia (pesquisa + composição dos 3 ADRs de fundação, não execução):

- **Postgres**: nenhuma mudança de infraestrutura — o mesmo servidor RLS multi-tenant do Spike 2 já é o modelo SaaS; múltiplos tenants = múltiplas linhas de `organization_id`, não múltiplos deploys.
- **Keycloak**: 1 instância compartilhada, realm único + Organizations por tenant (ADR 0004 §3.6, já decidido e provado com 19 testes reais).
- **Temporal**: Helm chart oficial, 1 Namespace por tenant dentro do mesmo cluster (ADR 0003 §3.9, pesquisado).
- **Elasticsearch para visibility do Temporal**: segue em aberto como opção do perfil SaaS (ADR 0003 §6, "revisitar no Spike 12") — não resolvido aqui por não ser uma questão de topologia (Compose vs. Helm), é uma escala de volume de busca de visibility que só faz sentido decidir com uso real; fica para o Gate F.

## 4. Decisão

**Docker Compose para instalação dedicada (cliente on-premise); Kubernetes/Helm para o SaaS multi-tenant operado pelo CMSaaS** — confirma a baseline do doc 06 §17.1/§17.2, sem alternativa nova encontrada nos 8 critérios testados.

Critérios objetivos de quando usar cada um (para qualquer módulo novo do Gate F, não só os 3 já decididos):

| Critério | Docker Compose (dedicado) | Kubernetes/Helm (SaaS) |
|---|---|---|
| Quantos tenants | 1 (o cliente dono da instalação) | N, crescendo ao longo do tempo |
| Quem opera | O próprio cliente (ou parceiro), sem equipe de plataforma dedicada | CMSaaS, com equipe de plataforma |
| Footprint mínimo aceitável | Sim — é o requisito (doc 06 §17.1) | Não é o requisito — escala é |
| Autoscaling por tenant | Não necessário | Pode ser necessário conforme volume |
| Isolamento de estado | 1 processo por serviço, dados de 1 tenant só | RLS (Postgres)/Organizations (Keycloak)/Namespace (Temporal) — isolamento lógico dentro de infraestrutura compartilhada |
| Gatilho para migrar de Compose para Helm | — | Volume real de tenants/carga que justifique orquestração — não adotar por padrão antecipando escala que não existe (achado §3.8: o próprio CMSaaS ainda opera sem Kubernetes) |

Empacotamento consolidado (não é uma decisão de arquitetura de dados nova, é o que este spike deveria produzir segundo o doc 09 §3): 1 `docker-compose.yml` por instalação dedicada, 1 Postgres com 3 bancos lógicos, 1 Keycloak, 1 Temporal — `prototype/packages/spike-12-topologia-dedicada`, referência viva para o Gate F.

## 5. Consequências

- Fecha o débito técnico deixado em aberto pelo ADR 0003 §5 ("decisão de topologia final... fica para o Spike 12") — a decisão está fechada; o deploy real de Helm segue como débito não-bloqueante, mesma causa raiz (sem cluster Kubernetes disponível), agora reafirmada com uma segunda evidência independente (o próprio CMSaaS não usa Kubernetes hoje).
- O achado do script de init (`--dbname` explícito) fica documentado para não ser redescoberto no Gate F, quando o schema real da app (Gate F) for adicionado ao mesmo banco `cmcrm` hoje vazio.
- O padrão "nenhum dos 3 serviços guarda estado no container" (§3.5) é o que torna atualização/rollback seguros — vale como regra geral para qualquer serviço novo empacotado na instalação dedicada no Gate F: estado sempre no Postgres compartilhado, nunca no container.
- Fail-open de 24h (§3.7) já existe no contrato real do CMSaaS — nenhum trabalho adicional necessário do lado do CMCRM além de implementar o cliente de heartbeat (Spike 11, já pronto) quando o Gate F construir o backend real.
- Débito técnico não-bloqueante: fidelidade de "VM limpa" reduzida a projeto Docker Compose isolado dentro de `cmcrm-dev-01` (decisão do proprietário do produto, §1); deploy real de Helm/Kubernetes segue pesquisado, não executado (ADR 0003 + este spike); Elasticsearch para visibility do Temporal em SaaS segue em aberto para o Gate F.
- O código deste spike não é o backend de produção — é a evidência executável desta decisão, mesmo padrão dos Spikes 2/3/4.

## 6. Alternativas descartadas

- **Kubernetes/Helm também para a instalação dedicada** (topologia única para os dois perfis) — descartado: contraria o requisito de footprint mínimo do doc 06 §17.1 e exigiria que cada cliente on-premise operasse um cluster Kubernetes, custo operacional desproporcional para uma instalação de 1 tenant (mesmo raciocínio do ADR 0003 §6 contra Elasticsearch na instalação dedicada).
- **Docker Compose também para o SaaS multi-tenant** — descartado: nenhum mecanismo nativo de autoscaling/orquestração multi-tenant por Namespace/Organization equivalente ao que Helm+Kubernetes já oferece para o Temporal (ADR 0003 §3.9); reduziria a decisão já fechada dos ADRs 0003/0004 para o perfil SaaS.
- **3 Postgres separados na instalação dedicada** (1 por serviço, replicando os protótipos isolados dos Spikes 2/3/4) — descartado por footprint: sem ganho de isolamento real (RLS já isola logicamente dentro de 1 banco; Keycloak/Temporal não compartilham tabelas com a app), só custo de RAM triplicado numa instalação pequena.
- **Provisionar VM/LXC nova no Proxmox `home-core-01` para o teste "VM limpa"** — considerado, descartado por decisão explícita do proprietário do produto (05/08/2026): mais fiel ao critério literal do doc 06 §22, mas mais lento e consome infraestrutura Proxmox extra sem necessidade para o que este spike precisa provar (empacotamento, não isolamento de SO). Registrado como limitação de fidelidade em §1, não como decisão escondida.

## 7. Registro de alterações

| Versão | Data | Alteração |
|---|---|---|
| 1.0 | 05/08/2026 | Primeira versão. Último spike do Gate E. Numeração doc 06/doc 09 conferida (batem, "Spike 12" nos dois). Decisão: Docker Compose para instalação dedicada, Kubernetes/Helm para SaaS — confirma doc 06 §17.1/§17.2, fecha o débito deixado pelo ADR 0003 §5. Empacotamento real: 1 Postgres com 3 bancos lógicos (`cmcrm`/`keycloak`/`temporal`+`temporal_visibility`), 1 Keycloak, 1 Temporal, `prototype/packages/spike-12-topologia-dedicada`. 8 critérios do doc 06 §22 testados tecnicamente: setup, diagnóstico, backup, restore, atualização (26.4→26.5) e rollback (26.5→26.4) do Keycloak com dado íntegro, CMSaaS (reaproveitando literalmente `cmsaasGovernanceClient.ts` do Spike 11, HTTP 401 real contra `saasmanager-01`), modo sem internet controlado (rede Docker `--internal` real, Postgres/Keycloak seguem respondendo, CMSaaS/internet corretamente inalcançáveis, achado do fail-open de 24h real no contrato do CMSaaS). 1 bug real encontrado e corrigido (script de init do Postgres sem `--dbname` explícito conectava no banco errado). Achado adicional: `saasmanager-01` (o próprio CMSaaS) não roda Kubernetes hoje — reforça não adotar Helm por padrão sem gatilho concreto. Kubernetes/Helm decidido por composição dos ADRs 0002/0003/0004, não executado (sem cluster disponível, mesma limitação do ADR 0003). Fidelidade "VM limpa" reduzida a Docker Compose isolado em `cmcrm-dev-01` por decisão do proprietário do produto. Critério backend-first (doc 09 §1/§5) confirmado não aplicável a este spike. |
