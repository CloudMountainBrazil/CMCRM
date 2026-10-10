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
design system de dentro da árvore descartável de validação do Gate E**. O `pnpm-workspace.yaml` de `production/`
listava o caminho do design system antes da promoção como pacote do workspace, e
`apps/web/src/index.css` declarava `@source` apontando para o `src` do design system antes da promoção.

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
| D04 | **Grupo econômico** | Só dado público agora; Econodata em fase própria — **emendada na Fase 8.5** | A conta Econodata tem 310 tokens e uma busca completa custa ~14.845 (15.395 medidos em 21/08). **Emenda (§5.9.1)**: a Econodata não publica controlador de S.A., então recarregar não resolveria; o dado existe, gratuito, nos dados abertos da CVM. Ela deixa de ter fase própria e vira fornecedor da camada de decisores |
| D05 | **Ambiente** | Trabalhar no tenant CloudMountain, sem criar tenant novo | A limpeza dos registros de teste entra como item da Fase 8 |
| D06 | **Credencial Econodata** | Cadastrar a mesma chave no CloudMountain | A credencial já existe no ambiente, válida, porém só em tenants de teste efêmeros |
| D07 | **Design system** | Promovido da árvore de validação do Gate E para a árvore de produção, com a **API pública intacta** | Sai da pasta do protótipo na Fase 0, com a suíte e2e completa como rede |
| D08 | **Cabeçalho de e-mail** | Migração **aditiva** de De/Para/Cc por mensagem | Colunas novas por mensagem, nada removido. As 12 threads atuais ficam vazias até a próxima sincronização |
| D09 | **Acesso por nome e TLS** | **Fora deste programa** | Vira pré-requisito da entrada em produção, junto com o resto da topologia (incluindo o issuer do Keycloak, que hoje aponta para o IP). Segue por IP até lá |

---

## §3 — Achados que viram requisito

Sete descobertas do inventário mudam o desenho das fases. Sem elas, o plano teria sido escrito
contra o sistema imaginado, não contra o que existe.

### A01 — O design system existe, mas mora na pasta do protótipo *(estrutural)*

`production/apps/web/src/index.css` fazia `@import "design-system/styles.css"` e declarava
`@source` apontando para o `src` do design system antes da promoção; o `pnpm-workspace.yaml` de
`production/` listava o caminho do design system antes da promoção entre seus pacotes. Não existia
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

## §4 — As 10 fases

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
| **8** | Acabamento profissional ✓ | — | Voz do produto, limpeza dos registros de teste do CloudMountain, resiliência residual |
| **8.5** | Replanejamento ✓ | Fase 8 | Fase de discussão, não de código. **Executada** (§5.9): decidiu que a Econodata não é a fonte certa e reescreveu o escopo da Fase 9 |
| **9** | **Motor de enriquecimento em cascata** *(escopo reescrito pela Fase 8.5)* | Fase 8.5 — **desbloqueada** | Cascata grátis → paga → agente web, com quatro gatilhos; perfil do tenant aprendido pelo Cartão CNPJ; SOW e Buying Power. A Econodata deixa de ser fonte principal e vira fornecedor de gap (§5.9.4) |

**Ordem de execução**: 0 → 1 → 2 → 4 → 3 → 5 → 6 → 7 → 8 → 8.5 → 9.
A Fase 0 vem primeiro porque bloqueia 1, 3, 5 e 6. A Fase 3 entra depois das fases sem risco
de dado porque tem migração de banco.

**A Fase 8.5 é de replanejamento, e existe por um motivo concreto**: a Fase 9 foi escrita no
começo do programa e está bloqueada por saldo de uma integração externa desde então (D04). Ir
direto da 8 para ela seria executar um escopo definido antes de oito fases de aprendizado, e
que depende de uma recarga que pode não acontecer. A 8.5 não escreve código: ela lê o que as
oito fases mediram — em especial o que cada uma registrou como **não provado** no seu §5 —,
confronta com o estado real do produto e decide **o que a Fase 9 vai ser**, mantendo o escopo
atual, substituindo-o ou dividindo-o. A entrega dela é uma decisão registrada aqui e no
Artifact do §7, com o prompt de abertura da Fase 9 já reconciliado.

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

`git mv` do design system (antes da promoção) `→ production/packages/design-system`, com histórico
preservado e **API pública inalterada** (os 26 exports anteriores intactos; o que entrou é
aditivo).

A **seta de dependência entre as duas árvores foi invertida**: `production/pnpm-workspace.yaml`
deixou de listar o caminho do design system antes da promoção e o workspace da validação do Gate E (`pnpm-workspace.yaml`)
passou a listar `"../production/packages/design-system"`. Quem é histórico depende de quem é
produção, nunca o contrário — a tela navegável de validação do Gate E continua resolvendo `design-system:
workspace:*` sem alteração no seu `package.json`.

**Prova de que a produção não aponta mais para o protótipo**: `grep -rE
uma busca por `import`/`@source`/`require()` que ainda apontasse para a árvore de validação do Gate E` sobre `production/` (fora de
`node_modules`) devolve **uma única linha**, e é a citação do caminho antigo dentro de um
comentário do próprio `styles.css`. O link de workspace, que antes era
`apps/web/node_modules/design-system` apontava para o design system antes da promoção; agora é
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

### 5.2 — Fase 2: Login e primeira impressão

**Branch**: `eng/fase-02-reinventario-login-primeira-impressao` (a partir de `2f4331e`, a ponta
da branch de integração `eng/fase-03-worker-identidade-dados-auditoria-qualidade`, já com as
Fases 0 e 1 dentro) · **PR #31**, CI **11/11 verde na primeira tentativa**, **mergeado em
`eng/fase-03-worker-identidade-dados-auditoria-qualidade`** (`fb35213`, 19/08/2026) com
autorização explícita do dono — a base de integração da cadeia, **não** `master`
**Executada em**: 19/08/2026, no host `cmcrm-dev-01`

#### 5.2.0 — A instabilidade que era o critério de fechamento

O prompt desta fase abria com um problema legítimo: o critério de aceite é "`login.spec.ts` e
`mfa-totp.spec.ts` verdes", e `mfa-totp.spec.ts:76` era intermitente — falhou na referência da
Fase 1 com a árvore limpa e passou na execução final sem que nada de identidade tivesse sido
tocado (§5.1.12 item 3). Verde nela não provava nada.

**Medida antes de tocar em qualquer coisa**: 11 execuções seguidas, árvore limpa. **3 falhas
(27%)**, todas com a mesma assinatura — `Test timeout of 30000ms exceeded`, nunca uma asserção.
E as 8 que passaram levaram **27,4s / 28,7s / 29,3s / 29,3s / 29,3s / 29,4s / 29,5s** — todas
encostadas no teto de 30s.

A causa não é o Keycloak, nem o TOTP, nem estado deixado por execução anterior. É orçamento de
tempo. O `timeout` global do `playwright.config.ts` é 30s, e o próprio teste contém uma espera
por tempo real de **1s a 31s**: a linha que sincroniza com a virada da janela TOTP antes do
segundo login. Sozinha, essa espera pode consumir o teste inteiro — e ainda faltam bootstrap de
organização, enrollment via browser, logout real e um segundo login completo. Passar ou falhar
era função de em que ponto da janela de 30s do relógio o teste começava. As durações quase
idênticas nas execuções seguidas são o sintoma: cada rodada avançava ~1,3s em fase, marchando
na direção do teto até estourar nas rodadas 6, 7 e 8.

**Duas correções, uma para a causa e outra para o desperdício:**

1. `test.setTimeout(120_000)` **no teste**, não no arquivo de configuração. Este teste espera
   por tempo real de propósito — é isso que prova que a credencial vale na janela seguinte, e
   não só na do enrollment. Os 30s do config continuam valendo para o resto da suíte, onde são
   um teto saudável.
2. A espera passou a ser **condicional**. O logout e o segundo login inteiro costumam levar
   mais que uma janela de 30s, e nesse caso o código TOTP já é outro: esperar de novo era pagar
   até 31s para reproduzir uma condição que o próprio fluxo já havia produzido. Quando o código
   coincide, a espera acontece por inteiro, seguida de uma asserção de que o código realmente
   mudou — é ela que garante que não se está apenas repetindo o código do enrollment.

Depois disso, vermelho nesta spec passa a significar alguma coisa.

#### 5.2.1 — `login.spec.ts` nunca tinha rodado

Achado que atravessa todas as fases anteriores: o "1 skipped" que acompanha o relatório da
suíte **desde a Fase 0** é o `login.spec.ts`.

Ele começa com `test.skip(!email || !password, …)` sobre `DEV_USER_EMAIL`/`DEV_USER_PASSWORD`,
e essas duas variáveis moram em `infra/keycloak/.env` — arquivo que o `playwright.config.ts`
nunca leu (ele carrega `e2e/.env`, `production/.env` e `apps/api/.env`, cada um com escopo
declarado). A guarda disparava em toda execução: o teste que prova o login real de ponta a
ponta, e que é literalmente metade do critério de fechamento **desta** fase, jamais havia
exercitado uma linha.

O config passou a carregar as duas chaves — e só as duas, mesmo cuidado de escopo dos blocos
vizinhos: a senha do banco do Keycloak e as credenciais de admin, que também vivem naquele
arquivo, não entram no ambiente do runner por este caminho.

É o mesmo padrão da memória `feedback_teste_com_optin_pula_sozinho`: `SKIPPED` sai com código 0
e passa por verde.

#### 5.2.1.1 — E, destravado, ele falhou três vezes seguidas — cada uma por um motivo diferente

Esta é a parte que justifica o trabalho. Um teste que não roda não fica parado no tempo: ele
**apodrece**, e cada coisa que muda no produto passa por ele sem ser notada. A primeira
execução real do `login.spec.ts` desde a Fase 0 encontrou três mudanças acumuladas:

1. **A conta de referência ganhou segundo fator.** `DEV_USER_EMAIL` é `admin@cmcrm-dev.test`,
   a mesma conta que a Fase 3 do doc 18 passou a usar para provar MFA — e que, portanto, tem
   TOTP obrigatório desde então. O teste parava na tela do código e morria por timeout, que foi
   exatamente como a primeira execução real terminou (30,4s, `waitForURL` esperando `/app`
   enquanto a página estava em `login-actions/authenticate`). O `DEV_USER_OTP_SECRET` **já
   estava** no `.env` do e2e, sem ninguém usando.
2. **O segredo TOTP está em outro formato.** Preenchido com `computeTotp(DEV_USER_OTP_SECRET)`
   — o mesmo caminho que `mfa-totp.spec.ts` usa — o Keycloak responde "Código autenticador
   inválido". As duas coisas são verdade ao mesmo tempo: `mfa-totp.spec.ts` lê o segredo do
   campo oculto `#totpSecret` da tela de configuração, que traz a string **bruta**; um segredo
   guardado num `.env` veio da outra ponta (do QR code / modo manual) e está em **base32**.
   Testado contra o Keycloak real, lado a lado, no mesmo instante: bruto → "Código autenticador
   inválido"; base32 decodificado → App Shell. `base32ToBytes` entrou em `helpers/totp.ts`, com
   a distinção documentada — não é uma interpretação certa e outra errada, são dois formatos do
   mesmo segredo, e quem chama é quem sabe qual tem em mãos.
3. **A tela de destino não existe mais.** O teste esperava parar em `/app` e encontrar um
   `<h1>Visão geral</h1>` com uma `<dl>` de prova de sessão (token, `org_id`, resultado de um
   `SELECT 1` sob RLS). O commit **`bf14c9d`** removeu esse painel de depuração e fez `/app`
   redirecionar para `/app/today`. O critério original foi preservado, medido onde a informação
   vive hoje: o App Shell montou (sessão real, guard deixou passar) e o nome da organização,
   lido do banco sob RLS, aparece no chrome do app.

Nenhuma das três é regressão desta fase. Todas estavam lá, invisíveis, porque o teste que as
detectaria se pulava sozinho.

#### 5.2.2 — O clique morto, e por que ele tinha sobrevivido

`LoginPage.tsx` explicava a própria existência do botão: o redirecionamento automático **já
havia sido tentado** na Fase 11.4 Parte B do doc 12 e revertido, porque "um redirect automático
no mount desabilita o botão rápido demais para a suíte e2e — que depende de clicar 'Entrar'
antes de esperar a navegação — quebrando ~20 specs".

O diagnóstico estava certo sobre o efeito e errado sobre a causa. O problema não era o produto:
era a suíte descrever o caminho pelo **mecanismo** em vez da **intenção**. Trinta e seis
arquivos repetiam as mesmas três linhas (`goto("/login")`, clicar em "Entrar", esperar a URL do
Keycloak), e por isso trinta e seis arquivos dependiam de existir um botão ali. A tela não podia
mudar sem quebrar a suíte.

Criado `e2e/tests/helpers/login.ts`, com o caminho descrito num lugar só — mesmo motivo, mesma
forma e mesma pasta de `helpers/test-credentials.ts`, que a Fase 3 do doc 18 criou pela senha
duplicada em 33 arquivos. Duas funções, porque há dois casos reais:

- `irParaLoginDoKeycloak(page)` — navega e espera (33 ocorrências);
- `esperarTelaDeLoginDoKeycloak(page)` — só espera, para quando **o produto** é que levou até
  `/login`: depois de um logout real, ou ao terminar a instalação inicial (5 ocorrências).

A migração foi mecânica e verificada: nenhuma ocorrência de `name: "Entrar"` restou em
`e2e/tests/`. Dois casos exigiram decisão, não substituição:

- **`login.spec.ts`** tinha um comentário entre o clique e a espera.
- **`navigation-and-responsiveness.spec.ts:59`** provava o guard do router com
  `expect(page).toHaveURL(/\/login$/)` seguido de "o botão Entrar está visível". Com `/login`
  virando passagem em vez de parada, a URL final passa a ser a do Keycloak e a asserção
  original mediria outra coisa. O teste agora **segura a ida ao provedor** (`page.route` +
  `abort`) para observar a URL intermediária e continuar provando o que sempre provou — e, com
  o caminho solto, prova também que o fim da linha é a tela real de credencial. Passou a
  cobrir mais do que antes, não menos.

`LoginPage` ficou com `startedRef`, pelo mesmo motivo que `CallbackPage` já tinha o dele: o
`StrictMode` do React 19 roda o efeito duas vezes em dev, e duas chamadas a `signinRedirect()`
gravam dois `state` distintos no `sessionStorage` — o callback reconhece só o último, e o
primeiro vira o erro "No matching state found in storage".

E ganhou uma **saída para o caso de falha**: sem ela, um Keycloak fora do ar deixaria a pessoa
numa tela que diz "aguarde" para sempre. Com ela, aparece o que houve e um botão "Tentar de
novo".

#### 5.2.3 — O que o enunciado descrevia como duas telas, e o que existe de verdade

