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

As três consequências que esta decisão criava foram **respondidas pelo dono em 23/08/2026**, antes
de qualquer código da Fase 4, e viraram D16, D17 e D18 no §2 do doc 14 do CMSaaS.

1. **Disponibilidade** → **D16: híbrido por natureza da chamada.** O caminho **síncrono** — copiloto,
   Meu Dia, comando em linguagem natural — **recusa** com mensagem clara, porque um usuário parado
   diante da tela precisa saber que a IA está indisponível e por quê. O caminho **assíncrono** —
   briefing de reunião, análise agendada, agente de inbound, tudo que já roda em Activity do
   Temporal — **enfileira e retenta**, que é o comportamento nativo do Temporal e não exige
   mecanismo novo. **Nenhum dos dois cai na chave própria**: um fallback silencioso tira o gasto da
   governança exatamente no momento em que ninguém está observando, e faria a tela de consumo do
   CMSaaS mentir por omissão.
2. **Destino de `ai_credentials`** → **D17: removida, com a função reposta no CMSaaS.** É essa
   tabela que permite ao CMCRM gastar por fora sem gerar linha em `AiProxyUsageLog` — e é por isso
   que o painel do CMSaaS mostra US$ 0,0029 do botão de teste enquanto o CMCRM gastou US$ 0,079 de
   verdade. Quem quiser usar a própria chave passa a cadastrá-la em
   `InstallationAiProviderCredential`, **que já existe no CMSaaS** e faz a mesma coisa (a chave da
   instalação vence o pool do fornecedor), com a diferença de que o consumo é registrado. Não é
   corrigir removendo: a função continua existindo, do outro lado da fronteira, onde ela não fura a
   conta.
3. **Cobertura** → medida antes de decidir, e **D18: as duas rotas que faltavam são construídas.**
   A medição corrigiu o próprio enunciado desta seção. São **seis** os caminhos de saída do CMCRM
   para a OpenAI, e a conta é 4 a 2:

   | caminho | endpoint HTTP real | modalidade | cabia no proxy? |
   |---|---|---|---|
   | `infra/temporal/src/ai/agent-runtime.ts` (os 10 agentes) | `/v1/chat/completions` | texto | sim |
   | `infra/temporal/src/documents/briefing.ts` | `/v1/chat/completions` | texto | sim |
   | `infra/temporal/src/ai/cnpj-vision.ts` | `/v1/chat/completions` | imagem | sim |
   | `apps/api/src/modules/cnpj-enrichment/vision-cnpj-extractor.ts` | `/v1/chat/completions` | imagem | sim |
   | `infra/temporal/src/transcription/openai-whisper.ts` | `/v1/audio/transcriptions` | áudio | **não** |
   | `infra/temporal/src/documents/embeddings.ts` | `/v1/embeddings` | vetor | **não** |

   A **imagem** — que esta seção não listava e que o §4 do doc 14 dava como candidata a ficar de
   fora — **tem** caminho: `ProxyRequestSchema` aceita `files` e o cliente do proxy monta bloco de
   visão nos três provedores nativos. O que não tinha caminho é o que estava certo aqui, áudio e
   vetor, e não por falta de campo: as três rotas são todas `chat/completions`, e nenhuma sabe
   devolver um vetor nem falar com `/v1/audio/transcriptions`.

   O dono recusou a exceção declarada e formulou a regra assim: *"toda chamada de IA deve passar
   pelo CMSaaS. Como vou bilhetar?"*. Era a alternativa cara — a precificação do proxy só sabia
   cobrar por token de entrada e de saída, e áudio se cobra **por minuto**, embedding só por
   **entrada**. Declarar exceção teria sido barato, porque as duas modalidades tinham **zero**
   execuções em produção no dia da decisão; e teria deixado a fronteira aberta para o dia em que o
   primeiro cliente subisse uma gravação.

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

