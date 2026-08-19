# CMCRM — Doc 19: Plano de Reinventário da Interface v1.0

**Status**: descoberta concluída em 19/08/2026 (sessão de inventário com o dono navegando o
sistema ao vivo), plano em execução
**Origem**: 6 feedbacks do dono durante navegação real em `https://192.168.3.197:5173`
(tenant CloudMountain) + inventário do código e do banco no ambiente real
**Painel de acompanhamento**: <https://claude.ai/code/artifact/f67016f2-e842-418b-8963-ae828c685357>
**Regra de ouro**: nenhuma fase fecha sem prova real. Nada de mock, nada de "deve funcionar".
Se não foi provado, o registro de execução (§5) diz que não foi provado.

---

## §1 — Visão e princípios

### 1.1 O que este plano é

O CMCRM chegou ao fim dos programas dos docs 10, 12, 14 e 18 com o backend maduro, a suíte
e2e cobrindo 37 fluxos reais e zero achado Alto/Crítico aberto. O que o dono viu ao usar o
sistema de ponta a ponta, porém, foi outra coisa: *"bagunçado e robótico"*.

O diagnóstico do inventário desmentiu a hipótese óbvia. **Não falta componente — falta
composição.** O pacote `design-system` já exporta `EmptyState`, `FileDropzone`, `FunnelChart`,
`PieChart`, `Sparkline`, `Skeleton`, `FilterBar`, `DataTable`, `Kanban`, `SidePanel` e
`ShineBorder`, e as telas simplesmente não os usam: o Meu Dia escreve "Nenhuma oportunidade
aberta" como texto solto havendo `EmptyState`, mostra funil e distribuição como frase havendo
`FunnelChart`/`PieChart`, e o formulário de empresa usa `input[type=file]` cru havendo
`FileDropzone`.

O que **não** existe é a camada acima dos componentes: cabeçalho de página, cartão de bloco,
faixa de KPI com anatomia única, estado vazio padrão e escala de espaçamento declarada. Cada
uma das 25 rotas monta o próprio layout com classes soltas — por isso o quarto KPI do Meu Dia
tem anatomia diferente dos outros três e a Análise de IA põe um campo de 320px num cartão de
880px.

E havia um detalhe estrutural que ninguém tinha notado: **a produção do CMCRM importava o
design system de dentro da árvore `prototype/`**. O `pnpm-workspace.yaml` de `production/`
listava `"../prototype/packages/design-system"` como pacote do workspace, e
`apps/web/src/index.css` declarava `@source "../../../../prototype/packages/design-system/src"`.

Este documento sequencia a correção em **9 fases**, cada uma executada em **uma conversa
nova**, com prompt de abertura pronto no Artifact do §7.

### 1.2 Princípios inegociáveis

1. **Prova real, não opinião de estilo.** Todo achado deste documento foi medido na tela
   (Playwright, `getComputedStyle`, captura real com login real) ou no banco (consulta SQL
   real) — nunca estimado. A mesma disciplina vale para a correção.
2. **O padrão vale para as 25 rotas, não só para as 4 apontadas.** Corrigir apenas as telas
   que o dono citou deixaria 21 rotas com o mesmo defeito, e a próxima tela nasceria torta.
   Por isso a Fase 0 vem primeiro: ela cria o padrão; as fases seguintes o aplicam.
3. **Nenhuma tela é redesenhada fora da sua fase.** A Fase 0 cria a fundação e converte duas
   telas simples como piloto. Meu Dia, E-mail, Análise de IA e Empresas são as Fases 1, 3, 5
   e 4 — tocá-las na Fase 0 misturaria a prova da fundação com a prova do redesenho.
4. **Regressão se mede contra uma execução de referência, não contra a memória.** Toda fase
   roda a suíte e2e completa **antes** de qualquer mudança e compara o resultado no fim.
5. **Nenhuma pendência atravessa fase em silêncio.** Toda fase termina atualizando o Artifact
   (chip "✓ Concluída" + contador) e **gerando o prompt da fase seguinte**, já reconciliado
   com o que foi aprendido. Fase sem esses dois passos conta como aberta.

### 1.3 Ambiente

- Host: `cmcrm-dev-01` (192.168.3.197), usuário `sakae`, chave `openai_ops_ed25519`
- Repo: `~/projects/cmcrm` — subprojeto ativo `production/`
- Branch base: `eng/fase-03-worker-identidade-dados-auditoria-qualidade` (contém `master` e
  todas as fases anteriores dos docs 10/12/14/18)
- Stack: `cd production && ./dev-stack.sh start` — API `https://192.168.3.197:3000`,
  web `https://192.168.3.197:5173`, worker Temporal, Postgres (5545), Keycloak (8443),
  ClamAV e observabilidade em Docker
- Tenant de trabalho: **CloudMountain**. Conta de inventário `inventario@cmcrm-dev.test`
  (org_admin, sem MFA). A conta `admin@cmcrm-dev.test` **não** é usada manualmente: tem TOTP
  e é a que a suíte e2e dirige
- Certificado autoassinado — aceitar em 8443, 3000 e 5173 antes de logar

---

## §2 — As 9 decisões travadas

Decisões tomadas pelo dono durante o inventário. Não são reabertas por fase nenhuma; mudar
qualquer uma exige decisão explícita dele, registrada aqui como emenda.

| # | Tema | Decisão | Por quê |
|---|------|---------|---------|
| D01 | **Login** | Tema próprio do Keycloak + redirect automático em `/login` | Uma tela só, com a marca do produto. Preserva PKCE, MFA/TOTP, bloqueio por força bruta e troca de senha obrigatória — o dono **recusou** direct grant justamente por isso |
| D02 | **Abrangência visual** | As 4 telas apontadas **+ padrão em todas as 25 rotas** | Corrigir só o apontado deixaria 21 rotas com o mesmo defeito e a próxima tela nasceria torta |
| D03 | **E-mail** | Motor de atendimento mantido, leitura ganha anatomia estilo Outlook | A fila que liga e-mail a conta e oportunidade continua; o que muda é a anatomia da mensagem |
| D04 | **Grupo econômico** | Só dado público agora; Econodata em fase própria | A conta Econodata tem 310 tokens e uma busca completa custa ~14.845. S.A. ficam sem grupo automático até haver saldo |
| D05 | **Ambiente** | Trabalhar no tenant CloudMountain, sem criar tenant novo | A limpeza dos registros de teste entra como item da Fase 8 |
| D06 | **Credencial Econodata** | Cadastrar a mesma chave no CloudMountain | A credencial já existe no ambiente, válida, porém só em tenants de teste efêmeros |
| D07 | **Design system** | Promovido de `prototype/` para a árvore de produção, com a **API pública intacta** | Sai da pasta do protótipo na Fase 0, com a suíte e2e completa como rede |
| D08 | **Cabeçalho de e-mail** | Migração **aditiva** de De/Para/Cc por mensagem | Colunas novas por mensagem, nada removido. As 12 threads atuais ficam vazias até a próxima sincronização |
| D09 | **Acesso por nome e TLS** | **Fora deste programa** | Vira pré-requisito da entrada em produção, junto com o resto da topologia (incluindo o issuer do Keycloak, que hoje aponta para o IP). Segue por IP até lá |