O prompt pedia o fim do texto de fase interna em dois lugares: `LoginPage.tsx:33` ("Gate F —
Fase 0 (produção)") e o título de realm ("CMCRM (PRODUÇÃO — CMCRM-DEV-01)"). Os dois saíram. O
segundo, porém, era maior do que parecia.

`displayName` **não é um rótulo de administração**: o `template.ftl` do tema o injeta no
`<title>` da aba (via `loginTitle`) e no cabeçalho da página (via `loginTitleHtml`). Medido no
"antes" desta fase, o título `Entrar em CMCRM (produção — cmcrm-dev-01)` aparecia em **todas as
20 capturas** — tela de login, tela de senha e tela de erro. Passou a ser `CMCRM` nas 20.

No cabeçalho o texto já estava escondido visualmente (o CSS do tema o substitui pela logo via
`text-indent: -9999px`), mas continuava no DOM e legível por leitor de tela — que é justamente
o caminho de quem não pode ver a logo.

#### 5.2.4 — As telas de erro e de sessão expirada: três defeitos, nenhum visível no código

O tema `cmcrm` existe desde a Fase 11.4 Parte B do doc 12, mas cobria **só o login**. Nem ele
nem o `keycloak.v2` de que herda trazem `error.ftl` ou `login-page-expired.ftl`: quem respondia
era o tema `base`. Três defeitos, e nenhum deles apareceria lendo o código — os três exigiram
renderizar a tela e medir.

1. **A tela de erro não tinha título.** O `<h1 id="kc-page-title">` mora dentro de
   `.pf-v5-c-login__main-header`, e o CSS do tema escondia esse container **em toda página**,
   com uma regra criada na Fase 11.4 para tirar o "Entrar na sua conta" que duplicava o
   formulário. A regra valia para telas onde não havia duplicação nenhuma, e ali o título é a
   única frase que explica o que aconteceu. Escopada por `data-page-id` — atributo que o
   próprio `template.ftl` já escreve no `<body>` — passou a valer só na tela de login. Fora
   dela (erro, sessão expirada, configuração de TOTP, troca de senha obrigatória) o título
   voltou a aparecer.
2. **A tela de erro não tinha saída.** O link "Voltar" do tema base vive dentro de
   `<#if client.baseUrl?has_content>`, e o campo estava **vazio** no client `cmcrm-web` — a
   condição era falsa e nada era renderizado. Quem caísse num erro de login via a explicação e
   nenhum caminho de volta a não ser digitar o endereço na barra. O `bootstrap-realm.ts` passou
   a preencher `rootUrl`/`baseUrl`, e a saída virou um botão da largura do cartão, com o mesmo
   peso do "Entrar" da tela de login.
3. **O texto era o do Keycloak, não o do produto.** Não era falta de tradução — o realm já
   tinha `pt-BR` como único idioma e o tema base traz `messages_pt_BR.properties`. Era o
   português **do Keycloak**: "Sentimos muito...", "Voltar para o aplicativo", "Cookie de
   reinício de login não encontrado", "Parâmetro inválido: redirect_uri". Cada mensagem que uma
   pessoa do CMCRM pode ver foi reescrita em `messages/messages_pt_BR.properties` do tema, com
   um critério só: dizer o que aconteceu e o que fazer agora, sem citar peça interna nenhuma.

O que **não** foi reescrito é tão deliberado quanto o que foi: `invalidUserMessage` continua
sendo a mensagem genérica do Keycloak, igual para usuário inexistente e senha errada, porque
distinguir os dois casos entrega a quem tenta adivinhar a informação de que a conta existe.

Também saiu o `{0}` de `invalidParameterMessage` (o "(redirect_uri)"): para quem lê a tela é
ruído, e para quem investiga o dado continua registrado — o realm tem `eventsEnabled`.

#### 5.2.5 — Onde a tela de "sessão expirada" realmente aparece (e onde não)

O entregável pedia a tela de sessão expirada temada. Sondando os caminhos reais deste realm,
descobriu-se que **o `login-page-expired.ftl` quase nunca é quem responde**. Cinco caminhos
foram provocados de verdade:

| Caminho provocado | O que o Keycloak 26.4 serve |
|---|---|
| Voltar a uma aba velha depois de concluir o login noutra | Tela do **app** (`CallbackPage`), não do Keycloak |
| `tab_id` inexistente, cookie de reinício presente | Formulário de login **reiniciado**, com aviso `loginTimeout` |
| Submeter o formulário antigo após login em outra aba | Formulário de login, aviso de credencial inválida |
| GET na ação do passo anterior | Formulário de login, aviso `expiredActionMessage` |
| Cookie de reinício ausente + `tab_id` inexistente | Tela de **erro** (`cookieNotFoundMessage`) |

E, para não decidir por dedução, a expiração por **tempo** foi provocada de fato: o
`accessCodeLifespanLogin` do realm foi reduzido de 1800s para 60s, quatro formulários foram
abertos (um por largura), esperou-se 75s e os quatro foram submetidos. Resultado nas quatro
larguras: `data-page-id=login-login` com o aviso `loginTimeout` — **o formulário reiniciado, não
a página expirada**. O valor foi restaurado para 1800 na mesma execução, por `trap EXIT`, e a
restauração foi conferida lendo o realm de novo.

Conclusão registrada em vez de silenciada: **a tela de sessão expirada que uma pessoa do CMCRM
vê é o formulário de login com o aviso** — e é por isso que a mensagem `loginTimeout` foi
reescrita ("A entrada demorou mais do que o permitido e esta página expirou. Comece de novo
abaixo."). O `login-page-expired.ftl` foi entregue temado de todo modo: é barato, o caminho
existe no produto, e não faz sentido que a única tela sem cuidado seja a que ninguém consegue
alcançar de propósito.

#### 5.2.6 — A terceira tela de erro, que o enunciado não mencionava

Provocando o caso mais comum de todos — abrir o login, concluí-lo em outro lugar, voltar à aba
antiga — quem aparece não é nenhuma tela do Keycloak. É a `CallbackPage` do app, e o que ela
mostrava era:

> **Falha ao completar o login**
> No matching state found in storage

Uma frase em inglês, sobre armazenamento interno de biblioteca, sem nenhuma saída, exatamente
no momento em que a pessoa só quer entrar. É a definição do que o entregável 1 chama de "tela
que ninguém lembra de temar".

Os identificadores que o `oidc-client-ts` devolve são estáveis, então cada um virou uma
explicação com ação: "Esta página de entrada expirou" para `no matching state`, "Este link de
entrada já foi usado" para `code not valid`/`invalid_grant`, e um texto genérico com saída para
o resto. A tela ganhou a mesma anatomia da `/login` — logo, cartão, botão "Entrar de novo".

#### 5.2.7 — Quatro defeitos visuais que só a crítica das capturas encontrou

Nenhum destes estava no código; todos apareceram olhando o resultado renderizado e **medindo**,
não estimando a olho:

1. **Régua azul sob a logo.** Ao reexibir o título das telas de erro, veio junto um
   `border-top: 4px solid #0066CC` do PatternFly — e no azul do PatternFly, que não é o acento
   do CMCRM (`#1D5FC2`). Ficara invisível todo esse tempo porque o container inteiro estava
   escondido. Removida.
2. **Título "quase centralizado".** `.pf-v5-c-login__main-header` é `display: grid` com trilha
   própria para o seletor de idioma: medido via `getBoundingClientRect`, o `<h1>` tinha **267px
   dentro de um cartão de 382px**, então `text-align: center` o centrava em relação a si mesmo
   e ele saía **57px à esquerda** do centro do cartão. A olho nu passava por certo. Agora os
   cinco elementos do cartão têm o mesmo centro (720) e a mesma largura (382).
3. **Cartão esticado na vertical em 360px.** `.pf-v5-c-login` é flex e o tema base só aplica
   `align-items: center` a partir de um breakpoint maior. Em 360×740 o cartão ia a **692px de
   altura para 177px de conteúdo** — a tela de erro, a mais curta de todas, virava uma moldura
   quase vazia. Resolvido com `margin-block: auto`, e não com `align-self: center`, de
   propósito: a margem automática só distribui espaço livre **positivo**, então com conteúdo
   mais alto que a janela (a tela de configuração de TOTP em 360, por exemplo) ela simplesmente
   não age, enquanto o centramento por alinhamento cortaria o topo e o deixaria inalcançável
   pela rolagem. Medido nos dois regimes: em 360×400 o topo do cartão fica em 24px, positivo.
4. **Cartão encostado nas bordas em 360px.** Pré-existente (visível na captura do "antes"): as
   pontas arredondadas e a sombra eram cortadas pela própria janela. `padding-inline: 1rem` no
   container do login.

#### 5.2.7.1 — Duas corridas que só a suíte inteira encontrou

Trocar uma parada por uma passagem cria concorrência onde não havia, e as duas apareceram
**depois** de tudo passar isoladamente — na primeira execução completa da suíte com o
redirecionamento automático ligado. Ambas são de método, não de produto:

1. **`page.goto("/login")` esperando `load`.** O padrão do Playwright é aguardar o evento
   `load` da página de destino, e `/login` agora sai de lá sozinha. Quando o redirecionamento
   ganha a corrida, o próprio `goto` falha com "Navigation to … is interrupted by another
   navigation" — descrição correta do que aconteceu e erro errado, porque sair dali é
   exatamente o que se queria. **35 das 36 chamadas passaram**; uma caiu. Corrigido com
   `waitUntil: "commit"` (basta que a navegação comece; quem confirma a chegada é a espera
   seguinte) e com um `catch` para o caso em que a navegação já está em curso quando a função é
   chamada — tipicamente logo após um logout real, quando o produto acabou de pousar em
   `/login` e essa página já está saindo dali. Engolir o erro não esconde defeito: se a chegada
   ao Keycloak não acontecer, quem falha é a espera, com a URL em que a página ficou parada.
2. **Derrubar a navegação de autorização derruba o `goto` que a originou.** A primeira versão
   do teste de guard abortava `**/protocol/openid-connect/auth*` para observar a URL
   intermediária; o `page.goto("/app/today")` que disparou a cadeia falhava com
   `net::ERR_ABORTED`. É o mesmo fenômeno que estragou a primeira captura de tela, e a solução
   é a mesma: segurar **um passo antes**, no documento de descoberta OIDC.

E um defeito de **método**, que vale para quem for capturar telas de transição: a primeira
tentativa de fotografar a `/login` nova saiu **em branco**, com `document.title` vazio e a URL
em `chrome-error://chromewebdata/`. Interferir na navegação de topo não serve — abortá-la
derruba o documento, e atrasá-la não ajuda porque o Chrome descarta a página assim que a
navegação comita. O que funciona é segurar **um passo antes**: `signinRedirect()` busca o
documento de descoberta OIDC (`.well-known/openid-configuration`) para montar a URL de
autorização e só então navega. Com essa requisição pendurada, a página continua viva, montada e
exibindo o estado de transição — que é o objeto da captura.

#### 5.2.8 — Divergências entre o enunciado e o código (armadilha nº 9)

Como na Fase 1, o prompt descrevia o sistema em pontos onde ele já era outro:

1. **O tema do Keycloak não precisava ser criado.** O entregável 1 pede "tema próprio do
   Keycloak com a identidade do CMCRM, em português". Ele existe desde a Fase 11.4 Parte B do
   doc 12, com logo, partículas na cor de acento e formulário sobre tokens do design system — e
   o realm já estava em `pt-BR`. O que faltava eram as telas de erro e de sessão expirada, que
   é exatamente o que o próprio entregável destaca. O trabalho foi o que o prompt pedia; a
   premissa ("criar o tema") é que estava desatualizada.
2. **`loginTheme` não estava no bootstrap.** O tema era aplicado à mão pelo console de
   administração: `loginTheme` não constava do `bootstrap-realm.ts`. Recriar o realm — que é
   justamente o que aquele script idempotente serve para fazer — devolveria a instalação ao
   tema padrão do Keycloak, e ninguém saberia até ver a tela. Corrigido.
3. **O login não é identity-first de duas telas.** O comentário de `login.spec.ts` (e o de
   várias outras specs) afirma que "o realm usa fluxo identity-first (feature Organizations,
   ver ADR 0004 §3.3) — usuário e senha ficam em duas telas separadas". **Não ficam.** A tela
   servida é `login.ftl` (`data-page-id=login-login`) com `#username` e `#password` no mesmo
   formulário, confirmado tanto no HTML servido quanto na captura do "antes", ANTES de qualquer
   alteração desta fase. Ver 5.2.10, porque isso tem consequência.

#### 5.2.9 — Validação real

| Gate | Resultado |
|---|---|
| `pnpm typecheck` (9 pacotes) | limpo |
| `pnpm lint` | **0 erros** (140 warnings, o mesmo total da Fase 1 — preexistentes e a dívida declarada da Fase 6) |
| `pnpm run format:check` | limpo (reprovou `LoginPage.tsx` na primeira passada — armadilha nº 6 confirmada de novo) |
| `pnpm --filter e2e-production exec tsc --noEmit` | limpo (os 37 arquivos migrados) |
| `pnpm --filter web test` | **88/88** |
| `mfa-totp.spec.ts`, 11 execuções ANTES de qualquer alteração | **8 passed · 3 failed (27%)**, todas por `Test timeout of 30000ms` |
| Suíte e2e — **referência, árvore limpa** | **66 passed · 4 failed · 1 skipped** (21,9 min) |
| Suíte e2e — **depois** | **68 passed · 3 failed · 0 skipped** (21,1 min) |

**Comparação — melhor que a referência nos três eixos, e nenhuma regressão:**

| Spec | Referência | Depois | O que é |
|---|---|---|---|
| `login.spec.ts` | **skipped** | **✓** | destravado (§5.2.1). Passou a exercitar o login real, com MFA, pela primeira vez desde a Fase 0 |
| `mfa-totp.spec.ts:76` | ✘ | **✓** | estabilizado (§5.2.0). A falha era orçamento de tempo, medida em 11 execuções |
| `phase4-enrichment-and-contacts.spec.ts:157` | ✘ | ✘ | pré-existente (D04, saldo Econodata) |
| `phase4-enrichment-and-contacts.spec.ts:337` | ✘ | ✘ | pré-existente (mesma causa) |
| `phase4-visual.spec.ts:76` | ✘ | ✘ | pré-existente, efeito colateral — sem decisores enriquecidos, a aba Hierarquia mostra estado vazio |

As três que sobraram são **exatamente** as três com que as Fases 0 e 1 terminaram. O `1 skipped`
que acompanhava o relatório desde a Fase 0 desapareceu.

**Nota sobre a primeira execução final**: houve uma antes desta, com 5 falhas — as 3
pré-existentes mais `login.spec.ts` e `navigation-and-responsiveness:61`, e ainda uma queda de
`phase1-profiles-and-user-lifecycle:82`. As três eram desta fase e estão documentadas em
5.2.1.1 e 5.2.7.1: o spec destravado encontrando três anos de mudança acumulada, e duas
corridas criadas pelo redirecionamento automático. Corrigidas, as specs afetadas rodaram
**três rodadas consecutivas** antes da execução final desta tabela.

**Capturas** em 1440, 1024, 768 e 360, com login real de `inventario@cmcrm-dev.test` no tenant
CloudMountain: `~/e2e-runs/fase2/login-antes/` e `~/e2e-runs/fase2/login-depois/` (20 capturas
cada — `/login` do app, tela de usuário, tela de senha, tela de erro e sessão expirada por
largura) e `~/e2e-runs/fase2/login-expirada/` (a expiração por tempo provocada de verdade).
**Zero rolagem horizontal nas 20 capturas**, antes e depois. Script: `capture-login.mjs`.

#### 5.2.10 — O que NÃO foi provado, e uma pendência que nasce aqui

- **`login-page-expired.ftl` foi entregue sem nunca ter sido renderizado.** Nenhum dos cinco
  caminhos provocados (5.2.5) chega até ele neste realm, inclusive a expiração por tempo. O
  template está temado por precaução; a única prova que existe é a de que o FreeMarker não tem
  erro de sintaxe, porque o tema inteiro carrega e as outras telas dele funcionam.
- **A saída de falha da `/login`** ("Não foi possível abrir a tela de entrada" + "Tentar de
  novo") foi exercitada derrubando a requisição de descoberta OIDC durante o desenvolvimento,
  mas **nenhuma spec e2e a cobre**: reproduzi-la exige o provedor de identidade fora do ar, e
  não há segunda instância de Keycloak isolada neste ambiente.
- **A `CallbackPage` reescrita** foi provada no caminho `no matching state` (o real, provocado
  com aba velha). Os ramos `code not valid`/`invalid_grant` e o genérico não foram provocados.
- **Cada login da suíte gera uma tentativa de autenticação FALHA, e isso não foi corrigido.**
  Consequência direta de 5.2.9 item 3: como usuário e senha estão na mesma tela, o padrão que
  as 36 specs usam — preencher `#username`, clicar em "Entrar", preencher `#password`, clicar
  de novo — submete o formulário uma primeira vez **com a senha vazia**. O Keycloak responde
  "Nome de usuário ou senha inválida" (visível nas capturas `kc-senha-*` desta fase) e só a
  segunda submissão entra.

  Isso não é cosmético. O realm tem `bruteForceProtected: true`, com `failureFactor: 30`,
  `maxDeltaTimeSeconds: 43200` (12h) e — o mais relevante — `quickLoginCheckMilliSeconds: 1000`
  com `minimumQuickLoginWaitSeconds: 60`: duas falhas do mesmo usuário a menos de 1s de
  distância rendem 60 segundos de espera imposta. Uma suíte que loga dezenas de vezes com o
  mesmo administrador está acumulando falhas contra esse contador a cada execução, e é uma
  candidata concreta a explicar instabilidades intermitentes da suíte inteira — inclusive as
  quatro "falhas fantasma" da Fase 1 (§5.1.1), que na época foram atribuídas ao reinício do
  `tsx watch`.

  **Não foi corrigido nesta fase por escopo**: consertar exige mudar como as 36 specs preenchem
  credencial (preencher os dois campos e clicar uma vez), o que é mexer na suíte inteira no
  mesmo passo em que se mexe no login — e a restrição desta fase é justamente não pôr em risco
  comportamento de segurança já provado. Fica registrado como pendência com evidência medida,
  não como suspeita. O helper criado em 5.2.2 já é o lugar onde a correção cabe.
- **`rootUrl`/`baseUrl` do client** passaram a apontar para o primeiro endereço `https://` de
  `WEB_ORIGIN`, e não para o primeiro da lista — que neste ambiente é `http://localhost:5173` e
  mandaria para uma página que não abre quem usa o produto pelo endereço da rede. A regra é
  determinística, mas só foi exercitada com esta lista de dois endereços.

#### 5.2.11 — Observações que atravessam para as fases seguintes

1. **`mfa-totp.spec.ts` está estabilizado, e a causa era mundana.** Antes de caçar estado
   residual ou janela de TOTP em spec intermitente, **leia a assinatura da falha**: "Test
   timeout of Xms exceeded" não é falha de asserção, é o teste não caber no tempo que lhe
   deram. Verificar as durações das execuções que PASSARAM é o que revela o teto — 8 execuções
   entre 27,4s e 29,5s contra um limite de 30s não são "verde", são um aviso.
2. **A suíte deixou de descrever o caminho até o login.** Quem for mexer em `/login`, no
   callback ou no tema do Keycloak altera `e2e/tests/helpers/login.ts`, não 36 arquivos. Foi a
   duplicação que travou esta mudança por duas fases.
3. **`login.spec.ts` agora roda de verdade** (§5.2.1). O relatório da suíte passa a ter um
   `skipped` menos — se ele reaparecer, é sinal de que o `.env` do Keycloak sumiu do ambiente,
   não de que o teste está desnecessário.
4. **Toda tela do Keycloak é temável, e as que ninguém olha são as que mais precisam.** O
   gancho é `body[data-page-id="login-*"]`, escrito pelo próprio `template.ftl`. Regra de CSS
   sem escopo no tema atinge tela que você nunca viu — foi assim que o título das telas de erro
   ficou escondido por duas fases.
5. **`displayName` do realm é texto de produto**, não rótulo de administração: ele aparece na
   aba e no cabeçalho de toda tela de login. Nada de ambiente, host ou fase interna ali.
6. **A pendência do 5.2.10 sobre falhas de autenticação por login** é o item mais valioso a
   herdar: é medível, tem causa conhecida e pode estar por trás de intermitências atribuídas a
   outras coisas.
7. **Validação da base depois do merge**: typecheck limpo, lint 0 erros, `format:check` limpo,
   **252 (api) + 88 (web)** testes verdes na branch de integração já com a Fase 2 dentro, e as
   **8 provas de identidade e navegação** (`login`, `mfa-totp`,
   `navigation-and-responsiveness`) re-executadas contra a base mergeada — todas verdes. Os 11
   jobs da CI do PR fecharam `success` na primeira tentativa (`build`, `lint`, `typecheck`,
   `test`, `test-db`, `test-temporal`, `test-web`, `sast`, `sca`, `secrets`, `iac-scan`), com
   `container-scan` pulado por condição do workflow, igual nas Fases 0 e 1. **Gate confirmado,
   não presumido.**

---

<!-- Fase 3 executada DEPOIS da Fase 4: a ordem do programa é 0 → 1 → 2 → 4 → 3 → 5 → 6 → 7 → 8. A numeração aqui é a da fase, não a da execução. -->

### 5.3 — Fase 3: E-mail com anatomia de cliente

#### 5.3.0 — O enunciado descrevia uma tela que já era melhor do que ele dizia (armadilha nº 9, pela quinta vez)

O prompt pede "leitura e lista com anatomia estilo Outlook: cabeçalho da mensagem,
participantes, citação/histórico recolhido, anexos com o resultado real da verificação
antivírus". Conferido contra o código antes de planejar, metade disso já existia — e a outra
metade não existia de forma nenhuma, o que é uma divisão bem diferente da que o enunciado
sugere:

| O que o enunciado pede | O que existia de verdade |
|---|---|
| tela estilo Outlook | **já existia** desde a Fase 12 ampliada do doc 12: `EmailQueueView.tsx`, com trilha de pastas (Caixa de entrada/Enviados/Todos), lista de threads, leitor, composição com Para/Cc/Cco/assunto/rich text e busca real |
| histórico recolhido | existia por **mensagem** (mensagens antigas da thread colapsadas), **não** por citação dentro do corpo — que é o "…" de que a fase fala |
| anexos com verificação antivírus | o scan real (ClamAV) já rodava e o resultado já era gravado, mas a tela **só mostrava o resultado quando dava errado**: `limpo` tinha rótulo vazio |
| cabeçalho da mensagem, participantes | **não existia em nenhuma forma** — é o achado A05, e é a fase inteira |

Também vale registrar o que o enunciado não menciona e apareceu na medição: **a tela não era
utilizável em 360px** (§5.3.6).

#### 5.3.1 — A migration, e o que `null` significa nela

`0067_message_email_headers` acrescenta seis colunas a `communication_messages`:
`from_address`, `from_name`, `to_addresses`, `cc_addresses`, `bcc_addresses` e `subject`.
Nada removido, nada reescrito (D08).

A decisão de desenho que sustenta o resto da fase é a ausência de `default`:

> **`null` é "não sabemos"; `[]` é "sabemos, e não havia ninguém".**

Sem essa distinção não haveria como a tela dizer a verdade sobre as mensagens que já estavam
no banco: um `defaultTo('[]')` faria toda mensagem antiga afirmar que foi conferida e não
tinha destinatário. É também por isso que **não há backfill** — o que D08 já determinava em
outras palavras.

O `subject` por mensagem existe porque `communications.subject` é fixado na criação da thread
e nunca sobrescrito (regra da Fase 12 ampliada, mantida): o assunto de cada mensagem pode
divergir dele (`Re:`, `Fwd:`, assunto trocado no meio da conversa), e é o da mensagem que um
cliente de e-mail mostra no cabeçalho.

**A numeração pulou de novo, exatamente como o §5.4.11 previu.** `pnpm --filter db migrate:up`
falha no banco de desenvolvimento com `corrupted migrations: previously executed migration
0064_master_email is missing` — reproduzido nesta fase, antes de qualquer alteração. O número
usado foi `0067` (confirmado em `kysely_migration` antes de escrever), o DDL foi aplicado à
mão no banco de dev e o registro gravado; no banco de **teste** a migration roda pelo caminho
normal (`pnpm --filter db migrate:test:up` → `[ok] 0067_message_email_headers`), e é lá que o
`migrate-lifecycle` prova `up()` e `down()`. **Próximo número livre: `0068`.**

Os **dois** contadores de migration foram atualizados (63→64 foi a lição da CI na Fase 4;
aqui, 64→65): `EXPECTED_MIGRATIONS` em `apps/api/test/migrations/migrate-lifecycle.spec.ts` e
`TOTAL_DE_MIGRATIONS` em `packages/db/test/migrations-roundtrip.spec.ts`.

#### 5.3.2 — O dado sempre chegou; ele era descartado

Este é o ponto que mudou o tamanho da fase. Nos **dois** caminhos, a informação já estava na
mão do código no instante da escrita:

1. **Entrada (IMAP).** `simpleParser` entrega `parsed.to` e `parsed.cc` em toda mensagem —
   `imap-sync.ts` lia `from` para descobrir o contato da thread e ignorava o resto. Agora
   normaliza os três (`AddressObject` ou lista deles, conforme quantas vezes o header aparece)
   numa lista de `{address, name}` e persiste. `bcc_addresses` fica **null** de propósito: um
   e-mail recebido nunca revela quem o remetente pôs em cópia oculta, e `[]` ali afirmaria que
   conferimos.
2. **Saída (SMTP).** `SendMessageDto` já recebia `to`/`cc`/`bcc` e o serviço já os passava para
   o `sendMail` — e depois persistia a mensagem sem nenhum deles. Reaberta a thread, uma
   resposta enviada a três pessoas era indistinguível de uma resposta ao contato. `from_name`
   do que sai fica null porque o envio real usa `from: connection.username` sem nome exibido:
   gravar um nome ali afirmaria um cabeçalho que o destinatário não recebeu.

#### 5.3.3 — Assunto sempre preenchido, sem inventar assunto nenhum

Seis das doze threads de e-mail não têm `subject` — e todas as seis **apareciam como se
tivessem**: o fallback da tela era `subject ?? contactName ?? contactEmail`, na mesma
tipografia e na mesma posição. "Atacante Spoof" e "Google" não eram assuntos; eram o contato
ocupando o lugar do assunto.

O entregável foi cumprido em três movimentos, nenhum deles inventando dado:

1. **A tela diz "(sem assunto)"** quando não há assunto. Quem é o contato continua visível na
   linha de baixo, na lista e no leitor.
2. **Responder uma thread sem assunto agora dá assunto a ela.** O campo abre **vazio** (em vez
   de `Re: (sem assunto)`), com o rótulo `Assunto desta conversa`, e o que a pessoa escrever é
   gravado na thread. Só quando ela estava vazia: a regra da Fase 12 ampliada — assunto fixado
   na criação, nunca sobrescrito — continua valendo, e este é justamente o caso em que não há
   nada a preservar.
3. **A distinção entre o assunto escrito e o calculado.** Sem `dto.subject`, o serviço calcula
   um fallback (`Re: <assunto da thread>` ou `Re: <nome do contato>`) para o e-mail que
   viaja — e esse texto **não** vira o assunto da thread. Gravá-lo fixaria para sempre um
   assunto que ninguém quis escrever.

Toda mensagem nova, de entrada ou de saída, grava o próprio assunto.

#### 5.3.4 — Citação recolhida: o que sobrevive à sanitização decide a implementação

O corte entre "o que a pessoa escreveu agora" e "o histórico colado embaixo" tinha um
obstáculo concreto: `sanitizeEmailHtml` (allowlist estrita, servidor) **não permite o atributo
`class`** — então `class="gmail_quote"`, o marcador que qualquer receita recomenda, nunca
chega ao banco. O que chega é `<blockquote>` (tag permitida) e a linha de atribuição em texto.

`email-quote.ts` olha os dois, e o HTML é cortado pelo parser do navegador (nunca por regex
sobre a marcação): o primeiro filho do corpo que é — ou contém — um `blockquote`, ou cuja
primeira linha casa uma abertura de citação ("Em … escreveu:", "On … wrote:",
"-----Mensagem original-----", o bloco "De:" do Outlook). Texto puro segue a mesma regra, mais
o `>` clássico.

Duas decisões de borda, com teste cada uma: mensagem **sem** citação não ganha botão nenhum; e
mensagem que é **só** citação não recolhe nada — esconder tudo deixaria o cartão vazio, que é
pior do que mostrar demais.

#### 5.3.5 — Dois achados que não eram da fase, e por que entraram

1. **A 13ª chamada sem fuso horário.** `formatTimestamp`, em `communications-shared.tsx`, era
   `toLocaleString("pt-BR", …)` **sem `timeZone`** — a mesma família que o doc 18 §2 corrigiu
   nos `format.ts` de página e que a Fase 0 corrigiu em outros 12 pontos. Sobreviveu por ter
   nascido depois, num arquivo novo. Não é estilo: as capturas provam a diferença — a mesma
   mensagem que aparecia às **19:40** aparece às **16:40** depois da correção, porque estava
   sendo exibida no fuso do navegador em vez do fuso do negócio.
2. **Anexo limpo não dizia que era limpo.** `ATTACHMENT_SCAN_LABEL.limpo` era string vazia: o
   ClamAV rodava de verdade, o veredito ficava gravado, e a tela mostrava só o tamanho do
   arquivo. A única verificação visível era a que dava errado. Agora o anexo mostra
   `tamanho · verificado`, e o entregável 3 ("anexos com o resultado real da verificação
   antivírus") passa a ser literal.

#### 5.3.6 — O achado que só a captura encontrou: não dava para ler e-mail em 360px

A medição do "antes" acusou cartões de mensagem com **5.725px** em 360px e **1.845px** em
768px. A causa não era o texto: a trilha de pastas (176px) mais a lista de threads (288px
fixos) consumiam a largura inteira, e **o leitor ficava fora da tela**. Em 360px não havia
como abrir e-mail nenhum — a tela desta fase, na largura mais estreita do critério, não
entregava a leitura que a fase existe para melhorar.

Corrigido no que qualquer cliente de e-mail faz em tela estreita: **uma coisa de cada vez**.
Abaixo de `lg`, a lista ocupa a largura toda; abrir um e-mail traz o leitor para a frente, com
"‹ Caixa" de volta. Acima de `lg`, nada muda. A trilha de pastas some abaixo de `md` (as
pastas continuam em telas maiores). Dois ajustes vieram da crítica das capturas depois disso:
o cabeçalho do leitor passou a **quebrar linha** (em 360px o assunto era espremido a zero
entre o "‹ Caixa" e o par status+Assumir — dava para ver que havia um e-mail aberto, não
qual), e o rodapé de ações também (o botão "Nota interna" era cortado pela borda).

Resultado medido, mesmo dado, mesmo banco, só o código mudando:

| Largura | Maior cartão — antes | Maior cartão — depois |
|---|---|---|
| 1440 | 208px | **166px** |
| 1024 | 267px | **183px** |
| 768 | 1.845px | **183px** |
| 360 | 5.725px | **219px** |

**Zero rolagem horizontal nas 28 capturas**, antes e depois.

#### 5.3.7 — Validação real

| Gate | Resultado |
|---|---|
| `pnpm typecheck` (9 pacotes) | limpo |
| `pnpm lint` | **0 erros** (140 warnings — o mesmo total desde a Fase 1) |
| `pnpm run format:check` | limpo (reprovou na primeira passada — armadilha nº 6 confirmada pela **quinta** fase seguida) |
| `pnpm --filter web verify:ds-css` | verde |
| `pnpm test` (recursivo) | `apps/api` 270/270 · `apps/web` **101/101** (+13) · `packages/design-system` 97/97 · `packages/db` 3/3 · `packages/integrations-security` 22/22 · `infra/keycloak` 4/4 · **`infra/temporal` 43/43** |
| `migrate-lifecycle.spec.ts` | `up()` e `down()` das **65** migrations, reais |
| Suíte e2e — **referência, árvore limpa** | **68 passed · 4 failed** (23,7 min) |
| Suíte e2e — **depois** | **69 passed · 4 failed** (21,3 min) |

**As três provas da fase, por camada:**

1. **Ingestão real** — `infra/temporal/test/imap-sync-real.spec.ts` monta um e-mail com **dois
   destinatários e um em cópia**, faz `APPEND` num Greenmail real, roda
   `syncCustomEmailConnection` de verdade (IMAP real, `mailparser` real, Postgres real) e
   confere as colunas: `from_address`, `from_name`, `to_addresses` (dois, na ordem, com o nome
   separado do endereço), `cc_addresses`, `bcc_addresses` **null** e `subject`.
2. **Regras de citação** — `email-quote.test.ts`, 9 testes: Gmail em português, Outlook, `>`,
   `blockquote`, e as duas bordas (sem citação; só citação).
3. **Tela** — `email-anatomy.spec.ts` (e2e, tenant próprio) prova De/Para/Cc na mensagem com
   cabeçalho, o aviso na mensagem sem cabeçalho, o "(sem assunto)" na lista, o contador de
   mensagens da conversa e o "…" abrindo o histórico citado. Mais 4 casos novos no teste
   unitário de `EmailQueueView`.

#### 5.3.7.1 — CI do PR

PR **#33** aberto contra a branch de integração, com os **11 jobs em `success` na primeira
tentativa** (`build`, `lint`, `typecheck`, `test`, `test-db`, `test-temporal`, `test-web`,
`sast`, `sca`, `secrets`, `iac-scan`), `container-scan` pulado por condição do workflow —
igual nas Fases 0, 1, 2 e 4. **`test-db` incluído**, que é o job que reprovou a Fase 4 pelo
segundo contador de migrations: desta vez os dois subiram juntos.

O merge está no §5.3.11.

#### 5.3.8 — Comparação com a referência: uma a mais no verde, e nenhuma regressão

| Spec | Referência | Final | O que é |
|---|---|---|---|
| `email-anatomy.spec.ts` (**nova**) | — | **✓** | os três entregáveis, na tela |
| `phase4-enrichment-and-contacts.spec.ts:156` | ✘ | ✘ | estrutural (D04, saldo Econodata) |
| `phase4-enrichment-and-contacts.spec.ts:336` | ✘ | ✘ | estrutural (mesma causa) |
| `phase4-visual.spec.ts:75` | ✓ | ✘ | **mesma causa estrutural** — a spec enriquece pela Econodata e depois espera "Organograma" na aba Hierarquia (`:122`); sem decisores, a aba mostra estado vazio. Repetida isolada, falha de novo pelo mesmo ponto. É a terceira falha herdada das Fases 0-2, que na referência desta fase passou |
| `cnpj-enrichment.spec.ts:20` | ✘ 31,1s | **✓** | contenção do host, provado (§5.3.8.1) |
| `phase1-profiles-and-user-lifecycle.spec.ts:99` | ✘ 4,0 min | **✓** | contenção do host, provado (§5.3.8.1) |
| `approvals-real-effect.spec.ts:225` | ✓ | ✘ 1,7 min | tempo sob carga — repetida a mesma seleção, **4/4 verdes em 2,9 min**. É a mesma spec cujo teto a Fase 4 já subiu uma vez (§5.4.9.1 item 3) |

**Nenhuma das quatro falhas finais toca o que esta fase mudou** — comunicações, e-mail,
migration 0067 — e as duas que mudaram de lado em relação à referência foram medidas, não
supostas.

#### 5.3.8.1 — Duas falhas da referência eram a máquina

| Spec | Referência | O que é |
|---|---|---|
| `phase4-enrichment-and-contacts.spec.ts:156` | ✘ | pré-existente (D04, saldo Econodata) |
| `phase4-enrichment-and-contacts.spec.ts:336` | ✘ | pré-existente (mesma causa) |
| `cnpj-enrichment.spec.ts:20` | ✘ 31,1s | **contenção** — provado |
| `phase1-profiles-and-user-lifecycle.spec.ts:99` | ✘ 4,0 min | **contenção** — provado |
| `phase4-visual.spec.ts:75` | ✓ | a terceira falha herdada das Fases 0-2 **passou** nesta referência |

As duas últimas foram medidas pelo método que a Fase 4 registrou no §5.4.12: repetir a **mesma
seleção**, com a árvore ainda limpa, e comparar a duração. `cnpj-enrichment` foi de 31,1s
(falha) para **23,5s** (passa) e `phase1-profiles` de 4,0 min (estouro de tempo) para
**23,6s** — as duas verdes, 2/2 em 47,7s. Duração caindo dessa ordem é contenção do host, não
código; o registro fica aqui para que a próxima fase não as trate como herança estrutural.

#### 5.3.9 — O que NÃO foi provado

- **A ingestão real não foi exercitada pela tela do produto.** O único caminho de entrada de
  e-mail é o polling IMAP, e ele passa por `resolvePublicHost` (guarda de SSRF, sem bypass por
  design): um servidor IMAP de teste só existe em endereço privado. A ingestão tem prova real
  própria (Greenmail, item 1 do §5.3.7); o que a e2e e as capturas usam é o **resultado**
  daquele caminho, semeado na forma exata em que ele grava.
- **O envio real por SMTP não foi exercitado.** Não há conexão de e-mail configurada no tenant
  CloudMountain do ambiente de dev, e o serviço recusa o envio sem uma (com erro real e
  visível, comportamento correto). A persistência do cabeçalho de saída está no código junto
  com a do de entrada e tem cobertura de tipo, mas **não** foi rodada de ponta a ponta.
- **As 12 threads existentes continuam sem cabeçalho** — é a decisão D08, não uma pendência: a
  tela diz isso em cada mensagem, e o dado só aparece na próxima sincronização real da caixa.
- **A migration `0067` foi aplicada à mão no banco de desenvolvimento**, porque `migrate:up`
  não roda lá (§5.3.1). No banco de teste ela roda pelo caminho normal.
- **A thread de demonstração ficou no CloudMountain.** Uma thread e três mensagens
  (`f3a01000-…`), semeadas para a prova visual antes/depois. Entra na limpeza dos registros de
  teste que a Fase 8 já tem no escopo (D05).

#### 5.3.10 — Observações que atravessam para as fases seguintes

1. **Próximo número de migration livre: `0068`.** O bloqueio do banco de dev continua
   (`0064_master_email` de outro programa); o procedimento é o mesmo: numerar, aplicar o DDL à
   mão no dev, rodar `migrate:test:up` no de teste, e atualizar **os dois** contadores.
2. **`pnpm test` recursivo roda a suíte e2e junto.** O pacote `e2e` tem `test: playwright
   test`, então o gate recursivo leva ~25 min a mais e roda a e2e **sem** o
   `CMCRM_API_URL_BASE` da referência — nessa rodada, `ai-agents.spec.ts` falhou em 133ms, o
   que é assinatura de destino errado, não de defeito. A execução de referência e a final
   precisam ser feitas **à parte**, com a env explícita do §6.
3. **A tela de e-mail agora tem modo estreito.** Abaixo de `lg`, lista e leitor se alternam.
   Qualquer spec que espere ver os dois ao mesmo tempo precisa de viewport ≥ 1024px.
4. **`null` vs `[]` é um padrão de dado, não um detalhe desta tabela.** Toda coluna nova que
   possa existir "vazia" e "desconhecida" ao mesmo tempo deveria distinguir as duas — foi o que
   permitiu a tela ser honesta sobre as threads antigas sem nenhum campo extra de controle.
5. **Formatador de data novo não nasce sem fuso.** `formatEventDateTimeLong` entrou em
   `shared/datetime.ts` (data completa com ano + hora, sem segundos) porque o cabeçalho de
   e-mail precisava disso; toda data de tela deve sair de lá, e a 13ª chamada solta encontrada
   nesta fase mostra que a família ainda reaparece em arquivo novo.


#### 5.3.11 — Merge e revalidação da base

PR **#33** mergeado na branch de integração com autorização do dono (commit de merge
`7c953ba`) — **não** em `master`, que segue seis fases atrás. A **CI da própria branch de
integração** fechou os 11 jobs em `success` no commit de merge (`build`, `lint`, `typecheck`,
`test`, `test-db`, `test-temporal`, `test-web`, `sast`, `sca`, `secrets`, `iac-scan`), com
`container-scan` pulado por condição do workflow, igual nas Fases 0, 1, 2 e 4. **Gate
confirmado, não presumido.**

Base revalidada **depois** do merge, já com a Fase 3 dentro:

| Gate | Resultado |
|---|---|
| `pnpm typecheck` | limpo |
| `pnpm lint` | 0 erros (140 warnings) |
| `pnpm run format:check` | limpo |
| `apps/api` | 270/270 |
| `apps/web` | 101/101 |
| `packages/db` | 3/3 |
| `packages/design-system` | 97/97 |
| `packages/integrations-security` | 22/22 |
| `infra/keycloak` | 4/4 |
| `infra/temporal` | 43/43 |
| Raio de impacto e2e (e-mail, fila de comunicações, login e navegação/responsividade) | **9/9** |

**O raio de impacto precisou de duas rodadas, e a diferença foi medida.** Na primeira,
`login.spec.ts` falhou; isolado, ele passa em **4,3s**. Repetida a MESMA seleção sem tocar em
nada: **9/9 em 2,1 min**, contra 2,6 min da rodada que falhou. É o método do §5.4.12 outra
vez — quando a duração cai e o conjunto fecha verde, o que mudou foi a máquina, não o
código. Vale notar o agravante desta seleção em particular: ela concentra **três** specs que
autenticam contra o mesmo realm em sequência, e o Keycloak impõe 60s de espera a duas falhas
seguidas do mesmo usuário (`minimumQuickLoginWaitSeconds`).

---

### 5.4 — Fase 4: Empresa por CNPJ

#### 5.4.0 — O enunciado descrevia um sistema que não existe mais (armadilha nº 10, pela quarta vez)

O prompt desta fase abre dizendo que "hoje o cadastro é digitação manual" e pede o
`FileDropzone` "que já existe no design system, **nunca usado**". Conferido contra o código
real antes de planejar qualquer coisa, nada disso era verdade:

1. **O `FileDropzone` já era usado** — em `DocumentsPanel.tsx` e `ImportCompaniesDialog.tsx`,
   desde a Fase 3 do doc 14.
2. **O cadastro já não era digitação manual.** `CnpjEnrichmentField` existe desde a Fase 15
   do doc 12, é usado nos DOIS cadastros reais (wizard de Setup e Empresa do CRM), valida o
   dígito verificador localmente, consulta a BrasilAPI ao sair do campo, mostra prévia e
   preenche a razão social. O entregável 2 inteiro já estava feito.
3. **O envio do cartão CNPJ também já existia** — só que atrás de um `<input type="file">`
   escondido sob um botão "Enviar documento", com os dois caminhos (PDF direto e imagem por
   OCR no Temporal) ligados de ponta a ponta.
4. **A situação cadastral já era sinalizada** — mas só na LISTA de empresas
   (`CompaniesPage`, coluna "Situação cadastral", `Badge variant="danger"` via
   `isIrregularRegistration`).

O que **de fato** faltava, e é o que esta fase fez:

- o cartão CNPJ ir para o `FileDropzone` (arrastar-soltar, nome do arquivo, progresso,
  tentar de novo) em vez do input escondido;
- o dígito inválido **falar** — a validação local existia, mas só decidia em silêncio se
  valia consultar: quem digitasse errado não recebia nem consulta nem erro;
- **todo o entregável 3**, que não existia em nenhuma forma: o quadro de sócios (`qsa`) vinha
  na mesma resposta da BrasilAPI e era **descartado** pelo cliente;
- o nome fantasia como apelido (não havia coluna para ele) e a situação sinalizada também na
  prévia do cadastro — onde ela pintava de amarelo tudo que não fosse "ATIVA", enquanto a
  lista pintava a mesma empresa de vermelho dois minutos depois.

#### 5.4.1 — Os onze CNPJs, e uma divergência que não deu para fechar

O critério pede "os onze CNPJs reais já validados (quatro do dono, Seara, a holding e seis
filiais, duas delas baixadas)". **Os quatro do dono não existem em lugar nenhum acessível**:
não estão no repositório, não estão no Artifact e não estão no banco — o tenant CloudMountain
não tem uma única empresa com `tax_id` preenchido (verificado por consulta SQL). Eles foram
validados no inventário, fora do sistema.

O conjunto foi remontado com onze CNPJs reais, cada um consultado de verdade ao montar a
fase, escolhidos por **provarem uma regra** e não por serem conhecidos:

| CNPJ | Razão social | O que prova |
|---|---|---|
| `02.914.460/0001-50` | SEARA ALIMENTOS LTDA | sócio pessoa jurídica NACIONAL → grupo pela holding |
| `46.294.688/0001-60` | SEARA HOLDING LTDA | sócio no EXTERIOR (JBS Luxembourg) → **não** cria grupo |
| `02.914.460/0002-31` | SEARA (Itajaí) | mesma raiz + **BAIXADA** |
| `02.914.460/0003-12` | SEARA (Itajaí) | mesma raiz |
| `02.914.460/0004-01` | SEARA (Seara/SC) | mesma raiz |
| `02.914.460/0005-84` | SEARA (Seara/SC) | mesma raiz + **BAIXADA** |
| `02.914.460/0006-65` | SEARA (Seara/SC) | mesma raiz |
| `02.914.460/0007-46` | SEARA (Jaraguá do Sul) | mesma raiz |
| `33.000.167/0001-01` | PETROLEO BRASILEIRO S A PETROBRAS | fantasia "PETROBRAS - EDISE" é apelido, não nome |
| `47.960.950/0001-21` | MAGAZINE LUIZA S/A | S.A. sem holding no quadro público (o motivo da Fase 9) |
| `06.947.283/0001-60` | GOOGLE INTERNATIONAL LLC | pessoa jurídica estrangeira registrada aqui (município `EXTERIOR/EX`) |

Mais os dois casos de erro, que precisam ser **distintos** para provarem coisas distintas:
`33.000.167/0001-02` (dígito verificador inválido — 400, e a consulta externa nunca chega a
acontecer) e `99.999.999/0001-91` (dígito **válido**, CNPJ inexistente — 404 real da Receita).

**Achado ao montar o conjunto**: `46.294.688/0001-60` **é** a SEARA HOLDING. O plano
(§3 A03) descrevia `46294688` como "a raiz para a qual a Seara aponta" — e é: o QSA da Seara
Alimentos traz `SEARA HOLDING LTDA | 46294688 | Sócio`. A holding é a matriz dessa raiz.

Segundo achado, sem consequência prática mas registrado porque contraria o senso comum: o
estabelecimento de ordem `0001` da Seara Alimentos é publicado pela Receita como **FILIAL**,
não como matriz.

#### 5.4.2 — As quatro regras, e por que a ordem entre elas é a regra mais importante

As regras vivem em `apps/api/src/modules/cnpj-enrichment/economic-link.ts`, como funções
puras — sem banco, sem rede — justamente para poderem ser provadas uma a uma
(`test/unit/economic-link-rules.spec.ts`, 18 testes).

1. **Raiz igual → mesma empresa, nunca grupo.**
2. **Sócio pessoa jurídica nacional → grupo com a holding como cabeça.**
3. **Sócio no exterior → sem grupo.**
4. **Sócio pessoa física em comum → sugestão, a confirmar por gente.**

**A ordem não é estilística.** Uma filial da Seara tem a Seara Holding no quadro de sócios
*exatamente como a matriz tem*. Se a regra 2 fosse avaliada antes da 1, o sistema criaria um
grupo econômico para juntar dois estabelecimentos da mesma empresa — que é literalmente o que
o entregável 3 proíbe na primeira linha. Há um teste dedicado a isso.

Sobre o achado **A04**, que era o risco real: o sócio estrangeiro tem o **mesmo formato de 8
dígitos** de uma raiz nacional (`38036569`, JBS Global Luxembourg). A classificação nunca
olha o tamanho: decide por qualificação ("Sócio Pessoa Jurídica Domiciliado no Exterior") e
por país (`pais`/`codigo_pais`), com o `identificador_de_socio` da Receita como terceiro
critério e o formato do documento como último. Há teste para cada um dos discriminadores
isoladamente — inclusive para o caso de o país vir sem a qualificação e vice-versa.

Sobre o **A03**: o CNPJ da holding é **montado** (raiz + `0001` + os dois dígitos calculados)
e validado antes de virar consulta. `matrizCnpjFromRoot("46294688")` → `46294688000160`, que
é a SEARA HOLDING de verdade.

A regra 4 **não ganhou botão**, deliberadamente: sociedade entre pessoas não prova controle, e
transformá-la num clique a tornaria fato do CRM na prática. Ela aparece como texto, nomeando
as empresas envolvidas. Vale notar o que o dado é: a Receita publica o CPF do sócio
**mascarado** (`***912137**`), então ele serve para comparar duas empresas entre si e não
identifica ninguém.

#### 5.4.3 — Onde o nascimento com grupo mora, e por quê

`POST /economic-groups/from-cnpj` cria a empresa, cadastra a holding (se ela ainda não for
empresa do tenant), cria o grupo (se ainda não houver um com aquela cabeça) e vincula as duas
— reaproveitando `CompaniesService.create`, `EconomicGroupsService.create` e `linkCompany`,
todos já provados.

Ficou no módulo de **grupos econômicos**, e não no de empresas, por arquitetura e não por
gosto: `EconomicGroupsModule` já importa `CompaniesModule` (é ele quem escreve
`companies.economic_group_id`), e pôr o fluxo do outro lado criaria a dependência circular que
o doc 10 §2 item 3 evita no projeto inteiro. O projeto não usa `forwardRef` em lugar nenhum, e
esta fase não foi inaugurar o primeiro.

A leitura (`POST /companies/cnpj-analysis`) ficou em Empresas, que é a dona de `companies` —
ela precisa comparar com o que já está cadastrado.

#### 5.4.4 — A migration teve de pular dois números, e o motivo importa

`0064` **não pôde ser usada**: `pnpm --filter db migrate:up` falha no banco de desenvolvimento
com `corrupted migrations: previously executed migration 0064_master_email is missing` —
**antes de qualquer alteração desta fase** (provado removendo o arquivo novo e rodando de
novo). O banco de dev foi migrado por branches de outro programa (doc 14, Fases 9 e 10:
`0064_master_email` e `0065_readai_calendar_match`) que **não estão** na cadeia do doc 19.

A migration virou `0066`, o DDL foi aplicado no banco de dev e no de teste, e o registro
gravado em `kysely_migration`. O ciclo `up()`/`down()` é provado de verdade pelo
`migrate-lifecycle.spec.ts` (que também teve seu contador atualizado, 63 → 64).

**Isto atravessa para a Fase 3**, que tem migração aditiva (D08): ela vai bater no mesmo
bloqueio, e o número livre a partir daqui é `0067`.

As três colunas são aditivas: `trade_name` (o apelido), `cnpj_root` (a raiz de 8 dígitos, com
índice — a alternativa `left(tax_id, 8)` não usa índice e erraria com o CNPJ formatado, que é
como o produto grava) e `partners` (o quadro de sócios). A raiz foi retroalimentada para as
**307 empresas** que já tinham CNPJ, por derivação do próprio `tax_id` — sem isso, a regra
"raiz igual" só valeria para cadastros novos, em silêncio.

#### 5.4.5 — A pendência mais valiosa da Fase 2, medida e corrigida

O §5.2.10 deixou registrado, com evidência, que cada login da suíte gerava uma tentativa de
autenticação **falha**. Medido nos eventos do próprio Keycloak durante a execução de
referência desta fase:

| Evento | Contagem na janela da execução |
|---|---|
| `LOGIN` | **78** |
| `LOGIN_ERROR` / `invalid_user_credentials` | **78** |

Exatamente 1:1 — uma falha de autenticação para cada login bem-sucedido.

Corrigido: **49 ocorrências em 36 arquivos** de spec passaram a preencher os dois campos e
clicar uma vez. O helper `e2e/tests/helpers/login.ts` — que a Fase 2 apontou como o lugar
certo — ganhou `entrarComCredencial(page, email, senha)`, com a medição registrada no próprio
comentário, para que a spec seguinte não reintroduza o padrão.

#### 5.4.6 — O achado que só a captura encontrou: o diálogo não tinha teto

Com o `FileDropzone` e o painel de vínculo dentro dele, o diálogo "Nova empresa" passou a ser
mais alto que a janela e o botão "Criar empresa" saiu da viewport — a spec parou com
`element is outside of the viewport` depois de tentar rolar.

A causa não era da tela: **`Dialog` não tinha limite de altura nenhum**. Qualquer diálogo que
crescesse vazaria igual, e a medição do "antes" prova que já vazava: em 1024px o diálogo tinha
**792px numa janela de 768px**, e em 360px o botão de confirmar já estava fora da viewport
antes desta fase. Corrigido no componente (`max-h-[calc(100dvh-2rem)] overflow-y-auto`), o que
vale para os diálogos das 25 rotas e não só para este.

#### 5.4.7 — Duas correções que vieram da crítica das capturas

1. **O CNPJ estava em quinto lugar** — depois de Nome, Tipo, Setor e Segmento, que são
   exatamente os campos que ele preenche. Quem seguia o formulário na ordem digitava à mão
   tudo o que a Receita entrega de graça; em 360px o painel de vínculo não aparecia na
   primeira dobra. O CNPJ subiu para o topo.
2. **A prévia pintava BAIXADA de amarelo** enquanto a lista pintava de vermelho. Agora as
   duas usam `isIrregularRegistration`, a mesma régua.

#### 5.4.8 — Credencial Econodata no CloudMountain (D06)

Cadastrada em `integration_settings`, tenant CloudMountain, `enabled = true`. A chave **nunca
foi manuseada em claro**: o que se copiou foi o `secret_ciphertext` já cifrado de um tenant
onde ela existia (os efêmeros que a suíte cria), com a mesma chave de cifra da instalação —
então o blob segue decifrável por `loadEconodataKey` sem ter passado por lugar nenhum onde
pudesse vazar.

**Nenhuma consulta paga foi feita** (D04). Habilitar a credencial não dispara consulta: a
única chamada que o produto faz sozinho com ela presente é `fetchBalance`, que o próprio
cliente mede como gratuita (`X-Tokens-Charged: 0`).

#### 5.4.9 — Validação real

| Gate | Resultado |
|---|---|
| `pnpm typecheck` (9 pacotes) | limpo |
| `pnpm lint` | **0 erros** (140 warnings, o mesmo total desde a Fase 1) |
| `pnpm run format:check` | limpo (reprovou na primeira passada — armadilha nº 7 confirmada pela **quarta** fase seguida) |
| `pnpm --filter e2e-production exec tsc --noEmit` | limpo |
| `pnpm --filter web verify:ds-css` | verde |
| `pnpm --filter api test` | **270/270** (+18 novos: as regras de vínculo) |
| `pnpm --filter web test` | **88/88** |
| `migrate-lifecycle.spec.ts` | `up()` e `down()` das **64** migrations, reais |
| Suíte e2e — **referência, árvore limpa** | **65 passed · 6 failed** (25,0 min) |
| Suíte e2e — **depois** | **69 passed · 3 failed** (24,1 min) |

**Comparação — três falhas recuperadas, nenhuma regressão, e o melhor resultado da cadeia:**

| Spec | Referência | Depois | O que é |
|---|---|---|---|
| `login.spec.ts` | ✘ 30,4s | **✓ 4,2s** | recuperado (§5.4.5). Estava preso na tela de TOTP; sem a falha de autenticação a mais, o login inteiro passou a caber no tempo |
| `mfa-totp.spec.ts` | ✘ 2,0 min | **✓ 20,9s** | recuperado, mesma causa |
| `phase1-profiles-and-user-lifecycle.spec.ts` | ✘ 4,0 min | **✓ 28,5s** | recuperado (§5.4.9.1) — `networkidle` trocado por condição determinística |
| `approvals-real-effect.spec.ts` (itens de ação) | ✓ | ✓ | caiu uma vez numa execução intermediária, por teto de tempo dentro da faixa normal; teto ajustado |
| `phase4-cnpj-company-birth.spec.ts` (**nova**) | — | **✓** | os onze CNPJs, os dois erros, e o cadastro real pela tela |
| `phase4-enrichment-and-contacts.spec.ts:156` | ✘ | ✘ | pré-existente (D04, saldo Econodata) |
| `phase4-enrichment-and-contacts.spec.ts:336` | ✘ | ✘ | pré-existente (mesma causa) |
| `phase4-visual.spec.ts:75` | ✘ | ✘ | pré-existente, efeito colateral — sem decisores enriquecidos, a aba Hierarquia mostra estado vazio |

As três que sobraram são **exatamente** as três com que as Fases 0, 1 e 2 terminaram, e pela
mesma causa: a conta Econodata tem 310 tokens e uma busca completa custa ~14.845 (D04). **Não
dava para torná-las verdes sem consumo pago** — a mensagem que a suíte colhe é literal:
"saldo de tokens insuficiente na conta Econodata para esta consulta — nada foi debitado e
nenhum dado foi entregue". Elas voltam ao verde quando a Fase 9 destravar, não antes.

#### 5.4.9.1 — Duas correções na suíte que não eram desta fase, e por que entraram

A execução de **referência** teve **6** falhas, não as 3 herdadas. As três a mais —
`login.spec.ts`, `mfa-totp.spec.ts` e `phase1-profiles-and-user-lifecycle.spec.ts` — travavam
na tela de TOTP com "Test timeout exceeded". Entraram no escopo porque a pendência que a fase
já ia corrigir (o duplo submit) era candidata declarada a explicá-las, e medir isso exigia
consertar.

1. **O duplo submit era mesmo parte da causa.** Com uma submissão só, `login.spec.ts` foi de
   30,4s (falha) para **4,2s** e `mfa-totp` de 2,0 min (falha) para **20,9s** — não é margem
   de sorte, é uma ordem de grandeza. O realm impõe 60s de espera a duas falhas do mesmo
   usuário em menos de 1s (`minimumQuickLoginWaitSeconds`), e era isso que a suíte pagava.
2. **`phase1-profiles` era outra coisa.** Ela passava **isolada em 28s** e estourava os 240s
   dentro da suíte completa. A espera que não convergia era
   `waitForLoadState("networkidle")`: o App Shell mantém uma conexão de eventos aberta, então
   a rede nunca fica ociosa — isolada, a página do Keycloak ainda não montou o shell e o
   `networkidle` acontecia por acaso. Trocado pela corrida entre os dois desfechos reais do
   login (chegar no app, ou cair na troca de senha obrigatória).
3. **O teto de `approvals-real-effect` estava dentro da faixa normal.** 45s para uma execução
   que leva entre 39,2s e 52,0s conforme o provedor responde — medido em quatro execuções
   nesta fase. Subiu para 90s, com a medição escrita no lugar.



**Capturas** em 1440, 1024, 768 e 360, com login real de `inventario@cmcrm-dev.test` no
tenant CloudMountain: `~/e2e-runs/fase4/cnpj-antes/` e `~/e2e-runs/fase4/cnpj-depois/` — 16
capturas cada (lista de Empresas e o diálogo em três estados: vazio, CNPJ com holding, filial
baixada), por largura. **Zero rolagem horizontal nas 32 capturas.** Script:
`~/e2e-runs/fase4/capture-fase4.mjs`.

#### 5.4.9.2 — A CI reprovou o que a validação local aprovou, por um caminho novo

`test-db` falhou no PR com `expected 64 to be 63`. Existem **dois** testes contando as
migrations, e só um deles foi atualizado:

| Arquivo | Como guardava o número |
|---|---|
| `apps/api/test/migrations/migrate-lifecycle.spec.ts` | constante `EXPECTED_MIGRATIONS` |
| `packages/db/test/migrations-roundtrip.spec.ts` | **cravado dentro da asserção** (`toBe(63)`) |

A causa de não ter sido pego localmente é o que interessa: **`pnpm --filter api test` e
`pnpm --filter web test` não alcançam `packages/db`**. Rodei os dois filtros, e os dois
passaram. O gate de teste é `pnpm test`, recursivo — mesma classe de armadilha que
`pnpm lint` sem `format:check` já criou em quatro fases.

Corrigido, e o número saiu para uma constante nomeada nos dois lados. Rodando `pnpm test`
recursivo depois disso: `packages/integrations-security` 22/22, `infra/keycloak` 4/4,
`packages/db` 3/3, `packages/design-system` 97/97, `apps/api` 270/270, `apps/web` 88/88.

`infra/temporal` fica **42/43** neste host, com `imap-sync-real.spec.ts` em
`ECONNREFUSED 127.0.0.1:13143`: o Greenmail (servidor IMAP efêmero) nunca subiu aqui —
`docker ps -a` não tem o container. Não é regressão, e o job `test-temporal` da CI, que sobe
o serviço, passa.

#### 5.4.10 — O que NÃO foi provado

- **Os quatro CNPJs do dono.** Não estão no repositório, no Artifact nem no banco (o
  CloudMountain não tem uma empresa sequer com `tax_id`). O conjunto de onze foi remontado
  com CNPJs reais que provam cada regra, e a divergência está no §5.4.1 em vez de silenciada.
- **O caminho de OCR de imagem não foi exercitado nesta fase.** A spec usa o cartão CNPJ em
  **PDF** (texto real extraído por `pdfjs`, determinístico e sem custo). O caminho de imagem
  chama a OpenAI de verdade, por job no Temporal, e custa dinheiro a cada execução da suíte —
  o código é o mesmo desde a Fase 2 do doc 14 e não foi tocado aqui; o que mudou foi só quem
  entrega o arquivo (o `FileDropzone` no lugar do input escondido).
- **A regra 4 (sócio pessoa física em comum) tem prova unitária, não e2e.** Provocá-la de
  ponta a ponta exigiria duas empresas reais que compartilhem um sócio pessoa física e que
  não compartilhem raiz nem holding — não encontrei um par assim entre os onze sem inventar
  dado. O veredito, a comparação e o texto estão cobertos em `economic-link-rules.spec.ts`.
- **A credencial Econodata foi cadastrada, mas nenhuma consulta paga foi feita** (D04). O que
  se provou é que o blob cifrado está no tenant e é o mesmo que `loadEconodataKey` decifra;
  que a chave funciona **contra o provedor** continua provado só nos tenants efêmeros de onde
  ela veio.
- **A migration `0066` foi aplicada à mão no banco de desenvolvimento**, porque `migrate:up`
  não roda lá (§5.4.4). No banco de teste ela roda pelo caminho normal, e o
  `migrate-lifecycle` prova `up()` e `down()`.

#### 5.4.11 — Observações que atravessam para as fases seguintes

1. **O buraco de numeração das migrations é a herança operacional mais concreta desta fase.**
   `migrate:up` falha no banco de dev por migrations de outro programa (doc 14, Fases 9 e 10)
   que não estão nesta cadeia. Próximo número livre: **0067**. A Fase 3 tem migração aditiva
   e vai bater exatamente nisso.
2. **"Test timeout exceeded" continua não sendo falha de asserção.** Pela segunda fase
   seguida, o diagnóstico certo veio de medir a duração das execuções que PASSARAM. Aqui foram
   39,2s / 49,2s / 52,0s contra um teto de 45s — o teto estava *dentro* da faixa normal.
3. **`networkidle` não converge no App Shell.** A conexão de eventos fica aberta, então a rede
   nunca fica ociosa: a espera só funciona por acaso, quando o shell ainda não montou. Doze
   arquivos ainda usam `networkidle` e nenhum deles falhou — mas quando um falhar, é aqui que
   se olha primeiro.
4. **O `Dialog` agora tem teto de altura.** Diálogo alto rola dentro de si em vez de vazar da
   janela. Isso muda onde o botão de confirmar aparece nas capturas de qualquer tela com
   diálogo — não é regressão.
5. **A anatomia do dado público do CNPJ está mapeada e testada**, e a Fase 9 (grupo econômico
   de S.A.) herda isso pronto: o que falta lá é exatamente o que o QSA **não** publica —
   controlador de sociedade anônima —, e não a leitura do quadro de sócios.
6. **Não reintroduza o duplo submit de login.** `entrarComCredencial(page, email, senha)` está
   em `e2e/tests/helpers/login.ts` com a medição no comentário.
7. **O gate de teste é `pnpm test`, recursivo.** `--filter api` e `--filter web` deixam de
   fora `packages/db`, `packages/design-system`, `packages/integrations-security`,
   `infra/keycloak` e `infra/temporal` — e foi assim que a CI reprovou um número de migration
   que a validação local tinha aprovado (§5.4.9.2).
8. **`infra/temporal` fica 42/43 neste host** por falta do Greenmail (IMAP efêmero de teste),
   que nunca subiu aqui. É ambiente, não código: o job `test-temporal` da CI passa.
#### 5.4.12 — Merge e revalidação da base

PR **#32** mergeado na branch de integração com autorização do dono (commit de merge
`0a95c78`) — **não** em `master`, que segue cinco fases atrás. A **CI da própria branch de
integração** fechou os 11 jobs em `success` no commit de merge (`build`, `lint`, `typecheck`,
`test`, `test-db`, `test-temporal`, `test-web`, `sast`, `sca`, `secrets`, `iac-scan`), com
`container-scan` pulado por condição do workflow, igual nas Fases 0, 1 e 2. **Gate confirmado,
não presumido.**