> **Executada em 24/08/2026 (Fase 5).** Tudo acima foi construído, e o que a execução acrescentou
> está no §2.12. A consequência declarada se confirmou por inteiro: as nove linhas de
> `platform_update_history` dizem `nao_aplicado`, e dizem por quê. O contrato está exercitado até o
> comando confirmado — release por produto, `latest_release` persistida, tela, agendamento
> disparado, `apply_update` entregue e confirmado, plano por peça calculado do diff real.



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

## 2.11 — Decisões que a execução da Fase 4 acrescentou

### 2.11.1 — Eram seis caminhos de IA, não dois, e um deles (imagem) já cabia

O §4 do doc 14 media dois caminhos fora do proxy (áudio, vetor) como o risco não resolvido. A
medição feita antes de qualquer código da Fase 4 achou **seis** caminhos de saída de IA no CMCRM
inteiro, dos quais quatro (os 10 agentes, o briefing, e as DUAS cópias do OCR de CNPJ por
visão — `infra/temporal/src/ai/cnpj-vision.ts` para quem tem organização, e
`apps/api/.../vision-cnpj-extractor.ts` para o wizard de Setup, antes de existir organização) já
cabiam nas rotas de chat existentes. Os dois que não cabiam eram exatamente os que o §4 nomeava.

O SEXTO caminho (`vision-cnpj-extractor.ts`) só apareceu no meio da execução, ao conferir a
contagem de arquivos alterados contra a medição original — e é o único caminho síncrono (D16) do
lado da API: roda no wizard de Setup, sem organização, sem `ai_runs` para registrar custo.

### 2.11.2 — Uma quarta rota nova no CMSaaS, não prevista: `POST /ai-proxy/chat`

D18 previa duas rotas novas (áudio, embedding). Uma terceira se revelou necessária para D11 valer
para os 10 agentes: eles rodam um laço de tool-calling multi-turno (`messages`, `tools`,
`tool_choice`, `parallel_tool_calls`) que não cabe em `prompt: string`. A rota é **passagem**, não
tradução — o corpo viaja no formato nativo do provedor, e o CMSaaS controla credencial, destino e
conta; as três conversões de protocolo (OpenAI/Anthropic/Gemini) continuam vivendo só no CMCRM,
onde já eram testadas.

### 2.11.3 — A classificação definitivo/transitório precisou atravessar o proxy explicitamente

Antes desta fase, um erro do provedor chegava ao CMCRM com o `Response` cru do `fetch` direto —
`readError()` construía `ModelCallError` com o status HTTP real e o `Retry-After`, e essa
distinção decidia entre retentar (3 tentativas com backoff) e cair para o próximo provedor (Fase
2). Com o proxy, o CMSaaS sempre responde 502/504 do PRÓPRIO chamador — o status real do provedor
se perderia. `providerHttpStatus` e `providerRetryAfter` passaram a viajar explicitamente nas
respostas de erro do CMSaaS (`provider_http_status`, `provider_retry_after`), e
`enviarPeloGateway` (agent-runtime.ts) os usa para reconstruir o mesmo `ModelCallError` de antes.

### 2.11.4 — `ai_credentials` removida por completo, não só desativada

D17 foi implementado como remoção real: tabela (migration `0072`, reversível), serviço, DTOs,
controller e o comentário write-only-com-motivo do schema — reescrito para explicar por que a
regra que ele descrevia foi superada, não apagado. Nenhuma tela do CMCRM lia
`configuredProviders`/`activeSource`/`platformKeyConfigured`, campos que dependiam da tabela — a
remoção não deixou órfão nenhum visível.

Um defeito real só apareceu no primeiro heartbeat de produção com o catálogo cheio: o id de
`ProductAiTaskCatalogEntry` era derivado truncando o hex da CHAVE, e duas chaves reais
(`inteligencia-oportunidade`/`inteligencia-conta`) compartilham os primeiros 12 caracteres —
colidiam, e o segundo `upsert` derrubava o heartbeat inteiro com 500. Corrigido trocando por
`randomId()`, com caso de regressão exercitando exatamente as duas chaves reais.