---

## §3 — Achados que viram requisito

Sete descobertas do inventário mudam o desenho das fases. Sem elas, o plano teria sido escrito
contra o sistema imaginado, não contra o que existe.

### A01 — O design system existe, mas mora na pasta do protótipo *(estrutural)*

`production/apps/web/src/index.css` fazia `@import "design-system/styles.css"` e declarava
`@source "../../../../prototype/packages/design-system/src"`; o `pnpm-workspace.yaml` de
`production/` listava `"../prototype/packages/design-system"` entre seus pacotes. Não existia
`production/packages/design-system` — só `contracts`, `db` e `integrations-security`.

**Vira requisito**: Fase 0, entregável 2 (D07).

### A02 — O que falta não é componente, é composição *(estrutural)*

Não existe cabeçalho de página, faixa de KPI, cartão de bloco nem estado vazio padronizados.
Cada tela monta o próprio layout com classes soltas. Medido: **116 ocorrências** da string
`rounded-ds border border-border bg-surface` em `apps/web`, com **23 combinações diferentes**
de padding para a mesma ideia de "cartão" (`p-4`, `px-4 py-4`, `px-3.5 py-3`, `px-4 py-3.5`,
`px-3 py-2.5`, `p-6`, `p-3.5`…). E **18 ocorrências** de `text-xl font-semibold text-text`
como `h1` de página, cada uma com seu próprio subtítulo montado à mão.

**Vira requisito**: Fase 0, entregáveis 3 e 5.

### A03 — Sócio pessoa jurídica vem como raiz de 8 dígitos, não CNPJ *(bloqueante)*

A Seara aponta para `46294688`, não `46294688000160`. Para consultar a holding é preciso
montar raiz + `0001` + dígito verificador calculado. Tratar o campo como CNPJ faz a consulta
falhar sempre.

**Vira requisito**: Fase 4.

### A04 — Sócio estrangeiro tem exatamente o mesmo formato *(bloqueante)*

`38036569` (JBS Luxembourg) e `06947283` (Google LLC) são indistinguíveis de uma raiz nacional
pelo tamanho. Só a qualificação — *Sócio Pessoa Jurídica Domiciliado no Exterior* — separa os
dois. Sem esse teste, o sistema tenta consultar um CNPJ que não existe.

**Vira requisito**: Fase 4.

### A05 — Cabeçalho de e-mail não existe no modelo de dados *(bloqueante)*

`communications` tem `subject` (preenchido em 6 de 12 threads) e `communication_messages` tem
`body_html` e anexos com verificação antivírus. Mas **não há remetente, destinatário nem cópia
por mensagem** — só um `contact_email` na thread inteira.

**Vira requisito**: Fase 3, com migração aditiva (D08).

### A06 — Uma falha de bloco derruba a tela inteira *(estrutural)*

O erro 500 corrigido em `today/overview` apagava aprovações, pipeline, agenda e equipe por
causa de um cálculo de saúde de conta. Os blocos do painel não são independentes.

**Vira requisito**: Fase 1 (resiliência por bloco), com rede na Fase 8.

### A07 — A rede de testes de responsividade já começou *(positivo)*

Já existem `navigation-and-responsiveness.spec.ts` e `phase1-overflow-check.spec.ts` entre as
37 specs. A Fase 7 **estende** o que existe em vez de criar do zero.

### A08 — Formatadores divergentes na mesma tela *(achado da Fase 0)*

Medido durante a execução da Fase 0, soma-se aos sete acima:

- `formatCurrencyBRL` abrevia acima de mil (`R$ 540mil`) e **não** abrevia abaixo
  (`R$ 0,00`) — as duas formas aparecem lado a lado na mesma faixa de KPI.
- Percentual tinha **7 implementações locais divergentes**: `${Math.round(v*100)}%`,
  `${(v*100).toFixed(0)}%`, `${(v*100).toLocaleString("pt-BR",{maximumFractionDigits:0})}%`,
  `${v.toLocaleString("pt-BR",{maximumFractionDigits:1})}%`, `${Math.round(v)}%`, `${v}%` e
  `${Math.max(...)}%` — umas recebendo fração (0–1), outras já recebendo pontos percentuais
  (0–100), sem nada no nome indicando qual.
- **Score sem escala**: `48`, `52`, `58` apareciam sozinhos na tela sem dizer "de quanto".
- **Timestamp sem fuso**: 14 chamadas diretas a `new Date(x).toLocaleString("pt-BR")` sem
  `timeZone`, caindo no fuso do navegador — o mesmo bug que o doc 18 §2 já tinha corrigido
  nos `format.ts` de página, reintroduzido fora deles.

**Vira requisito**: Fase 0, entregável 4.

---

## §4 — As 9 fases

Detalhe de escopo, entregáveis e critério de fechamento de cada fase vive no Artifact do §7,
que é a fonte navegável do programa. Resumo normativo:

| Fase | Título | Dependência | Escopo em uma linha |
|------|--------|-------------|---------------------|
| **0** | Fundação de interface | — | Promove o design system e cria a camada de composição (cabeçalho, cartão, KPI, estado vazio, espaçamento, formatadores) + 2 telas piloto |
| **1** | Meu Dia | Fase 0 | 4 KPIs com anatomia única, funil/pizza reais, blocos vazios com ação, resiliência por bloco, rodapé de execuções agrupado |
| **2** | Login e primeira impressão | — | Tema próprio do Keycloak, redirect automático, remoção do subtítulo "Gate F — Fase 0 (produção)" |
| **3** | E-mail com anatomia de cliente | Fase 0 | Migração aditiva De/Para/Cc, assunto sempre preenchido, leitura e lista estilo Outlook |
| **4** | Empresa por CNPJ | — | FileDropzone para o cartão CNPJ, validação local do dígito, grupo econômico por dado público (A03/A04) |
| **5** | Análise de IA | Fase 0 | Campo de pergunta proporcional, colunas equilibradas, rolagem própria por painel |
| **6** | Padrão aplicado às demais rotas | Fases 0 e 1 | Rollout em levas: listas → detalhes → painéis → administração |
| **7** | Responsividade e acessibilidade | Fase 6 | Varredura automatizada das 25 rotas em 360/768/1024/1440 + verificação a11y por rota |
| **8** | Acabamento profissional | — | Voz do produto, limpeza dos registros de teste do CloudMountain, resiliência residual |
| **9** | Grupo econômico de S.A. | **Bloqueada por saldo** | Econodata: precisa de recarga entre 90 e 120 mil tokens (saldo medido: 310) |

**Ordem de execução**: 0 → 1 → 2 → 4 → 3 → 5 → 6 → 7 → 8 → (9 quando houver saldo).
A Fase 0 vem primeiro porque bloqueia 1, 3, 5 e 6. A Fase 3 entra depois das fases sem risco
de dado porque tem migração de banco.

---

## §5 — Registro de execução

Uma subseção por fase, preenchida **pela conversa que executou a fase**, com o que foi feito,
o que foi provado e o que ficou pendente. Fase sem subseção aqui conta como aberta.

