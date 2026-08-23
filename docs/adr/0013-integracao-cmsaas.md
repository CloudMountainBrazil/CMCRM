# ADR 0013 — Integração com o CMSaaS: o CMCRM passa a ouvir, a reportar e a ter a IA governada; supersede a decisão D02 do doc 14

**Status:** aceito — decisões fechadas com o dono em 23/08/2026. **§2.2, §2.3 e §2.4 executadas na Fase 2 e §2.1 na Fase 3 (23/08/2026)**; registro de execução no §6 do plano (`fleet-manager:docs/cdc/14-integracao-cmcrm.md`). §2.5–§2.8 seguem planejadas.
**Data:** 23 de agosto de 2026
**Origem:** sessão de intake da frente de integração CMSaaS ↔ CMCRM. As decisões abaixo foram
tomadas pelo dono, uma a uma, em cima de medição real dos dois sistemas.
**Plano de execução:** vive no **outro repositório** —
`ASFKM/fleet-manager:docs/cdc/14-integracao-cmcrm.md`. Este ADR registra **decisão**; aquele
documento registra **fases**. Não há um segundo plano de fases aqui de propósito: duas listas de
fases mantidas dos dois lados divergiriam, que é exatamente o defeito que a frente inteira tenta
não repetir.
**Rastreabilidade do intake:** `/home/sakae/feedback-integracao-cmsaas-cmcrm.md` (host de controle).

---

## 1. Contexto

O ADR 0011 fechou o contrato e o cliente de governança, e deixou registrado que a comunicação é
sempre **instalação → CMSaaS**, nunca o contrário. Isso continua valendo, inteiro: nada aqui
depende do CMSaaS alcançar a instalação.

O que mudou é o quanto desse contrato o CMCRM usa. Medido em 23/08/2026:

- O heartbeat envia **3 campos** (`node_version`, `app_version`, `app_git_sha`) de um contrato que
  aceita `logs`, `vulnerabilities`, `config_snapshot`, `knowledge_base_entries`, `ai_task_config` e
  um `system_info` muito mais rico.
- `app_version` é a **string literal** `"gate-f-fase12"` (`activities.ts:2296`), não derivada do
  git, enquanto `main` está em `34566b6`.
- A resposta do heartbeat traz `commands` e `messages`. **O CMCRM não processa nenhum dos dois.**
  A interface `HeartbeatResponse` (`cmsaas-client.ts:39`) tem `message?: string` — singular, é a
  mensagem de erro — e **não conhece o campo `messages`**.
- Consequência real, contada no banco do CMSaaS: **1 `PendingCommand` do tipo `apply_update` está
  parado em `delivered`** para esta instalação. Alguém disparou uma atualização remota, o CMSaaS
  marcou como entregue, e o CMCRM descartou em silêncio.
- O ai-proxy só é exercitado pelo botão de teste: **118 chamadas, todas `platform_operations_test`,
  US$ 0,0029**, com `actor_ref`/`agent_key`/`trigger_type` nulos.
- O catálogo de tarefas de IA que o CMSaaS mantém para o CMCRM tem **6 entradas**; o CMCRM usa
  **14** (10 agentes de `agent-catalog.ts` + 4 `sistema:*` da migration 0039), e **2 das 6 estão com
  o nome errado** (`sistema:transcricao` contra `sistema:transcricao-reuniao`, `sistema:briefing`
  contra `sistema:briefing-reuniao`). O CMSaaS **descarta em silêncio** o que está fora do catálogo.

## 2. Decisões

### 2.1 — Observabilidade: igual ao PreSales, parando no heartbeat

O CMCRM passa a enviar `logs`, `vulnerabilities` com `findings`, `system_info` completo,
`config_snapshot` e `ai_task_config`.

O **Diagnostics Center de erro** (eventos, grupos de erro, incidentes, bugs, bug reports, session
replay) **fica fora**, com dois pré-requisitos escritos: isolar a suíte do CMSaaS do banco/Redis/fila
de produção, e construir o agente de diagnóstico — que o próprio CDC declara "Fase 3, ainda não
implementada" e que **não existe para produto nenhum**.