### 2.11.5 — Item 5 do escopo (`ai_task_config` no heartbeat) não foi implementado

A única instalação real do CMCRM (`inst_bed57121b7635e0c`) tem `ia_kb` habilitado, e o próprio
heartbeat.ts do CMSaaS descarta esse campo INTEIRO quando `ia_kb` está ligado (achado da Fase 1,
§6 do doc 14) — não há como provar a adoção contra uma instalação real. Construir sem essa prova
seria "deve funcionar", que a regra de ouro da frente proíbe. Fica registrado como dívida com
dono no §5 do doc 14.

## 2.12 — Decisões que a execução da Fase 5 acrescentou

### 2.12.1 — O plano de rollback deixou de ser texto e passou a ser derivado do diff git

§2.8 enuncia D7 em uma frase por peça, e isso vale enquanto alguém lê o documento antes de agir.
`packages/update-plan` (pacote novo do workspace, consumido por `apps/api` e `infra/temporal` — o
mesmo padrão de `integrations-security` e `ai-gateway`) transforma a decisão em algo que a máquina
produz sozinha, a partir do conjunto de arquivos que mudaram entre a versão instalada e a release
alvo, e que a tela mostra **antes** de o administrador decidir.

A razão de o diff decidir, e não uma lista fixa de passos: *"tocar o Keycloak só se ele foi tocado"*
é uma condição sobre o **conteúdo da atualização**, não sobre a instalação. Uma lista fixa ou
reaplica o Keycloak sempre — risco gratuito num realm de produção — ou nunca o reaplica, e a
atualização que muda um client OIDC quebra o login sem que o plano tivesse avisado.

Duas peças **nunca** dependem do diff, de propósito: o **Temporal** entra em todo plano com o verbo
`drenar` (o worker roda o código que está sendo trocado sob ele), e o **banco de teste** entra em
todo plano com `nao_tocar` — está escrito exatamente porque é a peça que alguém incluiria por
engano, já que a URL dele mora no mesmo arquivo de configuração que a do banco da aplicação e
difere por uma porta.

### 2.12.2 — `apply_update` ganhou executor, e o que ele executa é registrar

O comando saiu de `registrado_sem_executor`, e isso **não** significa que uma atualização passou a
ser aplicada. O executor valida o alvo, calcula o plano por peça e grava tudo em
`platform_update_history` com o desfecho `nao_aplicado` e o motivo por extenso — porque não existe
servidor de produção do CMCRM (D5).

A distinção está no vocabulário do banco, e é deliberada: `outcome = executado` em
`platform_commands` significa **o executor rodou**; `outcome = nao_aplicado` em
`platform_update_history` significa **nada foi trocado**. Sem os dois, um `completed` na tela do
CMSaaS lido daqui a um ano seria entendido como "o CMCRM foi atualizado". `nao_aplicado` é desfecho
de primeira classe, e não um erro: enquanto D5 valer, é o desfecho **correto** e o mais frequente —
chamá-lo de `falhou` faria a tela mentir na direção oposta.

O caminho de aplicação existe como uma trava de configuração explícita
(`CMCRM_UPDATE_APPLY_ENABLED`), e não como um `if` que alguém precisa lembrar de trocar: o dia em
que o servidor existir, o que falta escrever é o executor, não o contrato.

### 2.12.3 — `latest_release` era verificado e descartado

Desde a Fase 2 o CMCRM verifica a assinatura de `{commands, latest_release}` — e jogava fora o
conteúdo de `latest_release`. A tela de Atualizações roda no processo da **API**, que não fala com
o CMSaaS de 1800s em 1800s; guardar o que ele oferece (migration `0073`) é o que faz os dois
processos concordarem sobre qual é a versão nova.