Base revalidada **depois** do merge, já com a Fase 4 dentro:

| Gate | Resultado |
|---|---|
| `pnpm typecheck` | limpo |
| `pnpm lint` | 0 erros (140 warnings) |
| `pnpm run format:check` | limpo |
| `apps/api` | 270/270 |
| `apps/web` | 88/88 |
| `packages/db` | 3/3 |
| `packages/design-system` | 97/97 |
| `packages/integrations-security` | 22/22 |
| `infra/keycloak` | 4/4 |
| `infra/temporal` | **43/43** |
| Raio de impacto e2e (7 specs de identidade, navegação, CNPJ e grupos) | **14/14** |

**O `infra/temporal` fechou 43/43 pela primeira vez neste host.** A falha que sobrava
(`imap-sync-real`, `ECONNREFUSED 127.0.0.1:13143`) era o Greenmail — servidor IMAP efêmero que
a spec espera encontrar de pé e que **nunca havia subido no `cmcrm-dev-01`**: a CI o declara
como service container do job e localmente ninguém tinha replicado. Subido com a mesma imagem
e as mesmas opções do workflow (`greenmail/standalone:2.1.3`, portas 13025/13143), a spec
passa. A partir daqui, `pnpm test` recursivo é verde de ponta a ponta no host de
desenvolvimento — o ponto cego era de ambiente, e fechou.