Recomendação alternativa que foi **considerada e recusada pelo dono**, registrada aqui porque
recusa sem registro é pior que recusa: eu havia proposto uma fronteira no agrupamento (o CMCRM dono
do grupo de erro, via GlitchTip, e o CMSaaS recebendo só o agregado). O dono preferiu o espelho
igual ao do PreSales. A medição depois mostrou que a objeção principal — dois agrupamentos
concorrentes do mesmo erro — **não se materializa neste alvo**, porque a via de eventos do CDC não
é usada por produto nenhum.

O CMCRM mantém GlitchTip, Loki, Tempo, Prometheus e o `health-snapshot` próprios. Eles continuam
sendo a fonte de detalhe para depuração.

### 2.2 — O CMCRM passa a processar `commands` e `messages`

Com **verificação da assinatura**. `signCommandsEnvelope` do CMSaaS já assina `{commands,
latest_release}` em Ed25519, e o PreSales já verifica. O CMCRM tem `commands_signature` no tipo e
não verifica nada. Isso deixa de ser aceitável no momento em que ele passa a **executar** comandos:
`apply_update` faz checkout, build e restart, e aceitar um comando sem verificar assinatura é
execução remota de código com API key e TLS como única barreira.

Mensagens são **persistidas localmente na recepção**. Não é escolha de desenho: o CMSaaS busca com
`deliveries: { none: { installationId } }` e grava a entrega no instante em que coloca a mensagem no
corpo da resposta — a entrega é **única**, e o que não for gravado some para sempre.

Comandos são confirmados por `POST /heartbeat/commands/:id/ack`, endpoint que já existe e nunca foi
chamado. É o que falta para um comando sair de `delivered` e chegar a `completed`.

### 2.3 — Administração → Subscrição, separada por dono do dado

Área nova, que recebe **tudo o que vem do CMSaaS**: contrato, vigência, vencimento, licença, plano,
módulos, `block_mode` e a chave API — **inclusive nome, cidade e logo do cliente**, que hoje estão
em "Dados e branding" mas são dado da **instalação**, não do tenant. "Dados e branding" fica só com
o que é do tenant.

Isso é **migração de campo, não remoção**: o plano diz para onde cada campo foi. Remover sem repor
seria defeito novo.

Ações da área: testar a conexão com o CMSaaS, forçar um heartbeat, mostrar o último heartbeat e o
erro real, listar módulos e `block_mode`, e o histórico de mensagens recebidas.

### 2.4 — A chave API do CMSaaS passa a viver no banco, cifrada

Hoje `CMSAAS_INSTALLATION_API_KEY` é lida de `process.env` por **dois processos distintos** — o
worker Temporal (`activities.ts:2287`, heartbeat **e** ai-proxy) e a API (`AiUsageService`) —, cada
um do seu próprio `.env`. É a armadilha da lista escrita duas vezes, na forma de credencial.

O banco passa a ser **fonte única**, cifrado com o padrão que já existe
(`integrations-security`, usado por `ai-credentials.service.ts`). Os dois processos leem de lá, e o
**worker relê a cada execução**, não só no boot — senão trocar a chave pela tela deixaria um dos
dois usando a antiga até o próximo restart.

### 2.5 — A IA de produção passa a rotear pelo ai-proxy do CMSaaS. **Supersede D02 do doc 14.**

A decisão **D02** do doc 14 (Fase 3) fixou dois caminhos de custo lado a lado:
**faturado-plataforma** (o que passa pelo ai-proxy, com markup, vindo do heartbeat) e
**estimado-chave-própria** (soma de `ai_runs.cost_usd`, execuções com a credencial da própria
organização). **Essa decisão fica superada**: o dono escolheu tornar o proxy obrigatório, para que o
consumo seja medido inteiro e o markup incida sobre tudo.

Consequências que esta decisão cria, e que precisam de resposta **antes** de qualquer código:

1. **Disponibilidade.** Toda chamada de IA passa a depender da rede até `saasmanager-01`. Se o
   CMSaaS cair ou ficar lento, a IA do CMCRM para junto. Degradar, enfileirar ou recusar? **Não
   decidido.**
2. **Destino de `ai_credentials`** (migration 0040). A Fase 3 do doc 14 construiu credencial por
   organização, write-only, com teste de conexão e auditoria por trigger. Se a chave própria sai do
   caminho de produção: remover, manter como fallback, ou manter para outro uso? **Não decidido.**