A versão **em execução** é gravada pelo mesmo caminho, e pelo worker, que é quem já a calcula
(`getAppVersion`, `git describe`). A API deliberadamente **não** recalcula: um segundo caminho para
o mesmo campo é exatamente como `app_version` passou um ano afirmando `gate-f-fase12` (Fase 1).

Uma release que deixa de ser oferecida (retratada, ou canal mudou) **limpa** os campos em vez de
deixar a última conhecida: uma tela oferecendo uma versão que o CMSaaS já retirou é pior do que uma
tela dizendo que não há versão nova.

### 2.12.4 — A latência é resolvida em dois lugares diferentes, porque são dois problemas

O item 5 do escopo da Fase 5 (S4c) pedia: *ou o intervalo cai, ou a tela diz que "agora" leva até 30
minutos*. A execução separou dois casos que a formulação juntava:

- **"Atualizar agora" não tem latência nenhuma**: a ação força um heartbeat **antes** de decidir.
  Sem isso ela decidiria sobre uma release que pode ter sido retratada há vinte minutos. É o mesmo
  desenho que a Fase 3 usou para `force_log_collection` (reenviar na mesma rodada).
- **O agendamento tem, e a tela o diz onde se agenda**: quem dispara o horário vencido é o próprio
  heartbeat. Não há um Schedule próprio no Temporal para isso de propósito — seria uma segunda
  fonte de "quando é hora de atualizar", e as duas divergiriam no primeiro fuso horário mal
  resolvido.

Além disso, a tela exibe a **idade** da informação ao lado dela ("conferida há menos de um minuto"),
em vez de apresentar um dado de até meia hora atrás como se fosse de agora.

### 2.12.5 — O papel de realm precisou de dois guards, não de um

`PlatformOperatorGuard` (papel `cmcrm-platform-operator`, lido de `realm_access.roles` no JWT que
`JwtAuthGuard` já verificou por RS256) **não substitui** `OrgAdminGuard`: as rotas de ação usam os
dois, nesta ordem. Ter o papel de realm sem ser administrador de organização nenhuma não deveria
bastar para agir sobre a instalação de um cliente, e já se sabia que ser admin de um cliente não
basta. São condições independentes, e as duas precisam valer.

O papel é lido do **token**, e não de uma tabela, porque `users` é por organização (com RLS) — um
direito que atravessa organizações não pode morar nela sem virar mentira de escopo.

**Achado real ao criar o papel**: o Keycloak responde `HTTP 500` com `{"error":"unknown_error"}`
quando a descrição de um papel passa de **255 caracteres** (limite do `varchar` de
`KEYCLOAK_ROLE.DESCRIPTION`); a causa só aparece no log do container. `ensureRealmRole` passou a
checar antes e a dizer o motivo. O papel também entrou no `bootstrap-realm.ts`, versionado — foi
exatamente assim que o hardening do realm da Fase 13 se perdeu: recriar o realm o desfazia.

### 2.12.6 — Uma fronteira entre produtos que só existiu depois de a Fase 5 criá-la

`GET /heartbeat/releases/:id`, no CMSaaS, não recortava por produto: a chave de qualquer instalação
lia as notas de qualquer release publicada, inclusive de outro produto. Isso nunca se manifestou
porque só o PreSales tinha release — a Fase 5 criou a primeira do CMCRM e, com ela, a fronteira.
Corrigido do lado do CMSaaS, com o caso **cruzado** sob teste (a instalação do produto A não lê a
release do produto B), no mesmo desenho de prova que a Fase 3 usou nas telas agregadas.

Registrado aqui, e não só no doc 14, porque é a rota da qual esta tela depende para não pedir que o
administrador aceite uma atualização às cegas: "existe a versão v0.5.0" sem dizer o que ela muda é
um botão, não uma decisão.

## 2.13 — Idempotência de comando por `cmsaas_command_id` (ordem do dono, 10/10/2026)