**Uma observação sobre medir sob carga.** A primeira execução do raio de impacto acusou duas
falhas (`cnpj-enrichment` e `mfa-totp`) que a suíte completa tinha dado verdes minutos antes.
Repetido o **mesmo** conjunto, sem tocar em nada: **14/14 em 3,7 min**, contra 5,4 min da
rodada que falhou. A diferença era o host — o `pnpm test` recursivo e o `infra/temporal`
tinham acabado de rodar ali, junto com os dev servers. Vale como método: antes de atribuir uma
falha ao código, repita a MESMA seleção e compare a duração; quando ela cai um terço, o que
mudou foi a máquina, não o diff.
---

### 5.5 — Fase 5: Análise de IA

#### 5.5.0 — O enunciado descrevia o sintoma certo pela causa errada (armadilha nº 9, pela sexta vez)

O prompt pede três coisas e dá três números. Dois dos três se confirmaram na medição desta
árvore; o do meio não — e a diferença importa, porque muda o que precisava ser consertado.

| O que o enunciado diz | O que a medição encontrou |
|---|---|
| campo de 320×66 dentro de um cartão de 880px | **confirmado**, com o cartão em 888px: `320×66` em 1440×900 |
| "a da direita tinha 1.339px contra 460px da esquerda" | as duas colunas mediam **exatamente igual** — 1278px cada. O grid tem `align-items: stretch`, então a caixa da coluna curta é esticada até a altura da linha. O desequilíbrio é de **conteúdo**: 320px à esquerda contra 1278px à direita, razão 3,99 |
| "era ela que fazia a PÁGINA inteira rolar" | **confirmado**: 519px de transbordo em 1440×900, 1070px em 360px, e 1703px em 360px com uma análise aberta |
| sugestões e análises prontas sem rolagem própria | **confirmado**: zero painéis com rolagem própria, em qualquer largura |

A consequência prática: medir "a altura das duas colunas", como o critério de aceite pede,
só diz alguma coisa se separar **caixa** de **conteúdo**. A caixa é sempre igual em duas
colunas e não prova nada; é o conteúdo que transborda. O script de medição desta fase reporta
os dois números.

#### 5.5.1 — Por que o campo tinha 320px, e por que a correção não é no design system

`Field` (`packages/design-system/src/components/Input/Field.tsx:15`) carrega `max-w-80` fixo:

```tsx
<div className={cx("flex max-w-80 flex-col gap-1.5", className)}>
```

São exatamente os 320px medidos. Os 66px vêm de `rows={3}` com `text-xs` (3 × 16 + `py-2` +
borda). Nada na tela de Análise de IA estava errado: ela usava o componente do jeito certo, e
o componente tem o padrão certo — para um nome ou uma data dentro de um diálogo, que é onde
`Field` aparece nas outras **29** telas que o usam.

Errado era herdar esse padrão no **único campo desta tela**, que é o que a pessoa veio fazer
aqui. Com 320px o próprio placeholder de exemplo ("compare o win rate deste ano com o do ano
passado, por trimestre") não cabia em uma linha.

Mexer no `max-w-80` do design system consertaria esta tela e mudaria 29 outras sem que
ninguém tivesse medido nenhuma delas. A correção fica na página: `className="max-w-none"`, que
`cx` resolve a favor de quem chama, porque ele usa `twMerge` — o último argumento vence
(`packages/design-system/src/utils/cx.ts`, decisão da Fase 15 do doc 12).

#### 5.5.2 — A tela passa a caber na altura, e só onde isso faz sentido

O App Shell rola dentro de `<main class="flex-1 overflow-y-auto">`
(`apps/web/src/pages/AppShellLayout.tsx:103`), não no documento. Uma tela que se declara
`lg:h-full lg:min-h-0` ocupa exatamente aquela altura, e a partir daí quem rola é quem ela
mandar rolar:

- a **coluna do resultado** ganha uma área rolante (`ai-analysis-result`) e o cartão do pedido
  fica fora dela, `shrink-0` — que é o que "campo ancorado" sempre quis dizer no comentário
  do componente, e não era verdade: com gráfico e tabela na tela, o campo ficava centenas de
  pixels abaixo da dobra e refinar exigia rolar de volta;
- a **lateral** (`ai-analysis-aside`) rola sozinha;
- cada lista de painel tem seu próprio teto (`max-h-*` + `overflow-y-auto`).

**Abaixo de `lg` a página volta a rolar, de propósito.** Empilhar duas áreas de rolagem
independentes numa tela de 360px troca uma rolagem legítima por duas armadilhas: o dedo
raramente acerta qual delas quer mover. O que a fase entrega em telas estreitas é o teto por
painel, que corta o transbordo pela metade sem inventar um modo novo de navegar. O padrão de
alternância da Fase 3 (`EmailQueueView`, `leitorNaFrente`) **não** se aplica aqui: lá as duas
colunas eram o mesmo assunto em dois passos (lista → leitor); aqui a lateral é apoio, e
escondê-la atrás de um botão tiraria da tela justamente o que responde "por onde começo?".

#### 5.5.3 — Salvar e agendar mudaram de coluna de dono

"Salvar esta análise como" e "Agendar este pedido como" moravam dentro do cartão do pedido.
Com o cartão ancorado, isso faria a barra fixa passar de ~150px para ~300px de altura — 40% da
área útil — exatamente no momento em que existe um resultado para ler.

Os dois blocos agem sobre **o resultado que está na tela**, não sobre o próximo pedido, então
foram para o rodapé do resultado, dentro da área rolante. Nenhum campo, id ou rótulo mudou:
`#save-name`, `#schedule-name`, `#schedule-cadence` e os botões "Salvar"/"Agendar" continuam
onde a `ai-analysis.spec.ts` os procura (ela passou em 31,2s na execução final).

#### 5.5.4 — A medição, antes e depois

Login real da conta de inventário, quatro larguras, dois estados
(`~/e2e-runs/fase5/capture-fase5.mjs`; capturas em `ia-antes/` e `ia-depois/`). "Conteúdo" é o
que os filhos da coluna de fato ocupam; "transbordo" é `main.scrollHeight − main.clientHeight`,
ou seja, quanto a página inteira rola.

**Estado inicial (tela recém-aberta):**

| Largura | Conteúdo esq. | Conteúdo dir. | Razão | Transbordo | Campo | Painéis rolantes |
|---|---|---|---|---|---|---|
| 1440 | 320 → **759** | 1278 → **984** | 3,99 → **1,30** | 519 → **0** | 320×66 → **854×96** | 0 → **2** |
| 1024 | 320 → **627** | 1278 → **984** | 3,99 → **1,57** | 651 → **0** | 320×66 → **438×96** | 0 → **2** |
| 768 | 320 → **350** | 1113 → **833** | 3,48 → **2,38** | 566 → **316** | 320×66 → **518×96** | 0 → **2** |
| 360 | 320 → **350** | 1294 → **833** | 4,04 → **2,38** | 1070 → **639** | 262×66 → **262×96** | 0 → **2** |

**Com uma análise aberta** (uma execução real do agente `analise-ia`, salva no tenant para que
as duas medições comparem a mesma coisa):

| Largura | Transbordo antes | Transbordo depois | Painéis rolantes |
|---|---|---|---|
| 1440 | 519 | **0** | 3 |
| 1024 | 651 | **0** | 3 |
| 768 | 1204 | **954** | 2 |
| 360 | 1703 | **1272** | 2 |

Em 1440 e 1024 a página deixou de rolar: **zero**. Em 768 e 360 ela rola menos — 44% e 40% a
menos com o resultado aberto — e isso é o teto por painel funcionando, não a tela cabendo.
Rolagem horizontal do documento: **0px em todas as oito medições**, antes e depois.

O campo saiu de 37% da largura útil do cartão para **>99%** (854 de 856 em 1440), e de 66 para
96px de altura.

#### 5.5.5 — A prova que fica no repositório

`e2e/tests/ai-analysis-geometry.spec.ts` (**nova**) mede os três entregáveis na tela real, com
login real e org criada pelo bootstrap:

1. o campo ocupa mais de 95% da largura útil do cartão, tem mais de 320px e ao menos 90px de
   altura, e está `toBeInViewport()` sem rolar nada — que é o teste do "ancorado";
2. o transbordo do `<main>` é ≤ 1px em 1440×900 **e em 1024×700**. A segunda largura é a
   escolha que dá força à prova: é a menor área em que a tela ainda usa duas colunas, e a
   galeria de análises prontas sozinha (catálogo do backend, sempre presente) já é maior do
   que a altura disponível. Passar ali significa que a arquitetura contém a rolagem, não que
   havia pouco conteúdo;
3. a lateral e a galeria têm `overflow-y: auto` computado, a galeria rola de verdade
   (`scrollHeight > clientHeight`), e **rolar a lateral até o fim não move a página** — que é
   a definição operacional de "sem arrastar a página";
4. em 360px o campo continua ocupando a largura toda.

Roda em **7,5s**.

#### 5.5.6 — Um achado que esta fase não corrigiu, e a prova de que ele não é dela

O rótulo `1.000.000` do eixo Y do gráfico de barras aparece cortado ("000.000"). Medido:
o texto começa em **x=237** e a área do gráfico começa em **x=248** — ele transborda 11px à
esquerda e o SVG o corta. Os rótulos de 7 caracteres ("250.000", 44px de largura) cabem; os de
9 ("1.000.000", 54px) não.

Provado que é **pré-existente**, pelo procedimento que o §5.3 já usou: `git stash` do diff da
fase, mesma medição, **x=237 igualmente**. A largura da coluna do resultado não muda com esta
fase (888px antes e depois), então o gráfico tem exatamente a mesma caixa.

Não foi corrigido aqui porque a causa é a largura reservada ao eixo em `MetricBarChart`, no
design system — o mesmo raciocínio do §5.5.1: consertar um número desta tela mexendo num
componente que outras telas usam, sem medir nenhuma delas, é trocar um defeito visível por um
risco invisível. **Fica para a Fase 6**, que é a fase que toca o design system por mandato.

#### 5.5.7 — Comparação com a referência

Referência tirada **antes de qualquer alteração**, com a árvore limpa, e execução final na
árvore que vai para o commit — as duas fora do gate recursivo, com
`CMCRM_API_URL_BASE=https://192.168.3.197:3000/api` (armadilha nº 1 do programa).

| Spec | Referência | Final | Leitura |
|---|---|---|---|
| `ai-analysis-geometry.spec.ts` (**nova**) | — | **✓** 7,5s | os três entregáveis, na tela |
| `ai-analysis.spec.ts` | ✓ | **✓** 31,2s | a análise real continua rodando, salvando e reabrindo |
| `phase4-enrichment-and-contacts.spec.ts:156` | ✘ | ✘ | estrutural (D04, saldo Econodata) |
| `phase4-enrichment-and-contacts.spec.ts:336` | ✘ | ✘ | estrutural (mesma causa) |
| `phase4-visual.spec.ts:75` | ✘ | ✘ | mesma causa estrutural (§5.3.8): sem decisores, a aba Hierarquia fica vazia |
| `mfa-totp.spec.ts:74` | ✘ 2,0 min | **✓** | contenção, provado (§5.5.7.1) |
| `cnpj-enrichment.spec.ts:20` | ✓ | ✘ 28,3s | contenção, provado (§5.5.7.1) |
| `phase1-profiles-and-user-lifecycle.spec.ts:99` | ✘ 4,0 min | ✘ 4,0 min | **não é contenção** (§5.5.7.1) |

**Referência: 68 passed · 5 failed (27,1 min). Final: 69 passed · 5 failed (24,7 min).** Uma a
mais no verde — a spec nova — e o mesmo número de falhas, com uma troca entre as duas specs
que este programa já conhece por nome.

#### 5.5.7.1 — Duas das três eram a máquina; a terceira mudou de classificação

Repetida a MESMA seleção isolada, na árvore final, com o host frio (load 2,68 contra 6,89 no
instante em que `cnpj-enrichment` caiu):

| Spec | Na suíte | Repetida isolada | Veredito |
|---|---|---|---|
| `cnpj-enrichment.spec.ts:20` | ✘ 28,3s | **✓ 25,6s** | contenção |
| `mfa-totp.spec.ts:74` | ✘ 2,0 min (na referência) | **✓ 10,1s** | contenção — de 2,0 min para 10,1s |
| `phase1-profiles-and-user-lifecycle.spec.ts:99` | ✘ 4,0 min | **✘ 4,0 min** | **reprodutível** |

As duas primeiras seguem o padrão que o §5.3.8.1 descreveu: quando a duração desaba na
repetição, o que mudou foi a máquina, não o código. `mfa-totp` é a mesma spec cuja
intermitência a Fase 2 mediu em **27% (3 falhas em 11 execuções)**, sempre por timeout e nunca
por asserção.

**A terceira precisa de correção de registro.** O §5.3.8.1 classificou
`phase1-profiles-and-user-lifecycle.spec.ts:99` como contenção, e naquela medição era: 4,0 min
com falha → 23,6s passando. **Hoje não é.** Ela falha na referência (antes de qualquer linha
desta fase), falha na execução final e falha repetida isolada com o host frio — sempre em
4,0 min, sempre estourando o teto de 240s no **terceiro** login real da spec
(`loginReal`, linha 152), com `Target page, context or browser has been closed`.

Não é regressão da Fase 5 — está na referência, que é o que o critério de aceite compara. Mas
deixou de ser flutuação de máquina e virou falha estável, e ficar repetindo "é contenção"
porque uma vez foi seria exatamente o erro que o §5.3.8.1 ensinou a não cometer. **Fica como
pendência aberta, sem dono declarado**: a spec exercita criação de perfil, restrição de módulo
e desativação de usuário — nada que esta fase toque.

#### 5.5.8 — O que NÃO foi provado

1. **A tela em 768 e 360 continua rolando a página** — por decisão, não por omissão (§5.5.2). O
   que a fase mediu ali é redução de transbordo (−44% e −40% com resultado aberto), não
   ausência dele.
2. **A barra de navegação em 768px** ocupa 216 dos 768 pixels, expandida. É do App Shell, é
   pré-existente e é assunto da **Fase 7** (responsividade das 25 rotas) — não foi tocada.
3. **O estado com muitas conversas, salvas e agendadas** não foi medido com volume: o tenant de
   inventário tem 1 conversa, 1 análise salva e 0 agendamentos. Os tetos desses três painéis
   (`max-h-36`/`max-h-40`) foram dimensionados por cálculo, não por medição com dado real.

#### 5.5.9 — Observações que atravessam para as fases seguintes

1. **`Field` limita todo campo a `max-w-80`.** Quando um campo é o assunto da tela e não um
   item de formulário, o override é `className="max-w-none"` na página. Vale para a Fase 6,
   que vai encontrar isso de novo.
2. **Medir coluna é medir conteúdo, não caixa.** Em `grid`/`flex` com stretch, as caixas
   sempre têm a mesma altura e o número não significa nada.
3. **`h-full` na raiz da página é o contrato do App Shell** para telas que não devem rolar:
   quem rola é `<main>`, e uma tela que se declara `h-full` decide sozinha onde a rolagem mora.
4. **O rótulo do eixo Y do `MetricBarChart` corta em 9 caracteres** (§5.5.6) — pendência com
   dono declarado na Fase 6.
5. **`phase1-profiles-and-user-lifecycle.spec.ts:99` deixou de ser contenção** (§5.5.7.1):
   falha estável em 4,0 min, no terceiro login da spec. Sem dono ainda.
6. **`pgrep -f "playwright test"` casa com o próprio laço de espera** que o usa — um
   `until ! pgrep -f "playwright test"` nunca termina, e a suíte parece estar rodando por
   tempo indeterminado depois de ter acabado. Use `pgrep -f "[p]laywright test"`.

---

#### 5.5.10 — Merge e revalidação da base

**PR #34**, base `eng/fase-03-worker-identidade-dados-auditoria-qualidade` (a branch de
integração da cadeia — **não** `master`, que segue sete fases atrás e depende do PR #28, ainda
aberto). CI **11/11 verde** (`container-scan` em *skipping*, como nas fases anteriores),
confirmada por `gh pr checks` antes do merge, com autorização explícita do dono.

Merge em `7a910b5`. Base revalidada depois, com a árvore limpa:

| Gate | Resultado |
|---|---|
| `pnpm typecheck` | limpo nos 9 pacotes |
| `pnpm lint` | **0 erros** (140 warnings, o mesmo total desde a Fase 1) |
| `pnpm run format:check` | limpo |
| `pnpm --filter web verify:ds-css` | verde |
| Testes de unidade | **api 270/270 · web 101/101 · db 3/3** |
| Raio de impacto e2e (Análise de IA, navegação/responsividade, catálogo de padrões, estouro horizontal) | **10/10** |

O raio de impacto substitui a suíte completa aqui pela decisão do dono registrada em 12/08: a
suíte inteira roda na execução final da fase — que já rodou, em 69/5 — e na última fase do
programa. As duas specs de responsividade (`navigation-and-responsiveness` e
`phase1-overflow-check`) entram no raio porque esta fase mexeu em altura e rolagem, que é
exatamente o que elas medem.

---

### 5.6 — Fase 6: Padrão aplicado às demais rotas

#### 5.6.0 — Três coisas que o enunciado dizia e o código não confirmou (armadilha nº 9, pela sétima vez)

| O que o enunciado diz | O que a medição encontrou |
|---|---|
| "Leva 3 — PAINÉIS: Pipeline, Relatórios, Pipeline em risco, Qualidade dos dados" | **duas telas, não quatro.** "Pipeline em risco" e "Qualidade dos dados" não têm rota própria: são abas de `/app/reports`, e o menu aponta as duas para lá com um parâmetro `tab` (`shell/nav.ts:128` e `:134`, decisão 17 do doc 08, registrada em comentário no próprio arquivo). São 4 itens de menu sobre 2 arquivos |
| "Relatórios (1.585 linhas — a maior do sistema)" | **1.287 linhas** em `ReportsPage.tsx`. É de fato a maior *página* do produto — a segunda é `OpportunityDetailPage.tsx`, com 1.075 —, mas o número não bate. Com `ManualReportsPanel.tsx` (367) o diretório soma 1.654, o que também não é 1.585 |
| "o número que prova a conversão: rolagem horizontal do documento" | **já era zero antes de qualquer mudança**, nas 68 medições (17 rotas × 4 larguras). É um número que prova ausência de regressão, não presença de defeito — o defeito destas telas era outro (§5.6.1) |

A terceira linha mudou o que esta fase mede. Se o critério de aceite pedisse só a rolagem
horizontal, a fase fecharia com "0 → 0" em tudo e não teria provado nada.

#### 5.6.1 — O que o inventário mediu no lugar

Divergir não é um defeito que apareça numa tela: aparece na comparação entre elas. A medição
desta fase é por rota, com login real, nas quatro larguras
(`~/e2e-runs/fase6/capture-fase6.mjs`), e o que ela conta é **vocabulário**:

- **escala do `h1`** — as três telas de ficha usavam `text-[19px]`; as outras 22 rotas,
  `text-xl` (20px);
- **paddings de cartão fora da escala** de `foundations/layout.ts` — não "quantos paddings
  distintos", que não separa três valores do design system de três valores inventados, mas
  quantos deles não são nenhum dos declarados;
- **vocabulários de rótulo de bloco** — quantas combinações distintas de (tamanho, peso,
  caixa) os `h2`/`h3`/`h4` da tela usam;
- **transbordo do `<main>`** (`scrollHeight − clientHeight`), que é quem rola no App Shell, e
  a rolagem horizontal do documento.

**A régua não é o ideal, são as telas piloto.** Tarefas e Pessoas foram convertidas na Fase 0 e
são o padrão já aprovado pelo dono; toda comparação desta fase é contra elas, não contra um
número inventado aqui.

#### 5.6.2 — Leva 1: as quatro listas

Empresas, Oportunidades, Leads e Reuniões.

**Reuniões era a mais divergente das quatro**, e nenhum dos defeitos dela estava numa classe
errada — estavam em classes que ninguém tinha comparado: a moldura era `px-6 py-8` **sem** a
pilha (`flex flex-col gap-3.5`), então o espaço entre cabeçalho e tabela vinha de um `mb-6`
avulso — 24px onde as outras listas usam 14px; o cabeçalho alinhava por `items-center`, e as
outras por `items-start`, que é o que segura o botão no topo quando o subtítulo quebra em duas
linhas; e era a **única lista do sistema que não dizia quantos registros mostrava**.

**Duas datas sem fuso, na mesma família que o doc 18 e as Fases 0 e 3 já corrigiram três
vezes** (armadilha nº 19): `formatCreatedAt` local em `LeadsPage.tsx` e o `enrichedAt` de
`CompaniesPage.tsx`, ambos `toLocaleString`/`toLocaleDateString` sem `timeZone`, caindo no fuso
do navegador. Migradas para `formatEventDateTime` e `formatEventDate`.

**Estado vazio sempre com ação**, o entregável 3 da Fase 0, aplicado aqui: os cinco vazios sem
saída ganharam uma. Para isso os quatro diálogos de criação receberam o `triggerLabel` opcional
que `CreatePersonDialog` já tinha desde a Fase 0 — é o que deixa o vazio reusar **o mesmo**
diálogo do cabeçalho em vez de montar um segundo formulário igual, que é como as 18 telas
divergiram da primeira vez.

**Faixa de KPI em Empresas e Oportunidades**, derivada da lista **já carregada** — nenhuma
requisição nova, nenhum endpoint novo, exatamente a disciplina do §5.0.7. Em Oportunidades,
"Em risco" reusa `opportunityRiskLevel`, a mesma regra que já pinta o Badge da linha e do card
do Kanban: a faixa não pode discordar da linha que ela resume. "Sem próxima ação" conta só
entre as **abertas** — cobrar próximo passo de negócio ganho ou perdido não significa nada.
Leads e Reuniões **não** ganharam faixa: são listas pequenas no tenant real e uma faixa ali
seria anatomia por simetria, não por conteúdo.

**O toggle Tabela/Kanban saiu de dentro do `h1`.** Ele morava colado ao título, dentro do mesmo
`<div>`; `PageHeader` não aceita `children` — e é justamente isso que o fez existir. Passou a
ser o que sempre foi: uma **ação da rota**, ao lado de "+ Oportunidade".

#### 5.6.3 — Leva 2: as três fichas, e o componente que estava triplicado

Empresa 360, Oportunidade e Grupo econômico.

**O achado da leva:** `AccountCard`, `ListRow` e `CardEmpty` estavam **triplicados
literalmente** — uma cópia em cada uma das três telas, com **23** usos de `AccountCard`, **29**
de `ListRow` e **13** de `CardEmpty` apontando para definições diferentes do mesmo componente.
E as três já tinham divergido: só a cópia do grupo econômico aceita `action` no cabeçalho, e só
a dela tem `onRemove` na linha. As três viraram uma
(`apps/web/src/shared/DetailCard.tsx`), com o superconjunto das props, e `AccountCard` passou a
ser um `SectionCard` de verdade.

O cabeçalho de ficha virou `PageHeader` **mantendo a superfície de cartão**
(`className={CARD_SURFACE + CARD_PADDING.confortavel}`): as três telas têm uma dock de abas logo
abaixo do título, e tirar a superfície faria o `h1` encostar nela. O que mudou foi a anatomia —
`eyebrow` ("Empresa", "Oportunidade", "Grupo econômico") passou a dizer **o que** você está
olhando, coisa que nenhuma das três dizia.

**A Empresa 360 exigiu um passo a mais.** Depois de converter o cabeçalho e os `AccountCard`
ela ainda media 2 paddings e 2 vocabulários de rótulo, enquanto as outras duas já mediam 1 de
cada. A diferença estava nos componentes de **aba** — `CompanyEnrichmentCard`,
`AccountIntelligencePanel` (dois blocos) e `CompanyHierarchyTab` —, que não são a página mas
aparecem nela. É o tipo de coisa que só a medição por rota encontra: olhando o arquivo da
página, ela estava convertida.

#### 5.6.4 — Leva 3: os painéis

Pipeline e Relatórios (com as abas Pipeline em risco e Qualidade dos dados).

