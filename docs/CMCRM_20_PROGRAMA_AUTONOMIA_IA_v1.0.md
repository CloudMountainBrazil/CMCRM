# CMCRM — Doc 20: Programa de Autonomia da IA v1.0

**Status**: Fase 0 concluída em 21/08/2026 (1 de 5) · inventário concluído em 21/08/2026 (medição do catálogo de agentes, do mecanismo de
desfazer e da tabela de aprovações no ambiente real), plano aprovado, execução não iniciada
**Origem**: pedido do dono em 21/08/2026 — *"existe algum fluxo ou tarefa dentro do CMCRM que
possamos fazer a IA automatizar? a ideia é que o humano seja um tomador de decisões, e não um
operador de CRM"*
**Painel de acompanhamento**: <https://claude.ai/code/artifact/ab78f3b9-660a-4520-8b20-4f0889a579e9>
**Regra de ouro**: nenhuma fase fecha sem prova real. Nada de mock, nada de "deve funcionar".
Se não foi provado, o registro de execução (§5) diz que não foi provado.

---

## §1 — Visão e princípios

### 1.1 O que este programa é

O CMCRM terminou o doc 19 com dez agentes de IA no catálogo, um mecanismo real de desfazer, fila
de aprovações com alçada, e trilha de auditoria em tudo. E mesmo assim o humano continua operando
o CRM.

O diagnóstico do inventário explica por quê, e não é falta de IA. **Cinco dos dez agentes são
`automatico_informativo`** — assistente comercial, gestor comercial, inteligência de conta,
análise de IA e copiloto. Eles produzem texto excelente que alguém lê **e depois vai digitar no
CRM na mão**. Os outros quatro agem, mas sempre atrás de aprovação ou de revisão antes do envio.

O padrão hoje é **IA analisa → humano executa**. Este programa inverte para **IA executa → humano
decide as exceções**. E o que ele *não* é: não é adicionar agente novo. São dez, e chega. É mudar
o nível de autonomia dos que existem, onde a medição provar que dá.

Um resumo agressivo, porque ele orienta todas as fases: *gerar um resumo perfeito para alguém
transcrever depois é o pior dos dois mundos — custa modelo de linguagem e não tira trabalho de
ninguém.*

### 1.2 Princípios inegociáveis

1. **Só vira automático o que tem desfazer que funciona de verdade.** Não "tem entrada no log":
   funciona. O §3/A02 mostra que a diferença entre as duas coisas já existe no produto e já foi
   declarada honestamente por quem a escreveu.
2. **Só vira automático o que é verificável ou o que apenas registra o que já aconteceu.**
   Enriquecer contra fonte oficial e transformar item de ação dito em reunião numa tarefa não são
   decisões. Preço, desconto e mudança de etapa são.
3. **A promoção é medida, nunca opinada.** Um tipo de ação sobe de nível porque a taxa de aceite
   dele diz que sobe, com número na tela — e a decisão final é do dono (D03).
4. **Nada sai para o cliente sem revisão humana** (D02). Erro numa tarefa se desfaz; mensagem
   enviada, não.
5. **Toda ação automática grava origem, agente, execução e reversão.** Autonomia sem rastro é
   perda de controle, não ganho de produtividade. Isso vale para a IA dentro do produto **e para
   quem executa as fases**: operação destrutiva no ambiente de desenvolvimento não pede
   autorização (D06), e por isso mesmo precisa de backup, ensaio com `ROLLBACK` e trava de
   escopo — o rastro substitui a espera, não some com ela.
6. **Nenhuma pendência atravessa fase em silêncio.** Toda fase termina atualizando o Artifact
   (chip "✓ Concluída" + contador) e **gerando o prompt da fase seguinte**, já reconciliado com o
   que foi aprendido. Fase sem esses dois passos conta como aberta.

### 1.3 Ambiente

- Host: `cmcrm-dev-01` (192.168.3.197), usuário `sakae`, chave `openai_ops_ed25519`
- Repo: `~/projects/cmcrm` — subprojeto ativo `production/`
- Branch base: `eng/fase-03-worker-identidade-dados-auditoria-qualidade` (a branch de integração
  da cadeia, que contém as dez fases do doc 19). **Não** `master`
- Stack: `cd production && ./dev-stack.sh start` — API `https://192.168.3.197:3000`,
  web `https://192.168.3.197:5173`, worker Temporal, Postgres (5545), Keycloak (8443)
- Tenant de trabalho: **CloudMountain**, conta `inventario@cmcrm-dev.test`. A organização
  **"CMCRM Dev"** hospeda `admin@cmcrm-dev.test`, a conta com TOTP que a suíte dirige — são
  **dois** tenants de trabalho, não um (doc 19 §5.9.0)

---

## §2 — As 8 decisões travadas

Decisões do dono em 21/08/2026. Não são reabertas por fase nenhuma; mudar qualquer uma exige
decisão explícita dele, registrada aqui como emenda.

| # | Tema | Decisão | Por quê |
|---|------|---------|---------|
| D01 | **Objetivo** | O humano é **tomador de decisão**, não operador de CRM | É o pedido literal que originou o programa. Toda fase se mede por quanto trabalho de digitação ela tirou, não por quanta IA ela acrescentou |
| D02 | **Contato com o cliente** | A IA **nunca** fala com o cliente sem revisão humana | Erro em tarefa se desfaz; mensagem enviada, não. Vale para e-mail e WhatsApp, em qualquer nível de autonomia |
| D03 | **Promoção de autonomia** | Medida pelo sistema, **proposta** ao dono, aplicada só com o aval dele | "Este tipo de ação foi aceito 47 de 48 vezes — promover para automático?" O dado sustenta, a decisão é humana |
| D04 | **Escopo** | As **quatro frentes**: cadastro, registro do que aconteceu, triagem inbound e fila de trabalho | Escolhidas pelo dono, todas |
| D05 | **Elegibilidade** | Só é promovível o `actionType` cujo **desfazer reverte de fato** | Critério objetivo, verificável em código, e não uma avaliação de risco subjetiva por ação |
| D06 | **Cadeia de entrega** | Cada fase vai de commit a **merge sem pedir autorização**, e **operação destrutiva no ambiente de desenvolvimento também não para** | Pedido do dono, emendado em 21/08/2026 para incluir a operação destrutiva. O gate continua sendo execução real; o que sai é a espera por aval procedimental. Restam **duas** paradas: gasto externo e mudança em produção |
| D07 | **Enriquecimento** | A frente de cadastro **depende** da Fase 9 do doc 19 e não a reimplementa | O motor de enriquecimento em cascata já está desenhado lá. Este programa promove o resultado dele de "propor" para "fazer" |
| D08 | **Alertas do GitHub** | Toda fase resolve o que o Dependabot reportar: **malware imediatamente**, **vulnerabilidade Alta/Crítica dentro da fase**, Média/Baixa registrada e agrupada | Pedido do dono em 21/08/2026. Malware é incidente e não espera fase nenhuma. O recorte por severidade existe para a fase não virar, ela mesma, uma fase de dependências — que foi o motivo de a checagem por fase ter sido suspensa no doc 19 |

---

## §3 — Achados que viram requisito

Oito medições feitas no ambiente real em 21/08/2026. Sem elas, o plano seria escrito contra o
sistema imaginado.

### A01 — Metade dos agentes só informa *(estrutural)*

`AGENT_CATALOG` tem **10 agentes** e cinco deles nascem `automatico_informativo`:
`assistente-comercial`, `gestor-comercial`, `inteligencia-conta`, `analise-ia` e `copiloto`.
Nenhum deles pode gerar uma ação sequer — por definição do próprio campo
`realExecutionSupport: read_only`/informativo. Os outros usam `pacote_aprovacao` (reuniões,
inteligência de oportunidade, qualidade do CRM), `aprovacao_antes_envio` (comunicação) e
`n5_opcional` (atendimento inicial WhatsApp).

**Vira requisito**: Fase 0 — o programa mexe em nível de autonomia, não em quantidade de agente.

### A02 — O desfazer cobre cinco entidades, e recusa uma honestamente *(bloqueante)*

`AiActionsService` reverte por `entityTable`: `tasks` (apaga a criada), `people` (idem),
`account_objections`, `opportunities` (mudança de etapa **e** marcação de risco, cada uma com seu
payload) e `leads` (campo, com `previousValue`). Qualquer outra entidade cai no `default` e
levanta *"tipo de entidade sem suporte a desfazer automático"*.

E há uma recusa deliberada que é o achado mais valioso do inventário: o **merge de campo de
contato** feito pela sub-ação `draft_communication_reply.contactUpdate` **não guarda o valor
anterior**, então o desfazer se recusa a agir em vez de inventar um estado. Quem escreveu aquilo
documentou a limitação em vez de escondê-la.

**Vira requisito**: D05 e a Fase 0. Um `actionType` sem desfazer real **não é elegível** a
automático — e "capturar o `previousValue` que falta" é trabalho concreto, não um problema
filosófico.

### A03 — A taxa de aceite já é calculável, sem campo novo *(positivo)*

`approval_items` tem `status` por item (`pendente`/`aprovado`/`rejeitado`), `decided_by_user_id`,
`decided_at` **e** `payload` com o `actionType` da ação proposta pelo agente. Uma consulta agrupada
por `payload->>'actionType'` já produz a matéria-prima da D03 hoje.

**Vira requisito**: Fase 0, entregável 1. Não é preciso migração para começar a medir.

### A04 — A métrica ingênua mente, e mente para o lado otimista *(bloqueante)*

Medido no banco de desenvolvimento: `create_task` 165 itens / 95 aprovados,
`mark_opportunity_at_risk` 134 / 128, `update_lead_field` 66 / 66,
`sync_meeting_to_crm` 42 / 35, `create_meeting_action_items` 27 / 27,
`draft_communication_reply` 1 / 0. **E zero rejeitados em todas as linhas.**