3. **Cobertura.** O ai-proxy expõe `generate-text`, `generate-json` e `search-web`. Duas tarefas do
   CMCRM não são texto: `sistema:transcricao-reuniao` (áudio) e `sistema:embeddings-documento`
   (vetor) — o próprio catálogo do CMSaaS as marca com capacidades `audio` e `embedding`. **Se não
   houver caminho por proxy para elas, esta decisão não pode valer para 100% do consumo**, e volta
   ao dono.

### 2.6 — O catálogo de tarefas de IA passa a ter uma fonte só

O CMCRM **envia o próprio catálogo** no heartbeat e o CMSaaS o adota, em vez de manter uma cópia
escrita à mão. Quem executa a tarefa é quem sabe o nome dela.

E, independentemente disso, o descarte deixa de ser silencioso: o CMSaaS devolve o que descartou,
para a instalação poder saber. Hoje o CMCRM nunca saberia que metade do que mandou foi ignorada.

### 2.7 — Atribuição de consumo com nome legível do usuário

O CMCRM passa a enviar `actor_ref`, `agent_key` e `trigger_type`, hoje sempre nulos. O dono
escolheu que o painel do CMSaaS mostre o **nome** do usuário, não um id opaco.

Isso obriga a afrouxar a validação `OPAQUE_REF` do CMSaaS, que hoje devolve 400 para qualquer valor
com `@` ou espaço. **Consequências declaradas**: (a) vale para os **dois** produtos, porque
`ProxyRequestSchema` é o schema único da rota e `AiProxyUsageLog` é a mesma tabela; (b) dado pessoal
de usuário final passa a atravessar a fronteira entre produtos e a residir no banco do CMSaaS,
exigindo entrada no inventário de dados e no doc de privacidade do CDC; (c) o comentário que hoje
justifica a opacidade precisa ser **reescrito, não apagado** — comentário afirmando premissa vencida
já foi defeito nesta frente antes.

### 2.8 — O CMCRM entra no Sistema de Atualização de Produção

Reverte a decisão de produto que fazia `resolveLegacyTargetRepository` devolver `null` para o CMCRM
de propósito.

- **Sem upload de artefato**: release é tag git + notas, e a instalação atualiza por `git checkout`,
  igual ao PreSales.
- **Estado em tabela singleton, sem `organization_id` e sem RLS**, seguindo o precedente da
  migration 0014 (`platform_installation_status`) — e **não** o `SystemUpdateState`-por-tenant do
  PreSales. Atualizar não é ato de tenant, é ato de instalação.
- **Permissão por papel de realm do Keycloak** (`cmcrm-platform-operator`), fora do catálogo de
  capacidades de tenant. Motivo medido: `OrgAdminGuard` autoriza `org_admin`, que é admin **da
  própria organização** — usá-lo deixaria qualquer admin de qualquer cliente derrubar a instalação
  inteira de todos. **Ler** (versão atual, versão nova, histórico) é de `org_admin`; **agir**
  ("Atualizar agora", "Planejar atualização") exige o papel de realm.
- **Rollback com o verbo certo para cada peça**: **restaurar** código e banco da aplicação;
  **drenar** o Temporal (parar de aceitar tarefa nova, esperar as em voo, reiniciar o worker) e
  **nunca** restaurar o histórico dele, porque o banco do Temporal é um log de execução e rebobiná-lo
  reexecuta efeito já aplicado — e-mail reenviado, WhatsApp reenviado, IA cobrada de novo; **tocar o
  Keycloak só se a atualização o tiver tocado**, porque restaurar o banco dele apagaria o TOTP que
  os usuários registraram, e já está provado (doc 14, Fases 12–14) que credencial TOTP só nasce do
  fluxo real do navegador; **banco de teste fora**.
- **O modo de produção do CMCRM fica fora desta frente** (haverá um servidor de produção depois).
  Consequência declarada: **aplicar e reverter de fato não terão prova real** nesta frente. O que se
  prova é o contrato e a tela.

## 2.9 — Decisões que a execução da Fase 2 acrescentou

