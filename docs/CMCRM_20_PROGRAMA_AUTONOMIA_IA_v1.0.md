# CMCRM — Doc 20: Programa de Autonomia da IA v1.0

**Status**: inventário concluído em 21/08/2026 (medição do catálogo de agentes, do mecanismo de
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