No Pipeline, as **seis** `<section>` montadas à mão viraram `SectionCard`, e a faixa de
`StatTile` em grid virou `KpiRow`/`KpiCard` — a anatomia que a Fase 0 declarou obrigatória e
por onde esta tela nunca passou, incluindo o `String(data.openCount)` que os formatadores
unificados do §5.0.5 existem para não deixar acontecer.

Em Relatórios, **10 blocos** convertidos, 7 deles por estrutura: o padrão era regular demais
(superfície + `<h3>` de 11px maiúsculo) para justificar dez decisões diferentes de padding. A
regularidade é o motivo de a divergência ter durado tanto — dez cópias de algo parecido não
parecem dez decisões diferentes até alguém medir os paddings.

**Um achado real de fuso, e não era o mesmo dos outros.** `historySince` do Pipeline é um
`new Date(oldest).toISOString()` gerado pelo backend
(`apps/api/src/modules/analytics/stage-analytics.ts:242`) — um `timestamptz` de evento — e a
tela o formatava com `timeZone: "UTC"`. Não é o bug de "sem fuso nenhum" que a família anterior
tinha: é o **helper errado para o tipo de coluna**, e o efeito é o mesmo que o cabeçalho de
`shared/datetime.ts` descreve há três documentos — um evento das 21h em São Paulo aparece com a
data do dia seguinte. Migrado para `formatEventDate`.

**Uma regressão que o critério de aceite pegou.** Converter o `<li>` dos relatórios salvos em
`<section>` quebrou a `report-definitions.spec.ts`, que ancora em `locator("li")`. A lista **é**
uma lista: o `SectionCard` entrou **dentro** do `<li>` em vez de substituí-lo, o que preserva a
contagem que o leitor de tela anuncia. Achado pelo raio de impacto, não pela revisão do diff.

#### 5.6.5 — Leva 4: Administração e Minha conta

**Administração tem 18 rotas e um cabeçalho.** Todas passam por `AdminLayout`, então converter
o layout converteu as dezoito de uma vez. A divergência dele não era o `h1` — já era `text-xl`
— era a linha de contexto: `text-xs text-text-muted` contra o `text-[13px] text-text-soft` das
outras 23 rotas. Um pixel e um tom de diferença, na única superfície do produto onde ninguém
ia comparar lado a lado.

**A moldura do `AdminLayout` não virou `PAGE_FRAME`, de propósito.** Ela é
`px-4 py-6 lg:px-6 lg:py-8` — já responsiva — e `PAGE_FRAME` é `px-6 py-8` fixo. Trocar
apertaria a Administração em telefone para casar um número que não é o assunto desta fase; a
responsividade das 25 rotas é a Fase 7.

Nos cartões: **36 superfícies em 18 arquivos, com 6 paddings distintos**, o dominante sendo
`p-4` (20 das 36), que nunca esteve em escala nenhuma. 20 convertidos para `SectionCard` e 9
rótulos trazidos para a escala do design system.

**Declarado, não escondido:** em 16 desses cartões o rótulo ficou no **corpo** do `SectionCard`
em vez do cabeçalho do componente. Cada um tem uma estrutura de cabeçalho própria (`Badge`
inline no `h4`, rótulo em duas colunas, rótulo com parágrafo descritivo) e reescrever as
dezesseis para caberem em `title`/`actions` seria mexer na composição de dezesseis blocos sem
prova de que nenhum depende dela — o mesmo raciocínio com que o §5.5.1 decidiu **não** mexer no
`Field`. O que esta passada faz é o que dá para provar: a superfície entra na escala e o rótulo
entra na escala.

#### 5.6.6 — A dívida de lint do design system (entregável 5), paga e não escondida

O `eslint.config.js` da Fase 0 desligava duas regras dentro de `packages/design-system` e
escrevia o prazo no próprio comentário: *"Pago na Fase 6 (rollout nas demais rotas), que
reencosta nesses componentes com prova."*

Eram 10 achados: 8 `sonarjs/no-nested-functions` e 2 `sonarjs/pseudo-random`.

**Os 8 aninhamentos são todos a mesma forma**: um `setState(prev => prev.filter(...))` escrito
dentro de um `onClick` dentro de um `.map` dentro do componente — quatro níveis. A correção é a
mesma nos oito: a função que muda o estado sobe para o nível do componente e ganha nome. Não é
só apagar o aviso — `removerCorDoFiltro(value)` diz no ponto de uso o que o `prev.filter`
fazia, e o `useCallback` para de ser recriado a cada chip da lista. No `FileDropzone`, a IIFE
assíncrona que vivia dentro do `enqueue` virou `enviarEmSequencia`, e o `enqueue` voltou a ser
legível de cima a baixo: valida, enfileira, envia.

**Os 2 `Math.random()`** geravam id de elemento de UI. A Fase 0 já tinha verificado que nenhum
dos dois alimenta token, senha ou autorização — e continua verdade. Mesmo assim eles viraram
contador monotônico, e não por causa do lint: o `FileDropzone` usa o id para desempatar o
**mesmo** arquivo (mesmo nome, tamanho e data) adicionado duas vezes, e para isso um contador é
estritamente melhor que aleatoriedade — seis dígitos de base 36 tornam a colisão improvável, um
contador a torna impossível.

**A exceção foi removida do `eslint.config.js`** (26 linhas). Sem isso a dívida estaria
escondida, não paga: o total continuaria em 139 com as regras desligadas.

#### 5.6.7 — A outra pendência com dono nesta fase: o rótulo do eixo Y (§5.5.6)

A causa era uma linha: `<YAxis width={56}>` no `BarChart` do design system. Com `tickMargin={8}`
sobram **48px** de texto, e "1.000.000" mede **54**.

A correção **não** é aumentar o número fixo. Um `width` maior consertaria este gráfico e
encolheria todos os outros, inclusive os que mostram "12" e "45%" — trocaria um corte visível
num gráfico por um encolhimento invisível em todos, que é o mesmo raciocínio do §5.5.1. A
largura passou a sair do maior rótulo que o eixo vai de fato desenhar, com os mesmos `56` como
**piso**: nenhum gráfico fica mais apertado do que já era.

A conta mede também o valor 25% acima do máximo, porque **o maior tick não é o maior dado**: o
Recharts arredonda o domínio para cima, e nesse arredondamento o rótulo pode ganhar um dígito
(999.000 vira um eixo que termina em 1.000.000 — de 7 para 9 caracteres). É exatamente o caso
que produziu o defeito.

Medido na tela real (Relatórios › Relatório manual, gráfico de barra, 1440×900, login real),
com `git stash` para provar o antes:

| | rótulo `1.000.000` começa em | borda do SVG | veredito |
|---|---|---|---|
| antes | x=**246** | x=257 | transborda **11px** à esquerda, e o SVG corta |
| depois | x=**262** | x=257 | **5px de folga**, dentro do SVG |

Os 11px reproduzem exatamente o número que o §5.5.6 mediu na Fase 5, o que confirma que a causa
apontada lá era a certa.

**Custo declarado**: a área plotada foi de x=313 para x=329 — o eixo ganhou 16px e o gráfico
perdeu 16px de largura, e só nos gráficos cujo maior rótulo tem 9 caracteres.

#### 5.6.8 — A medição, antes e depois

17 rotas × 4 larguras = **68 medições** de cada lado, com login real da conta de inventário. O
"antes" foi tirado com a árvore da base restaurada (`git checkout 73ce704 -- production/apps/web
production/packages`), para que os dois lados fossem medidos pelo **mesmo** script.

| Rota | `h1` | paddings fora da escala | vocabulários de rótulo |
|---|---|---|---|
| tarefas *(régua)* | 20px → 20px | 0 → 0 | 0 → 0 |
| pessoas *(régua)* | 20px → 20px | 0 → 0 | 1 → 1 |
| empresas | 20px → 20px | 0 → 0 | 0 → 1 |
| oportunidades | 20px → 20px | 2 → 2 | 0 → 1 |
| leads | 20px → 20px | 0 → 0 | 0 → 0 |
| reuniões | 20px → 20px | 0 → 0 | 0 → 0 |
| empresa 360 | **19px → 20px** | **1 → 0** | 1 → 1 |
| oportunidade | **19px → 20px** | **1 → 0** | 1 → 1 |
| grupo econômico | **19px → 20px** | **1 → 0** | 1 → 1 |
| pipeline | 20px → 20px | **1 → 0** | **2 → 1** |
| relatórios | 20px → 20px | **1 → 0** | 1 → 1 |
| pipeline em risco | 20px → 20px | 0 → 0 | 0 → 0 |
| qualidade dos dados | 20px → 20px | **2 → 0** | **2 → 1** |
| admin (organização) | 20px → 20px | **2 → 1** | 1 → 1 |
| admin (usuários) | 20px → 20px | 0 → 0 | 0 → 0 |
| admin (pipelines) | 20px → 20px | **1 → 0** | 0 → 0 |
| minha conta | 20px → 20px | **1 → 0** | 1 → 1 |

Três números fecham a fase:

1. **Paddings fora da escala, somados: 13 → 3.**
2. **Vocabulários de rótulo de bloco no conjunto todo: 2 → 1.** Antes conviviam
   `11px/600/uppercase` e `13px/600/none`; agora só o segundo, que é o do `SectionCard`. Este é
   o número mais forte da fase, porque é o único que só existe *entre* telas.
3. **Escala de `h1`: as 17 rotas medidas usam a mesma.** Eram 14 em 20px e 3 em 19px.

**Rolagem horizontal do documento: 0px nas 68 medições, antes e depois** — sem regressão, e sem
defeito para corrigir (§5.6.0).

Os três paddings que sobram estão nomeados no §5.6.10 item 1.

Duas colunas da tabela merecem leitura ao contrário. **Empresas e Oportunidades foram de 0 para
1 vocabulário de rótulo**: elas não tinham bloco rotulado nenhum, e ganharam um — o
`SectionCard` da faixa de KPI. É ganho, não perda. E **Oportunidades continua com 2 paddings
fora da escala**: são o `p-2.5` do card do Kanban e um `1px`, os dois de componente, não de
escolha da página.

#### 5.6.9 — Validação real

Referência tirada **antes de qualquer alteração**, com a árvore limpa, e execução final na
árvore que vai para o commit — as duas fora do gate recursivo, com
`CMCRM_API_URL_BASE=https://192.168.3.197:3000/api` (armadilha nº 1 do programa). Load do host
no instante de cada disparo: **3,24** na referência e **2,86** na final.

| Gate | Resultado |
|---|---|
| `pnpm typecheck` | limpo nos 9 pacotes |
| `pnpm lint` | **0 erros, 139 warnings** — um a MENOS que os 140 estáveis desde a Fase 1, e agora com as duas regras do design system **ligadas** |
| `pnpm run format:check` | limpo |
| `pnpm --filter web verify:ds-css` | verde |
| Unidade | **web 101/101 · design-system 97/97** |
| Captura comparativa | 17 rotas × 4 larguras × 2 estados, login real |

| Spec | Referência | Final | Leitura |
|---|---|---|---|
| `phase4-enrichment-and-contacts.spec.ts:156` | ✘ | ✘ | estrutural (D04, saldo Econodata) |
| `phase4-enrichment-and-contacts.spec.ts:336` | ✘ | ✘ | estrutural (mesma causa) |
| `phase1-profiles-and-user-lifecycle.spec.ts:99` | ✘ 4,0 min | ✘ 4,0 min | reprodutível, sem dono (§5.5.7.1) |
| `mfa-totp.spec.ts:74` | ✘ 2,0 min | ✘ **541ms** | contenção, provada abaixo |
| `phase4-visual.spec.ts:75` | ✓ | ✘ 13,7s | dependência de estado, provada abaixo |

**Referência: 70 passed · 4 failed (25,1 min). Final: 69 passed · 5 failed (25,6 min).**

#### 5.6.9.1 — As duas que mudaram de estado, e a prova de que nenhuma é do diff

Repetidas isoladas, **na árvore final** — a mesma que vai para o commit:

| Spec | Na suíte | Repetida isolada | Veredito |
|---|---|---|---|
| `mfa-totp.spec.ts:74` | ✘ **541ms** | **✓ 12,0s** | contenção |
| `phase4-visual.spec.ts:75` | ✘ 13,7s | **✓ 27,9s** | dependência de estado |

`mfa-totp` falhou em **541ms**, não nos 2,0 min da referência — uma falha imediata, antes de
qualquer asserção, e a mesma spec cuja intermitência a Fase 2 mediu em 27% (3 falhas em 11
execuções, sempre por timeout, nunca por asserção).

`phase4-visual` merece o cuidado maior, porque **esta fase mexeu exatamente no componente que
ela verifica**: a asserção que falhou é `expect(page.getByText("Organograma")).toBeVisible()`, e
o §5.6.3 converteu o `CompanyHierarchyTab`, onde esse texto vive. A prova que fecha a questão é
a repetição isolada: **ela passa na árvore final**. Se a conversão tivesse removido ou escondido
o texto, ela falharia isolada também — e falharia sempre, não uma vez em duas.

O que sobra é o que a armadilha nº 3 do enunciado já descrevia: sem decisores (saldo Econodata),
a aba Hierarquia fica vazia e esta spec cai no mesmo ponto das duas `phase4-enrichment`. Ela
**passou** na referência desta fase e **falhou** na da Fase 5 — a oscilação está registrada nos
dois sentidos.

**Conclusão**: as 4 falhas da referência são as mesmas 4 da final; a quinta passa isolada na
árvore que vai para o commit. Nenhuma regressão.

#### 5.6.10 — O que NÃO foi provado

1. **Três paddings continuam fora da escala**, e só um deles está rastreado até a linha: o
   `p-2.5` do card do Kanban (`packages/design-system/src/components/Kanban/Kanban.tsx:236`), que
   é escolha do próprio componente e não de nenhuma tela — a escala de `foundations/layout.ts`
   simplesmente não cobre o card de um board. Os outros dois (`1px` em Oportunidades e `6px/8px`
   em Administração) vêm de componentes com padding próprio e **não foram rastreados até a
   origem**. Nenhum dos três é escolha de página, que é o que esta fase mede.
2. **O rótulo de 16 cartões da Administração ficou no corpo do `SectionCard`**, não no cabeçalho
   (§5.6.5). A superfície e a escala estão certas; a composição plena, não.
3. **O transbordo vertical aumentou onde a faixa de KPI entrou e onde o padding foi
   canonizado para maior.** Em 360px: Empresas 97 → 557, Oportunidades 156 → 635, Empresa 360
   317 → 489, Grupo econômico 993 → 1132. Não é regressão silenciosa: é o custo de uma faixa de
   quatro cartões empilhados e de `px-4 py-3.5` ser maior que `px-3.5 py-3`. As telas piloto da
   Fase 0 transbordam 241px (Tarefas) e 312px (Pessoas) na mesma largura — a família é a mesma.
   Continua sendo assunto da Fase 7.
4. **`MetricBarChart` foi medido em um gráfico**, o de valor por etapa do relatório manual. É o
   único ponto do produto onde o eixo chega à casa do milhão com o dado do tenant de inventário;
   os outros gráficos não exercitam rótulo de 9 caracteres.
5. **Os `StatTile`/`MeterTile` de Relatórios não viraram `KpiCard`.** São 16 usos e a anatomia
   deles difere (ladrilho estreito, sem variação semântica); trocá-los era mudar o desenho de
   uma tela em vez de canonizar a moldura dela.

#### 5.6.11 — Observações que atravessam para as fases seguintes

1. **Medir divergência exige medir *entre* telas.** Nenhum dos três números que fecharam esta
   fase (§5.6.8) aparece olhando uma tela sozinha — e a Empresa 360 provou o inverso: o arquivo
   da página estava convertido e a rota ainda media dois vocabulários, porque a divergência
   morava nos componentes de aba.
2. **"Quantos paddings distintos" não é a métrica; "quantos fora da escala" é.** Três valores do
   design system (compacta, confortável, e o cabeçalho do `SectionCard`, que zera o
   `padding-bottom`) não são a mesma coisa que três valores inventados, e a primeira métrica não
   os separa.
3. **`SectionCard` põe o padding no filho, não na superfície.** Qualquer medição que leia o
   padding do elemento com borda vai reportar `0px` para todo cartão do design system.
4. **`AdminLayout` é uma alavanca de 18 rotas.** Vale para a Fase 7: um ajuste de
   responsividade lá vale por dezoito.
5. **A família de fuso reapareceu pela quarta vez**, e desta vez pelo helper errado, não pela
   ausência dele (§5.6.4). Data na tela sai de `shared/datetime.ts`, e a escolha entre
   `formatDateOnly` (coluna `date`) e `formatEvent*` (`timestamptz`) é do tipo da coluna, não do
   gosto de quem escreve.
6. **Spec que ancora em marcação é contrato.** `report-definitions.spec.ts` depende de
   `locator("li")`; trocar a marcação de uma lista quebra a spec **e** a leitura por leitor de
   tela, e as duas coisas apontam para a mesma conclusão.

#### 5.6.12 — Merge e revalidação da base

**PR #35**, base `eng/fase-03-worker-identidade-dados-auditoria-qualidade` (a branch de
integração da cadeia — **não** `master`, que segue oito fases atrás e depende do PR #28, ainda
aberto). CI **11/11 verde** (`container-scan` em *skipping*, como nas fases anteriores),
confirmada por `gh pr checks` antes do merge, com autorização explícita do dono.

Merge em `0f8887e` — 40 arquivos, 1.235 inserções, 640 remoções, e um arquivo novo
(`production/apps/web/src/shared/DetailCard.tsx`, o cartão de ficha que substituiu as três
cópias). Base revalidada depois, com a árvore limpa:

| Gate | Resultado |
|---|---|
| `pnpm typecheck` | limpo nos 9 pacotes |
| `pnpm lint` | **0 erros, 139 warnings**, com as duas regras do design system ligadas |
| `pnpm run format:check` | limpo |
| `pnpm --filter web verify:ds-css` | verde |
| Testes de unidade | **api 270/270 · web 101/101 · design-system 97/97 · db 3/3** |
| Raio de impacto e2e | **22/22** |

O raio de impacto substitui a suíte completa aqui pela decisão do dono registrada em 12/08: a
suíte inteira roda na execução final da fase — que já rodou, em 69/5 contra a referência de 70/4
— e na última fase do programa. Entraram nele as specs das quatro levas (`companies-people`,
`opportunities-funnel`, `economic-groups`, `documents-and-meetings`, `report-definitions`,
`phase5-pipeline-targets-and-reports`, `analytics-audit`), o catálogo de padrões
(`patterns-catalog`, que renderiza os componentes convertidos pelo build real) e as duas specs
de responsividade (`navigation-and-responsiveness` e `phase1-overflow-check`) — estas porque a
fase mexeu em altura, padding e rolagem, que é o que elas medem.

### 5.7 — Fase 7: Responsividade e acessibilidade

#### 5.7.0 — Quatro coisas que o enunciado dizia e o código não confirmou (armadilha nº 20, pela oitava vez)

| O que o enunciado diz | O que a contagem encontrou |
|---|---|
| "as 25 rotas" | **25 é o número certo, e não é o total.** `router.ts` declara **44** rotas dentro de `/app`: as 25 fora de Administração e **19** de Administração. O "25" do inventário sempre foi o conjunto não-administrativo |
| "as 18 de Administração entram por três amostras" | são **19**, não 18 (`/app/admin/*` em `routes/app/admin/index.tsx`): o §5.6.5 também escreveu 18. A conta certa é 19, e as três amostras seguem valendo — todas passam pelo mesmo `AdminLayout` |
| "a barra de navegação em 768px ocupa 216 dos 768 pixels" | **confirmado, e a causa é uma comparação estrita**: `useIsNarrowViewport(768)` usava `max-width: 767px`, então exatamente 768 caía do lado "largo". O defeito estava a um pixel do limiar que ele mesmo declarava |
| "o transbordo vertical em 360px, que a Fase 6 aumentou de propósito" | **confirmado nos quatro números**, e a maior causa isolada é a faixa de KPI: quatro cartões empilhados numa coluna só |

Uma quinta divergência, esta a favor: o enunciado pede "detecção de tabela sem container
rolável" como se fosse um defeito a corrigir. **As sete tabelas escritas à mão do produto já
têm `overflow-x-auto`**, e o `DataTable` tem por construção. Como a rolagem horizontal do
documento (armadilha nº 8), é um número que prova ausência de regressão — e é por isso que ele
virou teste.

#### 5.7.1 — O que esta fase mediu

Duas medições independentes, de propósito:

1. **A medição de fase** (`~/e2e-runs/fase7/medir-fase7.mjs`), com login real da conta de
   inventário no tenant CloudMountain: **30 rotas × 4 larguras = 120 medições** de cada lado.
   Ela vê as telas **cheias** — tabela com linha, Kanban com coluna, conversa com mensagem.
2. **A suíte** (`production/e2e/tests/responsiveness-and-a11y.spec.ts`), num tenant criado pelo
   próprio teste: **26 rotas × 4 larguras**, mais axe-core em 2 larguras. Ela vê as telas
   **vazias** — moldura, navegação, filtro, formulário, estado vazio.

**As duas encontraram defeitos que a outra não tinha como mostrar**, e é essa a razão de
manter as duas: a pílula de percentual do funil e os botões do editor de texto rico só
aparecem no tenant vazio; o botão de definição de etapa do Kanban e o "Remover" da empresa
vinculada, só no cheio.

#### 5.7.2 — O número, antes e depois

| Medida (120 medições, tenant de inventário) | Antes | Depois |
|---|---|---|
| Rolagem horizontal do documento > 1px | **0** | **0** |
| Tabela larga sem container rolável | **0** | **0** |
| Elemento com `tabindex` positivo | **0** | **0** |
| Barra de navegação em 768px | **216px (28% da janela)** | **64px (8%)** |
| Largura útil do `<main>` em 768px | **552px** | **704px** |
| Medições com ao menos uma violação do axe | **71 de 120** | **0 de 120** |
| Rotas com passo de Tab sem indicador de foco | **17** | **0** |
| Alvos abaixo de 24px — 1440 / 1024 / 768 / 360 | **135 / 135 / 132 / 128** | **15 / 15 / 14 / 21** |
| Transbordo vertical somado em 360px | **25.859px** | **23.901px** |

Os três números que fecham a fase:

1. **Violações do axe: 71 medições afetadas → 0.** Seis regras distintas, três delas de
   impacto `critical`.
2. **Foco por teclado: 17 rotas cegas → nenhuma.** Era o defeito mais silencioso do conjunto:
   nada aparece errado na tela até alguém tentar usar o produto sem mouse.
3. **A barra de navegação devolveu 152px de conteúdo em 768px** — 27,5% a mais de largura
   útil, na largura em que o produto tinha menos.

#### 5.7.3 — As seis violações de acessibilidade, uma a uma