Registradas aqui porque mudam o desenho, e não foram previstas no intake.

### 2.9.1 — A assinatura de comandos do CMSaaS não assinava os comandos (CDC14-F2-001)

Medido em 23/08/2026, ao implementar §2.2. `canonicalCommandsJson`, do lado do CMSaaS, passava
`Object.keys(payload).sort()` como segundo argumento de `JSON.stringify`. Esse argumento não é uma
lista de ordenação: é um **replacer array**, aplicado **recursivamente** a todo objeto aninhado.
Com a lista `["commands","latest_release"]`, cada objeto dentro de `commands` e o próprio
`latest_release` eram serializados **vazios**. O envelope realmente assinado era sempre:

```
{"commands":[{}],"latest_release":{}}
```

Trocar `code_ref`, `release_id`, `id` ou `type` de um comando não mudava um byte do que era
assinado — e `code_ref` é o valor que o PreSales entrega a `triggerImmediateUpdate`, que faz
`git checkout` + build + restart. A mitigação registrada como CMS-001 no CMSaaS **nunca esteve
valendo**, e a auditoria não pegou porque os dois lados usam a mesma serialização defeituosa: a
verificação passa sem proteger nada.

**Decisão:** o CMSaaS passa a emitir também `commands_signature_v2`, sobre uma canonicalização
recursiva de verdade. O CMCRM **exige a v2 e não implementa a v1** — implementar a v1 seria
escrever código que parece verificar e não verifica, que é pior do que não verificar.

**Consequência declarada:** a v1 continua sendo emitida, inalterada, porque o PreSales a verifica
hoje em produção e falha fechado — mudar os bytes sob o nome antigo faria toda instalação PreSales
recusar comandos e `latest_release` no instante do deploy. **Isso deixa o PreSales com a
vulnerabilidade aberta**, e é dívida com dono no §5 do plano, não silêncio.

### 2.9.2 — `messages` passa a ser assinado, e falha de maneira DIFERENTE de um comando

Resposta ao item 4 da Fase 2 (S3), que o plano deixou como decisão a tomar. **Sim, passa a ser
assinado**: mensagem é texto de origem remota renderizado para todo usuário sob o nome da
fornecedora — phishing com credibilidade emprestada — e o mecanismo já existia do lado do CMSaaS.

O que **não** se repete é o comportamento em falha. Um comando com assinatura inválida é recusado
inteiro, porque sem `ack` o CMSaaS reenvia e nada se perde. Uma mensagem, não: o CMSaaS grava a
entrega no instante em que a coloca no corpo da resposta, então **a entrega é única** e recusar
destruiria o dado para sempre. A mensagem é **sempre persistida**, com o veredito da assinatura
gravado junto; só vira aviso no shell se o envelope conferiu. As não verificadas ficam no
histórico da Subscrição, marcadas, para o administrador julgar.

### 2.9.3 — Nenhum comando é executado nesta fase, e a linha do banco diz isso

`ack` significa *recebi e resolvi o que fazer com isto* — a mesma semântica que o PreSales usa (ele
confirma mesmo quando o disparo não chegou a começar). Como o Sistema de Atualização é a Fase 5 e o
modo de produção do CMCRM está fora da frente (D5), todo comando é registrado com
`outcome = 'registrado_sem_executor'` e um `outcome_detail` em português dizendo o que aconteceu de
fato. Sem isso, `completed` na tela do CMSaaS seria lido daqui a três meses como "o CMCRM foi
atualizado".

### 2.9.4 — O que ficou em "Dados e branding", e o que não migrou

O card **"Governança de IA (CMSaaS)"** (ciclo de billing e o botão de testar chamada governada)
**não** foi movido para a Subscrição, embora seja dado do CMSaaS. O §2.3 enumera o que migra —
contrato, vigência, vencimento, licença, plano, módulos, `block_mode`, chave API, nome, cidade e
logo — e billing de IA não está na lista; existe uma tela própria de Consumo de IA, e ampliar a
migração por conta própria seria decidir no lugar do dono. Fica como pergunta aberta, não como
esquecimento.

## 2.10 — Decisões que a execução da Fase 3 acrescentou

### 2.10.1 — A fonte de log é o Loki, e as outras três foram descartadas por escrito

