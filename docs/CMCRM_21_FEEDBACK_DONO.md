# CMCRM — Feedback do dono (coleta 21/08)

Catálogo de relatos do dono usando o app em `https://192.168.3.197:5173`.
Coleta em andamento: nada é medido, diagnosticado ou corrigido enquanto ele não disser "terminei".

| id | relato (palavras dele) | onde | o que ele esperava | severidade que ELE deu |
| --- | --- | --- | --- | --- |
| F01 | o gráfico de pipeline está cortando informações e fica só na metade | Meu Dia | o gráfico usando toda a extensão da página | não informada |

| F02 | o gráfico de previsão de fechamento por mês está enorme, completamente desproporcional | Vendas > Pipeline | um gráfico em proporção com o resto da tela | não informada |

| F03 | onde está o botão de enriquecer a empresa para acionamento manual? | Empresas | um botão para enriquecer a empresa, acionado por ele | não informada |

| F04 | organize melhor os filtros, deixa muito espaço vazio; coloque o botão cores, tags, categorias ao lado do campo de busca | Calendário | filtros mais compactos, com cores/tags/categorias ao lado da busca | não informada |

## F01

> no meu dia, o grafico de pipelina esta cortando informacoes. o grafico de pipeline deve usar toda a extensao da pagina e nao ficar só na metade.

- **onde**: tela Meu Dia (`/app/today`), gráfico de pipeline
- **o que ele esperava**: o gráfico ocupando toda a largura da página, sem cortar informação
- **severidade dada por ele**: não informada

## F02

> em vendas-pipeline, o grafico de previsao de fechament opor mes esta enorme. completamente desproporcional

- **onde**: Vendas > Pipeline, gráfico "previsão de fechamento por mês"
- **o que ele esperava**: gráfico em tamanho proporcional ao resto da tela
- **severidade dada por ele**: não informada

## F03

> em empresas, onde está o botao de enriquecer a empresa para acionamento manual???

- **onde**: Empresas (lista e/ou detalhe da empresa)
- **o que ele esperava**: um botão de enriquecer a empresa, disparado manualmente por ele
- **severidade dada por ele**: não informada
- **nota**: enriquecimento por CNPJ já consta no doc como não entregue (depende de credencial paga). Registrado assim mesmo — a insatisfação dele com a decisão é informação nova.

## F04

> em calendario organize melhor os filtros. deixa muito espaco vazio. coloque o botao cores, tags, categorias, ao lado do campo de busca.

- **onde**: Calendário, área de filtros
- **o que ele esperava**: filtros organizados sem tanto espaço vazio, com o botão de cores/tags/categorias posicionado ao lado do campo de busca
- **severidade dada por ele**: não informada

---

# Medição (21/08, após "comece")

Ambiente: instância real em `https://192.168.3.197:5173`. Como a conta do dono tem senha
temporária que esta sessão não possui, cada medição rodou em tenant novo criado pelo bootstrap
real, **semeado com o mesmo formato de dado do tenant CloudMountain** (conferido no banco:
5 empresas, nenhuma com CNPJ; 8 oportunidades, 7 abertas, 5 com dono, apenas 1 com data de
fechamento). Capturas em `production/e2e/test-results/medicao/`.

## F01 — funil do Meu Dia · **defeito real** (duas causas)

- **existe?** sim, `/app/today`, bloco "Painel comercial".
- **está visível?** parcialmente. Medido em três larguras: a coluna do funil mede **483px @1280**,
  611px @1536 e 803px @1920, contra **1064/1320/1704px de área útil da página**. O funil fica
  em metade da linha porque o bloco é `grid lg:grid-cols-2`, e a pizza ao lado é limitada a
  300px — sobram ~500px vazios à direita.
- **o dado está certo?** sim (R$ 180mil/275mil/95mil/410mil/620mil/850mil, 21%…100%): o valor
  vem certo da API e **é a tela que o corta**. Na captura @1920 os valores em R$ acima das
  etapas aparecem cortados na horizontal e os nomes das etapas embaixo ("Novo Lead",
  "Qualificação", …) aparecem cortados pela metade. Causa: o funil desenha rótulos FORA da
  caixa do SVG (`overflow-visible`), mas o pai é `div.overflow-x-auto` — e `overflow-x: auto`
  transforma o eixo vertical em `auto` também, clipando o que sai em cima e embaixo. @1280 o
  corte é pior: a última etapa ("Ganha") também é cortada à direita.

## F02 — previsão de fechamento por mês · **defeito real**

- **existe?** sim, `/app/pipeline`.
- **está visível?** demais. Medido: o gráfico mede **982×491 @1280**, 1238×619 @1536 e
  **1622×811 @1920** — mais alto que a janela inteira (900px). O card passa de 870px de altura.