### 5.0 — Fase 0: Fundação de interface

**Branch**: `eng/fase-00-reinventario-fundacao-interface` (a partir de
`eng/fase-03-worker-identidade-dados-auditoria-qualidade`)
**Executada em**: 19/08/2026, no host `cmcrm-dev-01`

#### 5.0.1 — Pendência herdada, commitada isolada

Primeiro commit da fase, separado de propósito: `fix(api)` do **500 real em `today/overview`**
que a sessão de inventário tinha deixado no working tree. `String(value).slice(0, 10)` aplicado
a um valor que o driver pode entregar como `Date` produz `"Wed Aug 1"`, que estoura adiante num
`toISOString()`. `toDateOnly` já existia em `analytics.service.ts` exatamente por causa desse
bug (achado do e2e da Fase 5 do doc 14) e trata os dois tipos — só não estava sendo usado nos 5
pontos afetados (`analytics.service.ts:1112`, `today-overview.service.ts:392,536,537,558`).

#### 5.0.2 — Promoção do design system (D07)

`git mv prototype/packages/design-system → production/packages/design-system`, com histórico
preservado e **API pública inalterada** (os 26 exports anteriores intactos; o que entrou é
aditivo).

A **seta de dependência entre as duas árvores foi invertida**: `production/pnpm-workspace.yaml`
deixou de listar `"../prototype/packages/design-system"` e `prototype/pnpm-workspace.yaml`
passou a listar `"../production/packages/design-system"`. Quem é histórico depende de quem é
produção, nunca o contrário — `prototype/apps/web` continua resolvendo `design-system:
workspace:*` sem alteração no seu `package.json`.

**Prova de que a produção não aponta mais para o protótipo**: `grep -rE
'(from|import|@source|require\()\s*"[^"]*prototype'` sobre `production/` (fora de
`node_modules`) devolve **uma única linha**, e é a citação do caminho antigo dentro de um
comentário do próprio `styles.css`. O link de workspace, que antes era
`apps/web/node_modules/design-system → ../../../../prototype/packages/design-system`, agora é
`→ ../../../packages/design-system`.

#### 5.0.3 — O `@source` do Tailwind: onde ficou, e o achado que apareceu ao prová-lo

O `@source` saiu de `apps/web/src/index.css` (que caiu de 19 para 12 linhas, todas comentário +
um `@import`) e passou para dentro do próprio `packages/design-system/src/styles.css`, como
`@source "../src"`. O pacote deixou de depender de cada consumidor lembrar de declarar a raiz
de scan: agora ela viaja junto com o `@import "design-system/styles.css"`.

**A prova pedida pelo plano foi feita, e ela revelou um achado novo.** A tentativa original era
provar por `getComputedStyle` numa spec e2e. Ao remover o `@source` de propósito para verificar
que a spec detectava a regressão, **a spec continuou verde** — inclusive depois de limpar
`node_modules/.vite` e reiniciar a stack. Contra `vite dev`, o valor computado ainda vinha
correto.

Só o **build** revela. Medido no CSS de `dist/assets`:

| Classe (exclusiva do pacote) | Sem `@source` | Com `@source` |
|---|---|---|
| `aspect-video` (ChartContainer) | 0 | 3 |
| `.ds-shine` (`@utility` do ShineBorder) | 0 | 1 |
| `recharts-sector` (seletor `[&_.recharts-*]`) | 0 | 6 |

As três foram escolhidas por `grep -rl <classe> apps/web/src` não devolver nenhum arquivo —
se o app também as escrevesse, seriam geradas de qualquer jeito e não serviriam de sentinela.

**Consequência**: o gate desta regressão **não pode viver na e2e**, que roda contra o dev
server — justamente onde o defeito não aparece. Vive em
`apps/web/scripts/check-design-system-css.mjs` (`pnpm --filter web verify:ds-css`), que roda o
build e falha se qualquer sentinela sumir. O cabeçalho de `patterns-catalog.spec.ts` registra
explicitamente o que aquela spec **não** prova, para ninguém confiar nela para isto depois.

#### 5.0.4 — Padrões de composição criados

Em `packages/design-system/src`:

- **`foundations/layout.ts`** — a escala de espaçamento e a densidade, declaradas uma vez.
  Não inventa valores: canoniza os que já dominavam o código (`px-6 py-8` de moldura,
  `gap-3.5` entre blocos, `gap-2` dentro de bloco, `px-4 py-3.5` confortável, `px-3 py-2.5`
  compacto). Densidade padrão é `confortavel`.
- **`PageHeader`** — ordem fixa (contexto → título → linha de contexto → ações). Não aceita
  `children`: um cabeçalho que aceita conteúdo livre volta a ser os 18 cabeçalhos diferentes
  que o inventário achou.
- **`SectionCard`** — a superfície que 116 lugares repetiam à mão, com 23 paddings distintos.
  O nível semântico do título (`headingLevel`) é configurável; **a escala visual não é** — e há
  um teste que prova que `h2` e `h4` saem com exatamente as mesmas classes. Confundir as duas
  coisas é o que faz um rótulo de bloco vencer o número que ele nomeia.
- **`KpiRow` + `KpiCard`** — anatomia única e obrigatória: rótulo → valor (+ escala) →
  variação → legenda. Sem `children`. `scale` é a escala explícita do valor (`"de 100"`), que
  responde ao achado literal do dono ("48, 52, 58 sem dizer 48 de quanto"). `delta.trend`
  carrega **direção semântica, não sinal aritmético**: num indicador em que menor é melhor, uma
  queda é `positivo` — derivar a cor do sinal do número inverteria a leitura.
- **`EmptyState`** (já existia) — adotado **sempre com ação**. Os quatro estados vazios das
  telas piloto passaram a ter uma, reaproveitando o mesmo diálogo de criação do cabeçalho, só
  com outro gatilho.

**Achado durante a validação visual**: a primeira versão do `KpiCard` usava `justify-between`
entre valor e variação, herdado do `StatTile` (desenhado para um ladrilho estreito). Numa faixa
de quatro colunas de ~290px isso abria um vão de quase 200px entre o número e a variação que o
qualifica, e o olho deixava de ligar os dois. Visto na captura de 1440px de Tarefas e
corrigido: a variação passou a ficar colada ao valor.

#### 5.0.5 — Formatadores unificados (entregável 4)

Criado `apps/web/src/shared/number.ts` e estendido `datetime.ts`. Migrações reais:

- **Percentual — 7 implementações locais, e o problema não era estilo.** Metade recebia
  FRAÇÃO (0–1), metade recebia PONTOS PERCENTUAIS (0–100), sem nada no nome dizendo qual;
  `PipelinePage.tsx:51` fazia `${Math.round(v * 100)}%` e a linha 396 do **mesmo arquivo**
  fazia `${v}%`. Trocar as duas dá um resultado 100× errado que parece plausível numa revisão.
  Por isso são duas funções com a unidade no nome — `formatPercentFromRatio` e
  `formatPercentFromPoints` —, e **não** uma "esperta" que adivinhe pela ordem de grandeza:
  adivinhar erraria justamente em `1,0` (100% ou 1%?). 7 pontos migrados.