O resto não foi recusado: ficou **pendente**. `aprovados / itens` mede quem esqueceu de decidir e
apresenta isso como se fosse recusa; a métrica correta é
**`aprovados / (aprovados + rejeitados)`**, ignorando pendentes. Esses números também vêm quase
todos de execução de suíte, não de uso humano — servem para provar o mecanismo, nunca para
promover nada.

**Vira requisito**: Fase 0 — a métrica nasce certa, e o painel diz de quantas decisões humanas
reais ela veio.

### A05 — O agente de triagem nunca foi provado *(bloqueante)*

`atendimento-inicial-whatsapp` é o **único dos dez** com `realExecutionSupport: "catalog_only"` —
registrado no runtime, roda se disparado, sem prova de ponta a ponta. É também o único com
`baselineAutonomy: "n5_opcional"`.

**Vira requisito**: Fase 2 começa provando o agente, não promovendo-o.

### A06 — Quem deveria priorizar o dia enxerga quase nada *(estrutural)*

`assistente-comercial` tem **três** ferramentas: `list_my_open_tasks`, `list_my_leads`,
`list_my_opportunities`. Ele só consegue listar. Os sinais que dariam **ordem e motivo** — tempo
parado, higiene do funil, previsão, saúde da conta — existem, mas pertencem a *outros* agentes
(`query_pipeline_hygiene`, `query_stage_bottlenecks`, `query_pipeline_forecast` no gestor
comercial; health score na inteligência de conta).

**Vira requisito**: Fase 4 é integração de sinal que já existe, não invenção de capacidade nova.

### A07 — Ligação não é canal *(escopo)*

`communications.channel` aceita **`'whatsapp'` e `'email'`**, e nada mais. `activities` tem o tipo
`"ligacao"`, mas é registro que o humano cria à mão — não há telefonia integrada no produto.

**Vira requisito**: automatizar registro de ligação exigiria integração de telefonia e **está
fora deste programa**, declarado aqui para não reaparecer como expectativa.

### A08 — A fila de alertas do GitHub está curta, e é a hora de não deixá-la crescer *(positivo)*

Medido em 21/08/2026 via `gh api /repos/ASFKM/CMCRM/dependabot/alerts`: **um** alerta aberto,
severidade **alta** — `deepmerge-ts` (npm), esgotamento de pilha ao mesclar objetos recursivos.
**Zero alertas de malware.**

O doc 19 registrou que a checagem por fase havia sido **suspensa** depois de uma leva de 15
alertas corrigidos de uma vez. Ela volta aqui com recorte por severidade (D08), justamente para
não repetir o motivo da suspensão: uma fase que para para atualizar dependência de severidade
baixa deixa de ser a fase que ela é.

**Vira requisito**: item 6 do ritual de fechamento (§6), em toda fase.

---

## §4 — As 5 fases

| Fase | Título | Dependência | Escopo em uma linha |
|------|--------|-------------|---------------------|
| **0** | Fundação de autonomia | — | Painel de taxa de aceite por `actionType` com a métrica correta, auditoria de cobertura do desfazer, e o mecanismo de promoção que propõe ao dono |
| **1** | Registro automático do que aconteceu | Fase 0 | Reunião e e-mail param de virar trabalho de digitação: o que é transcrição pura executa sozinho; WhatsApp ganha o mesmo caminho |
| **2** | Triagem de lead inbound | Fase 0 | Provar o agente `catalog_only` de ponta a ponta e deixá-lo qualificar, criar, rotear — parando antes do envio (D02) |
| **3** | Cadastro que se preenche | Fase 0 + **doc 19 Fase 9** | O enriquecimento em cascata sobe de "propor" para "fazer" nos campos verificáveis contra fonte |
| **4** | Fila de trabalho decidida, e o ciclo rodado | Fases 0 a 3 | O Meu Dia vira pauta ordenada com motivo e ação pronta; o ciclo de promoção roda com dado humano real e o programa fecha |

**Ordem de execução**: 0 → 1 → 2 → 3 → 4.

A Fase 0 vem primeiro porque **sem ela toda promoção é aposta**: é ela que produz a medição, o
critério de elegibilidade e o mecanismo. A Fase 1 vem antes da 2 porque não depende de nada além
da 0 e é a que tira mais digitação por unidade de risco. A Fase 3 espera a Fase 9 do doc 19
(D07). A Fase 4 vem por último de propósito: ela precisa que as fases anteriores tenham gerado
**decisões humanas reais** para o ciclo de promoção ter o que medir — com dado de suíte, ele
mediria a si mesmo (A04).

---

## §5 — Registro de execução

Uma subseção por fase, preenchida **pela conversa que executou a fase**, com o que foi feito,
o que foi provado e o que ficou pendente. Fase sem subseção aqui conta como aberta.

### 5.0 — Fase 0: Fundação de autonomia

**Branch**: `eng/autonomia-00-fundacao` → PR #39 (CI 11/11 verde) → merge `50e1acf` em
`eng/fase-03-worker-identidade-dados-auditoria-qualidade`
**Migration**: `0068_ai_autonomy_promotions` (aplicada à mão no dev pelo procedimento do §5.3.10
do doc 19, por `migrate:test:up` no de teste; os **dois** contadores atualizados, 65 → 66)

#### O que a fase entregou

1. **A medição, com a métrica certa** (`GET /ai/autonomy/acceptance`, tela `/app/admin/ai/autonomy`).
   Taxa por `actionType` como `aprovados / (aprovados + rejeitados)`, ignorando pendentes. Os
   pendentes aparecem em coluna própria, **sem janela de tempo**, com a idade do mais antigo —
   cortá-los pela janela esconderia justamente os que mais importam. As decisões contam por
   `decided_at` nos últimos 90 dias; a taxa é `null`, e não 0% ou 100%, quando nenhum humano
   decidiu.
2. **A auditoria de elegibilidade** (`GET /ai/autonomy/eligibility`). Veredito por `actionType`
   lido do código que executa o desfazer, com o ramo citado e o motivo em uma frase. Três
   vereditos, e o do meio é o que a fase existe para não perder: `reverte`,
   `reverte_com_lacuna`, `nao_reverte`.
3. **O mecanismo de promoção (D03)** (`GET /ai/autonomy/proposals`,
   `POST /ai/autonomy/promotions/:actionType`). O sistema propõe com o número na tela; o dono
   aprova ou recusa; o sistema aplica. Nunca promove sozinho, e recusa a promoção de quem não
   passou pelo limiar, de quem a D02 bloqueia e de quem a D05 reprova — as três checadas de
   novo no momento da decisão, não só na leitura.
4. **O contrato de ação automática** (`POST /ai/autonomy/automatic-executions`).
5. **O limiar**: 95% de aceite sobre no mínimo **30** decisões humanas, de pelo menos **2**
   pessoas distintas, em janela de 90 dias.

#### O limiar, e por que N = 30

O que interessa não é a taxa observada, é quanta incerteza ela ainda carrega. Com `n` decisões e
nenhuma rejeição, o limite superior do IC 95% para a taxa **real** de rejeição é ≈ `3/n` (regra
dos três). Isso dá a régua inteira:

| n | Limite superior da rejeição real | Leitura |
|---|---|---|
| 3 | 100% | três aceites seguidos não são evidência de nada |
| **30** | **10%** | a incerteza cai a uma ordem de grandeza utilizável |
| 60 | 5% | sustentaria os 95% com folga total |

**60 foi descartado com motivo declarado**: no volume real de uma organização deste produto,
exigir 60 decisões humanas do mesmo `actionType` empurraria a primeira promoção para meses
adiante, e a Fase 0 não produziria decisão nenhuma. O risco residual entre 5% e 10% é absorvido
por duas travas que já existem: a promoção é proposta e depende do aval do dono (D03), e só é
promovível o que o desfazer reverte de fato (D05). O número informa a decisão humana; não a
substitui. A tela mostra esse limite ao lado da taxa, para que "100% de aceite" nunca apareça
sozinho.

#### Achados medidos nesta fase

**A09 — `update_lead_field` é o mais aceito e é, na prática, irreversível.** É o `actionType` com
a maior taxa aparente do inventário (67/67). Medido no banco de desenvolvimento em 21/08/2026:
**39 de 39** entradas de `ai_action_undo_log` para ele têm `previousValue` nulo, e o desfazer
recusa todas com 409. A causa não é defeito: o caso de uso real do agente Qualidade do CRM é
**preencher um `contact_name` que estava vazio**, e `UpdateLeadDto` não tem semântica de limpar
campo. Ele é `reverte_com_lacuna` e **não é elegível** — o oposto do que a taxa sozinha
recomendaria promover primeiro. Capturar o valor anterior de forma utilizável é trabalho concreto
e é candidato da Fase 1.

**A10 — "2 pessoas distintas" não separa suíte de gente; o recorte por tenant separa.** O critério
do enunciado é necessário e **não é suficiente**. Medido em 21/08/2026: `create_task` tem 96
decisores distintos no banco inteiro, e `orgs ≈ itens` em todas as linhas — cada rodada da suíte
cria a própria organização e o próprio usuário efêmeros. Das **4673** organizações do banco de
dev, **4671** carregam carimbo epoch no nome. O que separa de verdade é o recorte por tenant, que
a RLS já aplica em toda leitura: nos dois tenants de trabalho existe **1** item de IA no total (um
`draft_communication_reply` pendente no CloudMountain; zero no CMCRM Dev). **Consequência
esperada e correta**: o painel, aberto hoje num tenant de trabalho, não propõe promoção nenhuma.
É o resultado certo, e é a prova de que promover pelo número global seria a aposta que a fase veio
impedir.