- **causa**: `BarChart` usa `aspect-[2/1] w-full` (design-system). Como a altura é derivada da
  largura, quanto maior o monitor, mais alto o gráfico — sem teto. `LineChart` tem exatamente a
  mesma linha, então o mesmo defeito existe em toda tela que usa linha.
- Agrava no dado real do dono: só **uma** oportunidade tem data de fechamento, então uma barra
  isolada de 72px de largura ocupa uma faixa de 800px de altura.

## F03 — botão de enriquecer em Empresas · **defeito real (de alcance), não ausência**

- **existe?** sim, mas **só na ficha da empresa** (`/app/companies/:id`, card "Dados
  enriquecidos", botão "Enriquecer agora").
- **está visível?** na lista de Empresas **não há acionamento nenhum** — só o filtro
  "Enriquecimento: todos" e a coluna "Enriquecida em". Na ficha o botão aparece cinza e inerte
  para as empresas dele, porque é `disabled` quando a empresa não tem CNPJ — e **nenhuma das 5
  empresas do CloudMountain tem CNPJ** (conferido no banco). Ou seja: ele viu um botão apagado
  ou não viu botão algum.
- **o dado está certo?** sim, e o motor funciona: com CNPJ real o botão habilita, o clique
  enriquece de verdade e volta dado da Receita Federal via BrasilAPI (endereço, CNAE etc.,
  `source: brasilapi`). **Não é o item "enriquecimento depende de credencial paga"** do §5.5 —
  esse é só a parte Econodata; a consulta pública funciona sem credencial.

## F04 — filtros do Calendário · **defeito real**

- **existe?** sim: campo "Buscar eventos…" e os botões Cores, Tags, Categorias.
- **está visível?** sim, e é exatamente o que ele descreve: ocupam **duas linhas** — a busca
  sozinha (≈200px de 1300 disponíveis) e, embaixo, os três botões. Cerca de 45px de altura e a
  largura inteira da linha desperdiçados.

## Agrupamento por causa raiz

| causa | itens | o que é |
| --- | --- | --- |
| A. O gráfico dita o layout | F01, F02 | proporção presa à largura disponível, sem teto de altura nem largura escolhida pelo conteúdo |
| B. Container corta o que desenha fora da caixa | F01 | `overflow-x-auto` clipa os rótulos do funil no eixo vertical |
| C. Filtros empilhados sem aproveitar a linha | F04 | busca e botões em linhas separadas |
| D. Ação existe, mas não onde ele está | F03 | enriquecer só na ficha, e inerte sem CNPJ |

---

# Correção (21/08)

Branch `fix/feedback-dono-f01-f04`, a partir de
`eng/fase-03-worker-identidade-dados-auditoria-qualidade`.

| item | o que mudou | onde |
| --- | --- | --- |
| F01 | funil ganha toda a linha menos a largura da pizza; faixa de rótulo com piso em `rem` para o texto não escapar da caixa | `TodayPage.tsx`, `FunnelChart.tsx` |
| F02 | teto de altura (`max-h-[22.5rem]`) e largura limitada ao que as categorias pedem | `BarChart.tsx`, `LineChart.tsx` |
| F03 | ação "Enriquecer"/"Cadastrar CNPJ" por linha na lista de Empresas; na ficha, sem CNPJ o botão abre a edição em vez de ficar inerte | `CompaniesPage.tsx`, `CompanyEnrichmentCard.tsx`, `CompanyDetailPage.tsx`, `EditCompanyDialog.tsx` |
| F04 | busca e Cores/Tags/Categorias numa linha só | `EventManager.tsx` |

## Medição depois (mesmo método de antes)

| item | antes | depois |
| --- | --- | --- |
| F01 largura do funil @1280 / @1920 | 483 / 803px | **666 / 1306px** (de 1064 / 1704 úteis) |
| F01 rótulos cortados | valores em R$ e nomes das etapas | **nenhum** (medido rótulo a rótulo contra a caixa) |
| F02 gráfico @1920 | 1622×811px, card 870px | **576×288px**, card 366px |
| F03 acionamento na lista | nenhum | **"Enriquecer"** (com CNPJ) e **"Cadastrar CNPJ"** (sem), com enriquecimento real disparado da lista |
| F04 busca e filtros | duas linhas | **mesma linha** (topo idêntico em 1280 e 1920) |

O `LineChart` entrou junto por ter a mesma linha de código do `BarChart` — o defeito existia
em toda tela de linha, não só na de barras.

## O que fica de fora, e por quê

- **Econodata** (enriquecimento pago) continua fora: depende de credencial que esta sessão não
  gasta sem autorização. A consulta pública da Receita Federal, essa funciona e agora é
  acionável da lista.
- **Nada** foi mexido no que exige revisão humana antes de a IA falar com cliente (D02).
