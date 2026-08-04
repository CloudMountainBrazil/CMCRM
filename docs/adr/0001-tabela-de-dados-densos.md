# ADR 0001 — Tabela de dados densos: TanStack Table (headless) versus AG Grid Community

**Status:** aceito
**Data:** 04 de agosto de 2026
**Spike:** Gate E, Spike 1 (`docs/CMCRM_09_PLANO_GATE_E_E_OPERACAO_v1.0.md` §3, trilha paralela) — critério de prova em `docs/CMCRM_06_INVESTIGACAO_E_DECISAO_DE_STACK_v1.0.md` §5.7 e §22 (Spike 01).

---

## 1. Contexto

O CMCRM precisa de uma tabela de dados densa para as telas de lista (Empresas, Oportunidades, Leads, Pessoas, Produtos, Propostas, Grupos, Relatórios, Tarefas, Reuniões — 10 telas reais hoje no protótipo do Gate D). O doc 06 §5.7 exige suporte a: densidade, colunas configuráveis, ordenação, filtros, agrupamento, seleção, edição, pinning, resize, exportação, acessibilidade e virtualização — com volume real de milhares de linhas, não os ~50 registros sintéticos das stories originais.

O Gate D já entregou um componente `DataTable` (`prototype/packages/design-system/src/components/DataTable/DataTable.tsx`) construído sobre `@tanstack/react-table` v8: paginação client-side, ordenação, seleção com checkbox, acessibilidade auditada (um bug real de ARIA — `role="row"` sobrescrito quebrando a cadeia `role="cell"` — foi encontrado e corrigido na Fase 9, doc 08), 6 testes automatizados e uso em produção em 10 páginas do protótipo. O doc 06 §5.7, porém, registrou preferência inicial por AG Grid Community, condicionada a validação técnica — este spike é essa validação.

## 2. Critérios avaliados

1. **Performance com volume real** — 10.000 linhas sintéticas (doc 06 §22 exige "10 mil linhas"), não os ~50 registros mockados.
2. **Paridade com o `DataTable` já validado** no Gate D (acessibilidade, integração com tokens, i18n pt-BR).
3. **Licenciamento** — confirmar que nenhuma feature necessária ao Release 1 exige AG Grid Enterprise.
4. **Esforço de integração** com os tokens/design system aprovados nos Gates C/D (Tailwind v4 + `tokens.css`).

## 3. Investigação técnica realizada

Toda a validação foi feita com código real, não apenas leitura de documentação:

- **Dataset sintético de 10.000 linhas** (empresas com nome, segmento, responsável, oportunidades abertas, pipeline em R$, última interação, próxima ação) — gerado por `buildCompanies(10000)`, reaproveitando o gerador já existente em `DataTable.stories.tsx`.
- **Story de volume permanente** — `Volume10Mil` (`título: Dados/DataTable`, `id: dados-datatable--volume-10-mil`) adicionada ao `DataTable.stories.tsx` do design system, com `pageSize=50`. Fica como regressão viva: qualquer mudança futura na tecnologia de tabela precisa continuar navegável e responsiva nela antes de ir para produção.
- **Trial técnico isolado do AG Grid Community 36.0.2** (MIT) — `ag-grid-community` + `ag-grid-react` instalados temporariamente como devDependency do design system, componente `AgGridVolumeDemo` com o mesmo dataset de 10.000 linhas, tema construído via Theming API (`themeQuartz.withParams(...)`) mapeando os tokens reais do CMCRM (`--accent: #1D5FC2`, `--ink: #16324F`, `--border: #DCE3EA`, `font-ui` do sistema). **Removido do repositório ao final do spike** (decisão não foi adotar) — evidência preservada neste ADR.
- **Medição via Playwright real** (Chromium headless, mesmo binário já usado no Gate D/Fase 14), contra o build estático do Storybook de cada tecnologia: tempo de render inicial, tempo de ordenação (coluna texto "Empresa", 1º e 2º clique) e tempo de ordenação numérica (coluna "Pipeline"), medidos do clique até a mudança do atributo `aria-sort` no cabeçalho. 3 execuções por tecnologia para checar variância.

### 3.1 Resultados — performance (10.000 linhas, médias de 3 execuções)