`cmsaas_command_id` é `unique` em `platform_commands` desde a 0070 (§2.2) — reentrega não duplica a
linha. O que faltava é o caso de o CMCRM morrer no meio da execução de um comando: a linha fica
presa em `outcome = 'em_execucao'` para sempre, e a unicidade por id passa a impedir a instalação
de executar aquele comando de novo, mesmo que a execução original nunca tenha terminado.

Decisão do dono: `em_execucao` ganha **carimbo de início**, não um novo desfecho. Um id que
reaparece nesse estado com carimbo **velho** executa de novo — repetir uma varredura que já rodou é
barato; uma varredura que devia ter rodado e nunca aparece não é. A migration 0089
(`packages/db/migrations/0089_platform_commands_started_at.ts`) acrescenta a coluna nullable
`started_at` a `platform_commands` só para isto: distinguir "está executando agora" de "morreu no
meio".

Dois contratos, um por vez: a migration 0089 foi o contrato 1 (só a coluna, commit `19122f3`). O
contrato 2 — a regra de retomada em si, em `heartbeat-inbox.ts`/`cmsaas-client.ts` — foi
implementado em seguida, no mesmo dia (commit `4b7fb57`), e é descrito abaixo.

### 2.13.1 — Contrato 2/2: reentrega não reexecuta desfecho terminal, e o ack leva o desfecho

O gatilho é uma mudança do lado do CMSaaS: o heartbeat vai passar a reentregar, a cada rodada,
todo comando `pending` **e** `delivered` ainda sem ack e não vencido — mesmo `id`, mesmo payload —
até o ack ou `expiresAt` (padrão 7 dias). Com o heartbeat a cada 1800s, isso é **~336 reentregas**
do mesmo comando antes de vencer. Antes desta entrega, `heartbeat-inbox.ts` reexecutava a cada
reentrega, qualquer que fosse o `outcome` já gravado — inofensivo com entrega única, destrutivo com
reentrega (uma varredura cara disparada 336 vezes, ou `apply_update` entregue de novo sobre uma
linha que já tinha `outcome = executado`).

A regra implementada, por `outcome` da linha já existente (achada por `cmsaas_command_id`, que já
era `unique` desde a 0070):

1. **Desfecho terminal** (`executado`, `falhou`, `registrado_sem_executor`): o executor **não** é
   chamado de novo — só o `ack` é repetido, com o mesmo desfecho já gravado.
2. **`em_execucao`**: usa o `started_at` do contrato 1. Carimbo **nulo ou mais velho que
   `LIMITE_EM_EXECUCAO_MINUTOS` (60)** → executa de novo, porque só pode significar que o processo
   que começou morreu (o Schedule do heartbeat roda a cada 1800s com `OverlapPolicy.SKIP`, logo duas
   rodadas nunca se sobrepõem — 60 minutos é maior que um ciclo inteiro com margem). Carimbo **dentro
   dos 60 minutos** → pula a rodada inteira, sem executar e sem ack, porque ainda pode estar
   rodando e afirmar um desfecho agora mentiria.
3. **Comando novo**: grava `started_at` no `INSERT`, não só no `UPDATE` pós-execução — sem isso o
   próprio primeiro registro já nasceria sem o carimbo que o caso 2 depende de ler.

A decisão de retomar **reexecutando**, e não travar em `falhou` sem reexecutar, é do dono
(10/10/2026): repetir uma varredura que já rodou é barato; uma varredura que devia ter rodado e
nunca aparece não é.

`ackCommand` (`cmsaas-client.ts`) deixou de ser um `POST` sem corpo e passou a levar
`{status: "completed" | "failed", reason?: string}` — `executado` e `registrado_sem_executor` viram
`completed`, `falhou` vira `failed`, e `reason` é o `outcome_detail` truncado em 500 (limite do
schema do outro lado), para a tela do CMSaaS guardar o "porquê" também em `completed`, não só em
`failed`. E **`409` do CMSaaS passa a contar como encerramento**, não como falha a tentar de novo:
a linha local fica com `ack_ok = true`, e a reentrega seguinte cai direto no caso 1 (desfecho
terminal) em vez de insistir em ackar um comando que o próprio CMSaaS já deu como vencido.