| Regra (axe) | Impacto | Onde | Causa real |
|---|---|---|---|
| `button-name` | critical | 36 medições, **todas em 360px** | O botão "Criar" da barra superior perde o rótulo abaixo de `md` (`hidden md:inline`) e ficava sem nome acessível nenhum. Um defeito que **só existe em telefone**, invisível em qualquer captura de desktop |
| `color-contrast` | serious | 33 medições, 56 nós | `--inactive` (#8592A0) reprovava contra TUDO, inclusive o próprio fundo do Badge "Inativo" (2,80:1) e o branco (3,17:1); `--text-muted` passava contra branco (5,01:1) e reprovava contra os fundos tintados sobre os quais o produto também escreve (4,17 a 4,32:1) |
| `aria-allowed-attr` | critical | 12 medições, 40 nós | Duas famílias: `role="tab"` com `aria-pressed` (que é de botão de alternância, não de aba) nas cinco abas de Aprovações; e **oito** diálogos controlados por estado que declaravam `trigger={<span />}` só para satisfazer o tipo — o Radix então copiava `type`/`aria-haspopup`/`aria-expanded` para dentro de um `<span>` |
| `target-size` | serious | 4 medições, 31 nós | A lista de seleção em massa da aba "Qualidade dos dados": caixas nativas de 13×13 com 4px entre linhas |
| `label` | critical | 4 medições | O campo de arquivo da gravação da reunião, sem rótulo de espécie alguma |
| `scrollable-region-focusable` | serious | 1 medição | As quatro conversas roláveis do produto (copiloto, fila de comunicações, dois painéis de e-mail): quem usa teclado não conseguia rolar o histórico |

#### 5.7.4 — O foco invisível, e por que ele durou tanto

`styles.css` declara `:focus-visible { outline: 2px solid var(--accent) }` desde a Fase 0, e
mesmo assim **17 rotas tinham passos de Tab sem indicador nenhum**. Três causas, todas de
precedência CSS:

1. **`focus:outline-none` sem substituto** no `Input`, no `Textarea` e no `Select` do design
   system, e também no `<select>` e no `<textarea>` nativos de duas telas.
   `.focus\:outline-none:focus` tem especificidade maior que `:focus-visible` sozinho, e ganha.
   A correção não é acrescentar um anel: é **remover o que apagava**. `:focus-visible` não
   dispara em clique de ponteiro sobre botão — que era o único motivo de o `outline-none`
   existir.
2. **Camada de cascata, não especificidade.** O gráfico continuava sem anel mesmo com uma
   regra `.recharts-surface:focus-visible` escrita dentro de `@layer base`: o
   `[&_.recharts-surface]:outline-hidden` do `ChartContainer` é um **utilitário**, e utilitário
   vive em `@layer utilities`, que vence `base` **por camada** — nenhuma especificidade escrita
   dentro de `base` alcança. A regra teve de sair de qualquer camada.
3. Foram **três** tentativas medidas até acertar: variante arbitrária no componente, regra em
   `@layer base`, regra fora de camada. As duas primeiras compilaram, entraram no CSS e
   continuaram devolvendo `outline-style: none`.

**A lição que atravessa**: verificar foco com `.focus()` por script não prova nada —
`:focus-visible` não liga em foco programático. O único jeito honesto é apertar Tab.

#### 5.7.5 — A barra de navegação em 768px (o entregável 4)

`useIsNarrowViewport(768)` casava `max-width: 767px`. Em 768 exatos a barra ficava expandida:
**216 de 768 pixels, 28% da janela**, e sobravam 552px de conteúdo.

A correção não foi mover o limiar de 768 para 1024 e pronto — isso trocaria um problema por
outro, porque em tablet a régua de ícones sem controle nenhum é uma decisão tomada pelo produto
no lugar de quem usa. Passaram a existir **três** faixas:

| Faixa | Padrão | Controle de expandir |
|---|---|---|
| telefone (< 768px) | recolhida, sempre | não — não caberia |
| intermediária (768–1023px) | **recolhida** | **sim** |
| ampla (≥ 1024px) | o que o App Shell disser | sim |

A escolha de quem usa é guardada **junto com a faixa em que foi feita**, não zerada por um
efeito quando a janela cruza a fronteira: um `useEffect` que chama `setState` renderiza duas
vezes, uma com o valor velho e outra com o corrigido, e o lint reprova exatamente isso
(`Calling setState synchronously within an effect can trigger cascading renders`). Comparar no
próprio render resolve sem passo intermediário — quem expandiu em tablet e estreitou para
telefone não fica com 216px de barra num aparelho de 360.

#### 5.7.6 — O transbordo vertical em 360px (o entregável 5)

Duas mudanças, as duas medidas:

1. **A faixa de KPI passou a ter duas colunas em telefone**, não uma
   (`grid-cols-2 lg:grid-cols-4`). Quatro cartões empilhados somam ~330px antes de a primeira
   linha da lista aparecer; com duas colunas isso cai pela metade **sem esconder indicador
   nenhum**, que é o que um acordeão ou um carrossel fariam.
2. **`PAGE_FRAME` virou responsivo**: `px-4 py-6 lg:px-6 lg:py-8`. O valor de telefone não é
   inventado aqui — é exatamente o que o `AdminLayout` já usava, e que o §5.6.5 registrou como
   deixado de fora da Fase 6 à espera desta medir. As 25 molduras escritas à mão nas rotas
   receberam a mesma troca. De `lg` (1024px) para cima, nada muda.

| Rota | 360px antes | 360px depois |
|---|---|---|
| Empresas | 586px | **344px** (−41%) |
| Oportunidades | 701px | **420px** (−40%) |
| Empresa 360 | 423px | **394px** (−7%) |
| Grupo econômico | 1.132px | **1.081px** (−5%) |
| **Soma das 30 rotas** | **25.859px** | **23.901px** |

**O que NÃO foi feito, e por quê.** Meu Dia (4.107px) e Aprovações (2.977px) continuam sendo as
telas mais altas em 360px, e não deveriam deixar de ser: são telas de fila, e uma fila é
comprida. Transbordo vertical em telefone **não é defeito por si** — a página rola. Vira
defeito quando a informação que decide a ação fica abaixo de três telas de rolagem, e isso é
juízo de conteúdo, não de layout: é assunto da Fase 8, não desta.

#### 5.7.7 — A varredura virou suíte (os entregáveis 1, 2 e 3)

`production/e2e/tests/responsiveness-and-a11y.spec.ts`, dois testes, **6,6 min** somados:

- **26 rotas × 4 larguras**, exigindo: rolagem horizontal do documento ≤ 1px; nenhuma tabela
  larga sem container rolável; nenhum `tabindex` positivo; barra de navegação recolhida (≤64px)
  em 768 e 360; nenhum alvo de toque abaixo de 24px nas duas larguras de toque;
- **26 rotas × 2 larguras** de axe-core (WCAG 2.0/2.1/2.2, níveis A e AA) e 30 passos de Tab
  por rota, exigindo indicador de foco em todos e nenhum retrocesso na ordem do documento.

**Nenhuma regra do axe foi desligada** (exigência do enunciado). O `runOnly` restringe às tags
`wcag2a`, `wcag2aa`, `wcag21a`, `wcag21aa` e `wcag22aa` — fica de fora só o que o axe classifica
como *best practice* sem critério WCAG associado (`region`, `landmark-*`,
`page-has-heading-one`), que é escolha de arquitetura de documento, não conformidade.

**Três decisões de calibragem, todas por medição:**

1. **44px não é exigido, é contado.** Os 44×44 do WCAG 2.5.5 são nível **AAA**, e das 1.066
   medições de controle **1.020 já ficavam abaixo disso antes de qualquer mudança** — cada item
   da navegação (36px), cada botão de ícone da barra superior (32px). Exigir 44px seria exigir
   o redesenho da densidade do produto inteiro por um critério que ele nunca se propôs a
   atender, e um teste que reprova tudo não protege nada. O número é impresso a cada execução
   (`[fase7] alvos abaixo de 44px: 2.733 de 2.801`).
2. **Porcentagem é a régua errada em telefone.** A primeira versão do teste reprovava a barra
   acima de 15% da janela e falhava nas 26 rotas em 360px: 64px de régua de ícones são 18% de
   360, e 64px já é o mínimo funcional. O teto virou absoluto.
3. **Duas isenções, as duas normativas.** Controle inline dentro de uma frase (esticá-lo
   quebraria a entrelinha do parágrafo) e elemento dentro de `<svg>` (um `<g>` de gráfico não é
   alvo de dedo — o recharts distribui `tabindex` por setor). São as mesmas isenções que o
   `target-size` do axe aplica.

**Um falso positivo achado e eliminado.** Na primeira execução o axe reprovou a pílula de
percentual do funil por contraste de 2,49:1, medindo "#C8CED5 sobre #708293" — duas cores que
não existem em token nenhum. São a mistura da cor real com o fundo, porque o `motion.div` do
`FunnelChart` ainda subia de `opacity: 0` para `1` quando o axe leu a tela. Medir cor durante
uma transição produz falha que some sozinha na execução seguinte, que é o pior tipo de teste. A
espera por `document.getAnimations()` corrigiu — **filtrando as infinitas**: o `ShineBorder` tem
`animation: ds-shine 14s infinite linear`, e a primeira versão da espera gastava 10s de timeout
em toda rota que o renderiza.

#### 5.7.8 — Validação real

Referência tirada **antes de qualquer alteração**, com a árvore limpa, e execução final na
árvore que vai para o commit — as duas fora do gate recursivo, com
`CMCRM_API_URL_BASE=https://192.168.3.197:3000/api` (armadilha nº 1 do programa). Load do host
no instante de cada disparo: **1,98** na referência e **1,94** na final.

| Gate | Resultado |
|---|---|
| `pnpm typecheck` | limpo nos 9 pacotes |
| `pnpm lint` | **0 erros, 139 warnings** — o mesmo total da Fase 6, com as duas regras do design system ligadas |
| `pnpm run format:check` | limpo |
| `pnpm --filter web verify:ds-css` | verde |
| Unidade | **web 101/101 · design-system 97/97** |
| Medição comparativa | 30 rotas × 4 larguras × 2 estados, login real |

| Spec | Referência | Final | Leitura |
|---|---|---|---|
| `phase4-enrichment-and-contacts.spec.ts:156` | ✘ | ✘ | estrutural (D04, saldo Econodata) |
| `phase4-enrichment-and-contacts.spec.ts:336` | ✘ | ✘ | estrutural (mesma causa) |
| `phase1-profiles-and-user-lifecycle.spec.ts:99` | ✘ | ✘ | reprodutível, sem dono (§5.5.7.1) |
| `phase4-visual.spec.ts:75` | ✘ | ✘ | oscilante (passou na Fase 6, falhou na 5 e na 7) |
| `mfa-totp.spec.ts:74` | ✓ | ✘ | contenção, provada abaixo |

**Referência: 70 passed · 4 failed (24,5 min, 74 testes). Final: 71 passed · 5 failed (32,5 min,
76 testes).** A suíte ganhou os dois testes desta fase, e ganhou 8 minutos: 6,6 deles são a spec
nova, medida isolada.

##### A que mudou de estado, e a prova de que não é do diff

`mfa-totp.spec.ts:74` **passou na referência e falhou na final**, com
`Test timeout of 120000ms exceeded` no `fill` do campo de usuário — antes de qualquer asserção,
que é a assinatura que a Fase 2 mediu em 27% das execuções (3 falhas em 11, sempre por timeout,
nunca por asserção). Repetida isolada, **na árvore final**:

| Repetição isolada | Load do host no disparo | Resultado |
|---|---|---|
| primeira | **3,49** | ✘ (mesmo timeout) |
| segunda, 2 minutos depois | **2,35** | **✓ 30,9s** |

O que mudou entre as duas repetições **não foi o código** — foi a máquina. É o mesmo mecanismo
da armadilha nº 3 do programa, e desta vez ele aparece nos dois sentidos: a falha reproduz sob
carga e some sem carga, com o mesmo diff nos dois casos. Load do host: **1,98** no disparo da
referência, **1,94** no da final, e **4,38** ao término dela — a suíte agora é mais longa e
termina com a máquina mais quente do que começou.

**Conclusão**: as 4 falhas da referência são as mesmas 4 da final; a quinta passa isolada na
árvore que vai para o commit, com load abaixo de 2,5. Nenhuma regressão.

#### 5.7.9 — O que NÃO foi provado

1. **De 14 a 21 alvos continuam abaixo de 24px na medição de fase** (conforme a largura), e nenhum
   deles é reprovado pelo axe — as famílias são: o "i" de definição de etapa do Kanban (o
   retângulo do elemento tem 14×14; a área sensível foi estendida para 24×24 por
   `before:-inset-[5px]`, e `getBoundingClientRect` não enxerga pseudo-elemento); links inline
   dentro de frase (isentos por norma); `<g>` de gráfico; o campo de arquivo nativo da
   gravação, cuja altura o navegador escolhe; e os botões da lista de qualidade de dados em
   360px, comprimidos pelo truncamento a 10px de **largura**. O medidor de fase é
   deliberadamente mais severo que a norma; a suíte aplica as isenções normativas.
2. **A suíte não alcança as telas cheias.** Um tenant recém-criado não tem grupo econômico com
   empresa vinculada, conversa com mensagem nem Kanban com coluna — e foi exatamente ali que a
   medição de fase achou quatro dos alvos corrigidos. Uma regressão nesses pontos **não** ficaria
   vermelha na suíte. Fechar essa lacuna custa criar seis entidades por execução, e é decisão de
   custo, não de técnica.
3. **O axe roda em 2 das 4 larguras.** Contraste, rótulo e ordem de teclado não mudam com a
   largura; o que muda é o que a largura **esconde**, e os dois regimes (1440 e 360) cobrem esse
   caso — foi assim que o `button-name` do botão "Criar" apareceu. As duas do meio repetiriam o
   resultado ao custo de dobrar o tempo.
4. **`prefers-reduced-motion` não é testado.** `styles.css` zera duração de animação e transição
   sob a preferência, mas isso vale para CSS; o `framer-motion` das telas da Fase 6 é JavaScript,
   e ninguém verificou se ele respeita a preferência do sistema.
5. **Leitor de tela real não foi usado.** O axe verifica a árvore de acessibilidade, não a
   experiência: ordem de leitura, anúncio de mudança de estado e verbosidade continuam sem
   prova. O §5.6.10 item 2 (o rótulo de 16 cartões da Administração no corpo do `SectionCard`)
   segue exatamente onde estava — a ordem de leitura está certa na árvore, e é só isso que se
   sabe.
6. **Tema escuro não foi medido.** As 120 medições rodaram no tema claro. Os tokens escuros
   foram conferidos por cálculo (o `--neutral-500` escuro mede 6,24:1 contra `--surface` e
   4,74:1 contra `--mist`; só `--mist-strong`, 3,72:1, ficaria abaixo, e nenhuma tela escreve
   texto secundário sobre ele), mas cálculo não é a mesma coisa que rodar o axe na tela.

#### 5.7.10 — Observações que atravessam para as fases seguintes

1. **Precedência de CSS tem duas dimensões, e a segunda não se escreve com especificidade.**
   Utilitário do Tailwind vive em `@layer utilities` e vence qualquer regra em `@layer base`,
   por mais específica que ela seja. Quando um estilo "não pega" mesmo estando no CSS gerado,
   a pergunta é em que camada ele está — não quantas classes tem o seletor.
2. **Opacidade sobre cor de token desfaz a medição que o token carrega.** `opacity-70` sobre a
   bolha de mensagem derrubou o contraste para 3,31:1 **depois** de o token ter sido escurecido
   nesta mesma fase. Quem escolhe ênfase é a cor, não a transparência.
3. **Defeito que só existe numa largura é invisível em captura de desktop.** A violação mais
   repetida do produto (`button-name`, 36 medições) só acontece abaixo de 768px, porque é lá que
   o rótulo do botão some. Toda verificação de acessibilidade que rode numa largura só vai
   perder essa família inteira.
4. **`.focus()` por script não prova foco visível.** `:focus-visible` não liga em foco
   programático — é essa a diferença entre chegar por teclado e por clique. Verificação de foco
   escrita com `.focus()` passa mesmo quando o anel não existe.
5. **Medir cor exige esperar a animação terminar** — e a espera precisa ignorar as infinitas,
   senão ela mesma vira o gargalo.
6. **Duas medições com populações diferentes acham defeitos diferentes.** Tenant cheio e tenant
   vazio não são a mesma tela, e nenhum dos dois é o "certo": o que a suíte não alcança precisa
   estar escrito, não presumido.

#### 5.7.11 — Merge e revalidação da base

**PR #36**, base `eng/fase-03-worker-identidade-dados-auditoria-qualidade` (a branch de
integração da cadeia — **não** `master`, que segue nove fases atrás e depende do PR #28, ainda
aberto). CI **11/11 verde** (`container-scan` em *skipping*, como nas fases anteriores),
confirmada por `gh pr checks` antes do merge, com autorização explícita do dono.

Merge em `322411f` — 46 arquivos, 1.318 inserções, 187 remoções, e um arquivo novo
(`production/e2e/tests/responsiveness-and-a11y.spec.ts`). A **CI da própria branch de
integração fechou verde depois do merge**: 11 jobs *success* no commit de merge.

Base revalidada com a árvore limpa:

| Gate | Resultado |
|---|---|
| `pnpm typecheck` | limpo nos 9 pacotes |
| `pnpm lint` | **0 erros, 139 warnings** |
| `pnpm run format:check` | limpo |
| `pnpm --filter web verify:ds-css` | verde |
| Testes de unidade | **web 101/101 · design-system 97/97** |
| Raio de impacto e2e | **26/26** (13,3 min) |

O raio de impacto substitui a suíte completa aqui pela decisão do dono registrada em 12/08 — a
suíte inteira já rodou na execução final desta fase (71/5 contra a referência de 70/4). Entraram
nele a spec nova (`responsiveness-and-a11y`), as duas de responsividade que já existiam
(`navigation-and-responsiveness`, `phase1-overflow-check`), o catálogo de padrões
(`patterns-catalog`, que renderiza pelo build real os componentes do design system alterados) e
as specs das telas tocadas: `report-definitions`, `companies-people`, `opportunities-funnel`,
`economic-groups`, `communications-queue`, `approvals`, `tasks-and-my-day` e
`documents-and-meetings`. **Nenhuma falha** — inclusive nas duas que exercitam Econodata por
tabela, que aqui não entram.

### 5.8 — Fase 8: Acabamento profissional

#### 5.8.0 — Cinco coisas que o enunciado dizia e o código não confirmou (armadilha nº 20, pela nona vez)

| O que o enunciado diz | O que a medição encontrou |
|---|---|
| "o tenant CloudMountain acumulou dado de teste desde o Gate F" | **O CloudMountain tem 370 linhas no total.** Os resíduos de teste nele são **20 registros**. O acúmulo real está FORA dele: **4.417 organizações efêmeras** criadas por suítes somam **3.393.071 linhas** num banco de 3,8 GB. O tenant de trabalho é **0,01%** do banco |
| "resiliência residual: o que acontece quando o backend responde 500, 403 ou nada" | Confirmado, e o número mais grave não é o que o enunciado sugere. Rotas que **perdiam a tela inteira** eram 3; rotas que **não diziam nada** eram **24** — 15 travadas em esqueleto para sempre e 9 afirmando "Nenhum registro cadastrado ainda". Perder a tela pelo menos avisa |
| "a Fase 1 fez isso por bloco no Meu Dia; aqui é o resto do produto" | Confirmado, **e a camada é outra**. A Fase 1 resolveu no SERVIDOR (o `guard()` do agregador). O resto do produto falha no CLIENTE: 14 `.then()` sem par de rejeição, e `setLoading(false)` só no caminho de sucesso |
| "uma revisão de TODO texto de interface" | Confirmado e medido: **~600 strings**, **~145 variantes distintas**, **~192 ocorrências** dizendo a mesma coisa de formas diferentes, em 9 famílias |
| "nada de merge, deploy ou mudança em produção" | Confirmado — e vale registrar o que **não** era óbvio: a limpeza de dado é destrutiva mas **não** é produção. O gate aqui foi autorização explícita do dono sobre um escopo provado, não a ausência de risco |

Uma sexta divergência, esta a favor: o enunciado supõe que a voz do produto precise ser
inventada. **Ela já existia e era majoritária** — "Não foi possível carregar `<objeto>`." era 29
das 36 ocorrências (81%), e "Não foi possível `<verbo>`" era 149 de 153 (97%). O trabalho não foi
escolher uma voz; foi **medir qual já era a voz** e trazer as minorias para ela.

#### 5.8.1 — O inventário da voz: nove famílias, e o que cada uma mediu

| Família | Variantes distintas | Ocorrências | A majoritária | Para convergir |
|---|---|---|---|---|
| 1 — erro de carregamento | 35 literais / 5 formas | 36 | `Não foi possível carregar <artigo> <objeto>.` (29 = **81%**) | 7 |
| 2 — erro de ação | 46 verbos / 3 prefixos | 153 | `Não foi possível <verbo> <objeto>.` (149 = **97%**) | 17 |
| 3 — estados vazios | 8 formas de título | 80 `EmptyState` | `Nenhum(a) <X>` (48 de 62 = **77%**) | 29 |
| 4 — rótulos de botão | 28 variantes em 5 grupos | ~90 | varia por grupo | ~35 |
| 5 — confirmação destrutiva | 5 padrões | 11 diálogos | `<Verbo> ${nome}` | decisão de produto |
| 6 — capitalização/pontuação | 6 divergências | — | sentence case, título sem ponto, descrição com ponto | 5 |
| 7 — pessoa e tom | 4 registros | — | impessoal no erro (**153 de 154**), imperativo no vazio | 1 |
| 8 — termos de domínio | 6 de 7 conceitos divergentes | ~55 | — | ~55 |
| 9 — inglês vazado | 16 termos | ~43 | — | ~43 |

**O número que responde à pergunta da fase**: o produto falava de formas diferentes sobre a
mesma coisa em **~192 ocorrências**, distribuídas em **~145 variantes**. Dessas, **~125 (65%)**
eram troca de string pura; **~67 (35%)** tocam um seletor de teste e2e, porque mudar um rótulo
muda o nome acessível e o nome acessível é o que metade das specs usa como âncora.

**Três achados que não são "textos ruins", são defeitos de significado:**