| Métrica | TanStack Table (`DataTable` atual) | AG Grid Community (trial) |
|---|---|---|
| Render inicial | ~370 ms | ~470 ms |
| Ordenar texto (1º clique) | ~195 ms | ~285 ms |
| Ordenar texto (2º clique) | ~705 ms | ~140 ms |
| Ordenar numérico (Pipeline) | ~70 ms | ~175 ms |
| Linhas no DOM por página | 50 (sem virtualização — página inteira) | ~24 (virtualização mesmo dentro da página) |

**Conclusão de performance: empate técnico.** As duas tecnologias ficam abaixo de ~700 ms em todas as interações medidas com 10 mil linhas — nenhuma delas é perceptivelmente lenta para o usuário, e nenhuma é gargalo real no volume-alvo do Release 1. A paginação do `DataTable` atual (50 linhas renderizadas por vez) já resolve o problema que a virtualização do AG Grid resolveria de outra forma — o padrão de UI do CMCRM (doc 04, wireframe de Empresas) é paginação, não scroll infinito, então a virtualização de linha-a-linha do AG Grid não é uma vantagem que o produto vá efetivamente usar.

### 3.2 Resultado — tamanho de bundle (build real do Storybook, mesmo bundler/Vite)

| Chunk | Tamanho (min) | Gzip |
|---|---|---|
| `DataTable.stories` (TanStack, já em produção) | 60,47 kB | 16,48 kB |
| `AgGridTrial.stories` (AG Grid Community + React wrapper) | 662,69 kB | 188,30 kB |

AG Grid Community adiciona **~11× mais peso** ao bundle do que a solução atual, mesmo sem nenhuma feature Enterprise — custo real de carregar o motor completo do grid (agrupamento, master-detail, editores de célula etc.) mesmo quando só sorting/paginação/seleção são usados. Esse custo é pago uma vez (chunk compartilhado entre as 10 telas que usam `DataTable`), mas ainda é peso real de carregamento inicial num produto B2B que já compete com TwentyCRM em percepção de velocidade.

### 3.3 Resultado — licenciamento (revalida o risco identificado no doc 06 §5.7)

Confirmado via documentação oficial do AG Grid: **Row Grouping e Set Filter são features Enterprise** (pagas) — não estão disponíveis no pacote `ag-grid-community` (MIT). Isso à primeira vista seria um risco para o CMCRM, que lista "agrupamento" como requisito em doc 06 §5.7.

Mas ao cruzar com os wireframes reais (doc 04): o **agrupamento de oportunidades é resolvido pela visão Kanban** (doc 04 §12, "Wireframe — Lista/Kanban de Oportunidades", card com toggle `[Tabela|Kanban]`), não por agrupamento nativo de grid — e os **filtros de lista são uma barra de filtro própria do app** (`[Todas ▼] [Responsável ▼] [Segmento ▼] [Mais filtros] [Buscar____]`, doc 04 linha 368, componente `FilterBar` já existente no design system), não o filtro nativo de coluna do grid. **Nenhuma tela do Release 1 depende de uma feature Enterprise do AG Grid** — o risco do doc 06 não se concretiza, mas por uma razão que também neutraliza a principal vantagem teórica do AG Grid: o CMCRM não usa UI nativa de filtro/agrupamento de grid em nenhuma das duas tecnologias, então esse não é um critério que separa as opções.

O que sobra de Community (sorting, seleção, pinning, resize, reorder, export CSV, virtualização, Theming API) cobre o Release 1 nas duas tecnologias — TanStack Table headless dá acesso equivalente a pinning/resize/reorder via sua própria API (`column.getIsPinned()`, `column.getSize()`, `columnOrder` state), ainda não implementados no `DataTable` atual, mas sem exigir nova dependência.

### 3.4 Resultado — esforço de integração (achado mais decisivo do spike)