21/21 testes verdes (16 antigos + 5 novos, `heartbeat-inbox.spec.ts`). `packages/db/src/types.ts`
precisou da coluna `started_at` no tipo `Database` — sem ela nada do contrato 1 compilava.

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
| 1.5 | 10/10/2026 | §2.13 completa: acrescenta o §2.13.1 com a execução do contrato 2/2 da idempotência de comando (ordem do dono, 10/10/2026) — reentrega com desfecho terminal não reexecuta, `em_execucao` só reexecuta com carimbo ausente ou mais velho que 60 minutos, e o ack ganhou corpo `{status, reason}` com `409` contando como encerramento. Motivado pelo CMSaaS passar a reentregar comando `pending`/`delivered` a cada heartbeat até ack ou expiração (7 dias). |
| 1.4 | 24/08/2026 | §2.8 executada (Fase 5), fechando a frente em 5 de 5. Acrescenta o §2.12 com seis decisões que a execução impôs: o plano de rollback derivado do diff git em vez de texto; `apply_update` com executor que REGISTRA sem aplicar, e o vocabulário de banco que separa as duas coisas; `latest_release` que era verificado e descartado; a latência resolvida em dois lugares diferentes porque são dois problemas; o papel de realm exigindo DOIS guards e não um (com o 500 opaco do Keycloak acima de 255 caracteres de descrição); e uma fronteira entre produtos que só passou a existir quando a primeira release do CMCRM foi criada. **Não provado, e escrito como não provado: aplicar e reverter de verdade (D5).** |
| 1.3 | 24/08/2026 | §2.5, §2.6, §2.7 executadas (Fase 4). D16/D17/D18 respondidas antes do código. Acrescenta o §2.11 com cinco decisões que a execução impôs: eram seis caminhos de IA, não dois; uma quarta rota nova (`POST /ai-proxy/chat`, passagem de tool-calling); a classificação definitivo/transitório teve de atravessar o proxy explicitamente; `ai_credentials` removida por completo, com um defeito real de colisão de id só achado pelo heartbeat de produção; e o item 5 do escopo (`ai_task_config`) ficou fora, por não haver instalação real sem `ia_kb` contra a qual provar a adoção. Prova de fechamento real: login OIDC completo + TOTP real, execução do agente `analise-ia` aparecendo no CMSaaS com `actor_ref="Admin CMCRM Dev"`. |
| 1.2 | 23/08/2026 | §2.1 executada (Fase 3). Acrescenta o §2.10 com quatro decisões que a execução impôs: a fonte de log escolhida com as três alternativas descartadas por escrito; o formato do `pnpm audit`, que não é o do `npm audit` e expôs um defeito silencioso de reconciliação no CMSaaS; os dois comandos que ganharam executor com reenvio na mesma rodada; e o `grant select` em `kysely_migration` que faltava para o `config_snapshot` existir. |
| 1.1 | 23/08/2026 | §2.2, §2.3 e §2.4 executadas (Fase 2). Acrescenta o §2.9 com quatro decisões que a execução impôs — a maior delas o achado CDC14-F2-001: a assinatura Ed25519 de comandos do CMSaaS não cobria o conteúdo dos comandos, por causa do replacer-array do `JSON.stringify`, e a mitigação CMS-001 nunca esteve valendo. |
| 1.0 | 23/08/2026 | Primeira versão. 15 decisões fechadas com o dono no intake. Supersede D02 do doc 14. Registra 4 achados medidos (`app_version` literal; instalação pendurada em cliente e plano do PreSales com contrato nulo; catálogos de tarefa de IA divergentes 6×14 com descarte silencioso; 1 `apply_update` parado em `delivered`). Duas decisões deixadas explicitamente em aberto, bloqueando a Fase 4. |