- **Timestamp sem fuso — 12 chamadas.** `new Date(x).toLocaleString("pt-BR")` sem `timeZone`,
  caindo no fuso do NAVEGADOR, espalhadas por trilha de auditoria, execuções de IA e cartões de
  integração. É o mesmo bug que a Fase 2 do doc 18 corrigiu dentro dos `format.ts` de página,
  reintroduzido fora deles. Criado `formatEventTimestamp` (ancorado em América/São Paulo,
  **mantendo os segundos** — em auditoria o segundo separa dois eventos da mesma operação) e
  migradas as 12.
- **Score com escala explícita.** `formatScore` devolve valor e escala **separados**, para o
  `KpiCard` poder tipografá-los diferente; `formatScoreInline` junta os dois para tabela e
  texto corrido.
- **Número abreviado e contagem** — `formatCompactNumber` / `formatCount`, que não existiam.
- **Tamanho de arquivo** — as mesmas três linhas estavam duplicadas literalmente em
  `DocumentsPanel.tsx:35` e `communications-shared.tsx:22`. Consolidadas em `formatFileSize`,
  preservando os guards locais (que divergem: um devolve `""`, o outro `"—"`).

`formatCurrencyBRL` **não** foi alterado. A convivência de `"R$ 540mil"` com `"R$ 0,00"` que o
dono apontou é o comportamento deliberado consolidado na Fase 2 do doc 18 (abrevia acima de
mil) e já é o formato de 6 telas; mudá-lo é uma alteração visível de produto, não de
formatação, e não cabia numa fase de fundação. Registrado aqui como **decisão consciente**, não
como esquecimento — se o dono quiser o corte em outro lugar, é uma linha em `currency.ts`.

#### 5.0.6 — Catálogo navegável

Rota `/app/patterns` (`PatternsCatalogPage`), autenticada e **deliberadamente fora do menu**:
é referência de engenharia, não tela de negócio, e colocá-la no menu ainda mudaria a contagem
de itens que `navigation-and-responsiveness.spec.ts` verifica.

Escolhida uma rota do app em vez de uma story do Storybook porque a pergunta que interessa —
*as classes do pacote continuam sendo geradas dentro do build DESTE app?* — só tem resposta
aqui; um catálogo no Storybook provaria o Storybook.

#### 5.0.7 — Telas piloto

**Tarefas** e **Pessoas**, convertidas para `PAGE_FRAME` + `PageHeader` + `EmptyState` com
ação, e cada uma com uma faixa de KPI derivada da lista **já carregada** — nenhuma requisição
nova, nenhum endpoint novo. É o que torna o piloto honesto: se a anatomia única só funcionasse
com dado desenhado sob medida, não serviria para as 25 rotas.

Em Tarefas, "Atrasadas" reusa `isTaskOverdue`, a mesma regra que já pinta o prazo de vermelho
na tabela — a faixa não pode discordar da linha que ela resume. Em Pessoas, a faixa mede
completude de **papel de decisão** e **postura**, os dois campos que a Fase 4 do doc 14
introduziu e que existiam como coluna sem ninguém nunca ter medido o preenchimento.

A tabela **não** foi envolvida em `SectionCard`: o `DataTable` já traz a própria superfície
(`rounded-ds border border-border bg-surface`), e aninhar produziria borda dupla — exatamente o
acidente visual que esta fase existe para eliminar.

#### 5.0.8 — O design system entra nos gates de produção

Consequência direta da promoção, e o item que mais surpreendeu:

- **`typecheck`**: o pacote nunca tinha um script `typecheck`. Ganhou um, e o `pnpm typecheck`
  da raiz passou de 8 para **9 pacotes**. Precisou de `jsx`, `module`, `moduleResolution` e
  `verbatimModuleSyntax` no `tsconfig.json` do pacote — o `tsconfig.base.json` de produção não
  os define (o do protótipo definia).
- **`lint`**: `eslint apps/api apps/web packages` passou a varrer o pacote pela primeira vez.
  Apareceram **45.815 problemas** — 45.788 deles vindos de `storybook-static/`, bundle
  minificado que o `build-storybook` deixa no diretório (não versionado, mas presente em
  qualquer máquina que já rodou o build). Ignorado, mesmo tratamento de `**/dist/**`.
  Restaram **27 erros reais**, dos quais 17 foram corrigidos: 12 asserções genéricas
  (`expect(x.length).toBe(n)` → `toHaveLength`), 2 interfaces vazias, 2 tabelas de exemplo sem
  célula de cabeçalho (a da story do Dialog ganhou `<th scope="row">` — a primeira coluna
  **sempre foi** um cabeçalho de linha, só estava marcada como `<td>`, e a correção não muda
  um pixel) e 1 atribuição aninhada.
- **Dívida declarada, com prazo**: os 10 restantes (`no-nested-functions` ×8,
  `pseudo-random` ×2) exigiriam refatorar `EventManager` (902 linhas), `FileDropzone` e as
  stories do `Kanban` — componentes que esta fase não toca e que nenhuma prova desta fase
  cobre. Refatorá-los aqui trocaria um gate vermelho por risco de regressão silenciosa.
  Exceção **declarada no `eslint.config.js`, com o motivo de cada regra e o prazo (Fase 6)**.
  Os 2 `pseudo-random` foram verificados um a um: `Math.random()` gerando id de elemento de
  UI, nenhum alimenta token, senha, identificador persistido ou decisão de autorização.

#### 5.0.9 — Validação real

| Gate | Resultado |
|---|---|
| `pnpm typecheck` (9 pacotes) | limpo |
| `pnpm lint` | **0 erros** (136 warnings, todos preexistentes) |
| `pnpm --filter design-system test` | **97/97** |
| `pnpm --filter web test` | **80/80** (14 novos de `number.test.ts`) |
| `pnpm --filter web verify:ds-css` | verde (3 sentinelas presentes no CSS de produção) |
| Suíte e2e — **referência, antes de qualquer mudança** | **66 passed · 3 failed · 1 skipped** (21,2 min) |
| Suíte e2e — **depois** | **67 passed · 3 failed · 1 skipped** (20,7 min) |

**Comparação das falhas — nenhuma é regressão desta fase.**

| Spec | Referência | Depois | O que é |
|---|---|---|---|
| `approvals-real-effect.spec.ts:143` | ✘ | ✓ | **instável.** Falhou na referência, passou depois. Nada nesta fase toca aprovações |
| `phase4-enrichment-and-contacts.spec.ts:158` | ✘ | ✘ | pré-existente |
| `phase4-enrichment-and-contacts.spec.ts:338` | ✘ | ✘ | pré-existente |
| `phase4-visual.spec.ts:77` | ✓ | ✘ | **nova, e não é código** — ver abaixo |

As três falhas do "depois" têm **a mesma causa raiz**, e ela é a decisão **D04**: a conta
Econodata está sem saldo. A :158 diz isso com todas as letras — *"Econodata: saldo de tokens
insuficiente na conta Econodata para esta consulta — nada foi debitado e nenhum dado foi
entregue"*.

`phase4-visual.spec.ts:77` merece o detalhe porque **passou na referência e falhou depois**,
que é exatamente o padrão de uma regressão:

- A spec roda o enriquecimento real na linha 96 e, na 124, espera o texto "Organograma" na aba
  Hierarquia da Empresa 360.
- `CompanyHierarchyTab.tsx:239` só renderiza esse bloco quando `nodes.length > 0`; sem
  contatos, mostra o `EmptyState` "Nenhum contato para organizar".
- O `error-context.md` da falha registra literalmente esse `EmptyState` na tela. A aba
  funcionou; **não havia decisores para organizar**, porque o enriquecimento que deveria
  trazê-los falhou por saldo.
- `CompanyHierarchyTab.tsx` **não está no diff desta fase** (confirmado por `git status`).

O saldo medido no inventário era de **310 tokens**, e uma página de decisores custa **350**.
Entre a execução de referência e a final rodaram três suítes completas, cada uma tentando
consultar — o que ainda coube na primeira deixou de caber na última. É esgotamento progressivo
de uma conta paga, não código, e é precisamente o motivo de a **Fase 9 estar marcada como
bloqueada por saldo**.

A execução de referência foi feita **antes** do primeiro commit — é por isso que ela existe.

**Capturas antes/depois** de Tarefas e Pessoas em 1440, 1024, 768 e 360, com login real de
`inventario@cmcrm-dev.test` no tenant CloudMountain: `~/e2e-runs/pilot-antes/` e
`~/e2e-runs/pilot-depois/`. **Zero rolagem horizontal** nas 8 medições, antes e depois. O
catálogo também é medido nas 4 larguras dentro de `patterns-catalog.spec.ts`.

#### 5.0.11 — A CI reprovou o que a validação local aprovou (segunda rodada)

O PR #29 subiu com **dois gates vermelhos**, os dois reais e nenhum visível na validação
local da primeira rodada:

**1. `prettier --check` — 49 arquivos.** `pnpm lint` roda só o ESLint; o gate da CI roda
`pnpm run lint` **e** `pnpm run format:check`. As duas configurações de Prettier (produção e
protótipo) são idênticas (`printWidth: 100`), então o motivo não é divergência de regra: o
pacote **nunca tinha passado pelo Prettier**, e só agora entrou no escopo
(`prettier --check apps/api apps/web packages`). Corrigido rodando `pnpm format`, e o
`storybook-static/` entrou no `.prettierignore` — mesmo tratamento já dado ao ESLint no
§5.0.8, pelo mesmo motivo.

O `@source "../src"` do `styles.css` **sobreviveu** à reformatação, e o `verify:ds-css`
continua verde — verificado explicitamente, porque um gate cuja diretiva foi reformatada por
outra ferramenta é exatamente o tipo de coisa que se presume e não se confere.

**2. `pnpm audit` — GHSA-ggr8-5vv4-36mx (high), `deepmerge-ts <8.0.0`.** Advisory publicado
depois do último CI verde da branch base. **Não tem relação com esta fase**: chega por
`infra/temporal > mailparser > html-to-text > deepmerge-ts` (7.1.5 resolvido), e nenhum código
do produto importa a biblioteca diretamente.

A correção é um `override` para `>=8.0.0`, mesmo padrão das outras 6 do
`pnpm-workspace.yaml` — mas é **bump de major**, e major transitivo não entra às cegas. O
caminho real foi exercitado: `infra/temporal/test/imap-sync-real.spec.ts` faz APPEND de uma
mensagem real num **Greenmail** efêmero e prova que ela vira `communications` /
`communication_messages` reais, passando pelo `mailparser` → `html-to-text` → `deepmerge-ts`.
**43/43 verdes** depois da troca (o teste falhava antes só por o Greenmail não estar de pé
localmente — a CI o sobe como serviço).

**Revalidação completa da segunda rodada** — 496 testes, todos os pacotes:

| Pacote | Testes |
|---|---|
| `apps/api` | 247 |
| `packages/design-system` | 97 |
| `apps/web` | 80 |
| `infra/temporal` | 43 (inclui o IMAP real) |
| `packages/integrations-security` | 22 |
| `infra/keycloak` | 4 |
| `packages/db` | 3 (round-trip de migrations) |

Mais `format:check` limpo, `lint` com 0 erros, `typecheck` nos 9 pacotes,
`pnpm audit --audit-level high` sem nenhuma vulnerabilidade e `verify:ds-css` verde.

**Lição registrada**: `pnpm lint` não é o gate de lint. O gate é `pnpm lint` **+**
`pnpm format:check`, e um pacote que muda de árvore entra nos dois de uma vez.

Dois gates de teste exigem infraestrutura que a stack de desenvolvimento **não** sobe: o
Postgres de teste na porta **5546** (`pnpm --filter db test:setup`) e o **Greenmail** na
**13143** (`docker run greenmail/standalone:2.1.3`). Sem eles, `packages/db` e
`infra/temporal` falham com `ECONNREFUSED` e parecem regressão sem ser.

#### 5.0.10 — Observações que atravessam para as fases seguintes

1. **O rodapé de execuções ocupa boa parte da tela em 360px** — visível na captura de Pessoas.
   Já é entregável da **Fase 1** ("rodapé de execuções agrupado por tipo, com expiração").
2. **`formatCurrencyBRL` continua abreviando acima de mil** (§5.0.5) — decisão consciente. Se o
   dono quiser outro corte, é uma linha.
3. **A dívida de lint do design system tem prazo: Fase 6** (§5.0.8).
4. **O dev server esconde falha de geração de CSS** (§5.0.3). Vale para qualquer fase que mexa
   em classe de componente do pacote: `verify:ds-css` é o gate, a e2e não é.

### 5.1 — Fase 1: Meu Dia

**Branch**: `eng/fase-01-reinventario-meu-dia` (a partir de `f09e79b`, o merge do PR #29 —
ver 5.1.0) · **PR #30**, CI 11/11 verde, **mergeado em
`eng/fase-03-worker-identidade-dados-auditoria-qualidade`** (`5d638ef`, 19/08/2026) com
autorização explícita do dono — a base de integração da cadeia, **não** `master`
**Executada em**: 19/08/2026, no host `cmcrm-dev-01`

#### 5.1.0 — Onde a Fase 0 realmente ficou

O prompt da fase mandava partir de `eng/fase-00-reinventario-fundacao-interface` ou, se ela já
tivesse sido mergeada, de `master`. **Nenhuma das duas.** O PR #29 foi mergeado dentro de
`eng/fase-03-worker-identidade-dados-auditoria-qualidade` (commit `f09e79b`), não em `master` —
`origin/master` ainda está em `8915a8f`, três fases atrás. Partir de `master` teria descartado
a fundação inteira. A base correta é o próprio `f09e79b`, verificado por
`git branch -r --contains 8e95077` antes de criar a branch.

#### 5.1.1 — A execução de referência precisou ser feita duas vezes

A primeira execução de referência foi **invalidada por contaminação**, e o motivo merece ficar
registrado porque atinge qualquer fase futura: **a API roda em `tsx watch`**. Um patch aplicado
no `apps/api` recarrega o servidor **no meio da suíte** — a referência acusou 4 falhas
(`approvals-real-effect:222`, `mfa-totp:76`, `navigation-and-responsiveness:117` e `:163`) que
não eram nem regressão nem falha pré-existente: eram a API reiniciando durante o teste.

