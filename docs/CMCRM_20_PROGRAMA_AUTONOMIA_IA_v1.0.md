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