1. **"conta" tem dois significados incompatíveis na mesma interface.** É a empresa-cliente em 22
   lugares ("Contas em risco", "Health score da conta") e a conta-de-usuário em 6 ("Minha
   conta"). Quem lê os dois no mesmo menu recebe telas sem relação.
2. **`PersonDetailPage` se contradiz em duas linhas consecutivas**: o título diz "**Pessoa** não
   encontrada" e a descrição logo abaixo diz "Este **contato** não existe". `CreatePersonDialog`
   faz o mesmo: "Nova **pessoa**" e "Cria um **contato** real".
3. **`EmailQueueView` e `CommunicationsQueueView` são componentes-irmãos com o mesmo estado
   vazio e palavras diferentes**: "Nenhuma mensagem nesta **thread** ainda." contra "Nenhuma
   mensagem nesta **conversa** ainda.". Um deles está em inglês.

#### 5.8.2 — A regra não é um documento; é `shared/mensagens.ts`

Uma regra escrita num documento é seguida enquanto alguém lembra dela. Depois de nove fases,
isso não é uma aposta razoável — a família de fuso horário reapareceu em **quatro** fases
seguidas mesmo com o helper existindo, e a Fase 6 registrou que ela voltou "pelo helper errado,
não pela ausência dele" (§5.6.11 item 5).

Por isso a voz desta fase é código:

- `mensagemDeCarregamento(erro, objeto)` — falha ao **ler**;
- `mensagemDeAcao(erro, acao)` — falha ao **fazer**;
- `podeAfirmarVazio(erro)` — a regra do `canAssertEmpty()` da Fase 1, disponível para o produto
  inteiro.

Quem escrever uma tela nova e chamar essas funções acerta a voz **sem saber que existe uma
regra**, que é a única forma de convergência que sobrevive a dez fases.

**Duas decisões dentro delas, as duas medidas:**

1. **A mensagem do backend some no carregamento e fica na ação.** Num GET que falha, o que o
   servidor diz ("Internal server error", "Forbidden resource") não ajuda quem está olhando —
   e o §5.1.5 já tinha estabelecido, para o Meu Dia, que a tela não vê a mensagem interna. Numa
   AÇÃO ela costuma ser a regra de negócio que explica a recusa ("acima do limite desta
   organização"), e apagá-la piora a tela.
2. **403 tem texto próprio.** Permissão negada não é falha do produto; é o recorte de acesso
   funcionando. É a mesma lição que a Fase 1 registrou ao deixar `analytics.forecast` fora de
   `blockErrors`.

**E uma crase.** A primeira versão produzia "Você não tem acesso **a os** produtos", porque
`objeto` já entra com artigo (é o que faz "carregar as aprovações" ficar legível). A função
`comPreposicaoA` contrai a preposição — a+o=ao, a+os=aos, a+a=à, a+as=às. Uma fase de
acabamento que escreve a regra de voz do produto não pode publicar uma crase errada na própria
regra.

#### 5.8.3 — O que foi convergido, e o que ficou declarado

| Frente | Ocorrências |
|---|---|
| Trocas de string do inventário (34 entradas, verificadas uma a uma contra `e2e/tests/`) | **35** |
| Mensagem interna do servidor deixando de vazar para a tela (`err instanceof ApiError ? err.message : …` → helper) | **29** em 25 arquivos |
| **Total convergido** | **64** |

O script de convergência recusa aplicar qualquer troca cuja contagem não bata **exatamente** com
a do inventário, e isso se pagou três vezes antes da primeira escrita: pegou um template
literal onde o inventário via string com aspas, quatro rótulos que vivem em linha própria do
JSX (e não entre `>` e `<`), uma ocorrência que era comentário histórico e não rótulo, e uma
âncora de import que não existia no arquivo. Nenhuma delas apareceria antes do typecheck.

**O que NÃO foi convergido, e por quê.** As ~67 ocorrências que são seletor de teste ficam
declaradas, não escondidas. As quatro mais caras: `+ Empresa`/`Criar empresa` (**32** asserts
somados), `Salvar` (6 asserts, um com `exact: true`), `Health score da conta` (5 asserts, um
deles um locator CSS estrutural — `section:has-text(…) span.text-3xl`) e `Abrir 360` (4). Trocar
`Health score` por "Saúde da conta" é o achado de inglês mais visível do produto **e** o mais
caro; é decisão da Fase 8.5, com o número na mão.

`formatCurrencyBRL` continua abreviando acima de mil. É a decisão do §5.0.5, reafirmada em sete
fases, e não é minha para reabrir.

#### 5.8.4 — A limpeza dos registros de teste (D05)

**Inventário antes, registro a registro** — não amostra. O CloudMountain tem **370 linhas** em
37 tabelas. As tabelas com conteúdo foram lidas por inteiro, e cada candidato tem **marcador
objetivo**, nunca "parece de teste":

- `companies.origin` começando com `e2e-` — semeadura declarada de suíte;
- domínio **`.invalid`** — RFC 2606/6761 reserva esse TLD justamente para isto: ele nunca
  resolve, então só existe em teste, por definição;
- `leads.channel_handle` com carimbo de tempo epoch de suíte;
- a conversa `f3a01000-…`, **declarada no §5.3.9** como semeada para prova visual;
- mensagens que dizem **no próprio corpo** que são simulação de SPF/DKIM.

| Removido | Quantidade |
|---|---|
| empresas | 2 |
| pessoas | 2 |
| leads | 1 |
| conversas | 5 |
| mensagens (cascata) | 10 |
| **total** | **20** |

| Preservado (dado de trabalho) | Quantidade |
|---|---|
| empresas | 5 |
| pessoas | 5 |
| oportunidades | 8 |
| tarefas | 3 |
| leads | 2 |
| conversas | 3 |
| mensagens | 7 |
| reuniões | 1 |
| `audit_log` | 176 |

**O procedimento, na ordem em que aconteceu:** inventário → **backup das 20 linhas em JSON**
antes de qualquer `DELETE` → **ensaio com `ROLLBACK`** (a mesma transação, terminada em
`ROLLBACK`: imprimiu os alvos, executou os `DELETE`, mostrou o que sobraria e desfez tudo; os
números do ensaio bateram exatamente com os da execução real) → **`COMMIT`** → verificação.

**As duas travas são a parte mais importante do script**, e ficam versionadas em
`production/infra/data-cleanup/`. A transação inteira aborta se qualquer conversa com dado
pessoal real entrar no escopo, e aborta se o dado de trabalho não sobreviver na contagem
esperada. Um script de limpeza que só sabe apagar é mais perigoso que útil.

**Duas conversas foram preservadas por decisão explícita do dono**, e é a prova de que nenhum
dado real saiu junto: `d49f7001` são **três alertas reais do Google** (verificação em duas
etapas, senha de app, tentativa de troca de senha) chegados por IMAP numa caixa real; `f6aa690b`
tem corpo "teste" mas carrega a **assinatura pessoal completa** do dono. Nenhuma das duas tem
marcador de teste, e é justamente por isso que ficaram. `audit_log` também não entra em limpeza
de dado — é nela que esta limpeza ficou registrada, e as 156 linhas viraram 176 por causa dela.

##### O achado que a limpeza encontrou, e que é maior que ela

O banco de desenvolvimento tem **4.418 organizações**. Uma é o CloudMountain. As outras **4.417
são tenants efêmeros criados por execuções de suíte** desde o Gate D, e somam **3.393.071 linhas**
— contra as 370 do tenant de trabalho. `audit_log` sozinha tem 3.128.563 linhas de tenants que
não existem mais.

Isso **não** entrou nesta fase: a D05 fala do CloudMountain, o dono confirmou esse escopo, e
apagar 3,4 milhões de linhas é uma operação de outra natureza, que precisa de janela com a
suíte parada. Fica registrado com o número medido, para a Fase 8.5 decidir. Vale notar o efeito
colateral: cada execução da suíte completa acrescenta dezenas de tenants, então este número
**cresce a cada fase do programa**.

#### 5.8.5 — Resiliência residual: o número, antes e depois

A varredura mediu as **44 rotas** de `router.ts` (25 fora de Administração + 19 de
Administração) e classificou cada uma pelo que a tela faz quando o backend responde 500:

| Categoria | Antes | Depois |
|---|---|---|
| **A** — degrada por bloco (cabeçalho e filtros ficam, o erro aparece onde falhou) | **17** | **44** |
| **B** — perde a tela inteira (early return do erro) | **3** | **0** |
| **C** — mente (afirma "Nenhum registro…" quando a leitura falhou) | **9** | **0** |
| **D** — trava em esqueleto para sempre | **15** | **0** |

**O número que fecha o entregável**: **24 rotas não diziam que tinham falhado** (15 D + 9 C) e
agora **nenhuma** deixa de dizer. Isso é pior do que perder a tela, e é por isso que é o número
que importa: uma tela que some pelo menos avisa; uma que gira para sempre ou que afirma
"Nenhuma empresa cadastrada ainda" está informando algo **falso** sobre o dado.

**A causa raiz de 15 das 24 era uma só**: `.then()` sem par de rejeição, com `setLoading(false)`
apenas no caminho de sucesso. Quatorze ocorrências, em `shell/useSession.ts`,
`useCommunicationsQueue.ts`, `CompaniesPage`, `PeoplePage`, `LeadsPage`, `OpportunitiesPage`
(duas), `EconomicGroupsPage`, `TasksPage` (duas), `MeetingDetailPage`, `AdminUsersPage`,
`AdminIntegrationsPage` e `AdminOrganizationPage`.

**Quatro correções que valem por muitas rotas:**

1. **`api/client.ts` — as 44.** `await fetch(...)` não tinha `try`/`catch`. Quando não há
   resposta nenhuma — rede fora, DNS quebrado, servidor derrubado —, `fetch` rejeita com
   `TypeError`, que **nunca virava `ApiError`**; e como praticamente todo tratamento do app
   pergunta `err instanceof ApiError`, a rejeição caía no ramo genérico ou em `.then()` nenhum.
   Agora existe `SEM_RESPOSTA_DO_SERVIDOR` (status 0, a convenção que o próprio cliente já usava
   no `xhr.onerror` do upload) e um `buscar()` único pelos três pontos de `fetch`.
2. **`shell/useSession.ts` — as 44 de novo.** `loading` era derivado de `organization === null`.
   Sem `.catch()`, `organization` ficava null **para sempre**, e com ele `loading` ficava true
   para sempre: contadores de navegação zerados como se fossem dado real, e duas rotas
   (`/app/products`, `/app/messages`) presas em esqueleto pelo `IntegrationGate`, que devolve
   esqueleto enquanto `loading` for verdadeiro.
3. **`ReportsPage` — dez blocos.** Era um `Promise.all` de dez chamadas: uma falhar rejeitava o
   conjunto e o gate de render devolvia só a mensagem, apagando os dez blocos por causa de um.
   Virou `Promise.allSettled`: `overview` e `quality` continuam estruturais (sem eles não há
   tela), os outros oito degradam sozinhos, e o topo **diz qual parte não veio** — para ninguém
   ler um gráfico incompleto achando que está completo. É o `guard()` da Fase 1, do lado do
   cliente.
4. **A ordem dos gates — três telas de Administração.** `AdminAiAutonomyPage` e
   `AdminAiCredentialsPage` faziam `if (loading || !org) return <SkeletonStack/>`. Quando a
   leitura falha, `org` fica null para sempre, o gate nunca abre — e o `<InlineError>` escrito
   quarenta linhas abaixo **nunca era renderizado**. Não faltava mensagem: ela existia, estava
   computada e era **inalcançável**. `AdminPrivacyPage` tinha a variante: o erro morava dentro
   do ramo que só roda quando há entradas, então a tela que falhou afirmava "Nenhuma memória
   registrada ainda".

**403 deixou de ser tratado como 500.** Antes, **42 das 44** rotas tratavam os dois igual: quem
não tem a capability lia "Forbidden resource" em vermelho ou via uma lista vazia e concluía que
o produto estava quebrado. Só duas telas distinguiam, e nenhuma delas para o conteúdo principal
— era só para a aba de auditoria.

**O `catch` que mentia.** `PersonDetailPage` e `LeadDetailPage` faziam `catch { return null }`,
e `CompanyDetailPage`/`EconomicGroupDetailPage` faziam `catch { setNotFound(true) }`. Com o
backend em 500, as quatro **afirmavam que o registro não existe** — uma afirmação sobre o dado
que quem não conseguiu ler não tem como fazer. **404 é a única resposta que significa "não
existe"**; o resto significa "não deu para saber".

#### 5.8.6 — A varredura virou suíte, e a suíte encontrou defeitos no próprio teste

`production/e2e/tests/resilience-degradation.spec.ts`, dois testes, **3,4 min** somados: 26
rotas com o backend em **500** e as mesmas 26 com **403**, exigindo por rota que a tela (1)
**diga** que falhou, (2) **não fique** em esqueleto, (3) **não afirme vazio** sem dizer que
falhou, e (4) **não vaze** a mensagem interna do servidor. O teste de 403 exige ainda que o
aviso fale de **acesso**, não de falha.

**Três defeitos do teste, achados por medir e não por raciocinar** — e os três produziam
resultados perfeitamente reprodutíveis e completamente falsos:

1. **`**/api/**` bloqueava o próprio app.** O frontend roda em dev server com HMR, e os módulos
   da aplicação são servidos por HTTP a partir de `/src/api/client.ts` e mais trinta e oito
   irmãos. O padrão casava com todos: o teste bloqueava o **JavaScript da aplicação**, a página
   vinha em branco — sem `<main>` e sem uma letra de texto — e as 26 rotas eram reportadas como
   "não dizem nada quando o backend falha". Interceptar por caminho é frágil quando o caminho
   também é código. Corrigido para `${apiBase}/**`.
2. **A espera media a máquina, não o produto.** Esperar 8s pela ausência de esqueleto produziu
   listas de "rotas travadas" **diferentes a cada execução, com o mesmo código**: 9, depois 4,
   depois 7, depois 5. O que variava era quanto o navegador e o dev server estavam ocupados
   quando o relógio bateu.
3. **E a espera corrigida ainda dava falso positivo**, pelo motivo mais bobo: "zero esqueletos"
   é satisfeito por uma página que **ainda não montou**. Ela retornava na hora para as rotas
   mais lentas, a leitura acontecia com o documento em branco, e a pista estava no próprio
   relatório — `(sem <main>)` e texto vazio. A condição certa exige `<main>` montado **e**
   (sem esqueleto **ou** com alerta).

Some-se um quarto: o dev server compila cada rota **sob demanda na primeira visita**, então a
medição a frio media compilação. O teste agora **aquece** as 26 rotas antes de derrubar a API.

**A lição que atravessa**: um teste que reprova sempre parece um teste rigoroso. Os três
defeitos acima reprovavam 26 de 26 rotas com uma convicção perfeita, e nenhum deles tinha
qualquer relação com o produto.

#### 5.8.7 — Pendências herdadas que couberam aqui (entregável 4)

Releitura dos `§5.x.9`/`§5.x.10` das sete fases anteriores:

| Pendência | Origem | Destino nesta fase |
|---|---|---|
| Thread de demonstração `f3a01000` semeada no CloudMountain | §5.3.9 | **Removida** na limpeza |
| `canAssertEmpty()` existia só no Meu Dia | §5.1.5 | **Estendido ao produto**: `podeAfirmarVazio` em 7 telas que erravam e afirmavam vazio no mesmo espaço |
| "A tela nunca vê a mensagem interna" valia só para o Meu Dia | §5.1.5 | **Vale para o produto**: 29 vazamentos convergidos |
| `Erro ao carregar o pipeline` (única fora do padrão) | §5.8.1 F1 | Convergida |
| Rótulo de 16 cartões da Administração no corpo do `SectionCard` | §5.6.10 item 2 / §5.7.9 item 5 | **Não feito** — é composição, não acabamento de texto; segue aberta |
| `prefers-reduced-motion` não testado no `framer-motion` | §5.7.9 item 4 | **Não feito** — segue aberta |
| Dois paddings fora da escala não rastreados até a origem | §5.6.10 item 1 | **Não feito** — segue aberta |
| `phase1-profiles-and-user-lifecycle.spec.ts:99`, falha estável sem dono | §5.5.7.1 | **Continua sem dono** — reproduzida nesta referência, em 4,0 min, com load 2,35 |

#### 5.8.8 — Validação real

Referência tirada **antes de qualquer alteração**, com a árvore limpa, e execução final na
árvore que vai para o commit — as duas fora do gate recursivo, com
`CMCRM_API_URL_BASE=https://192.168.3.197:3000/api` (armadilha nº 1). Load do host no instante
de cada disparo: **2,35** na referência e **2,22** na final.

**A referência precisou ser feita duas vezes.** A primeira foi abortada em 23/76 ao medir o load
em **7,92** contra os 1,98 das fases anteriores: dois subagentes de leitura estavam varrendo o
repositório em paralelo. Uma referência tirada sob essa carga vira ruído, e ruído na linha de
base torna a comparação final **mais permissiva**, não mais rigorosa. Abortada, esperada a
máquina assentar (load 2,35) e refeita. Custou os mesmos 30 minutos.

| Gate | Resultado |
|---|---|
| `pnpm typecheck` | limpo nos 9 pacotes |
| `pnpm lint` | **0 erros, 147 warnings** |
| `pnpm run format:check` | limpo |
| `pnpm --filter web verify:ds-css` | verde |
| Unidade | **web 101/101 · design-system 97/97** |
| `resilience-degradation.spec.ts` isolada | **2/2** — 26 rotas × 500 e × 403, zero mudas, zero travadas, zero mentirosas, zero vazando |

**A dívida de lint, declarada e não escondida.** O total sai de **139** (Fases 6 e 7) para
**147**: **+9** de `sonarjs/no-nested-conditional` e **−1** que sumiu. Os nove são um por tela e
têm uma causa só — o ramo de erro que esta fase existe para adicionar transforma
`carregando ? … : vazio ? …` em `carregando ? … : erro ? … : vazio ? …`, um nível a mais de
ternário. Pagar exigiria reestruturar o JSX de nove telas num diff que ainda precisava passar na
suíte inteira; a troca não valia o risco. **Zero erros**, que é o gate. Dois erros de
complexidade cognitiva **foram** introduzidos e pagos no mesmo diff, extraindo três funções
puras (`deveAfirmarQueNaoHaExecucoes`, `estadoDeCargaDaFila`, `esqueletoOuFalhaDoCartao`) —
mesma solução da Fase 7.

**Três testes de unidade mudaram, e nenhum por conveniência.** O inventário verificou seletores
em `production/e2e/tests/`, mas **não** nos testes de unidade — e foi ali que duas trocas
bateram. `EventManager.test.tsx` procurava o botão "Excluir", que convergiu para "Remover".
`TodayPage.test.tsx` conferia o título "Meu Dia indisponível" de um `EmptyState` solto que esta
fase substituiu por tela com moldura e cabeçalho; ele agora prova o comportamento, não a
mensagem. E `AccountIntelligencePanel.test.tsx` **exigia que a mensagem crua do servidor
aparecesse na tela** — ou seja, protegia o vazamento; passou a exigir o par: a tela avisa, e
avisa com as palavras do produto.

| Spec | Referência | Final | Leitura |
|---|---|---|---|
| `phase1-profiles-and-user-lifecycle.spec.ts:99` | ✘ (4,0 min) | **✓** | reprodutível, sem dono (§5.5.7.1) — **passou** nesta final |
| `phase4-enrichment-and-contacts.spec.ts:156` | ✘ | ✘ | estrutural (D04, saldo Econodata) |
| `phase4-enrichment-and-contacts.spec.ts:286` | ✓ | **✘** | estrutural, mesma família — provada abaixo |
| `phase4-enrichment-and-contacts.spec.ts:336` | ✘ | ✘ | estrutural (mesma causa) |
| `phase4-visual.spec.ts:75` | ✘ | ✘ | oscilante (passou na Fase 6, falhou na 5, na 7 e na 8) |
| `mfa-totp.spec.ts:74` | ✓ | ✓ | contenção — passou nas duas |

**Referência: 72 passed · 4 failed (31,5 min, 76 testes). Final: 74 passed · 4 failed (29,6 min,
78 testes).** A suíte ganhou os dois testes desta fase e ficou 1,9 min mais rápida.

##### As duas que mudaram de estado, e a prova de que nenhuma é do diff

`phase4-enrichment-and-contacts.spec.ts:286` ("teto de cota bloqueia a consulta paga ANTES de
gastar") passou na referência e falhou na final, com
`expect(run.status).toBe("bloqueado_cota")` recebendo `"parcial"` — em **5,1s**, que é a
assinatura estrutural das outras duas da mesma spec, não a de contenção.

Duas provas independentes de que não é do diff:

1. **O diff não toca o backend.** São 66 arquivos: **61 em `apps/web`**, 3 no design system
   (dois rótulos e um placeholder), 1 em `infra/data-cleanup` e 1 em `e2e/tests`. **Zero em
   `apps/api`** — e a decisão entre `bloqueado_cota` e `parcial` é do serviço de enriquecimento,
   que vive lá.
2. **Repetida isolada, na árvore final: ✓ em 8,3s**, com load 1,29. O que muda entre as duas
   execuções é o estado da cota Econodata, que `:156` e `:336` exercitam **antes** dela no mesmo
   arquivo. É a mesma dependência de saldo externo da D04, agora aparecendo por um terceiro
   caminho: não "a consulta falha por falta de saldo", e sim "o teto de cota se comporta
   diferente conforme o consumo acumulado".

`phase1-profiles-and-user-lifecycle.spec.ts:99` fez o movimento inverso: falhou na referência
(4,0 min, load 2,35) e **passou** na final. Ela continua sem dono, e agora com uma informação a
mais — a "falha estável" do §5.5.7.1 não é tão estável quanto o nome sugere.

**Conclusão**: quatro falhas na referência, quatro na final. As três estruturais de `phase4` e a
oscilante `phase4-visual` são as mesmas; a que entrou passa isolada em 8,3s e não tem como vir
de um diff sem uma linha de backend; a que saiu melhorou. **Nenhuma regressão.**

#### 5.8.9 — O que NÃO foi provado

1. **A suíte de resiliência mede 26 rotas, não 44.** As 19 de Administração entram por seis
   amostras, todas pelo mesmo `AdminLayout` — a alavanca do §5.6.11 item 4. A classificação
   A/B/C/D das 44 é leitura de código verificada por amostragem no fonte; a prova executável
   cobre 26. Uma regressão numa rota administrativa fora das seis **não** ficaria vermelha.
2. **`/app/patterns` e `/app` ficam de fora por construção.** O catálogo de padrões não faz uma
   chamada de API sequer, e `/app` é um redirect. Não têm como degradar, e incluí-los só
   inflaria o número.
3. **Não há timeout no `fetch`, e isso é decisão, não esquecimento.** O `try`/`catch` cobre
   "não houve resposta"; **não** cobre "o servidor aceitou a conexão e nunca respondeu". Nesse
   caso as 44 rotas continuam em esqueleto para sempre. Pôr `AbortSignal.timeout` seria uma
   linha, e é justamente por isso que não foi posto sem medir: o produto tem chamadas de IA de
   duração desconhecida (análise de conta, enriquecimento, OCR por LLM no worker), e um teto
   errado transforma operação legítima em falha. Fica declarado com o caminho: medir a duração
   real das chamadas longas antes de escolher o número.
4. **O 403 do teste é sintético.** `page.route` devolve 403 para **todas** as chamadas; um 403
   real chega para algumas e não para outras, porque o recorte é por capability. A tela com
   permissão parcial — metade dos blocos com dado, metade recusada — não foi exercitada.
5. **A voz foi convergida em 64 ocorrências das ~192 medidas.** As ~67 que tocam seletor e2e e
   as decisões de produto (empresa↔conta, negócio↔oportunidade, pessoa↔contato, atividade com
   dois escopos, as 7 ações destrutivas sem confirmação, os 2 estados vazios sem ação) estão
   inventariadas com arquivo, linha e custo, e **não** foram tocadas. Não é omissão: mudar
   "conta" exige escolher qual dos dois significados sobrevive, e isso é decisão do dono.
6. **A limpeza mudou a população que a medição enxerga** (armadilha nº 16). O CloudMountain
   tinha 7 empresas e agora tem 5; as telas de teste do tenant cheio estão 2 empresas, 2
   pessoas e 5 conversas mais magras. A Fase 7 registrou que tenant cheio e tenant vazio acham
   defeitos diferentes — a próxima fase que medir superfície no CloudMountain está medindo uma
   população que não é a mesma que a Fase 7 mediu.
7. **Os 4.417 tenants efêmeros continuam lá**, com 3.393.071 linhas, e o número **cresce a cada
   execução da suíte completa**. Fora do escopo da D05 por decisão do dono nesta fase.
8. **Nenhuma captura visual nova foi feita.** As mudanças desta fase são de texto, de estado de
   erro e de dado; o §6 pede prova visual "para toda tela tocada", e as telas tocadas mudam
   aparência apenas no caminho de falha — que é exatamente o que a spec nova mede, em 26 rotas
   e dois status, de forma reprodutível. A prova aqui é a suíte, não a captura.

#### 5.8.10 — Observações que atravessam para as fases seguintes

1. **Interceptar por caminho é frágil quando o caminho também é código.** `**/api/**` casa com
   `/src/api/client.ts` no dev server, e o teste que bloqueia o backend acaba bloqueando o
   próprio app. O sintoma é uma página em branco reportada como defeito do produto — e ele é
   perfeitamente reprodutível, que é o que o torna perigoso.
2. **"Zero esqueletos" é satisfeito por uma página que ainda não montou.** Qualquer espera que
   procure a ausência de algo precisa antes exigir a presença do que deveria estar lá. A
   condição certa não é "sumiu o carregando", é "`<main>` montado E (sem esqueleto OU com
   alerta)".
3. **O dev server compila rota sob demanda.** Medição a frio mede compilação. Aqueça as rotas
   antes de medir qualquer coisa sensível a tempo.
4. **`.then(ok)` sem par de rejeição é a família de defeito mais cara do frontend.** Ela não
   aparece no typecheck, não aparece no lint, não aparece em nenhum teste que use o caminho
   feliz, e produz o pior estado possível: a tela girando para sempre, sem erro no console do
   usuário e sem nada no log do servidor. Foram 14 nesta fase.
5. **Erro vem antes de vazio, e ordem de gate é comportamento.** Duas telas tinham a mensagem
   certa, computada e inalcançável, porque o gate de carregamento vinha primeiro e nunca abria.
   Ler o código dessas telas não denuncia nada — só forçar a falha denuncia.
6. **404 é a única resposta que significa "não existe".** `catch { return null }` numa tela de
   detalhe transforma 500, 403 e queda de rede em "este registro não existe", que é uma
   afirmação sobre o dado feita por quem não conseguiu lê-lo.
7. **A verificação de seletor precisa cobrir dois níveis.** O inventário conferiu
   `production/e2e/tests/` antes de propor cada troca de rótulo e ficou tranquilo — e duas
   trocas quebraram **testes de unidade**, que ele não tinha olhado. Rótulo é contrato em
   `*.test.tsx` tanto quanto em `*.spec.ts`.
8. **Regra de voz que vive em documento não sobrevive.** A família de fuso horário reapareceu em
   quatro fases seguidas com o helper já existindo. A desta fase vive em `shared/mensagens.ts`
   porque quem chama a função acerta sem saber que existe uma regra.
9. **Um teste que reprova tudo parece rigoroso e pode não estar medindo nada.** Os três defeitos
   do §5.8.6 reprovavam 26 de 26 rotas com convicção perfeita, e nenhum tinha relação com o
   produto. Antes de comemorar um teste que pega muita coisa, verifique se ele pega a coisa
   certa.
10. **Carga do host contamina a linha de base, e a linha de base contaminada é pior que
    nenhuma.** Uma referência tirada sob load 7,92 teria mais falhas, e comparar contra ela
    tornaria a execução final **mais fácil** de aprovar. Abortar e refazer custou os mesmos 30
    minutos.
11. **Nunca mate processo por nome.** `pkill -f vite` para reiniciar a stack derrubou junto um
    servidor do **protótipo** na porta 5180, que não era alvo e não tinha nada a ver com a
    fase. Ele voltou sozinho e não houve dano — mas o PID exato era conhecido e teria bastado.


#### 5.8.11 — Merge e revalidação da base

**PR #37**, base `eng/fase-03-worker-identidade-dados-auditoria-qualidade` (a branch de
integração da cadeia — **não** `master`, que segue dez fases atrás e depende do PR #28, ainda
aberto). CI **11/11 verde** (`container-scan` em *skipping*, como nas fases anteriores),
confirmada por `gh pr checks` antes do merge, com autorização explícita do dono.

Merge em `920acb6` — 66 arquivos, com três novos: a spec de resiliência
(`production/e2e/tests/resilience-degradation.spec.ts`) e o script de limpeza versionado
(`production/infra/data-cleanup/`, com o `.sql` e o README que descreve o procedimento). A
**CI da própria branch de integração fechou verde depois do merge**: 11 jobs *success* e 1
*skipped* no commit `920acb6`.

Base revalidada com a árvore limpa:

| Gate | Resultado |
|---|---|
| `pnpm typecheck` | limpo nos 9 pacotes |
| `pnpm lint` | **0 erros, 147 warnings** |
| `pnpm run format:check` | limpo |
| `pnpm --filter web verify:ds-css` | verde |
| Testes de unidade | **web 101/101 · design-system 97/97** |
| Raio de impacto e2e | **25/25** (16,2 min) |

O raio de impacto substitui a suíte completa aqui pela decisão do dono registrada em 12/08 — a
suíte inteira já rodou na execução final desta fase (74/4 contra a referência de 72/4). Entraram
nele a spec nova (`resilience-degradation`, que reconfirmou **0 mudas · 0 travadas · 0
mentirosas** com 500 e **0 sem aviso · 0 sem vocabulário de acesso** com 403 já na base
mergeada), as duas de responsividade (`responsiveness-and-a11y`,
`navigation-and-responsiveness`), o catálogo de padrões (`patterns-catalog`, que renderiza pelo
build real os componentes do design system alterados) e as specs das telas tocadas:
`companies-people`, `opportunities-funnel`, `economic-groups`, `tasks-and-my-day`, `approvals`,
`communications-queue` e `report-definitions`. **Nenhuma falha.**

### 5.9 — Fase 8.5: Replanejamento (a decisão sobre a fonte de enriquecimento)

> **Nota de numeração**: a Fase 8.5 é registrada como **§5.9** porque `§5.8.5` já existe — é a
> subseção "Resiliência residual" da Fase 8. A Fase 9, quando for executada, ocupa o **§5.10**.

Esta fase não escreveu uma linha de código de produto. O entregável dela é uma decisão, e a
decisão mudou o escopo da Fase 9 inteira.

#### 5.9.0 — O que o enunciado dizia e a medição não confirmou (armadilha nº 20, pela décima vez)

| O que o enunciado desta fase diz | O que a medição encontrou |
|---|---|
| "o banco tem 4.418 organizações" | **4.662**, medidas em 21/08. A Fase 8 mediu 4.418 no dia anterior: **+244 em um dia**. O número não só cresce a cada suíte, ele cresceu 5,5% entre o registro da Fase 8 e a leitura desta |
| "uma é o CloudMountain; as outras 4.417 são tenants efêmeros de suíte" | **São dois tenants de trabalho, não um.** `admin@cmcrm-dev.test` — a conta com TOTP que a suíte e2e dirige — vive na organização **"CMCRM Dev"** (`7de52a4f`), fora do CloudMountain. Uma limpeza por marcador que preservasse só o CloudMountain derrubaria `login.spec.ts` e `mfa-totp.spec.ts` |
| "a Fase 9 depende de uma recarga de 90 a 120 mil tokens" | Depende de uma recarga que **não resolveria o problema**. Medido ao vivo: nenhum dos cinco buckets do contrato v4 da Econodata entrega controlador de sociedade anônima (§5.9.1) |
| "o saldo medido é 310" | **Confirmado, e é o mesmo número treze dias depois.** `GET /v4/account/balance` devolveu `{"saldoTokens":310}` em 21/08. Não houve recarga e nenhuma consulta paga passou desde o inventário |
| "uma busca completa custa ~14.845" | **15.395 hoje**, medido por `X-Estimate-Only` contra a Petrobras — endpoint grátis, `X-Tokens-Charged: 0` |
| "negócio↔oportunidade (12 contra ~90)" | **Não existe na interface.** "negócio" aparece em **um** arquivo de `apps/web/src`, e só como nome de função interna (`resumirCarteiraDeNegocios`). Nunca foi texto de tela. O par não é uma decisão de produto pendente |
| "`prefers-reduced-motion` no `framer-motion`" (§5.7.9 item 4) | O pacote não se chama `framer-motion` neste repositório: é **`motion` v13**, e vive em `packages/design-system`, não em `apps/web`. A pendência é real; o endereço dela estava errado |

Uma oitava divergência, esta de escopo: **o dono redefiniu a fase durante a execução.** O
enunciado pedia três decisões (Fase 9, banco de desenvolvimento, voz do produto); o pedido dele,
literal, foi *"essa fase é pra discutir exatamente se a Econodata é a melhor fonte para enriquecer
os dados"*. O registro segue essa ordem de prioridade: a decisão de fonte ocupa o corpo desta
seção; banco e voz ficam nos §5.9.5 e §5.9.6, decididos, mas sem o peso que o enunciado original
lhes dava.

#### 5.9.1 — A decisão central: a Econodata não tem o dado que a Fase 9 foi criada para buscar

A Fase 9 existe por um motivo específico, herdado do §5.4.11 item 5: o quadro de sócios da
Receita **não publica controlador de sociedade anônima**. A pergunta desta fase era se valia
esperar a recarga da Econodata para preencher essa lacuna.

**Primeiro, a lacuna foi confirmada com medição, não com citação.** Cinco sociedades anônimas
reais consultadas pela BrasilAPI, duas de capital fechado e três de capital aberto:

| Empresa | Natureza jurídica | Sócios no QSA | Sócios pessoa jurídica |
|---|---|---|---|
| Votorantim S.A. | Sociedade Anônima Fechada | 13 | **0** — 6 conselheiros, 6 diretores, 1 presidente |
| Cargill Agrícola S.A. | Sociedade Anônima Fechada | 4 | **0** — 3 diretores, 1 presidente |
| Vale S.A. | Sociedade Anônima Aberta | 6 | **0** |
| Raia Drogasil S/A | Sociedade Anônima Aberta | 10 | **0** |
| Magazine Luiza S/A | Sociedade Anônima Aberta | 5 | **0** |

Cinco de cinco: **zero sócios pessoa jurídica, 100% administradores**. O QSA de uma S.A. lista
quem administra, não quem é dono. É estrutural e não depende de fornecedor.

**Segundo, e é o achado que decide a fase: a Econodata reembala essa mesma base.** O contrato v4
tem cinco buckets, e nenhum deles promete acionista ou controlador:

| Bucket | O que entrega | Custo medido (grátis, por `X-Estimate-Only`) |
|---|---|---|
| `cadastro` | razão social, CNAE, endereço, capital social, **`socios[]`** — os mesmos campos do QSA | **125** |
| `estrategico` | headcount e faturamento por faixa, tecnologias | — |
| `perfilNegocio` | porte, recebimentos de governo, comércio exterior, crescimento do setor, raiz do CNPJ | **12.210** |
| `contatosBasicos` | telefones, e-mail da Receita, e-mails públicos | — |
| `contatosAvancados` | **decisores**, colaboradores, sites, redes sociais | — |
| os cinco juntos | — | **15.395** |

O bucket mais caro do contrato (`perfilNegocio`, 12.210 tokens, e o único que nenhuma fase
exercitou ao vivo) entrega perfil de negócio — porte, comércio exterior, crescimento setorial.
Não entrega estrutura de controle acionário. E o `socios[]` que o `cadastro` traz tem os mesmos
campos do QSA público, pela razão óbvia: é a mesma fonte.

**Conclusão**: recarregar de 90 a 120 mil tokens compraria decisores, telefones e faixas de
faturamento — coisas legítimas e úteis. Não compraria grupo econômico de S.A. A Fase 9, no
escopo em que foi escrita, estava esperando dinheiro para comprar um dado que o fornecedor não
vende.

##### A fonte que tem o dado é pública e gratuita

A composição acionária de companhia **aberta** é obrigação regulatória, e a CVM publica em dados
abertos. Baixado e verificado nesta fase:
`https://dados.cvm.gov.br/dados/CIA_ABERTA/DOC/FRE/DADOS/fre_cia_aberta_2026.zip` (8,1 MB), do
qual interessa `fre_cia_aberta_posicao_acionaria_2026.csv` — **31.589 linhas** com, entre outras,
as colunas `CPF_CNPJ_Acionista`, `Percentual_Acao_Ordinaria_Circulacao` e **`Acionista_Controlador`**.

| Empresa | O que a CVM devolve |
|---|---|
| Petrobras | **União Federal**, `Acionista_Controlador = S`, **100%** das ordinárias, CNPJ `00.394.460/0409-50` |
| Magazine Luiza | **Luiza Participações S.A.**, **60,6%** das ordinárias, CNPJ `00.835.086/0001-72` |
| Raia Drogasil | 26 acionistas marcados como controlador, 5 deles PJ — **controle difuso**, e a regra precisa de piso de participação |
| Vale | **nenhum** controlador declarado — capital pulverizado. É informação verdadeira, não lacuna |
| Votorantim, Cargill | **fora da base** — capital fechado não presta essa informação a ninguém |

Cobertura medida: **649 companhias** com posição acionária no exercício de 2026, das quais
**509 têm controlador pessoa jurídica identificado por CNPJ completo**; o cadastro de companhias
(`cad_cia_aberta.csv`, 1,5 MB) tem **757 ativas**, e serve de índice para decidir se um CNPJ do
CRM é sequer companhia aberta.

**E o CNPJ vem completo.** O achado A03 do §3 existe porque o QSA entrega raiz de 8 dígitos e
obriga a montar a matriz com dígito verificador calculado. Na base da CVM esse problema não
existe: o documento do acionista já vem inteiro, no formato que `economic-link.ts` compara.

**A limitação, declarada e não escondida**: isso resolve capital **aberto**. Para S.A. de capital
fechado — que é a maior parte de qualquer carteira B2B — **não há fonte pública de controle
societário**, e nenhum fornecedor pago consultado resolve isso, porque todos partem da mesma base
da Receita.

#### 5.9.2 — O mapa de fontes, medido camada a camada

A pergunta "a Econodata é a melhor fonte?" não tem resposta única porque enriquecimento não é uma
coisa só. São seis camadas, e cada uma tem uma resposta diferente. Todas as gratuitas abaixo
foram chamadas ao vivo deste host nesta fase.

| Camada | Melhor fonte medida | Custo | Prova |
|---|---|---|---|
| **1. Identidade e cadastro** | **OpenCNPJ** (`api.opencnpj.org`) | grátis, **50 req/s por IP**, sem autenticação, uso comercial liberado | Vale S.A.: razão social, CNAE principal **e secundários com descrição**, natureza jurídica, endereço completo, **telefones**, e-mail, capital social, porte, situação cadastral |
| **2. Quadro societário** | **minhaReceita** (`minhareceita.org`) | grátis | QSA com qualificação, data de entrada, faixa etária e documento mascarado |
| **3. Controle de S.A. aberta** | **CVM**, dados abertos | grátis | `Acionista_Controlador` com CNPJ completo e percentual (§5.9.1) |
| **4. Sócio em comum entre empresas** | base CNPJ completa da Receita, arquivos mensais | grátis; custa disco e uma rotina de carga | é o que destrava a **regra 4 da Fase 4**, que tem prova unitária e nunca teve prova e2e por não haver par real entre os onze CNPJs (§5.4.10) |
| **5. Decisores, e-mail e faturamento** | Econodata / Speedio / Data Stone | **R$ 280 a R$ 2.000/mês** conforme fornecedor | é a única camada em que a fonte paga é insubstituível |
| **6. Sinais de porte e risco** | **PNCP** (contratos públicos), Portal da Transparência (CEIS/CNEP) | grátis; o Portal exige chave gratuita (devolveu 401 sem ela) | PNCP respondeu sem autenticação |

**O que o mercado cobra, e por quê isso importa.** Pelos comparativos públicos de 2026, a
Econodata fica historicamente entre R$ 590 e R$ 890/mês; a Speedio, com base declarada de 60
milhões de empresas, entre R$ 300 e R$ 2.000; a Data Stone começa perto de R$ 280. São da mesma
ordem de grandeza — e as três reembalam a mesma base pública nas camadas 1 e 2. **O produto hoje
paga para obter, sobretudo, dado que é gratuito, e não obtém o dado que motivou a Fase 9.**

**Apollo.io foi avaliado a pedido do dono e não serve para este caso.** A base brasileira é
pequena perto da americana e europeia, **não traz CNPJ nem CNAE**, a cobertura de telefone é
fraca e as sequências não suportam WhatsApp — o canal dominante do B2B brasileiro. Apollo é a
escolha certa para quem vende para fora do Brasil, que não é o caso do CMCRM.

#### 5.9.3 — O desenho aprovado: enriquecimento em cascata

O dono definiu o comportamento: quando um CNPJ entra no cadastro, um job de backend enriquece
sozinho. A cascata abaixo foi aprovada nesta fase, e a ordem dela é o controle de custo:

1. **Camada gratuita, sempre.** Identidade, CNAEs, endereço, telefones da Receita, porte,
   situação cadastral e QSA. Cobre a maioria dos campos e custa zero.
2. **É companhia aberta?** O índice da CVM responde; se sim, controlador e percentual entram.
   Sem controlador declarado, o campo diz **"capital pulverizado"** — que é informação, não
   lacuna, e é a diferença entre um cadastro honesto e um cadastro vazio.
3. **Sobrou campo que importa?** Só então a consulta paga, e só nos campos que faltam. Paga-se
   pelo *gap*, não pelo cadastro — é o que torna o custo por empresa previsível.
4. **Ainda vazio?** O agente de pesquisa na web, como último recurso, marcando tudo o que
   produzir como estimado.

**Os quatro gatilhos**, todos escolhidos pelo dono: ao cadastrar o CNPJ; reprocessamento
periódico (mensal basta — a base da Receita atualiza mensalmente); sob demanda pelo vendedor; e
quando faltar dado para uma ação que vai precisar dele.

##### O perfil do tenant é aprendido, não configurado

Decisão do dono, e é a parte mais original do desenho: **o CMCRM não deve saber por configuração
manual o que a empresa usuária vende.** Na instalação nova, o setup pede o **Cartão CNPJ da
própria empresa que vai usar o sistema**; dali saem os CNAEs e o perfil dela. E o entendimento
melhora com o uso: um job inicial no setup e uma **consolidação mensal** cruzam quatro sinais —
CNAE do cartão, catálogo de produtos, histórico de oportunidades fechadas e a descrição dada no
setup — para entender o que a empresa faz.

Isso é o que dá sentido a **Share of Wallet** e **Buying Power**: os dois passam a ser calculados
em relação à categoria em que aquele tenant compete, não a uma constante escrita no código. O
mesmo mecanismo serve para qualquer empresa que instalar o produto depois.

**Três coisas que esse desenho reaproveita**, verificadas no código nesta fase:

1. O setup **já pede CNPJ** (`OrganizationStepPage.tsx`, campo "Identificação fiscal") — hoje
   como texto digitado, sem cartão e sem enriquecer nada.
2. O **OCR de Cartão CNPJ já existe inteiro**: `apps/api/src/modules/cnpj-enrichment/`, com job
   no Temporal (`cnpj-ocr-temporal-client.service.ts`), construído na Fase 4 para a empresa-cliente.
   Apontá-lo para o próprio tenant é reúso.
3. O catálogo de produtos tem `category`, mas **texto livre** — para servir de base de cálculo,
   precisa virar taxonomia.

**Share of Wallet, decidido como combinação** (e a ordem importa): o relativo primeiro — comparar
o cliente com pares da própria carteira, que não depende de fonte externa nenhuma; o número do
vendedor quando ele existir; e a estimativa da IA **apenas para priorizar**, nunca para prometer
receita. **Buying Power** sai de quatro sinais somados: faturamento e porte, sinais de atividade
(contratos públicos, comércio exterior, expansão), cruzamento com o histórico de contas
parecidas, e o poder de compra do **grupo econômico**, não só do CNPJ cadastrado.

**Lacuna se trata campo a campo**, também por decisão do dono: campo cadastral **nunca** estima —
fica vazio com a razão escrita ("S.A. fechada: controle societário não é público"); campo
comercial pode estimar, desde que marcado como estimativa e com a base do cálculo visível.

#### 5.9.4 — A Fase 9 reescrita

**Escopo anterior**: "Grupo econômico de S.A. via Econodata", bloqueada por saldo desde o começo
do programa (D04).

**Escopo novo, aprovado nesta fase**: **motor de enriquecimento em cascata**, com a Econodata
rebaixada de fonte principal a fornecedor de gap da camada 5. A fase deixa de depender de recarga
e passa a ser executável imediatamente.

Isso **emenda a D04**: o "só dado público agora, Econodata em fase própria" continua valendo na
primeira metade e muda na segunda — a Econodata não ganha fase própria, ganha uma posição na
cascata, e o dado público deixa de ser paliativo para virar a fonte primária por mérito medido.

**Consequência para a suíte, e ela precisa estar escrita**: `phase4-enrichment-and-contacts.spec.ts:156`
e `:336` falham desde a Fase 0 por saldo Econodata, e sempre tiveram "a Fase 9" como dono. Com
este escopo, elas **deixam de ter dono por essa via**: ou a camada 5 ganha um fornecedor com
saldo, ou as duas specs precisam ser reescritas para exercitar a cascata em vez do fornecedor.
Decidir isso é o primeiro item da Fase 9, não uma pendência dela.

#### 5.9.5 — Decisão sobre o banco de desenvolvimento

**Medição desta fase**, e ela é pior do que a da Fase 8:

| Medida | Fase 8 (20/08) | Esta fase (21/08) |
|---|---|---|
| organizações | 4.418 | **4.662** |
| `audit_log` | 3.128.739 | **3.138.225** |
| tamanho do banco | 3,8 GB | **3.869 MB** |

**`audit_log` sozinha ocupa 3.742 MB dos 3.869 MB — 96,7% do banco.** Dessas linhas, **176 são
do CloudMountain e 3.138.049 são de tenants que não existem mais**: 99,994%.

**O achado que muda o procedimento**: das 66 chaves estrangeiras que apontam para `organizations`,
**todas são `ON DELETE CASCADE` — e `audit_log` não está entre elas.** A coluna
`audit_log.organization_id` é `NOT NULL` e **não tem FK**. Apagar as organizações efêmeras
**não** apagaria, por cascata, os 96,7% do banco. Uma limpeza que só apagasse tenants recuperaria
quase nada de espaço, e a Fase 8 não tinha como saber disso — o README dela declara `audit_log`
fora de escopo por princípio, o que é correto para dado de trabalho e insuficiente para este
problema.

**A causa mecânica, medida**: **39 das 43 specs** criam organização pelo bootstrap real, e
**nenhuma tem teardown** (`afterAll` com remoção: zero ocorrências). O `playwright.config.ts`
**não tem `globalTeardown`** — o que significa que automatizar a limpeza custa **um arquivo e uma
linha de configuração**, não uma alteração em 39 specs.

**Decisão**: **limpar e automatizar**, com três condições que não são negociáveis:

1. **Preservar dois tenants, não um.** CloudMountain (`1bfa9a1f`) e **"CMCRM Dev"** (`7de52a4f`),
   onde vive `admin@cmcrm-dev.test`, a conta com TOTP que a suíte dirige. Uma limpeza que
   preservasse só o CloudMountain quebraria `login.spec.ts` e `mfa-totp.spec.ts`.
2. **Marcador objetivo, no rigor do §5.8.4.** O discriminante medido é o **carimbo epoch no nome**:
   4.645 dos 4.661 tenants não-CloudMountain têm epoch de 13 dígitos, 15 têm epoch de 10, e
   **exatamente um não tem carimbo nenhum** — o "CMCRM Dev", que é justamente o que deve ser
   preservado. Nem CloudMountain nem CMCRM Dev casam com o marcador.
3. **`audit_log` precisa de `DELETE` explícito**, pela ausência de FK, e recuperar os 3,7 GB em
   disco exige `VACUUM FULL` na tabela. O host tem **26 GB livres** de 60, o que comporta a
   operação — mas ela precisa de janela com a suíte parada.

**Nada foi executado.** Limpeza destrutiva exige autorização explícita do dono sobre escopo
provado, e o escopo aqui é maior que o da Fase 8 em cinco ordens de grandeza. O procedimento
versionado em `production/infra/data-cleanup/` é o modelo; o que falta é o script novo, o ensaio
com `ROLLBACK` e o aval.

**E há uma razão nova para fazer**: a camada 4 do §5.9.2 — a base CNPJ completa da Receita, que
destrava a regra 4 da Fase 4 — precisa de dezenas de GB de disco. Os 3,7 GB de trilha de
auditoria de tenants mortos deixaram de ser um incômodo estético e viraram um pré-requisito.

#### 5.9.6 — Decisão sobre a voz do produto

**Adiada, e por escolha do dono, não por omissão.** O enunciado desta fase pedia decisão sobre as
~67 ocorrências que tocam seletor de teste e sobre os quatro pares de vocabulário; o dono
redirecionou a fase para a decisão de fonte de enriquecimento antes que essa parte fosse
discutida. O que ficou medido, e que a próxima fase que pegar o assunto herda pronto:

- **Os custos do §5.8.3 se sustentam.** Medição independente: `+ Empresa` 18 ocorrências em 15
  arquivos de `e2e/tests`, `Criar empresa` 19 em 15, `Health score da conta` 6 em 3, `Abrir 360`
  4 em 3, `Salvar` 11 em 9. A diferença para os números do §5.8.3 é de contagem — ocorrência não
  é o mesmo que asserção.
- **Um dos quatro pares não existe.** "negócio" aparece em **um** arquivo de `apps/web/src` e só
  como identificador de função (§5.9.0). O par negócio↔oportunidade sai da lista: a interface já
  fala "oportunidade" de forma consistente, em 112 ocorrências.
- Os outros três pares continuam válidos e sem decisão: **conta** com dois significados,
  **pessoa↔contato** (56 contra 36) e **atividade** com dois escopos.

#### 5.9.7 — Pendências sem dono, e o que aconteceu com elas

Esta era a última fase do programa em que elas podiam ganhar dono. Duas ganharam, uma mudou de
endereço, uma continua órfã:

| Pendência | Origem | Situação após esta fase |
|---|---|---|
| Regra 4 da Fase 4 (sócio pessoa física em comum) sem prova e2e | §5.4.10 | **Ganhou dono**: é a camada 4 do §5.9.2, dentro da Fase 9 |
| Tenants efêmeros, 3,4 milhões de linhas | §5.8.9 item 7 | **Ganhou dono e diagnóstico novo** (§5.9.5): sem FK em `audit_log`, sem `globalTeardown`, dois tenants a preservar |
| `prefers-reduced-motion` no `framer-motion` | §5.7.9 item 4 | **Endereço corrigido**: o pacote é `motion` v13 e vive em `packages/design-system`, não em `apps/web`. Continua sem prova |
| Rótulo de 16 cartões da Administração no corpo do `SectionCard` | §5.6.10 item 2, §5.7.9 item 5 | **Continua sem dono**, pela terceira fase |
| `phase1-profiles-and-user-lifecycle.spec.ts:99` | §5.5.7.1 | **Continua sem dono**, pela quarta fase. Não foi reproduzida aqui: esta fase não rodou a suíte |
| Dois paddings fora da escala não rastreados | §5.6.10 item 1 | **Continua sem dono** |

#### 5.9.8 — Validação real

Esta fase não altera `apps/` nem `packages/`. O diff é de documentação, e é isso mesmo. A base
foi confirmada intacta:

| Gate | Resultado |
|---|---|
| `pnpm lint` | **0 erros, 147 warnings** — o mesmo total declarado no §5.8.8 |
| `pnpm run format:check` | limpo |
| Árvore | limpa no início e sem alteração em código de produto |
| Rotas de `router.ts` | **44** confirmadas: 19 de Administração + 25 fora (armadilha nº 7 do enunciado, verificada) |

**A suíte e2e não foi executada, deliberadamente.** O §6 pede execução de referência para medir
regressão, e não há diff de código para regredir. Rodá-la custaria 30 minutos de máquina e
acrescentaria algumas dezenas de tenants efêmeros ao problema descrito no §5.9.5 — o que seria
piorar, de propósito, o número que esta fase acabou de medir.

**Consultas externas feitas nesta fase, todas gratuitas e todas de leitura**: saldo da Econodata
(`/v4/account/balance`, `X-Tokens-Charged: 0`), três estimativas de custo (`X-Estimate-Only: true`,
cobrança zero confirmada por header), BrasilAPI para cinco CNPJs, OpenCNPJ, minhaReceita, dois
arquivos de dados abertos da CVM e o PNCP. **Nenhum token pago foi consumido**: o saldo continua
em 310.

#### 5.9.9 — O que NÃO foi provado

1. ~~**O `socios[]` da Econodata não foi visto.**~~ **RESOLVIDO na mesma sessão, com autorização
   explícita do dono para o gasto.** A consulta real foi feita: bucket `cadastro` da Petrobras,
   `X-Tokens-Charged: 125` exatos, saldo de **310 para 185**. O resultado confirma o §5.9.1 e vai
   além dele:

   | O que veio | Leitura |
   |---|---|
   | 5 sócios, **todos** "Diretor"/"Presidente" | é o QSA da Receita, reembalado |
   | `cnpjSocio` **nulo nos cinco** | nenhum caminho para holding ou grupo econômico |
   | CPF mascarado (`***.912.137-**`) | mesma máscara da fonte pública |
   | **5 itens, contra os 8 que a BrasilAPI gratuita devolve** | o cap padrão de `limite` é 5, e o corte acontece antes da cobrança |

   **Neste campo, a fonte gratuita é estritamente melhor que a paga**: entrega mais sócios, do
   mesmo dado, por zero. As 20 chaves do bucket (`razaoSocial`, `cnaePrimario`, `capitalSocial`,
   `situacaoCadastral`, `enquadramentoPorte`…) são as mesmas que o OpenCNPJ devolve de graça, com
   três extras proprietários: `melhorNomeInferido`, `setores` e `nivelAtividade`.

   **`perfilNegocio` continua sem prova ao vivo** — custa 12.210 tokens e o saldo agora é 185.
2. **A cobertura da CVM foi medida no exercício de 2026 apenas.** Empresa que não entregou o
   formulário deste ano aparece nos anos anteriores, e a rotina real precisa cair para trás.
3. **Nenhuma fonte nova foi integrada.** OpenCNPJ, minhaReceita, CVM e PNCP foram chamados de
   `curl`, não pelo produto. Latência sob carga, estabilidade e política de uso em volume não
   foram avaliadas — o "50 req/s" do OpenCNPJ é o que ele publica, não o que foi medido.
4. **Speedio e Data Stone não foram testados.** Os preços vêm de comparativos públicos de 2026,
   não de proposta comercial. A comparação honesta é rodar os mesmos dez CNPJs da carteira real
   nos três fornecedores e contar decisores e e-mails válidos — é item da Fase 9.
5. **A base CNPJ completa da Receita não foi baixada.** O endereço mudou para um compartilhamento
   Nextcloud e o volume é de dezenas de GB; a viabilidade depende do espaço que o §5.9.5 libera.
6. **A LGPD da camada 5 não foi endereçada.** O dono aprovou coletar contato corporativo e perfil
   profissional; base legal, registro de origem por campo e o encaixe com a anonimização que já
   existe (`PrivacyService.anonymizePerson`) precisam de desenho próprio na Fase 9.
7. **Nenhuma decisão sobre a voz do produto** (§5.9.6).
8. **A limpeza do banco não foi executada nem ensaiada** (§5.9.5).

#### 5.9.10 — Observações que atravessam para a Fase 9

1. **Fornecedor de dado não cria dado; ele reembala fonte.** Antes de pagar por um campo, pergunte
   de qual base pública ele sai. Três fornecedores brasileiros vendem as camadas 1 e 2 desta
   fase, e as três partem do mesmo arquivo mensal da Receita.
2. **A pergunta certa não é "esta fonte é boa", é "boa para qual camada".** "Enriquecimento" são
   seis coisas diferentes, e a resposta muda em cada uma — foi por tratá-las como uma só que a
   Fase 9 ficou nove fases esperando um saldo que não resolveria o problema dela.
3. **Endpoint de estimativa é a ferramenta mais barata que existe para decidir escopo.**
   `X-Estimate-Only: true` deu o custo exato de três consultas por zero token, e é o que permitiu
   descobrir que `cadastro` custa 125 e não 15 mil.
4. **Ausência de FK não aparece em leitura de esquema por amostragem.** As 66 cascatas de
   `organizations` davam a impressão de que apagar tenant limpava tudo; a tabela que concentra
   96,7% do banco era exatamente a que estava fora. Conte o que a lista **não** tem.
5. **Marcador objetivo tem que ser testado contra o que se quer preservar, não só contra o que se
   quer apagar.** O único tenant sem carimbo epoch entre 4.661 era justamente o segundo tenant de
   trabalho, que ninguém tinha registrado como tal.
6. **"Sem controlador" é resposta, não falha.** A Vale não tem controlador porque o capital é
   pulverizado. Um cadastro que mostra o campo vazio mente; um que diz "capital pulverizado"
   informa. É a mesma lição do §5.8: 404 é a única resposta que significa "não existe".
7. **Um enunciado de fase pode estar desatualizado quanto ao próprio escopo, não só quanto ao
   código.** Esta fase foi redefinida pelo dono durante a execução, e o registro guarda as duas
   versões — a pedida e a executada.


#### 5.9.11 — Merge e revalidação da base

**PR #38**, base `eng/fase-03-worker-identidade-dados-auditoria-qualidade` (a branch de
integração da cadeia — **não** `master`, que segue onze fases atrás). Merge em **`394656c`**,
com autorização do dono, um único arquivo alterado: 350 linhas inseridas e 3 substituídas em
`docs/CMCRM_19_PLANO_REINVENTARIO_v1.0.md`.