**A11 — `recordUndoLog` engole a própria exceção, e sob autonomia isso é o pior estado possível.**
`AiRunsService.recordUndoLog` captura qualquer erro e apenas registra no log. No caminho de
aprovação isso é defensável: um humano acabou de ver e autorizar a ação. No caminho automático a
mesma falha silenciosa produz uma ação que aconteceu, que ninguém aprovou, que ninguém viu, e que
não pode ser revertida. Por isso o contrato de ação automática **relê** `ai_action_undo_log` depois
do efeito real e, se a entrada não estiver lá, **reverte a própria ação** e falha alto. Provado no
e2e.

**A12 — o container de conteúdo do `AdminLayout` não restringe largura.** Achado da prova visual,
não do código. `mx-auto flex min-w-0 flex-1 flex-col` está dentro de um flex column, e num flex
column o `min-w-0` não impede o item de estourar pelo próprio `min-content` — o item cresce e quem
rola é o `<main>` do AppShell. Consequência: **nenhum `overflow-x-auto` abaixo dele ganha largura
de referência para rolar**, e conteúdo largo empurra a tela inteira para fora da viewport. A
primeira versão desta tela reproduziu isso em 360 e 768, cortando à direita inclusive o cartão N0,
que não é desta fase. Corrigir a raiz é mexer no layout de vinte telas de Administração e não é
trabalho desta fase; **não depender de rolagem horizontal** é — a tabela virou lista de pares
rótulo/valor abaixo de `md`. Fica registrado para quem for mexer no `AdminLayout`.

**A13 — a primeira versão do teste visual media o documento, e o documento não é quem rola.**
`document.documentElement.scrollWidth - clientWidth` passava com folga enquanto a captura mostrava
a tela cortada. A asserção certa é sobre o `<main>` do AppShell, e é ela que está no teste. Vale
como lição além desta fase: prova visual sem alguém olhando a captura teria aprovado a tela quebrada.

#### Divergências entre o enunciado da fase e o código real

- **O desfazer de `leads` é mais restrito do que o enunciado sugere.** Não é "campo com
  `previousValue`": é **`contact_name` e só ele** (qualquer outro campo cai em 409), e ainda exige
  `previousValue` string não-vazia. Ver A09.
- **O enunciado propõe "ex.: 95% sobre no mínimo N decisões, de pelo menos 2 pessoas distintas"**
  como se as duas condições bastassem para separar evidência humana de ruído de suíte. Não bastam.
  Ver A10.
- **O alerta do Dependabot já estava corrigido nesta cadeia.** Ver abaixo.

#### Decisões de escopo tomadas nesta fase (D06: escolher a leitura mais defensável e registrar)

1. **A promoção é aplicada por `actionType`, não por agente.** A D03 diz "o sistema aplica em
   `ai_agent_settings`", e a letra foi cumprida — mas em coluna nova (`auto_action_types`), não em
   `autonomy_level`. Motivo: `autonomy_level` é por agente, e a granularidade real da autonomia não
   é o agente. O agente Qualidade do CRM propõe `create_task` (que reverte de fato) **e**
   `update_lead_field` (que não reverte, A09); promover o agente promoveria os dois. `autonomy_level`
   continua sendo o nível base e não é tocado pela promoção.
2. **O executor automático cobre `create_task` e `mark_opportunity_at_risk`, não os seis.**
   `sync_meeting_to_crm` é composto (quatro sub-ações com executor próprio) e
   `create_meeting_action_items` é um lote. Implementá-los aqui seria duplicar os executores do
   listener **sem nenhum chamador real para exercitá-los** — eles entram na Fase 1, junto do
   gatilho.
3. **O gatilho do worker não foi aberto, e isso é o esperado.** A Fase 0 é a única do programa que
   não automatiza nada por si (§4). Medido: **não existe canal worker→API** neste produto — o
   worker escreve direto no banco, e a API não tem scheduler (`@nestjs/schedule` não está instalado;
   os jobs vivem em Temporal Schedules). Abrir esse canal tem escopo próprio e é trabalho da Fase 1.
   O contrato existe, é chamável e está provado ponta a ponta pelo endpoint real.

#### O que NÃO foi provado nesta fase

- **O desfazer nunca foi exercido em dado histórico real**: das 253 entradas de
  `ai_action_undo_log` do banco de dev, **zero** têm `undone_at` preenchido. O e2e desta fase
  executa um `undo` real de ponta a ponta (cria pelo caminho automático, desfaz pela tela, confirma
  que a linha sumiu do banco), mas isso prova o mecanismo, não o histórico.
- **`create_meeting_action_items` não tem nenhuma entrada de desfazer neste banco.** Não é lacuna
  de código: as 27 aprovações dele são de 10–12/08 e o `ai_action_undo_log` só existe desde 14/08
  (Fase 7 do doc 14). O veredito `reverte` vem da leitura do código, e o teste de unidade prende
  essa afirmação ao arquivo real.
- **A promoção com dado humano de verdade.** Todo o ciclo foi provado com decisões semeadas no
  banco (mesma tabela, mesmas colunas, usuários reais do tenant). Por A10, dado humano real só
  aparece com uso real — e é exatamente por isso que a Fase 4 vem por último no programa.
- **A limpeza dos 3,7 GB de lixo de suíte não foi executada.** O inventário está feito e está
  acima (4671 de 4673 organizações com carimbo epoch). Não entrou por escopo: a fase já carrega
  migration, backend, tela e suíte, e a limpeza tem método próprio e obrigatório (backup, ensaio
  com `ROLLBACK` batendo com a execução real, travas de escopo no script) que não cabe no resto
  desta janela. Continua liberada pela D06 emendada para quem a executar.

#### Alertas do GitHub (D08)

- **Zero alertas de malware** no início e no fim da fase.
- **Um alerta aberto, Alta**: `deepmerge-ts` (npm), esgotamento de pilha ao mesclar objetos
  recursivos, corrigido em 8.0.0. **Já está corrigido nesta cadeia** — o `pnpm-lock.yaml` da branch
  de integração resolve `deepmerge-ts@8.0.1`, por um override `>=8.0.0` no `package.json` raiz. O
  alerta permanece aberto porque o Dependabot analisa o **branch padrão**, e `master` segue onze
  fases atrás com `7.1.5`. Nada a corrigir no código: o alerta se fecha sozinho quando a cadeia de
  integração chegar em `master`. Nenhum bump foi necessário e nenhum `ignore` foi usado.
- Nenhum alerta Médio ou Baixo aberto.

#### Execução da suíte

- **Referência** (antes de tocar em qualquer coisa): **74 passed · 4 failed** (33,2 min, 78 testes). As quatro são as estruturais já
  conhecidas do doc 19: `phase1-profiles-and-user-lifecycle.spec.ts:99` (falha estável sem dono),
  `phase4-enrichment-and-contacts.spec.ts:156` e `:336`, e `phase4-visual.spec.ts:75`.
- **Final**: **79 passed · 4 failed** (31,5 min, 83 testes). Os 5 testes a mais são os desta fase, e os
  5 passam. O número de falhas é o mesmo, mas a COMPOSIÇÃO mudou:
  `phase1-profiles-and-user-lifecycle.spec.ts:99` **passou** na final e
  `mfa-totp.spec.ts:74` **falhou** — o movimento inverso que o doc 19 já registrou nas duas
  execuções anteriores para esse mesmo par. Rodada isolada logo depois, `mfa-totp.spec.ts:74`
  **passa em 22,0s**; dentro da suíte ela levou 2,0 min antes de falhar. É instabilidade sob
  carga, e nada neste diff toca MFA, Keycloak ou identidade. As três de `phase4` são as mesmas
  nas duas execuções. **Sem regressão.**
- **Carga do host**: load 1-min de **2,33** antes da referência e **3,72** antes da final. A final rodou sob
  carga MAIOR, o que torna a comparação conservadora: uma referência tirada sob carga alta é que
  tornaria a comparação permissiva, e aqui foi o contrário.

#### Testes desta fase

- `apps/api/test/unit/autonomy-catalog.spec.ts` — prende o catálogo de elegibilidade ao código
  real: lê o `switch` do dispatcher de `ai-approval-decision.listener.ts` e os ramos de
  `ai-actions.service.ts` e exige correspondência **nos dois sentidos**. `actionType` novo no
  dispatcher sem entrada na auditoria faz a tela mostrar o produto como mais coberto do que é.
- `e2e/tests/autonomy-foundation.spec.ts` — cinco casos reais: a métrica que ignora pendentes; a
  elegibilidade lida do código; a promoção recusada por limiar, por D02 e por D05 e aceita quando
  passa (com `ai_agent_settings` conferido no banco); o contrato de ação automática de ponta a
  ponta (sem `approval_item` novo, com `ai_run` de `trigger_type` automático, com entrada de
  desfazer de `approval_id` nulo, e o desfazer executado pela tela apagando a tarefa de verdade);
  e as capturas nas quatro larguras com a asserção de transbordo sobre o `<main>`.
- Raio de impacto: **276/276** testes de unidade e integração da API, `migrations-roundtrip` e
  `migrate-lifecycle` verdes com os contadores em 66.

---

### 5.1 — Fase 1: Registro automático do que aconteceu

**Branch**: `eng/autonomia-01-registro-automatico` → PR #40 (CI 11/11 verde) → merge `858ac1e` em
`eng/fase-03-worker-identidade-dados-auditoria-qualidade`
**Migration**: **nenhuma**. A fase não precisou de tabela nem coluna nova — `auto_action_types`
(0068) já carrega o estado efetivo da promoção, e tudo o que passou a viajar do gatilho até o
executor cabe no `payload` do `approval_item` e no corpo da chamada interna. Os dois contadores
seguem em **66**; o próximo número livre continua sendo **0069**.