§2.1 dizia "o CMCRM passa a enviar `logs`" sem dizer de onde. Quatro candidatas existiam, e não
são equivalentes:

| fonte | por quê / por que não |
|---|---|
| **Loki** | **escolhida**: a única com os dois processos (`cmcrm-api` e `cmcrm-temporal-worker`) e todos os níveis, indexada por tempo e por nível |
| GlitchTip | só exceção capturada. Um heartbeat de saúde que só sabe falar de exceção não mede saúde — `warn` nunca chegaria |
| arquivo (`LOG_FILE_PATH`) | só o processo que o escreveu: o worker leria o próprio log e nunca o da API, que é onde o tráfego acontece |
| tabela nova no Postgres | duplicaria o Loki e poria log de infraestrutura no banco transacional que tem RLS e disciplina de tenant. Um log não tem tenant |

O `audit_log` **não** é candidato apesar do nome: é auditoria de ato de negócio, com semântica,
retenção e destinatário próprios. Enviá-lo como se fosse log de aplicação diria ao CMSaaS coisas
sobre os clientes do cliente que ele não precisa saber.

O cursor da coleta vive no **banco** (migration 0071), não em Redis como no PreSales: o CMCRM não
tem Redis próprio — o único da topologia é o interno do GlitchTip. E o cursor só avança **depois**
de o CMSaaS aceitar o envio.

### 2.10.2 — O `pnpm audit` não fala o formato do `npm audit`, e isso expôs um defeito do CMSaaS

Medido em 23/08/2026 contra a saída crua dos dois comandos. `pnpm audit --json` devolve o formato
**antigo**: `advisories` chaveado por **aviso**, não `vulnerabilities` por pacote; sem `via`, sem
`fixAvailable`. `resolveAdvisory`, `normalizeFixAvailable` e `extractFindings` do PreSales não
servem. Na medição: **33 avisos em 3 pacotes**, `axios` aparecendo 25 vezes.

Do lado do CMSaaS, `VulnerabilityFinding` é `@@unique([installationId, packageName])` e a
reconciliação faz `Promise.all` de `upsert`. A hipótese inicial era "estoura a chave única";
medido contra o Postgres, é **pior**, porque é silencioso: o Prisma emite
`INSERT ... ON CONFLICT DO UPDATE`, ninguém falha, e **o último a escrever ganha, arbitrariamente**
— com `[low, high, critical, moderate]` para o mesmo pacote ficou gravado `high`. Um `critical`
pode terminar na tela como `low`.

**Decisão:** o CMCRM **agrega por pacote antes de enviar** (severidade mais alta, e o título diz
quantos avisos o pacote acumula, para a agregação não virar perda silenciosa); e o CMSaaS
**deduplica na recepção**, de forma determinística. Duas camadas, porque confiar que todo emissor
futuro vai agregar é confiar no cliente.

### 2.10.3 — `force_log_collection` e `force_vulnerability_scan` passam a executar, e reenviam

§2.9.3 dizia "nenhum comando é executado nesta fase". **Isso venceu para dois dos quatro tipos.**
Eles saem de `outcome = 'registrado_sem_executor'` e passam a executar de verdade — senão a tela
continuaria dizendo "não executado" sobre algo que executou.

O comando chega **dentro** da resposta do heartbeat, sempre depois de o corpo daquela rodada já ter
partido. Por isso o executor é seguido de um **reenvio na mesma rodada**: sem ele, "forçar coleta
agora" só teria efeito no ciclo seguinte, até 30 minutos depois. O reenvio acontece **uma vez** e
não recebe executores — um `force_*` que chegue na segunda resposta é atendido no ciclo seguinte,
em vez de abrir recursão. As mensagens da segunda resposta **continuam** sendo processadas, porque
a entrega é única do lado do CMSaaS (§2.2) e ignorá-las destruiria dado.

`apply_update` e `force_kb_sync` continuam sem executor, e a linha do banco continua dizendo por
quê.

### 2.10.4 — O papel de aplicação passa a ler `kysely_migration`