- **AG Grid v33+ exige registro explícito de módulos** (`ModuleRegistry.registerModules([...])`) para paginação, seleção de linha e `cellClass`. Sem isso, a 1ª tentativa do trial falhou silenciosamente em runtime (`AG Grid: error #200` no console, um erro por módulo faltante) e o grid renderizou em estado degradado.
- **Mesmo após corrigir o registro de módulos, o grid não pintou visualmente as linhas** quando combinado com o pipeline CSS real do CMCRM (Tailwind v4 + `tokens.css` + `@theme`) — cabeçalho e paginação funcionavam (contagem de linhas no DOM confirmada via Playwright: 24 linhas presentes), mas o corpo da tabela ficou em branco e colunas sumiram visualmente. Isso indica conflito de cascata entre a stylesheet injetada pela Theming API do AG Grid e o reset/`@layer` do Tailwind v4 — um problema de integração real, não hipotético, encontrado nos primeiros minutos de uso, que exigiria investigação dedicada de ordem de cascata CSS para resolver.
- **Texto de paginação em inglês por padrão** ("Page 1 of 200") — precisaria de `localeText` customizado para pt-BR, mais um item de esforço de integração não necessário no `DataTable` atual (já 100% pt-BR).
- Em contraste, o `DataTable` atual não tem nenhum desses atritos porque foi construído desde o início dentro do mesmo pipeline Tailwind v4 + tokens — zero custo de integração incremental, e o investimento de acessibilidade (ARIA, navegação por teclado, 6 testes automatizados) já está feito e validado em produção nas 10 telas do protótipo.

## 4. Decisão

**Permanecer com TanStack Table (headless) — não adotar AG Grid Community para o Release 1.**

O `DataTable` atual do design system continua sendo a base para todas as telas de lista densa do CMCRM. As lacunas reais identificadas no doc 06 §5.7 que o componente ainda não cobre — resize de coluna, pinning, reorder de coluna e exportação CSV — são extensões incrementais da mesma biblioteca já instalada (`@tanstack/react-table` já expõe essas APIs de forma headless), não uma justificativa para trocar de tecnologia. Ficam registradas como trabalho futuro, fora do escopo deste spike (que é decidir a tecnologia, não implementar as features).

A preferência inicial do doc 06 §5.7 por AG Grid Community é revertida por este ADR com base em evidência técnica: no volume-alvo do produto (milhares de linhas, paginado), as duas tecnologias empatam em performance; a licença Community não é um risco real para nenhuma das duas (porque filtro e agrupamento são componentes próprios do app, não features nativas de grid); e o AG Grid perde claramente em peso de bundle (~11×) e em esforço de integração real (módulos, cascata CSS, i18n), contra uma base já construída, testada e auditada em acessibilidade.

## 5. Consequências

- Nenhuma migração de tecnologia é necessária — reduz risco e escopo do Gate F.
- Fica como débito técnico documentado (não bloqueante para o Release 1): adicionar ao `DataTable` — column resize, column pinning, column reorder (drag, reaproveitando `@dnd-kit` já usado no `Kanban`) e exportação CSV, todos via API headless do `@tanstack/react-table` já instalado.
- Se um caso de uso futuro exigir volume por scroll contínuo sem paginação (não previsto no Release 1) ou agrupamento nativo de grid, este ADR deve ser revisto — a decisão é válida para o padrão de UI atual (paginação + Kanban + filtro em barra própria), não uma rejeição permanente do AG Grid.
- `docs/CMCRM_06_INVESTIGACAO_E_DECISAO_DE_STACK_v1.0.md` §5.7 e §22 devem ser lidos em conjunto com este ADR — a preferência inicial ali registrada foi testada e revertida aqui.

## 6. Alternativas descartadas

- **AG Grid Community** — descartada por este spike; evidência nas seções 3.2–3.4. Não descartada por licenciamento (Community cobre o necessário), e sim por peso de bundle e atrito de integração real medido.
- **AG Grid Enterprise** — não avaliada; nenhum requisito do Release 1 (doc 04, doc 06) depende de Row Grouping ou Set Filter nativos, então o custo de licença Enterprise nem chegou a ser um fator de decisão.

## 7. Registro de alterações

| Versão | Data | Alteração |
|---|---|---|
| 1.0 | 04/08/2026 | Primeira versão. Decisão: permanecer com TanStack Table. Validação com dataset sintético de 10.000 linhas, trial isolado de AG Grid Community 36.0.2 (removido após avaliação), benchmarks reais via Playwright, comparação de bundle e achados de integração (registro de módulos, conflito de cascata CSS, i18n). |