#### O que a fase entregou

1. **O gatilho (entregável 1), e a justificativa da escolha.** O ponto onde a proposta de um
   agente vira aprovação (`runAiAgentActivity`, ramo `outcome.status === "proposto"`) passou a
   consultar `AiAutomaticActionService.resolveExecutionMode` antes de enfileirar, e a executar
   quando o dono já promoveu aquele `actionType`. Três caminhos foram considerados:

   | Caminho | Por que foi (ou não) escolhido |
   |---|---|
   | Worker executa por conta própria | **Descartado.** É a duplicação de executor que a regra de módulo proíbe e que esta fase existe para eliminar. Uma correção de segurança aplicada na API deixaria de valer para as ações automáticas — justamente as que ninguém revisa |
   | Extrair executores para um pacote comum | **Descartado por tamanho e risco.** Dependem do DI do Nest, de `withTenant`, do recorte de perfil e de seis serviços de módulo. Seria reescrever a camada de negócio para viabilizar um gatilho |
   | **Canal HTTP worker→API** | **Escolhido.** É o único que mantém UM executor, e o produto já tem o precedente para autenticá-lo |

   O precedente é literal: os webhooks de integração (`IntegrationsWebhookController`) entram
   sem JWT, verificados por segredo compartilhado comparado em tempo constante
   (`verifySharedSecret`, a mesma função reusada, não reimplementada). O worker não tem menos
   direito que eles — ele já escreve direto no banco de qualquer organização. Sem
   `CMCRM_WORKER_API_SECRET` configurado, **toda** chamada interna é rejeitada com 401 e o
   produto se comporta exatamente como antes da fase: é o default seguro, e é o estado de toda
   instalação que não ligou autonomia automática.

   A resposta é `{mode: "aprovacao"}` ou `{mode: "automatico", result}`, e **não** um 403 — usar
   exceção como controle de fluxo produziria um log de erro por proposta não promovida, que é o
   caso comum e correto. Qualquer falha (API fora, TLS, timeout, resposta inesperada) devolve
   `null` e o worker segue criando a aprovação. **Não existe caminho em que a incerteza vire
   execução.**

2. **Um executor, não dois (entregáveis 1 e 2).** Os executores saíram de
   `ai-approval-decision.listener.ts` para `AiActionExecutorService`
   (`apps/api/src/modules/ai-action-execution/`), parametrizado por um contexto em que
   `approvalId` e `performedByUserId` aceitam `null` — que é, literalmente, o registro de que
   ninguém aprovou. O listener virou um adaptador de ~110 linhas. Com isso, `create_meeting_action_items`
   (lote) e `sync_meeting_to_crm` (composto, quatro sub-ações) ganharam caminho automático **sem
   uma linha duplicada**, que era exatamente o motivo pelo qual a Fase 0 parou nos dois
   primeiros.

   A refatoração é comportamental-preservada e isso é verificável: os 35 testes de proteção de
   `ai-approval-decision.listener.spec.ts` continuam verdes **sem um assert alterado** — só a
   fábrica mudou (o listener recebe o executor em vez dos seis serviços de efeito).

3. **A confirmação do desfazer passou a ser por EFEITO.** Com lote e composto, uma execução
   produz N efeitos reais, cada um com sua entrada. Confirmar uma e presumir as outras
   reproduziria o estado que a exigência 2 do contrato existe para impedir — só que em parte do
   pacote, que é pior de perceber. Cada efeito é conferido, e **só os que ficaram sem rede são
   revertidos**: `sync_meeting_to_crm` tolera falha parcial por design, e desfazer o pacote
   inteiro porque uma sub-ação perdeu a entrada seria destruir trabalho válido.

4. **Os dois `previousValue` (entregável 3), e o que cada um exigiu.**
   - **`update_lead_field` (achado A09).** O `actionType` de maior taxa aparente do inventário
     (67/67) cujo desfazer recusava **39 de 39** entradas reais. A correção não foi inventar um
     valor anterior: foi dar ao contrato uma forma de voltar ao vazio. `UpdateLeadDto.contactName`
     aceita `null` como limpeza explícita (via `OmitType`, sem afrouxar `CreateLeadDto`), e
     `undoLeadFieldChange` usa. Veredito: `reverte_com_lacuna` → **`reverte`**.
   - **`draft_communication_reply.contactUpdate`.** `applyApprovedContactField` faz três coisas
     diferentes conforme o estado real do CRM, e cada uma tem uma reversão diferente: contato
     **criado** (reverter é apagá-lo), `title` **substituído** (guardar o anterior, que pode ser
     `null`), e `phone` **mesclado com dedup** — onde "o telefone anterior" não descreve o estado
     de quem tinha três, e o que reverte de fato é o array inteiro. O método passou a devolver o
     que fez, e o `undo_payload` carrega a forma correspondente. Veredito: `nao_reverte` →
     **`reverte`**, e continua **fora da promoção pela D02**.

   Nenhum `actionType` do produto está hoje em `reverte_com_lacuna`.

5. **WhatsApp pelo mesmo caminho (entregável 4)** — e o enunciado estava desatualizado; ver o
   achado A14 abaixo.

6. **O que NÃO entrou (entregável 5).** `draft_communication_reply` continua permanentemente
   fora da execução automática, e agora esse é o caso mais interessante do catálogo: ele
   **reverte de fato** desde esta fase e mesmo assim é recusado. Reversível e promovível são
   eixos diferentes, e é o único caso do produto que mostra isso — está provado no e2e.

#### Achados medidos nesta fase

**A14 — o WhatsApp já tinha gatilho; o que faltava era saber em qual conversa ele estava.** O
enunciado da fase dizia "e-mail e reunião já têm; WhatsApp não". Medido: `ingestWhatsappMessage`
chama `triggerCommunicationAgentRun` desde a Fase 13 do doc 12, condicionado a credencial real
da Cloud API. O defeito real é outro, e é pior: **nem a tool de leitura nem o executor sabiam em
qual conversa estavam**. Os dois liam "a comunicação mais recente da empresa" por
`last_message_at`. Com um canal só isso coincide por acidente; com e-mail e WhatsApp ativos na
mesma empresa quebra de duas formas — o agente pode LER uma thread e o executor ESCREVER em
outra, e o executor roda no momento da APROVAÇÃO, que pode ser horas depois, quando "a mais
recente" já é outra. A correção foi fazer o `communicationId` real viajar do gatilho até o
executor, nos dois canais e nos dois caminhos, conferido contra a empresa da aprovação (mesma
disciplina de precedência de `actionArgs.opportunityId`). `contact_email` é `null` em thread de
WhatsApp, então a verificação de remetente real passou a ser por canal — igualmente estrita, só
contra o campo certo.

**A15 — a trilha dizia que alguém autorizou uma ação que ninguém autorizou.** `TasksService.create`
gravava `ai_action_undo_log.performed_by_user_id` com o ator resolvido do `viewerEmail`, sempre.
No caminho de aprovação isso está certo — é quem clicou em aprovar. No caminho automático, o
`viewerEmail` é o responsável pelo registro alvo, escolhido pelo contrato, e gravá-lo naquele
campo afirma que ele **autorizou** o efeito. Era uma mentira plausível o bastante para ninguém
notar, e num campo cujo significado é exatamente "o consentimento explícito que autorizou o
efeito". `CreateTaskAiContext` ganhou `performedByUserId`, com a distinção entre chave ausente
(comportamento anterior) e `null` (ninguém autorizou). Encontrado pelo e2e desta fase.

**A16 — 201 não é 200, e o sintoma seria silencioso.** O Nest responde **201** a POST por
default; o cliente do worker só aceitava 200. O canal funcionava — TLS, segredo, contrato,
efeito real, desfazer confirmado — e o worker **descartava a resposta e criava a aprovação assim
mesmo**, duplicando o trabalho que a fase existe para eliminar, sem erro visível. O e2e não pega
isso: `request.post().ok()` do Playwright aceita qualquer 2xx. Só apareceu ao exercitar o módulo
REAL do worker contra a API real. Corrigido dos dois lados: `@HttpCode(200)` no endpoint (é uma
decisão que responde, nem sempre um recurso criado) e o cliente aceitando qualquer 2xx.

**A17 — a tela afirmava que uma ação reversível não podia ser revertida.** Achado da prova
visual, não do código: as asserções do e2e passavam. A coluna **"Desfazer"** derivava o rótulo de
UM campo (`eligible`), e isso funcionava por coincidência — o único `actionType` inelegível era
também o único irreversível. Ao fechar a lacuna do merge de contato, a coincidência morreu:
`draft_communication_reply` passou a reverter de fato e continua inelegível pela D02, e a tela
passou a estampar "Não elegível" na coluna do desfazer. Um operador leria que aquela ação não
pode ser desfeita. Ela pode. A coluna passou a mostrar o veredito real e a D02 virou marcador
próprio — os dois eixos, cada um dizendo a sua verdade.

**A18 — matar `npx` não mata o Playwright, e reusar o log embaralha duas execuções.** A primeira
tentativa de referência foi descartada por isto: `kill` no processo `npx playwright test` derruba
o wrapper e deixa o processo real rodando. Ele continuou escrevendo no mesmo arquivo, com o
descritor em offset alto, sobre a execução seguinte — o log ficou com **dois resumos** e bytes
nulos no meio (o `grep` passou a reportar "binary file matches"). Não havia como atribuir
qualquer número com honestidade. A referência foi refeita do zero, com o campo confirmadamente
vazio e arquivo próprio. Modelo de parada segura em `fase1-run/stop-suite.sh`: PID exato, laço
até esvaziar, e trava que nunca toca em `src/main.ts`, no web de produção nem no protótipo da
5180.