Abortada, `git stash`, stack reiniciada, referência refeita com a árvore limpa — e as duas
specs de navegação passaram, confirmando o diagnóstico.

Aproveitando a parada, foram encerrados **3 supervisores `tsx watch` acumulados** na VM
(PIDs de execuções antigas que o `dev-stack.sh stop` não mata: o `pkill` dele não casa com o
processo real). Ficou uma instância só.

**Regra que sai daqui**: a execução de referência exige árvore limpa **e** ninguém tocando no
repositório enquanto ela roda. Não é uma formalidade do ritual — é a condição para ela medir
alguma coisa.

#### 5.1.2 — O entregável 2 do prompt estava desatualizado

O prompt dizia que "Funil" e "Oportunidades por origem" *"deixam de ser texto solto e passam a
usar o `PipelineFunnelChart` e o `DistributionPieChart`, que já existem e nunca foram usados
aqui"*. **Os dois já estavam sendo usados** — `TodayPage.tsx` os importava e renderizava desde
a Fase 9 do doc 12.

O que o dono viu como texto solto é real, mas é outra coisa: são os **fallbacks vazios** desses
gráficos. Com os dados do tenant CloudMountain não há oportunidade aberta na carteira nem
origem preenchida, então o que aparece na tela é sempre o `else` — duas frases soltas
("Nenhuma oportunidade aberta na sua carteira — sem funil para mostrar.").

Corrigido pelo entregável 3, não pelo 2: os dois fallbacks viraram `EmptyState` com ação real
("Criar oportunidade", "Preencher origem"). Os gráficos ficaram como estavam, porque estavam
certos.

#### 5.1.3 — Anatomia única na faixa de KPI (entregável 1)

Os quatro indicadores do painel comercial eram **três `StatTile` + um `MeterTile`**, e o
`MeterTile` renderiza rótulo e valor na MESMA linha: na captura de 1440 antes, "Cobertura de
stakeholders" aparece com `1/7` à direita do próprio rótulo, enquanto os outros três têm rótulo
em cima e número embaixo. Era literalmente a inversão que o dono apontou.

Os quatro passaram a `KpiCard` dentro de uma `KpiRow`. Duas decisões dentro disso:

- **`MeterTile` não sumiu do Meu Dia — mudou de lugar.** Ele continua em "Minhas metas", onde a
  barra de progresso **é** a informação (quanto do alvo já foi cumprido). Na faixa de KPI ela
  não era informação, era uma quarta anatomia.
- **Cobertura virou valor + escala**: `1` com `de 7` na tipografia de escala, a mesma resposta
  que `formatScore` dá ao "48 de quanto". O score de saúde de conta, que aparecia como `48`,
  `48`, `52`, `58` soltos, virou `48 de 100` via `formatScoreInline`.

Percentual migrado para `formatPercentFromPoints` (o valor vem em pontos, 0–100) e atingimento
de meta para `formatPercentFromRatio` (vem em fração). `0.0 h` virou `0,0 h` — havia um
`toFixed(1)` cru, que devolve ponto decimal em português.

`trend` ganhou o valor **`neutro`** (API e cliente). Antes só existiam `positivo`/`negativo`, e
um painel sem histórico era obrigado a afirmar uma direção que ninguém apurou.

#### 5.1.4 — Todo estado vazio com ação (entregável 3), e a exceção deliberada

Onze estados vazios viraram `EmptyState` com ação. "Criar meta" é o caso que o prompt cita, e é
o que exigiu mais trabalho: o diálogo real de criação vive em `ReportsPage` e depende de
`users`, `teams` e do forecast — dados que o Meu Dia não carrega e não pode carregar sem
quebrar o contrato de **uma requisição só**.

Em vez de copiar o formulário (duas implementações da mesma regra, exatamente a divergência que
este programa existe para eliminar), o diálogo foi **extraído** para
`shared/CreateSalesTargetDialog.tsx`, com um modo `personalOnly` que some com a escolha de alvo
e com a cascata — que não se aplicam quando o backend força o alvo para o próprio usuário. As
duas telas usam a mesma implementação; `ReportsPage` só ganhou linhas de `import`, nenhuma de
lógica.

**Prova de que a extração preservou comportamento**: diff do corpo do diálogo contra
`git show HEAD:…/ReportsPage.tsx` — as únicas diferenças são as quatro modificações declaradas
(assinatura, `personal: personalOnly`, gatilho/título, checkbox condicional). Submit, validação
Zod, cascata e catálogo de métricas são idênticos linha a linha.

**A exceção, que é decisão e não esquecimento**: os quatro contadores da central de pendências
("Tarefas vencidas", "Fechamentos atrasados"…) e "Onde intervir" continuam com uma frase curta.
Zero tarefa vencida é o **resultado desejado**, não uma lacuna de cadastro: oferecer "criar
tarefa vencida" seria absurdo, e quatro `EmptyState` de moldura cheia lado a lado transformariam
a melhor notícia da tela no elemento mais pesado dela. A regra ficou escrita no código, em
`PendingList`: **vazio que o usuário pode preencher ganha ação; vazio que significa "está tudo
em dia" fica curto e discreto.**

Regra visual que caiu por consequência: ação que **cria algo ali mesmo** é primária ("Criar
meta", "Gerar briefing"); ação que **leva para outra tela** é secundária ("Criar oportunidade",
"Abrir calendário").

#### 5.1.5 — Resiliência por bloco (entregável 5), e a prova forçada

`GET /today/overview` continua sendo **uma requisição** (decisão da Fase 6 do doc 14). O que
mudou é que a falha deixou de ser da RESPOSTA e passou a ser do BLOCO.

Cada uma das 15 fontes do agregador roda dentro de um `guard(blocos, nome, fn, vazio)` que
captura a rejeição, **registra no log do servidor com a causa inteira** e devolve um vazio
tipado; o bloco que dependia dela recebe uma linha em `blockErrors`. Uma fonte pode alimentar
dois blocos — `listMyDay` é ao mesmo tempo as tarefas vencidas da central e a lista da agenda —,
por isso `blocos` é lista.

Três decisões dentro disso:

1. **A tela nunca vê a mensagem interna.** `blockErrors` diz *o que* faltou ("as aprovações"),
   nunca *por quê* — stack, SQL e mensagem de exceção ficam no log, com `trace_id`. Há teste
   que injeta um erro contendo `permission denied` e um `select` e prova que nada disso chega
   ao DTO.
2. **`analytics.forecast` continua com `.catch` silencioso.** Ele recusa quem não tem
   `reports.view`, e isso **não é falha**: é o recorte de permissão funcionando. Marcá-lo como
   erro faria todo vendedor ver um aviso vermelho que não é erro nenhum.
3. **`preferencias` entrou como chave** mesmo não sendo um bloco visível. Quando a preferência
   de layout falha, a tela cai no padrão e **diz isso no topo**, em vez de fingir que o usuário
   nunca desligou nada.