**O gate de CI não se aplica a este PR, e a razão foi verificada em vez de presumida.** O bloco
`on:` de `.github/workflows/ci.yml` filtra por `paths` — `production/**`,
os arquivos do design system antes da promoção (`**`), o próprio workflow e os arquivos de configuração dos
scanners. Um diff que toca apenas `docs/` **não dispara workflow nenhum, por desenho**;
`gh pr checks` devolveu *"no checks reported"* e o PR ficou `MERGEABLE`/`CLEAN`. Registrar isso
importa porque "sem checks" e "checks vermelhos" se parecem no relatório e significam coisas
opostas — e a regra do programa é que o gate seja confirmado, nunca suposto.

Base revalidada, com a árvore limpa e sem nenhuma alteração em código de produto:

| Gate | Resultado |
|---|---|
| `pnpm lint` | **0 erros, 147 warnings** — o mesmo total do §5.8.8 |
| `pnpm run format:check` | limpo |
| Rotas de `router.ts` | **44** (19 de Administração + 25 fora) |
| Diff | 1 arquivo, só documentação — **zero** em `apps/` e `packages/` |

**Não houve raio de impacto e2e**, pelo motivo do §5.9.8: não existe diff de código para
regredir, e cada execução da suíte acrescenta dezenas de tenants efêmeros ao problema que esta
fase acabou de medir e decidir resolver.

**O Artifact do §7 foi republicado no mesmo endereço**: a Fase 8.5 recebeu o chip "✓ Concluída",
o contador do topo foi para **10 de 10**, o cartão da decisão D04 carrega a emenda, o bloco da
Fase 9 foi reescrito com a cascata e as seis camadas de fonte, e a seção "Prompt de abertura"
passou a conter o prompt da Fase 9 já reconciliado — com as vinte armadilhas herdadas, os custos
medidos da Econodata e os endereços exatos das fontes públicas.

**O programa do doc 19 fecha aqui as dez fases planejadas.** A Fase 9, que era a única bloqueada,
está desbloqueada e com escopo executável — e o que a destravou não foi dinheiro, foi medir a
fonte antes de comprá-la.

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