**A19 — uma corrida entre `git pull` e `tsx watch` deixou a API 2h40 servindo código velho.**
Medido: a API subiu às 05:23:58 e os arquivos do módulo `ai-autonomy` ganharam mtime 05:23:59 —
um segundo depois, quando o `pull` da Fase 0 escreveu a árvore. O watcher recarregou no instante
anterior aos arquivos existirem e não disparou de novo. Resultado: `dev-stack.sh status` dizia
API 200, tudo "no ar", e os cinco testes da Fase 0 falhavam com **404** nas rotas dela — sintoma
que parece regressão de código e é estado de processo. A checagem barata que separa os dois:
`curl` numa rota que só existe no código esperado.

#### Decisões de escopo tomadas nesta fase (D06)

1. **O ator de uma ação que ninguém pediu é o dono do registro alvo**, com o administrador ativo
   mais antigo como último recurso. Os serviços do produto recebem `viewerEmail` e dele resolvem
   o recorte de perfil e o `created_by_user_id`; no caminho automático não há sessão humana, e o
   e-mail sintético do worker (`SYSTEM_TRIGGER_EMAIL`) não resolve para um `users.id` real. Duas
   razões concretas: a tarefa nasce no **Meu Dia de quem de fato trabalha aquele registro** (que
   é o ponto inteiro de tirar digitação de alguém), e o recorte de perfil aplicado passa a ser o
   daquela pessoa — a ação automática nunca consegue mais do que o responsável conseguiria à mão.
   O que isso **não** é: uma afirmação de autoria. `origin: 'ia'`, `approval_id` nulo e
   `performed_by_user_id` nulo dizem a verdade sobre quem fez e quem autorizou.
2. **`update_lead_field` entrou no caminho automático.** Ele virou elegível nesta fase e o
   executor compartilhado já sabia executá-lo; deixá-lo de fora criaria a pior incoerência
   possível para o dono — ele liga a promoção na tela e nada acontece, sem erro nenhum. Um teste
   novo prende `SUPPORTED_ACTION_TYPES` a `ELIGIBLE_ACTION_TYPES` **nos dois sentidos**.
3. **O teste da recusa por D05 perdeu o caso real, e isso foi declarado em vez de contornado.**
   Com as duas lacunas fechadas, nenhum `actionType` do produto é reprovado por D05. O e2e da
   Fase 0 usava `update_lead_field` como esse caso; manter a linha verde exigiria um mock de
   catálogo, que testaria o mock. A regra continua coberta onde pode ser: `autonomy-catalog.spec.ts`
   a exercita com um veredito sintético, e o teste de elegibilidade exige que **nenhum** veredito
   diferente de `reverte` apareça como elegível.

#### O que NÃO foi provado nesta fase

- **O gatilho a partir de uma proposta real de um agente real.** O canal foi provado nas duas
  pontas — o e2e cobre o endpoint (guard, contrato, efeito, desfazer confirmado) e um script
  exercita o **módulo real do worker** contra a API real, com o TLS e o segredo de verdade
  (`fase1-run/prova-canal-worker.mts`; foi ele que encontrou o A16). O que falta é o elo do meio:
  um agente propondo de verdade e o `runAiAgentActivity` executando em vez de enfileirar. Isso
  exige chamada paga de LLM por rodada e um `actionType` promovido no tenant, e o que
  acrescentaria — que o agente propõe — já é exercitado por `ai-agents.spec.ts` na suíte.
- **A promoção com dado humano real**, pelo mesmo motivo da Fase 0 e do achado A10: nos dois
  tenants de trabalho existe 1 item de IA no total. Continua sendo o que a Fase 4 vai medir.
- ~~A limpeza dos 3,7 GB de lixo de suíte~~ — **executada em 21/08/2026**, ao final desta fase.
  Ver a subseção própria abaixo.
- **O merge de contato por telefone em thread real de WhatsApp.** O caminho está implementado e o
  e2e prova que a nota vai para a conversa certa no canal certo; o `contactUpdate` por telefone
  foi provado por unidade e pelo caminho de e-mail, não com uma thread de WhatsApp real vinda da
  Cloud API — que exige credencial real (gasto externo, uma das duas paradas da D06).

#### A limpeza do lixo de suíte (pendência herdada, executada)

Herdada como NÃO EXECUTADA pela terceira fase seguida, e feita aqui pelo método da D06:
inventário → backup em arquivo → ensaio com `ROLLBACK` → `COMMIT` → verificação, com travas no
próprio script. Scripts, logs de ensaio e logs de execução versionados em
`production/infra/data-cleanup/2026-08-21-lixo-de-suite/`.

| | antes | depois |
|---|---|---|
| banco `cmcrm_prod` | **3890 MB** | **15 MB** |
| volume `cmcrm_prod_db_data` | ~4 GB | **318 MB** |
| organizações | **5200** | **2** |
| `audit_log` | **3.161.347** linhas / 3752 MB | **255** linhas / 32 páginas |

**A `audit_log` era 96,4% do banco** (3752 de 3890 MB) e é a única das 68 tabelas com
`organization_id` que **não tem FK** para `organizations` — as outras 67 têm `ON DELETE CASCADE`.
É o que a armadilha 14 antecipava, medido.

**Critério duplo, e nenhuma organização saiu por "parecer" de teste**: sai quem tem 10+ dígitos
seguidos no nome (o carimbo epoch que a suíte gera por rodada) **e** não é um dos dois ids
preservados. Medido: das 5200 organizações, **exatamente 2** não casavam com o carimbo — e eram
justamente CloudMountain e CMCRM Dev. A segunda condição bastaria hoje; a primeira é o que protege
um tenant real futuro que ninguém se lembrou de listar.

**A20 — o ensaio provou que a transação única não terminava, e a causa é estrutural.** A primeira
tentativa foi uma transação só, e o `ROLLBACK` mediu: passou de **17 minutos** apenas no
`DELETE FROM organizations`, e foi cancelada. `audit_log.actor_user_id` referencia `users` e **não
tem índice**, com 3,2 M linhas — apagar 6.419 usuários em cascata faz uma varredura sequencial por
usuário. Apagar as linhas antes, na mesma transação, **não resolve**: elas continuam fisicamente
na tabela até um `VACUUM`, e `VACUUM` não roda dentro de transação. Daí três fases, com
`VACUUM (FULL, ANALYZE)` entre a primeira e a segunda — a cascata caiu de 17+ minutos sem terminar
para **2m45s**.

**A21 — uma trava abortou o `COMMIT`, e estava certa em abortar.** A trava pós-`DELETE` da Fase B
exigia `audit_log = 255` e encontrou **242.029**: apagar 5.198 organizações **gera** auditoria —
os triggers `audit_log_capture`, presentes em dezenas de tabelas, registram cada remoção em
cascata (241.774 linhas). A trava estava certa; a asserção é que estava errada, porque exigir o
total de volta em 255 é exigir que o banco não registre o que acabou de fazer. Ela passou a
verificar o que de fato precisa sobreviver — a trilha **dos preservados** — e as linhas geradas
viraram a Fase C. É o argumento inteiro a favor de escrever travas: custou uma rodada e evitou um
`COMMIT` sobre um estado que ninguém tinha previsto.

**O que sobreviveu, verificado**: CloudMountain (2 usuários, 5 empresas, 8 oportunidades, 176
linhas de trilha) e CMCRM Dev (2 usuários, 3 empresas, 2 oportunidades, 79 linhas), com
`admin@cmcrm-dev.test` **ativo** — a conta com TOTP que a suíte dirige, e sem a qual
`mfa-totp.spec.ts` não teria como logar. Os números dos três ensaios bateram com os das três
execuções.

**Verificação funcional**: suíte e2e completa depois da limpeza — **86 passed · 5 failed**
(40,6 min, mesmo total de 91 testes da execução final da fase). As 5 são as 3 estruturais de
`phase4` mais o par instável que o §5.0 já registra (`mfa-totp:74` e `phase1-profiles:99`), os
dois com a mesma assinatura de timeout sob carga (load 1-min de **3,71** ao começar e **7,73**
ao terminar, contra 2,61 da referência) e `mfa-totp:74` **provado passando isolado em 23,6s
depois da limpeza**. Nenhuma
falha nova. Os **13 testes das Fases 0 e 1 passaram**, junto dos que exercitam o banco a fundo
(agentes de IA reais, aprovações com efeito real, desfazer) — se a limpeza tivesse danificado
esquema ou dado de trabalho, seriam os primeiros a cair.

**O que NÃO foi tocado, e é achado, não trabalho adiado em silêncio**: o Postgres do Temporal
(`cmcrm_prod_temporal_pg`, **9,3 GB**) e os traces do Tempo (`cmcrm_observability_tempo`,
**3,7 GB**). Depois desta limpeza, eles são **os maiores consumidores de disco do host** — bem
maiores do que o banco da aplicação chegou a ser. Retenção de Temporal e de OTel é configuração,
não `DELETE`, e tem método próprio. O `df` do host não mostrou ganho líquido justamente por isso:
os 3,5 GB liberados aqui foram compensados pelo crescimento desses dois durante as horas de suíte
da sessão.

#### Alertas do GitHub (D08)