**A prova foi forçada, não presumida.** Injetado um `throw` real em `readAccountsAtRisk` — o
mesmo ponto do 500 que a Fase 0 corrigiu, o que apagava aprovações, pipeline, agenda e equipe de
uma vez. Com a falha ativa, medido nas quatro larguras: **os 7 blocos continuaram renderizando**,
o bloco "Foco e contas em risco" mostrou o próprio aviso, a coluna de oportunidades do mesmo
bloco continuou com dado real, e o log do servidor registrou a causa completa com `trace_id`.
Captura em `~/e2e-runs/today-falha-injetada/`.

**A prova achou um defeito que a implementação tinha.** Na primeira captura, o bloco mostrava o
banner de erro E, ao lado, o `EmptyState` "Nenhum snapshot de saúde registrado" — duas mensagens
contraditórias no mesmo espaço. Um estado vazio **afirma ausência**, e quando a leitura falhou
ninguém sabe o que existe do outro lado. Corrigido com `canAssertEmpty()`: bloco com erro não
afirma vazio, o banner fala sozinho. É o tipo de coisa que só aparece quando se força a falha de
verdade.

Rede automatizada: 5 testes em `apps/api/test/unit/today-overview-resilience.spec.ts` (fonte
que alimenta um bloco, fonte que alimenta dois, ausência de falha, não-vazamento) e 2 em
`TodayPage.test.tsx`.

#### 5.1.6 — Rodapé de execuções (entregável 6): duas causas, uma em cada camada

O rodapé repetia quatro barras idênticas de "Sincronização de e-mail (IMAP)", paradas em zero. A
causa foi medida no banco, não deduzida:

**Camada 1 — `JobsService` não expirava execução abandonada.** `job_runs` só sai de
`em_execucao` quando a atividade do worker escreve o desfecho; se o worker morre no meio, a linha
fica `em_execucao` **para sempre**. Havia **3 linhas `imap_poll` presas desde 13, 14 e 16/08**
(`completed_steps = 0`) — mais o poll real em curso, as quatro barras da captura.

A janela de abandono saiu da medição: em 3.700 execuções registradas, a mais longa de toda a base
é um `imap_poll` de **370 s** (média 6 s), e o pior caso de qualquer outro tipo é 27 s. **30
minutos** dão ~5× de folga sobre o pior caso real e ainda expiram órfãos de dias. É filtro de
leitura — nenhuma linha é apagada, a auditoria continua inteira.

**Camada 2 — o rodapé desenhava uma barra por LINHA, não por tipo.** Agora agrupa por `kind`,
com o percentual apurado sobre as **etapas somadas** — não pela média dos percentuais, que
trataria um poll de 1 etapa e uma varredura de 2.800 como se pesassem igual. Grupo sem etapa
contável fica sem percentual (a regra da Fase 21 do doc 12 continua valendo depois de agrupar), e
um grupo com falha mostra o pior desfecho. A barra some abaixo de `sm`: em 360px, rótulo + barra
+ contagem quebravam em duas linhas por tipo.

**Medido, com 4 execuções reais inseridas para a prova e removidas depois:**

| Largura | Antes (3 órfãos parados) | Depois (3 execuções reais + SLA) |
|---|---|---|
| 1440 | 30px | 30px |
| 1024 | 50px | **30px** |
| 768 | 71px | **50px** |
| 360 | **120px** | **67px** |

Em 360px o rodapé encolheu 44% **mostrando mais trabalho real** do que antes. Sem job ativo, ele
não renderiza nada (0px) — e as 3 linhas órfãs continuam no banco, agora corretamente invisíveis.

#### 5.1.7 — Achado: `fullPage: true` não captura esta tela inteira

A primeira captura de 1440 saiu com 900px de altura. O App Shell rola **dentro do
`<main class="overflow-y-auto">`**, não no documento: o documento tem exatamente a altura da
janela, então `fullPage: true` devolve só a primeira dobra. **As capturas da Fase 0 têm essa
limitação** — o que foi revisado ali foi a primeira dobra de cada tela.

O script desta fase (`~/e2e-runs/capture-today.mjs`) mede na altura real do breakpoint e só
depois **cresce a janela** até a altura do conteúdo para capturar. A medição de estouro roda
antes do redimensionamento, de propósito: com a janela esticada a barra de rolagem some e um
transbordo marginal poderia passar despercebido.

O script também mede **estouro por bloco** (cada `<section>` contra a largura do `<main>`), não
só rolagem do documento — a Fase 0 provou que os dois podem divergir.

#### 5.1.8 — Correções que vieram da crítica das capturas, não do código

Três defeitos só apareceram olhando o resultado renderizado:

1. **Sparklines em duas alturas.** O primeiro `KpiCard` era o único sem legenda, e a legenda
   empurra a minissérie para baixo — as quatro ficavam desalinhadas. Agora ele sempre tem uma:
   a base de comparação quando há variação, o denominador quando não há.
2. **"Gerar briefing" duplicado.** O botão aparecia no cabeçalho do bloco E dentro do estado
   vazio. O estado vazio existe para carregar a ação; o cabeçalho só a oferece quando já há
   briefing na tela.
3. **Colunas de Foco começando em alturas diferentes.** O aviso "a série ainda não tem dois
   dias" vivia dentro da coluna da direita e empurrava o primeiro cartão dela para baixo. Ele
   fala do BLOCO, então subiu para o bloco — e as duas colunas passaram a começar juntas.

Para o resto do entregável 4: cada item das duas colunas tem `min-h` igual, título em uma linha
(`truncate`) e motivo em no máximo duas (`line-clamp-2`), então o item N da esquerda alinha com o
N da direita. Os badges de valor ganharam `min-w-[92px]` + `tabular-nums` — necessário porque
`formatCurrencyBRL` abrevia acima de mil e não abrevia abaixo (§5.0.5), e `"R$ 0,00"` ao lado de
`"R$ 540mil"` fazia a borda direita dançar entre linhas.

**Custo consciente**: a página ficou mais alta em 360px (3.995 → 5.155px). Estados vazios com
ação ocupam mais espaço que frases soltas. É o que o entregável 3 pede.

#### 5.1.9 — Uma correção entrou DEPOIS da suíte final, e está declarada

Revisando o próprio diff depois da execução final, apareceu um defeito de permissão: o estado
vazio de "Equipe" oferecia **"Gerenciar equipe" apontando para `/app/admin/teams`**. O bloco de
equipe é liberado por `reports.view` + gerenciar equipe (`canSeeTeamData` no agregador), o que
**não implica perfil de administrador** — um gestor comercial sem `org_admin` clicaria e tomaria
403. Trocado por "Ver pessoas" (`/app/people`), onde quem vê o botão pode entrar.

Como a mudança entrou depois da suíte completa, foi validada por: `typecheck` limpo, `lint` 0
erros, `format:check` limpo, 88/88 no web e a re-execução das **3 specs que exercitam o Meu
Dia** (`phase6-intelligence-my-day-analysis`, `tasks-and-my-day`,
`navigation-and-responsiveness`). O caminho alterado é o estado vazio de um bloco que só
aparece com equipe sem membros ativos — condição que não ocorre no CloudMountain, e por isso
nenhuma spec o cobre. **Declarado aqui em vez de silenciado**: a suíte completa da fase não viu
esta linha.