`config_snapshot` reporta a versão de schema da instalação — a pergunta que a Fase 5 fará o tempo
todo. `cmcrm_app` não tinha `select` nessa tabela, e a falta **não apareceu no typecheck nem no
build**: apareceu no primeiro heartbeat real, como `permission denied` engolido pelo `try/catch`
que existe para a observabilidade não derrubar o heartbeat, com `config_backups` ficando em zero
enquanto todo o resto chegava.

**Decisão:** `grant select` — só isso, e só nessa tabela. É metadado de schema, não dado de
negócio; escrever continua sendo exclusividade do papel migrator, que é o ponto da separação. E o
`Promise.all` do snapshot virou `allSettled`: três perguntas independentes não devem ter um
destino comum.

## 3. Alternativas descartadas

- **Fronteira no agrupamento de erro** (CMCRM dono do grupo, CMSaaS recebendo só o agregado) —
  proposta por mim, recusada pelo dono em favor do espelho igual ao do PreSales (§2.1).
- **Chave API só de conferência na tela**, com a troca seguindo por `.env` + restart — descartada:
  não seria "um local para configurar", seria um local para olhar.
- **Chave própria por instalação como padrão comercial** — descartada em favor do pool
  compartilhado: markup incide sobre custo real do fornecedor, e com a chave do cliente não há o que
  marcar. A chave própria continua suportada como **exceção**, sem código novo.
- **Chaves de provedor por produto** (`@@unique([provider, applicationId])`) — descartada: o pool
  deixaria de ser um pool, e é a opção mais cara das três.
- **Cadastrar chaves de provedor no submenu de IA do produto** — descartada pelo próprio dono, que
  redefiniu o submenu como painel de **consumo**. A chave global não tem produto (`@unique(provider)`),
  e uma tela dentro do CMCRM editando-a afirmaria um escopo que o dado não tem.
- **Ack também para mensagens** — descartado: exigiria endpoint novo no CMSaaS, e o CMSaaS já
  registra a entrega sozinho.

## 4. Consequências

- O CMCRM deixa de ser um consumidor passivo de licença e passa a **ouvir** (comandos e mensagens)
  e a **reportar** (logs, vulnerabilidades, saúde, consumo de IA).
- A decisão **D02 do doc 14 fica superada** por §2.5, e o card de billing que mostra os dois números
  lado a lado precisa ser reavaliado junto com o destino de `ai_credentials`.
- Duas decisões ficam **em aberto e bloqueiam a Fase 4** do plano: comportamento em falha do proxy
  obrigatório, e destino de `ai_credentials`.
- O ADR 0011 continua válido em tudo: direção instalação → CMSaaS, HMAC no heartbeat, Ed25519 na
  licença, e a escolha de ferramenta (`openapi-typescript` + `openapi-fetch`) — que este plano
  recomenda finalmente levar do protótipo para produção, como teste de contrato entre os dois lados.

## 5. Registro de alterações

| Versão | Data | Alteração |
|---|---|---|
| 1.2 | 23/08/2026 | §2.1 executada (Fase 3). Acrescenta o §2.10 com quatro decisões que a execução impôs: a fonte de log escolhida com as três alternativas descartadas por escrito; o formato do `pnpm audit`, que não é o do `npm audit` e expôs um defeito silencioso de reconciliação no CMSaaS; os dois comandos que ganharam executor com reenvio na mesma rodada; e o `grant select` em `kysely_migration` que faltava para o `config_snapshot` existir. |
| 1.1 | 23/08/2026 | §2.2, §2.3 e §2.4 executadas (Fase 2). Acrescenta o §2.9 com quatro decisões que a execução impôs — a maior delas o achado CDC14-F2-001: a assinatura Ed25519 de comandos do CMSaaS não cobria o conteúdo dos comandos, por causa do replacer-array do `JSON.stringify`, e a mitigação CMS-001 nunca esteve valendo. |
| 1.0 | 23/08/2026 | Primeira versão. 15 decisões fechadas com o dono no intake. Supersede D02 do doc 14. Registra 4 achados medidos (`app_version` literal; instalação pendurada em cliente e plano do PreSales com contrato nulo; catálogos de tarefa de IA divergentes 6×14 com descarte silencioso; 1 `apply_update` parado em `delivered`). Duas decisões deixadas explicitamente em aberto, bloqueando a Fase 4. |