- **Zero alertas de malware** no início e no fim da fase.
- **Um alerta aberto, Alta**: `deepmerge-ts` (#19). **Já corrigido nesta cadeia** — o
  `pnpm-lock.yaml` da branch resolve `8.0.1` por override `>=8.0.0`, confirmado antes de agir
  (o §5.0 já registrava isso e a checagem foi refeita, não presumida). Permanece aberto porque o
  Dependabot analisa `master`. Nada a corrigir; nenhum bump, nenhum `ignore`.
- Nenhum alerta Médio ou Baixo aberto.

#### Execução da suíte

- **Referência**: **80 passed · 3 failed** (34,3 min), medida contra a branch base com o estado
  do processo confirmado por `curl` (rota da Fase 0 em 401, rota da Fase 1 em 404) — não por
  suposição. As três são as estruturais de `phase4` (`:156`, `:336`, `phase4-visual:75`).
  `phase1-profiles:99` **passou**, o que confirma de novo o par instável do §5.0.
- **Final**: **88 passed · 3 failed** (35,3 min). Os 8 testes a mais são os desta fase, e os 8
  passam. As três falhas são **as mesmas três**, com identidade exata — nem o número nem a
  composição mudaram, diferente das duas execuções anteriores registradas no §5.0, em que
  `phase1-profiles:99` e `mfa-totp:74` trocaram de lugar. **Sem regressão.**
- **Carga do host**: load 1-min de **2,61** antes da referência e **3,56** antes da final. A final
  rodou sob carga MAIOR, o que torna a comparação **conservadora**.

#### Testes desta fase

- `e2e/tests/autonomy-registro-automatico.spec.ts` — oito casos reais: o canal (sem segredo,
  segredo errado, sem promoção — e nenhum dos três produz efeito); o lote (3 itens → 3 tarefas,
  3 entradas de desfazer próprias, zero aprovações criadas); o composto (3 sub-ações em 3 tabelas,
  e desfazer UMA não toca nas outras); `update_lead_field` voltando ao vazio; o merge de telefone
  restaurando o array anterior exato; o WhatsApp gravando na conversa que o originou e não na
  mais recente; a D02 recusando mesmo com desfazer que reverte; e as capturas nas quatro larguras
  com a asserção de transbordo sobre o `<main>`.
- `apps/api/test/unit/autonomy-catalog.spec.ts` — ganhou a terceira ponta (elegível ↔ executor
  automático, nos dois sentidos) e passou a exercitar a regra do `reverte_com_lacuna` com um caso
  sintético, porque o produto deixou de ter um caso real.
- Raio de impacto: **277/277** testes da API (41 arquivos), **3/3** do pacote `db`
  (`migrations-roundtrip`), contadores de migration inalterados em 66.

---

### 5.2 — Fase 2: Triagem de lead inbound

**Branch**: `eng/autonomia-02-triagem-inbound` → PR #41 (CI 11/11 verde) → merge `71849c0` em
`eng/fase-03-worker-identidade-dados-auditoria-qualidade`
**Migration**: **nenhuma**. Contadores seguem em **66**; próximo número livre **0069**.

#### O que a fase entregou

1. **O agente foi provado — e a prova foi que ele não existia (achado A22).** O enunciado
   antecipava que "provar pode significar descobrir que ele não faz o que o catálogo diz", e foi
   exatamente isso. `atendimento-inicial-whatsapp` tinha **uma** ferramenta de leitura
   (`get_lead`), um `systemPrompt` que mandava *"termine sempre chamando `no_action`"* — ou seja,
   era **estruturalmente incapaz de propor qualquer coisa** — e **nenhum gatilho que o
   disparasse**. A descrição no catálogo ("recepção, qualificação, criação de lead, coleta de
   dados, transferência, resposta baseada em conhecimento") descrevia um agente que não existia.
   `realExecutionSupport: "catalog_only"` era, na verdade, generoso.

2. **O segundo buraco de gatilho do programa (achado A23).** Medido: uma mensagem de WhatsApp
   vinda de um número **desconhecido** criava uma `communications` órfã — sem empresa (não há
   heurística de domínio para telefone, e o produto declara isso), **sem lead**, e sem disparar
   agente nenhum, porque `triggerCommunicationAgentRun` só roda quando a thread resolve uma
   empresa. A mensagem simplesmente não virava nada. Agora ela vira lead real na ingestão e
   chama o agente de triagem.

3. **`triage_inbound_lead`**, actionType composto com três sub-ações opcionais: **qualificação**
   (`status`, `contact_name`), **roteamento** (`owner_user_id`) e **resposta** (rascunho como
   nota interna). Nasce `reverte` por construção — o executor lê o estado anterior dos três
   campos antes de escrever e grava os três inteiros no `undo_payload`.

4. **A ferramenta que faltava para rotear.** Não existia regra de atribuição de lead no produto
   (nem round-robin, nem nada). `list_assignable_users` devolve os usuários **ativos** com a
   carga de leads abertos de cada um, para o modelo escolher com base em algo. O id escolhido é
   **reconferido pelo executor** contra existência real, status ativo e organização — um id
   alucinado não roteia nada e o motivo aparece em `failures`, provado no e2e.

5. **A D02 no canal em que é mais tentador violá-la.** O rascunho vai como `kind: 'note'`, que
   `CommunicationsService.sendMessage` nunca entrega ao WhatsApp. O humano abre a conversa, lê a
   resposta pronta e envia com um clique.

#### Decisões de escopo (D06)

1. **A criação do lead é ingestão, não ação de IA.** O entregável falava em "criação de lead
   automática", e a leitura mais defensável é que uma mensagem de um número que ninguém conhece
   **é** um lead novo — não há julgamento a fazer, e o produto já cria a `communications`
   automaticamente pelo mesmo raciocínio. O que exige julgamento (qualificar, rotear, redigir) é
   o que passa pelo contrato, com desfazer. Colocar a criação do registro sob o contrato de ação
   automática seria pedir aprovação humana para o fato de a mensagem ter chegado.
2. **A decisão de produto do enunciado (acuse de recebimento automático) NÃO foi tomada por
   mim.** O enunciado a listava como decisão a tomar nesta fase; ela é uma das duas paradas reais
   que a D06 preserva, porque muda o que o produto faz com o cliente. Fica registrada aqui para o
   dono decidir: **hoje a D02 vale integralmente e nada sai sozinho**. O custo dessa escolha é o
   tempo de resposta do inbound — a triagem deixa tudo pronto em segundos, e a mensagem só sai
   quando um humano clicar.

#### Achado A24 — o padrão do A09 se repetiu no mesmo dia

O desfazer da triagem voltava **dois campos de três**: `status` e `contact_name` retornavam, e o
lead continuava **roteado**. Mesma causa raiz do achado A09, num campo diferente —
`UpdateLeadDto.ownerUserId` aceitava só `string | undefined`, e `undefined` significa "não mexa".
O estado anterior de um inbound novo é **sem dono**, e não havia como expressá-lo.

Vale mais que a correção: o padrão é que **todo campo que o desfazer precisa restaurar tem de
saber voltar ao vazio**, e um DTO que só aceita `string | undefined` não sabe. Encontrado pelo
e2e da própria fase, que verificava os três campos em vez de só o mais óbvio.

#### O que NÃO foi provado nesta fase

- **O agente propondo de verdade, a partir de uma mensagem real de WhatsApp.** Exige credencial
  da Cloud API (gasto externo — uma das duas paradas da D06) e chamada paga de LLM por rodada. O
  caminho do gatilho até o executor está implementado e o executor está provado ponta a ponta; o
  elo que falta é o do modelo.
- **A carga real de roteamento.** `list_assignable_users` devolve leads abertos por usuário, mas
  nos tenants de trabalho isso é sempre 0 ou 1 — o número existe e é real, só não foi exercitado
  sob volume.

#### Alertas do GitHub (D08)

Zero malware. Um alerta Alto (`deepmerge-ts` #19), já corrigido nesta cadeia por override, aberto
apenas porque o Dependabot analisa `master`. Sem alertas Médios ou Baixos.

#### Execução da suíte

- **Gates**: typecheck limpo, lint **147 warnings / 0 erros** (igual à referência), format:check
  limpo, **277/277** testes da API e **3/3** do pacote `db`.
- **e2e da fase**: **3/3** — a triagem completa com desfazer dos três campos, o id de responsável
  inventado sendo recusado com motivo visível, e o caminho automático (sem promoção não executa;
  com promoção executa e não cria fila).
- **Suíte completa**: não foi reexecutada por fase, por decisão do dono registrada abaixo.

#### Emenda ao ritual de fechamento (§6), 21/08/2026

O dono determinou que a suíte e2e completa **deixa de ser executada duas vezes por fase**
(referência + final). O motivo é medido: cada execução leva 35 a 40 minutos, e a Fase 1 gastou
cerca de três horas só nisso, com quatro execuções — duas delas descartadas por erro de método
(achado A18). O gate por fase passa a ser: **typecheck + lint + format:check + testes de unidade
e integração + o e2e da própria fase**, que é o que prova o que a fase mudou. A suíte completa
roda **no fechamento do programa**, não a cada fase.

O que isso custa, declarado: uma regressão em área não tocada pela fase pode passar despercebida
até o fechamento. O que a cobre parcialmente: os 277 testes de unidade e integração continuam
rodando por fase, e as três falhas estruturais de `phase4` já são conhecidas e não mascaram nada.

---

### 5.3 — Fase 3: Cadastro que se preenche

**Branch**: `eng/autonomia-03-cadastro-que-se-preenche` → PR #42 (CI 11/11 verde) → merge `5ecbf3d` em
`eng/fase-03-worker-identidade-dados-auditoria-qualidade`
**Migration**: **nenhuma** — e essa foi a descoberta que definiu o tamanho da fase. Contadores
seguem em **66**.

#### A dependência (D07) estava satisfeita, e mais do que se supunha

O motor de enriquecimento em cascata da Fase 9 do doc 19 existe e está completo: vocabulário
único de campos (`enrichment-fields.ts`), proveniência **por campo**
(`company_enrichment_fields.source`, `source_detail`, `confidence`, `observed_at`), precedência
declarada entre fontes (`BRASILAPI_PRECEDENCE`) e projeção nas colunas escalares de `companies`
para a lista poder filtrar com índice.

Mais que isso: o enriquecimento **já gravava direto**, sem passar por fila de aprovação. O
"sobe de propor para fazer" do enunciado já estava feito. O que a fase encontrou foi outra
coisa, e pior.

#### Achado A25 — a regra do dono não estava implementada em lugar nenhum

`confidence` era **gravado e nunca lido**. Um campo que a própria Econodata declara como
`origem: "Presumido"` — a fonte dizendo que **estimou** em vez de observar — recebia
`confidence: 'baixa'` e entrava em `value`, era projetado na coluna de `companies` e virava, na
prática, **o valor do CRM**, exatamente como um dado vindo da Receita Federal.

A regra que o dono já tinha fixado, e que o Artifact do programa listava como entregável desta
fase — *"campo estimado nunca entra sozinho"* — não existia no código. Não era uma regra frouxa:
era uma regra ausente.

**A correção não precisou de migration**, e é o tipo de coisa que só aparece lendo o schema antes
de escrever: `company_enrichment_fields` já tem `suggested_value`/`suggested_source`/
`suggested_at`, o par que o produto usa desde a Fase 9 do doc 19 para **não sobrescrever um campo
que um humano editou à mão**. Campo estimado passa pelo mesmo caminho: fica como sugestão
visível, com origem e data ao lado, e nunca é projetado nas colunas de `companies`. Vira valor
efetivo só quando um humano aceitar.

O contador `suggested` entrou no resultado do enriquecimento, ao lado de `written` e
`skippedManual` — a fase não escondeu o que passou a não gravar.

#### Duplicata resolvida sem fila, quando o critério é objetivo

O produto já separava os dois casos em `DedupService.companyDedupCandidates`, e a distinção é
exatamente a que a fase precisava:

- **`cnpj_igual`**: os dois CNPJs, normalizados, são **idênticos**. Isso é um fato, não uma
  semelhança — duas empresas com o mesmo CNPJ são a mesma empresa;
- **`nome_similar`**: trigrama acima de 0,6. Heurística, e heurística não resolve sozinha.

Só o primeiro executa automaticamente (`merge_duplicate_company`), e o executor **reconfere o
CNPJ no banco** antes de mesclar — não confia no par que o modelo mandou, mesma disciplina do
`ownerUserId` da Fase 2. Um par com CNPJs diferentes é recusado com o motivo no texto, provado no
e2e.

**Por que isto é elegível pela D05, e a verificação importou**: a suposição inicial era que merge
de empresa não teria desfazer real, o que o deixaria fora por definição. Medido: tem.
`entity_merges` guarda `loser_snapshot` (o registro inteiro) e `reassigned_refs` (a lista exata de
FKs movidas), e `DedupService.undo` **recria o perdedor com o mesmo id** e reverte só aquelas
FKs. É um desfazer que reconstrói, não um que apaga — e o e2e prova o ciclo completo.

#### O que NÃO foi provado nesta fase

- **O enriquecimento real chamando a Econodata.** É consulta paga (gasto externo, uma das duas
  paradas da D06), e é a mesma razão pela qual `phase4-enrichment-and-contacts.spec.ts:156` falha
  de forma estrutural nesta instalação. A regra do campo estimado está implementada e coberta por
  typecheck e pelos 277 testes, mas o caminho completo com uma resposta real da fonte não foi
  exercitado.
- **Dedup de PESSOAS.** `personDedupCandidates` existe e usa e-mail idêntico como critério
  objetivo, que é tão sólido quanto o CNPJ. Ficou de fora por escopo: o entregável falava de
  duplicata de cadastro de empresa, e estender agora seria decidir sozinho que o mesmo critério
  vale para pessoa — o que é provável, mas não medido.

#### Alertas do GitHub (D08)

Zero malware. Um alerta Alto (`deepmerge-ts` #19), já corrigido nesta cadeia por override, aberto
porque o Dependabot analisa `master`. Sem Médios ou Baixos.

#### Execução

Typecheck limpo · lint **147 warnings / 0 erros** · format:check limpo · **277/277** testes da
API · **e2e da fase 2/2** (o merge automático com desfazer que reconstrói, e a recusa do par
apenas parecido).

---

### 5.4 — Fase 4: Fila de trabalho decidida, e o ciclo rodado

**Branch**: `eng/autonomia-04-fila-decidida` → PR #43 (CI 11/11 verde) → merge `90ddc17` em
`eng/fase-03-worker-identidade-dados-auditoria-qualidade`
**Migration**: **nenhuma**. Contadores seguem em **66**.

#### O que a fase entregou

1. **Os dois sinais que faltavam ao assistente comercial (achado A06), escopados ao vendedor.**
   Ele tinha três ferramentas — minhas tarefas, meus leads, minhas oportunidades — e só sabia
   **listar**. Ganhou `list_my_stalled_opportunities` (há quantos dias cada oportunidade aberta
   está sem contato) e `list_my_pipeline_gaps` (sem próxima ação, sem data de fechamento, ou com
   a data vencida).

   **A armadilha que o desenho ingênuo cairia**, e que o e2e desta fase prende: as versões desses
   sinais que já existiam (`query_stage_bottlenecks`, `query_pipeline_hygiene`) são
   `ORG_WIDE_TOOLS`, e um agente que carrega qualquer uma delas passa a exigir `reports.view`
   (achado M5 da revisão de segurança da Fase 5). O assistente comercial é o agente **do vendedor
   comum** — dar-lhe uma ferramenta org-wide o tornaria inutilizável para quem ele existe para
   servir. Os sinais novos aplicam o mesmo recorte de `list_my_opportunities`.

2. **O prompt mudou de "resuma" para "priorize com motivo".** Antes: *"resuma as tarefas em
   aberto e leads/oportunidades relevantes"*. Agora: no máximo 5 itens, do mais urgente ao menos,
   e **cada item precisa dizer três coisas** — o que é, por que está naquela posição (citando o
   número real lido) e qual é o próximo passo. Uma lista sem motivo é o que o vendedor já tem na
   tela.

3. **`GET /today/agenda` — a pauta.** Quatro fontes reais, cada uma com o motivo que carrega o
   número que o produziu: aprovação de IA pendente, tarefa vencida (há quantos dias), oportunidade
   parada (há quantos dias sem contato) e lacuna de funil. **O peso não é arbitrário**: sai do
   próprio motivo, o que faz a ordem ser explicável item a item — uma pauta que ordena por um
   número que ninguém consegue reconstruir é uma lista com aparência de prioridade.

   Uma oportunidade saudável (contato recente, próxima ação definida, data futura) **não entra**,
   e o e2e verifica isso: pauta não é lista de tudo.

#### Achado A26 — três supervisores brigando pela porta 3000, e a causa era um padrão de texto

Durante a fase, uma rota nova passou a responder **500** de forma intermitente. O log mostrou
`EADDRINUSE: address already in use 0.0.0.0:3000` e, ao contar, **três** supervisores `tsx watch`
rodando ao mesmo tempo.

A causa está em `dev-stack.sh`: o `stop()` fazia `pkill -f "tsx watch src/main.ts"`, mas o
processo aparece em `ps` como `node .../tsx/dist/cli.mjs watch src/main.ts` — **a string
procurada nunca aparece nele**. Como `start()` chama `stop()` antes de subir, cada `start`
deixava o supervisor anterior vivo e acrescentava mais um. O sintoma é traiçoeiro: a API responde
(pelo processo mais antigo, sem o código novo), o `status` diz 200, e a rota nova retorna 500 ou
404 sem motivo aparente — exatamente a mesma classe do achado A19, e a razão pela qual a
armadilha 10 do prompt existia.

Corrigido na raiz: o padrão passou a ser `watch src/main.ts`, que casa com o comando real.

#### Achado A27 — `listMyDay` não devolve uma lista

`TasksService.listMyDay` devolve `{overdue, dueToday, generatedAt}`, não um array — o nome sugere
uma coisa e o retorno é outra. A pauta quebrou com `tarefas is not iterable` na primeira execução.

A correção não foi só desembrulhar: só `overdue` entra na pauta. **Tarefa que vence hoje ainda não
está atrasada**, e colocá-la na fila por um prazo que não passou seria fabricar urgência — que é
o oposto do que uma pauta serve para fazer.

#### O ciclo de promoção com dado humano real — o que NÃO foi possível provar

Este era o quarto entregável da fase, e ele **não pôde ser executado**. O motivo é medido e já
estava previsto desde o §5.0:

- o achado **A10** mediu que, nos dois tenants de trabalho, existe **1** item de IA no total —
  todo o volume do banco vinha de execução de suíte, com organização e usuário efêmeros por
  rodada;
- a **limpeza executada ao final da Fase 1** removeu 5.198 organizações efêmeras, e com elas
  todo o histórico de `approval_items` que não fosse dos dois tenants preservados.

Ou seja: **não existe decisão humana real acumulada para o ciclo medir**, e semear decisões
tornaria o ciclo uma medição de si mesmo — exatamente o que o §4 diz que a Fase 4 vinha por
último para evitar. O mecanismo está construído, provado ponta a ponta desde a Fase 0 e
exercitado por todas as fases seguintes; o que falta é **uso humano real ao longo do tempo**, que
nenhuma fase de engenharia produz.

Isso não é uma pendência de código. É a condição que o programa inteiro criou as ferramentas para
atender, e que só o dono usando o produto satisfaz.

#### O que mais NÃO foi provado

- **A pauta na tela.** O endpoint existe, está ordenado e testado; a seção correspondente no
  Meu Dia não foi construída nesta fase. O que o vendedor vê hoje continua sendo a lista antiga —
  a pauta está disponível na API e não na interface.
- **O assistente comercial usando os sinais novos numa execução real.** Exige chamada paga de LLM
  por rodada. O catálogo, as ferramentas e o prompt estão provados; o que falta é o elo do modelo.

#### Alertas do GitHub (D08)

Zero malware. Um alerta Alto (`deepmerge-ts` #19), já corrigido nesta cadeia por override, aberto
porque o Dependabot analisa `master`. Sem Médios ou Baixos.

#### Execução

Typecheck limpo · lint **147 warnings / 0 erros** · format:check limpo · **277/277** testes da
API · **e2e da fase 2/2** (a pauta ordenando com motivo e excluindo a oportunidade saudável; os
sinais novos presentes e escopados ao viewer).

---

### 5.5 — Balanço do programa

**Encerrado em 21/08/2026**, com as cinco fases executadas e mergeadas na branch de integração.

| Fase | PR | Merge | O que entregou |
|---|---|---|---|
| 0 — Fundação de autonomia | #39 | `50e1acf` | medição com a métrica certa, auditoria de elegibilidade, mecanismo de promoção (D03) e o contrato de ação automática |
| 1 — Registro automático | #40 | `858ac1e` | o canal worker→API, executor único para os dois caminhos, os dois `previousValue` que faltavam, WhatsApp amarrado à conversa certa |
| 2 — Triagem de lead inbound | #41 | `71849c0` | `triage_inbound_lead`, `list_assignable_users`, e o agente que não existia passando a existir |
| 3 — Cadastro que se preenche | #42 | `5ecbf3d` | a regra do campo estimado (que não estava implementada) e o merge de duplicata por critério objetivo |
| 4 — Fila decidida | #43 | `90ddc17` | os dois sinais que faltavam ao assistente, escopados ao vendedor, e a pauta com motivo |

**Nenhuma das cinco fases precisou de migration.** Os contadores seguem em **66** desde a Fase 0,
e o próximo número livre continua sendo **0069** — o programa inteiro coube no schema que já
existia, o que é uma medida de quanto do produto já estava construído e quanto faltava era
**decisão**, não estrutura.

#### O que o produto ganhou

Seis `actionType` no início, **oito** no fim (`triage_inbound_lead`, `merge_duplicate_company`).
E, mais importante que a contagem: **nenhum `actionType` está em `reverte_com_lacuna`**. No início
do programa, o mais aceito do inventário (`update_lead_field`, 67/67) era justamente o que o
desfazer recusava 39 de 39 vezes.

| | antes do programa | depois |
|---|---|---|
| `actionType` elegíveis | 4 de 6 | **7 de 8** |
| com desfazer que reverte de fato | 4 | **8** (o oitavo é bloqueado pela D02, não pela reversibilidade) |
| caminho automático | nenhum gatilho real | canal worker→API, com 7 `actionType` executáveis |
| agentes que só informavam | 5 de 10 | 4 de 10 (o de triagem passou a agir) |

#### As três decisões que definiram o programa

1. **Um executor por ação, nunca dois** (Fase 1). Foi ela que decidiu abrir o canal HTTP em vez
   de reimplementar efeitos no worker. Sem ela, cada correção de segurança precisaria ser feita
   duas vezes — e a segunda seria esquecida justamente no caminho que ninguém revisa.
2. **Reversível e promovível são eixos diferentes** (Fases 1 e 3). `draft_communication_reply`
   passou a reverter de fato e continua permanentemente fora do automático pela D02. É o caso que
   prova que a régua de segurança não é a régua de qualidade técnica.
3. **O critério objetivo é o que autoriza automatizar** (Fases 2 e 3). CNPJ idêntico resolve
   sozinho; nome parecido nunca. Usuário conferido no banco roteia; id vindo do modelo não. A
   linha não é "a IA acertou muitas vezes", é "existe um fato verificável".

#### O que o programa NÃO entregou, e por quê

- **O ciclo de promoção rodado com decisão humana real.** Era o quarto entregável da Fase 4 e não
  foi possível: nos dois tenants de trabalho existe 1 item de IA (achado A10), e o resto do
  volume era lixo de suíte, removido na limpeza. Semear decisões faria o ciclo medir a si mesmo.
  **O mecanismo está pronto e provado; o que falta é uso.**
- **A pauta na tela.** `GET /today/agenda` existe, está ordenado e testado; a seção no Meu Dia não
  foi construída.
- **Qualquer caminho que fale com o cliente.** A D02 valeu integralmente nas cinco fases, e a
  única decisão de produto que poderia relaxá-la (acuse de recebimento automático, §5.2) ficou
  registrada para o dono, não tomada por mim.
- **Os elos que dependem de gasto externo**: agente propondo de verdade (LLM por rodada),
  enriquecimento chamando a Econodata, WhatsApp real pela Cloud API.

#### Suíte de fechamento

**96 passed · 2 failed** (31,7 min), com load 1-min de **0,97** ao começar. As duas são as
estruturais de enriquecimento por CNPJ (`phase4-enrichment:156` e `:336`), que dependem de
consulta paga à Econodata — a mesma razão registrada no §5.3. `phase4-visual:75`,
`phase1-profiles:99` e `mfa-totp:74` **passaram**.

Contra a referência medida no início da Fase 1 (**80 passed / 3 failed**), o programa entregou
**16 testes a mais** e **uma falha a menos**.

#### Doze achados medidos, e o que eles têm em comum

A09, A10, A11 (Fase 0) · A14 a A19 (Fase 1) · A20, A21 (limpeza) · A22 a A24 (Fase 2) · A25
(Fase 3) · A26, A27 (Fase 4).

O padrão que atravessa quase todos: **o produto afirmava algo que não fazia**. Um agente descrito
como capaz de qualificar e rotear, com um prompt que o proibia de propor. Um campo `confidence`
gravado e nunca lido. Uma trilha de auditoria dizendo que alguém autorizou o que ninguém
autorizou. Uma coluna "Desfazer" afirmando que uma ação reversível não podia ser revertida. Um
`pkill` procurando uma string que nunca aparece no processo.

Nenhum desses apareceu por leitura de código: todos apareceram ao **medir o comportamento real** —
rodar, olhar a captura, contar linhas no banco, ler o `ps`. É a razão pela qual o §3 existe.

---

## §6 — Ritual de fechamento (obrigatório em TODA fase)

1. **Execução de referência antes de tocar em qualquer coisa.** Rodar
   `cd production/e2e && CMCRM_API_URL_BASE=https://192.168.3.197:3000/api npx playwright test`
   e guardar o resultado. É contra ele que a regressão é medida no fim — nunca contra a memória.
2. **Branch própria** a partir da branch base, com o prefixo `eng/autonomia-NN-…`.
3. **Typecheck limpo** (`pnpm typecheck`), **lint 0 erros** + **`pnpm run format:check`**, e
   **suíte e2e** sem regressão contra a referência do passo 1.
4. **Prova visual real**: captura com login real (`inventario@cmcrm-dev.test`) nas quatro
   larguras — 1440, 1024, 768 e 360 — para toda tela tocada.
5. **A cadeia vai até o fim, sem pedir autorização** (D06): commit → push → PR → **merge** na
   branch de integração. O gate continua sendo a execução real; o que não existe mais é a espera
   por aval procedimental.

   **Operação destrutiva no ambiente de desenvolvimento não para** (emenda de 21/08/2026) — mas
   o **método** continua obrigatório, porque ele é o que torna a operação reversível, e não uma
   forma de pedir permissão: inventário do que sai → **backup em arquivo** antes de qualquer
   `DELETE` → **ensaio com `ROLLBACK`** cujos números precisam bater com os da execução real →
   `COMMIT` → verificação de que o dado de trabalho sobreviveu. E **travas no próprio script**,
   que abortam a transação se o escopo crescer além do previsto. Modelo versionado em
   `production/infra/data-cleanup/` (doc 19 §5.8.4).

   **Restam duas paradas, e só elas**: **gasto externo** (consulta paga, recarga, assinatura) e
   **mudança em produção**. Fora isso, decida e siga — inclusive quando duas leituras do escopo
   levariam a produtos diferentes: escolha a mais defensável, **registre a escolha e o motivo**
   no §5, e siga.
6. **Alertas do GitHub** (D08): `gh api /repos/ASFKM/CMCRM/dependabot/alerts --paginate` no
   início e no fim da fase.
   - **Malware: resolve na hora**, em commit próprio, antes de qualquer outra coisa — inclusive
     antes da execução de referência. Pacote malicioso não espera fase, e não é assunto de
     escopo.
   - **Vulnerabilidade Alta ou Crítica: resolve dentro da fase**, em commit isolado do resto do
     diff, para que a correção seja revisável sozinha e possa ser reaplicada em outra branch.
   - **Média ou Baixa: registra no §5** com pacote, severidade e o motivo de não ter entrado.
     Elas são agrupadas e resolvidas de uma vez, não uma por fase.
   - Se a correção exigir bump que **quebra** algo, isso é achado da fase e vai para o registro
     com o número do que quebrou — nunca um `ignore` silencioso.
7. **Registrar a execução no §5 deste documento**, incluindo o que **não** foi provado.
8. **Atualizar o Artifact do §7**: chip "✓ Concluída" na fase, contador do topo, e a seção
   "Prompt de abertura" passa a conter o prompt da fase **seguinte**, já reconciliado com o que
   foi aprendido e com as pendências herdadas.

Os passos 7 e 8 não são opcionais: **fase sem eles conta como aberta**.

---

## §7 — Painel de acompanhamento (Artifact)

<https://claude.ai/code/artifact/ab78f3b9-660a-4520-8b20-4f0889a579e9>

O Artifact é a superfície navegável do programa: decisões travadas, achados que viram requisito,
as cinco fases com entregáveis e critério de fechamento, ordem de execução e o prompt de abertura
da próxima fase. Este documento é a fonte normativa; o Artifact é a fonte de **estado**.