#### 5.1.10 — Validação real

| Gate | Resultado |
|---|---|
| `pnpm typecheck` (9 pacotes) | limpo |
| `pnpm lint` | **0 erros** (140 warnings, todos preexistentes ou da dívida declarada da Fase 6) |
| `pnpm run format:check` | limpo |
| `pnpm --filter api test` | **252/252** (eram 247 — os 5 de resiliência) |
| `pnpm --filter web test` | **88/88** (eram 80 — 6 do agrupamento do rodapé, 2 de bloco isolado) |
| `pnpm --filter web verify:ds-css` | verde (3 sentinelas no CSS de produção) |
| **CI do PR #30** | **11/11 verdes na primeira tentativa** (`build`, `lint`, `typecheck`, `test`, `test-db`, `test-temporal`, `test-web`, `sast`, `sca`, `secrets`, `iac-scan`) |
| Suíte e2e — **referência, árvore limpa** | **66 passed · 4 failed · 1 skipped** (21,0 min) |
| Suíte e2e — **depois** | **67 passed · 3 failed · 1 skipped** (21,2 min) |

**Comparação das falhas — nenhuma é regressão desta fase, e uma delas melhorou.**

| Spec | Referência | Depois | O que é |
|---|---|---|---|
| `mfa-totp.spec.ts:76` | ✘ | ✓ | **instável.** Falhou na referência com a árvore limpa e passou depois, sem nenhuma alteração em identidade nesta fase. Mesmo padrão de `approvals-real-effect:143` na Fase 0 |
| `phase4-enrichment-and-contacts.spec.ts:158` | ✘ | ✘ | pré-existente (D04, saldo Econodata) |
| `phase4-enrichment-and-contacts.spec.ts:338` | ✘ | ✘ | pré-existente (mesma causa) |
| `phase4-visual.spec.ts:77` | ✘ | ✘ | pré-existente, mesma causa raiz — sem decisores enriquecidos, a aba Hierarquia mostra estado vazio em vez do "Organograma" que a spec espera (já diagnosticado no §5.0.9) |

As três que sobraram são **exatamente** as três com que a Fase 0 terminou.

**Capturas** em 1440, 1024, 768 e 360, com login real de `inventario@cmcrm-dev.test` no tenant
CloudMountain: `~/e2e-runs/today-antes/`, `~/e2e-runs/today-depois/`,
`~/e2e-runs/today-falha-injetada/` (prova de resiliência) e `~/e2e-runs/today-rodape/` (prova do
agrupamento). **Zero rolagem horizontal e zero bloco excedendo o container** nas 4 larguras,
antes e depois, com e sem falha injetada.

#### 5.1.11 — O que NÃO foi provado

- **O rodapé agrupado com uma execução que FALHA** (`status = "falhou"`) só foi provado em teste
  unitário; não houve falha real de job durante a fase para capturar na tela.
- **`personalOnly` do diálogo de meta** foi provado por typecheck, lint e pela suíte e2e que
  cobre `/app/reports`; a criação de meta pessoal **pelo Meu Dia** não tem spec e2e própria.
- **A expiração de 30 minutos** foi validada contra o histórico real de 3.700 execuções, mas
  nenhuma execução real ultrapassou a janela durante a fase — o caminho "job legítimo longo some
  do rodapé e continua rodando" é raciocínio sobre o filtro, não observação.

#### 5.1.12 — Observações que atravessam para as fases seguintes

1. **A API roda em `tsx watch`** (§5.1.1): tocar no repositório durante a referência ou a
   execução final invalida a medição. Vale para toda fase.
2. **`fullPage: true` não serve para este App Shell** (§5.1.7): quem for capturar tela precisa
   crescer a janela, ou vai revisar só a primeira dobra.
3. **`mfa-totp.spec.ts:76` é INSTÁVEL.** Falhou na execução de referência (árvore limpa, antes
   de qualquer alteração) e passou na final, sem que nada de identidade tenha sido tocado — o
   mesmo padrão de `approvals-real-effect:143` na Fase 0. Isso importa para a **Fase 2**, cujo
   critério de fechamento é literalmente "`login.spec.ts` e `mfa-totp.spec.ts` verdes": uma
   spec intermitente não serve de prova de que o MFA continua de pé, e estabilizá-la é a
   primeira coisa daquela fase.
4. **`master` está três fases atrás** (§5.1.0): a cadeia real de merges vive em
   `eng/fase-03-worker-identidade-dados-auditoria-qualidade`, que agora contém as Fases 0 e 1.
   É dela que a Fase 2 parte. Confira `git log` antes de criar branch.
5. **Validação da base depois do merge**: typecheck limpo, lint 0 erros, `format:check` limpo,
   252 (api) + 88 (web) testes verdes na branch de integração já com a Fase 1 dentro, e a tela
   conferida no browser com login real (7 blocos, zero rolagem horizontal nas 4 larguras).
   A **CI da própria branch de integração** fechou verde no commit `b4ea08e`
   (run 32311189068): 11 jobs `success` — `typecheck`, `lint`, `build`, `test`, `test-db`,
   `test-temporal`, `test-web`, `sast`, `sca`, `secrets`, `iac-scan` — e `container-scan`
   pulado por condição do workflow, igual no PR. **Gate confirmado, não presumido.**

---

## §6 — Ritual de fechamento (obrigatório em TODA fase)

1. **Execução de referência antes de tocar em qualquer coisa.** Rodar
   `cd production/e2e && CMCRM_API_URL_BASE=https://192.168.3.197:3000/api npx playwright test`
   e guardar o resultado. É contra ele que a regressão é medida no fim — nunca contra a
   memória de "como estava".
2. **Branch própria** a partir da branch base, com o prefixo `eng/fase-NN-…`.
3. **Typecheck limpo** (`pnpm typecheck` em `production/`) e **suíte e2e completa** sem
   regressão contra a referência do passo 1.
4. **Prova visual real**: captura com login real (`inventario@cmcrm-dev.test`) nas quatro
   larguras — 1440, 1024, 768 e 360 — antes e depois, para toda tela tocada.
5. **Commit e PR** na branch da fase, com a validação real registrada na descrição.
6. **Registrar a execução no §5 deste documento**, incluindo o que **não** foi provado.
7. **Atualizar o Artifact do §7**: chip "✓ Concluída" na fase, contador do topo, e a seção
   "Prompt de abertura" passa a conter o prompt da fase **seguinte**, já reconciliado com o
   que foi aprendido e com as pendências herdadas.

Os passos 6 e 7 não são opcionais: **fase sem eles conta como aberta**.

---

## §7 — Painel de acompanhamento (Artifact)

<https://claude.ai/code/artifact/f67016f2-e842-418b-8963-ae828c685357>

O Artifact é a superfície navegável do programa: decisões travadas, achados que viram
requisito, as 9 fases com entregáveis e critério de fechamento, ordem de execução e o prompt
de abertura da próxima fase. Este documento é a fonte normativa; o Artifact é a fonte de
**estado** (o que já fechou, o que vem agora).
