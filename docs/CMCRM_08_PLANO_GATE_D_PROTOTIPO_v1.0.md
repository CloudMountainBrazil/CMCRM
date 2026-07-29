# CMCRM — Plano de Implementação do Gate D (Protótipo Navegável) v1.5

**Status:** aprovado pelo proprietário do produto em 28/07/2026
**Objetivo:** construir o protótipo navegável exigido pelo Gate D (doc 05), em 16 fases executáveis uma por vez, cada uma preferencialmente em uma conversa nova.
**Painel de acompanhamento:** ver a Artifact publicada (URL registrada no doc 07 / mencionada na conversa que aprovou este plano) — cada fase concluída atualiza o painel e gera o prompt de handoff da fase seguinte.

---

## Contexto

O CMCRM concluiu o Gate C (wireframes de alta fidelidade das 11 telas obrigatórias, aprovados em 28/07/2026 — ver `CMCRM_07_REGISTRO_DE_DECISOES_v0.1.md` §2.18). Pela governança do projeto (`CMCRM_00_INDICE_E_GOVERNANCA_v1.0.md`), o próximo passo obrigatório antes de qualquer código de produção é o **Gate D — Protótipo Navegável**: uma aplicação React real, isolada do futuro repositório de produção, com dados mockados, que valida navegação, comportamento, responsividade e componentes antes de investir em arquitetura de produção.

Projeto greenfield — não existe nenhum código de protótipo hoje, só os documentos normativos em `docs/` e os wireframes estáticos em HTML/CSS/JS em `design/` (referência visual definitiva). Especificação normativa: `CMCRM_05_ESPECIFICACAO_PROTOTIPO_NAVEGAVEL_v1.0.md`. Stack decidida: `CMCRM_06_INVESTIGACAO_E_DECISAO_DE_STACK_v1.0.md`.

Ambiente confirmado em 28/07/2026: Node v24.18.0, npm 11.16.0, corepack 0.35.0 (pnpm ainda não habilitado), git 2.43.0, ~45GB livres. Nenhum repositório git existia ainda em `cmcrm/` até este plano ser aprovado.

**Ambiente canônico de execução (fixado na Fase 0, 28/07/2026):** todo o trabalho do Gate D — repositório git, workspace pnpm, servidores de dev, Storybook, testes — roda em **`cmcrm-dev-01`** (CT 105 no host `home-core-01`, Ubuntu 24.04 LXC, IP `192.168.3.197`), não na máquina local de onde as sessões são abertas. Acesso: `ssh -i ~/.ssh/openai_ops_ed25519 sakae@192.168.3.197`. Node.js foi atualizado de 22 para **24.18.0 LTS** (repositório NodeSource ajustado de `node_22.x` para `node_24.x`) para alinhar com a baseline do doc 06 §4.1. O repositório git de `cmcrm/` (`docs/`, `design/`, `prototype/`) vive inteiramente em `/home/sakae/projects/cmcrm/` **nesse CT**; qualquer cópia local em outra máquina é apenas um espelho de leitura dos documentos, não a fonte de verdade — não editar nem commitar a partir dela. Cada fase seguinte deve abrir a conversa nova já assumindo esse host, sem reconfirmar a decisão.

## Decisões estruturais (valem para todas as fases)

1. **Localização:** `/home/sakae/projects/cmcrm/prototype/` — pasta de topo, irmã de `docs/` e `design/`, **não** aninhada em `apps/` como a futura estrutura de produção do doc 06 §16. O protótipo é descartável (doc 05 §18, doc 00); mantê-lo isolado como pasta de topo deixa isso inequívoco.
2. **Git:** inicializar na raiz `cmcrm/` (cobre `docs/`, `design/` e `prototype/` num histórico só). Primeiro commit com o estado atual antes de tocar em código.
3. **Gerenciador de pacotes:** pnpm workspace (`corepack enable && corepack prepare pnpm@latest --activate`), sem Nx/Turborepo (doc 06 §16: simples é melhor com um único app).
4. **Estrutura interna:**
   ```text
   prototype/
     pnpm-workspace.yaml, package.json, tsconfig.base.json, .gitignore
     apps/web/            (Vite + React 19.2 + TS — a SPA)
     packages/design-system/   (tokens, primitivas Radix+Tailwind, Storybook)
     packages/mock-data/       (fixtures, handlers MSW, motor de cenários)
     e2e/                      (Playwright: specs, screenshots)
   ```
5. **Portação de tokens:** `design/design-system-v1.html` já define os tokens como CSS custom properties em três blocos (`:root` claro, `@media (prefers-color-scheme: dark)`, `:root[data-theme]`). Copiar quase 1:1 para `packages/design-system/src/tokens.css`; manter o mecanismo de tema por atributo `data-theme` no `<html>` (não trocar pela estratégia `dark:` do Tailwind); mapear `tailwind.config.ts` para ler as variáveis, não hardcodar hex.
6. **Motor de 15 cenários (doc 05 §7) via MSW:** generaliza o padrão de `state-switch` já usado nos wireframes HTML. Fixtures em `packages/mock-data/src/fixtures/*.ts`; cenários como transformações sobre o fixture base em `packages/mock-data/src/scenarios/`; seleção por query param (`?scenario=...`, permite deep-link para Playwright) + overlay dev-only (atalho de teclado, nunca visível em screenshots finais). Cenários de usuário (executivo/gestor/visualizador) afetam também navegação/permissões, não só dados. Cenário "mobile" é resolvido por emulação de viewport no Playwright, não pelo motor de dados.
7. **Sequenciamento das telas:** App Shell primeiro (todas as telas moram dentro dele), depois na ordem dos roteiros de teste A-F do doc 05 §10: Meu Dia → Comunicações → Empresas → Oportunidades → Reuniões/Aprovações → Administração.
8. **Lacunas conhecidas:** rotas do doc 05 §5 sem wireframe do Gate C (`/app/tasks` standalone, `/app/groups`, `/app/leads`, `/app/people` além de Carlos Mendes, `/app/products`, `/app/proposals`, `/app/reports`) serão construídas na Fase 13 reaproveitando os padrões já aprovados (DataTable, SidePanel, 360), sinalizadas no relatório de validação como extensão de design sem aprovação visual prévia — não podem ficar vazias (item proibido do doc 05 §18).
9. **Decisão local de protótipo (não decisão de produção):** usar TanStack Table (headless) em vez de AG Grid Community para o DataTable do protótipo — a escolha de produção continua pendente do Spike 01 (doc 06 §22). Registrar isso no relatório de validação final.
10. **TypeScript 6.0.3, não 7 (decisão tomada na Fase 0):** doc 06 §4.2 já previa esse risco — na data da Fase 0, `typescript-eslint` 8.65.0 declara peer dependency `typescript: ">=4.8.4 <6.1.0"`, incompatível com TypeScript 7.0.2. Fallback aplicado em todo o workspace do protótipo (`tsconfig.base.json` e todos os `package.json`), conforme a regra do doc 06 de não quebrar ferramentas críticas por ganho de compilação. Reavaliar quando `typescript-eslint` publicar suporte a TS7.
11. **Mapeamento de tokens via `@theme` (CSS), não `tailwind.config.ts` (decisão tomada na Fase 1):** a decisão estrutural 5 previa um `tailwind.config.ts`, mas o workspace já usa Tailwind v4 (`@tailwindcss/vite`, confirmado na Fase 0), cuja forma idiomática de configuração é CSS-first. `packages/design-system/src/styles.css` importa `tokens.css` e declara um bloco `@theme` com aliases namespaced (`--color-accent: var(--accent)`, `--font-sans: var(--font-ui)`, `--radius-ds: var(--radius)`, `--shadow-ds-card: var(--shadow-card)` etc.) — nomes diferentes dos tokens de origem para evitar auto-referência, já que tokens e aliases são a mesma variável CSS global. A escala de espaçamento não precisou de token próprio: a escala padrão do Tailwind v4 (múltiplos de 4px) já bate com a escala de 4–32px do doc 04. Tamanhos de fonte específicos (20/600 título de página, 13/400 corpo etc.) são aplicados como valores arbitrários (`text-[13px]`) nos componentes, não como tokens de tema — decisão local de protótipo, reavaliável se a repetição entre telas justificar tokens semânticos de tipografia.
12. **Kanban: @dnd-kit + alternativa por teclado, largura mínima de coluna 180px (decisão tomada na Fase 2):** drag-and-drop por ponteiro via `@dnd-kit/core` (droppable por coluna); como o sensor de teclado do dnd-kit usa uma heurística de coordenadas por pixel que não mapeia bem para colunas discretas, a navegação por teclado (obrigatória, doc 05 §12) foi resolvida à parte — cartão focado + setas esquerda/direita movem entre colunas adjacentes, testável de forma determinística sem simular ponteiro. A largura mínima de coluna do wireframe (`minmax(190px, 1fr)`, `design-system-v1.html`/`oportunidades-v1.html`) foi reduzida para 180px: com 7 colunas, gap de 8px e bordas de 1px, 190px ultrapassa os 1366px exigidos pelo critério de validação da Fase 2 (7×190 + 6×gap + bordas > 1366); 180px cabe com folga. Decisão local de protótipo, não altera o wireframe como referência visual.
13. **Correção de contraste WCAG 2 AA em três tokens de tema claro (decisão tomada na Fase 2):** o axe-core, rodado pela primeira vez como critério de validação (Fase 2, contra DataTable e Kanban), encontrou três cores de texto do tema claro abaixo do mínimo 4.5:1 — `--neutral-500`/`--text-muted` (4.14–4.41:1 contra branco/`--neutral-50`), `--warning` (3.23–3.65:1) e `--success` (3.83–4.33:1) contra branco e contra os próprios fundos tintados de badge (`--warning-bg`/`--success-bg`). `--warning`/`--success` já afetavam o `Badge`/`Priority` da Fase 1 (não descoberto então, pois a Fase 1 validou por paridade visual, sem axe automatizado) — corrigido na origem (tokens), sem alterar os componentes da Fase 1. Valores ajustados apenas no tema claro (o escuro já cumpria ≥6:1 nos três casos): `--neutral-500` `#6B7A88`→`#63717E`, `--warning` `#B57A12`→`#90610E`, `--success` `#1F8B4C`→`#1B7A42`. Registrado também no cabeçalho de comentário de `tokens.css`.
14. **Modelagem de entidades é um subconjunto pragmático do doc 01 §7 (decisão tomada na Fase 3):** `packages/mock-data/src/types/entities.ts` usa o vocabulário e os campos do doc 01 §7 (Organização, Equipe, Grupo Econômico, Empresa, Pessoa, Lead, Pipeline/Etapa, Oportunidade, Stakeholder) mas não replica todos os campos enumerados lá (ex. Proposta e Item da Oportunidade completos, catálogo de permissões) — só o necessário para o dataset de demonstração do doc 05 §6 e para as telas das fases 4-13. É modelo de protótipo, não o modelo de dados de produção; decisão local, coerente com o item 1 (protótipo descartável).
15. **Fixtures do funil de oportunidades seguem o doc 05 §6 como fonte de verdade, não a story do Kanban da Fase 2 (decisão tomada na Fase 3):** a story `Kanban.stories.tsx` da Fase 2 usava dados de exemplo informais para demonstrar drag-and-drop (proprietário: `Carla Nunes`, inexistente na lista de 6 usuários do doc 05 §6.1; Renovação CFTV alocada na coluna Diagnóstico). Os fixtures reais (`packages/mock-data/src/fixtures/opportunities.ts`) seguem o doc 05 §6 e o doc 07 §2.11: Renovação CFTV fica em Qualificação, e o dono do card foi corrigido para Camila Alves. Verificação de consistência: R$ 850.000 (Expansão Data Center) + R$ 210.000 (Renovação CFTV) = R$ 1.060.000, batendo com o "pipeline aberto" declarado para a Atlas Engenharia no doc 05 §6.3. Vale atualizar a story do Kanban numa fase futura de UI para importar os dados de `mock-data` em vez de manter os dois conjuntos em paralelo.
16. **Handlers MSW usam padrão de rota com curinga de origem, não caminho puro (decisão tomada na Fase 3):** `packages/mock-data/src/msw/handlers.ts` registra as rotas como `*/api/...` em vez de `/api/...`. Causa: no ambiente de testes (Vitest + Node 24 + msw 2.15.0), handlers com caminho puro não casam contra requisições reais (`fetch` para uma URL absoluta) — reproduzido isoladamente fora do Vitest, confirmado como comportamento da própria lib nesta versão, não um bug do protótipo; o padrão `*/api/...` funciona de forma idêntica no navegador e no Node. O pacote `mock-data` também ganhou um `exports` map dedicado (`./msw/browser`, `./msw/server`) para que o worker de navegador (que só deve rodar em `apps/web`) e o servidor de testes (Node) não sejam importados pelo barrel público (`mock-data`), evitando puxar APIs só-de-navegador para consumidores em Node.
17. **Itens de nav do wireframe sem rota própria apontam para a página existente mais próxima (decisão tomada na Fase 4):** o App Shell (`design/app-shell-meu-dia-v1.html`) mostra "Pipeline" (grupo Vendas), "Pipeline em risco" e "Qualidade dos dados" (grupo Inteligência) como itens de navegação, mas nenhum dos três tem rota própria nas rotas mínimas do doc 05 §5 — só `/app/opportunities` e `/app/reports`. Em vez de inventar rotas fora do doc 05 ou omitir os itens do menu (quebrando a paridade visual com o Gate C), "Pipeline" aponta para `/app/opportunities` e os outros dois para `/app/reports`; cada um é tratado como uma futura sub-view/aba dessas páginas, a ser detalhada quando as Fases 9/13 as implementarem de fato. `packages/mock-data` e o doc 05 continuam a fonte de verdade sobre quais rotas existem — o wireframe, aqui, é só referência visual do menu.
18. **Roteamento code-based sem `@tanstack/router-plugin` e sem registrar `Register` do TanStack Router (decisão tomada na Fase 4):** as ~48 rotas de `/app`/`/app/admin` são geradas por `.map()` sobre `APP_ROUTES`/`ADMIN_ROUTES` (`apps/web/src/routes/config.ts`), não escritas uma a uma — a maioria é placeholder até as Fases 5-13, e não justificam o passo de build extra do plugin de codegen de arquivos. Efeito colateral: como um array gerado por `.map()` não é uma tupla, o TypeScript não preserva o literal de cada `path`, e registrar `declare module "@tanstack/react-router" { interface Register { router: typeof router } }` colapsava o tipo de `to` em `Link`/`navigate`/`redirect` para uma união quase vazia (`"/" | "/login" | "/app" | "." | ".."`) em vez das ~48 rotas reais — um falso positivo do compilador (a árvore resolve certo em runtime), não um erro de navegação. Por isso o protótipo não registra `Register`: `to` aceita `string` sem checagem literal, em troca de dispensar o codegen para rotas majoritariamente placeholder. Reavaliar se/quando o protótipo adotar o plugin de codegen (ex.: ao construir de fato as ~48 telas nas Fases 5-13).


## Fases

### Fase 0 — Bootstrap do ambiente e ferramental — **concluída em 28/07/2026**
Repositório git + workspace pnpm + Vite/React/TS scaffold + Tailwind + Radix instalados (sem tokens ainda) + ESLint/Prettier + Vitest + Storybook (vazio) + Playwright (smoke test) + MSW instalado. Scripts raiz: `dev`, `storybook`, `test`, `e2e`, `build`.
**Valida:** `pnpm install` limpo; `pnpm --filter web dev` sobe placeholder; Storybook sobe; `pnpm test` e Playwright smoke passam. Commit.
**Executado em:** `cmcrm-dev-01` (192.168.3.197) — ver "Ambiente canônico de execução" acima. Commit `c2247a2`. Todos os critérios de validação confirmados (dev server HTTP 200, Storybook indexando a story placeholder, `pnpm test` verde nos 3 pacotes, Playwright smoke verde, build de produção do app web funcional, ESLint sem erros). Decisão nova registrada: item 10 acima (TypeScript 6.0.3).

### Fase 1 — Tokens e primitivas de fundação — **concluída em 28/07/2026**
Tokens de `design-system-v1.html` portados para `tokens.css` (3 blocos: claro, media-query dark, `data-theme`). `tailwind.config.ts` mapeando cores/tipografia/espaçamento às variáveis. Componentes: Button, Input, Select (Radix), badges, Tabs (Radix), EmptyState, Skeleton, Toast (Radix), Dialog (Radix), SidePanel — cada um com story mostrando as variantes do HTML de referência, toggle de tema no Storybook.
**Valida:** Storybook com paridade visual ao HTML; tema alterna sem quebra; testes unitários passam. Commit.
**Executado em:** `cmcrm-dev-01` (192.168.3.197). Commit `5bc03ba`. Todos os critérios de validação confirmados: 18 testes unitários (Vitest + jsdom + Testing Library) verdes nos 10 componentes, `tsc --noEmit` e `pnpm lint` sem erros, `storybook build` bem-sucedido, e paridade visual claro/escuro conferida via screenshots Playwright (script descartável, não versionado) comparadas ao wireframe do Gate C — Button, Badge/Priority, Input/Field, Tabs, SidePanel e Dialog conferem pixel a pixel com `design-system-v1.html` nos dois temas. Decisão nova registrada: item 11 abaixo (mapeamento de tokens via `@theme` do Tailwind v4 em CSS, não `tailwind.config.ts`).

### Fase 2 — Componentes de dados — **concluída em 28/07/2026**
`DataTable` (TanStack Table headless: ordenação, seleção, paginação, formatação, responsivo, teclado), `FilterBar` reutilizável, base do `Kanban` (colunas flexíveis, drag-and-drop, sem scroll horizontal forçado), padrão `SidePanel` disparado por linha.
**Valida:** Storybook com DataTable de ~50 linhas e Kanban de 7 colunas funcionais; sem scroll horizontal em 1366px; sem violações críticas de acessibilidade (axe). Commit.
**Executado em:** `cmcrm-dev-01` (192.168.3.197). Commit `1137520`. Todos os critérios de validação confirmados: DataTable com 52 linhas (ordenação por cabeçalho, seleção com checkbox, paginação, ativação de linha por clique/teclado) e Kanban com 7 colunas (funil de oportunidades) funcionais em Storybook; `SidePanel.Overlay` novo (Radix Dialog, sobreposição fixa à direita com scrim) implementa o padrão de acionamento por linha, demonstrado numa story dedicada do DataTable; 33 testes unitários (Vitest + Testing Library) verdes, incluindo movimentação de cartão do Kanban por teclado (setas) e abertura/fechamento do `SidePanel.Overlay`; `tsc --noEmit` e `pnpm lint` sem erros nos 4 pacotes; `storybook build` bem-sucedido; validação de acessibilidade automatizada via axe-core (script Playwright descartável, não versionado) contra as 5 stories novas — zero violações críticas/sérias após a correção de tokens (item 13); mesmo script confirmou ausência de scroll horizontal no Kanban a 1366px (`scrollWidth === clientWidth`, tanto no grid do componente quanto na página). Decisões novas registradas: itens 12 e 13 acima (implementação do Kanban e correção de contraste WCAG).

### Fase 3 — Dataset de demonstração + MSW + motor de cenários — **concluída em 29/07/2026**
Modelagem TS das entidades (doc 05 §6) + fixtures fiéis (incluindo Vale Norte Mineração do doc 07 §2.11) + os 15 cenários (doc 05 §7) + handlers MSW + seletor de cenário (query param + overlay dev-only) + persistência em `localStorage`.
**Valida:** página de smoke-test mostra dados mudando por cenário; 15 cenários nomeados e documentados; overlay fechado por padrão. Commit.
**Executado em:** `cmcrm-dev-01` (192.168.3.197). Commit `cb621ae`. Todos os critérios de validação confirmados: `packages/mock-data/src/types/entities.ts` modela as entidades do doc 01 §7 relevantes ao dataset do doc 05 §6; fixtures cobrem organização (6 usuários, 3 equipes), grupo econômico Atlas Holding, 12 empresas, as 4 pessoas da Atlas Engenharia, o pipeline de 7 etapas (doc 01 §7.9), 12 oportunidades preenchendo as 7 colunas do funil (verificação de consistência: R$ 850.000 + R$ 210.000 = R$ 1.060.000 do pipeline aberto da Atlas Engenharia, doc 05 §6.3), 2 leads, 5 comunicações, 3 reuniões, 7 agentes, 3 integrações, orçamento de IA e 1 fila de aprovação; os 15 cenários do doc 05 §7 implementados como transformações sobre o snapshot base (`packages/mock-data/src/scenarios/`), cada um testado individualmente (39 testes Vitest no pacote `mock-data`, incluindo integridade das fixtures, os 15 cenários e os handlers MSW); handlers MSW expostos em `/api/*`, cenário ativo resolvido por query param (deep-link) → `localStorage` → default (`operacao-saudavel`), com atualização de URL a cada troca; overlay dev (`apps/web/src/dev/DevScenarioOverlay.tsx`) fechado por padrão, alternável por `Alt+Shift+C`, marcado com `data-dev-overlay` para exclusão fácil de screenshots futuros; página de smoke-test temporária em `apps/web/src/App.tsx` consome os handlers via MSW browser worker e mostra os dados mudando ao trocar de cenário, confirmado por script Playwright descartável (não versionado) contra o dev server: overlay fechado no carregamento, 12 empresas no cenário padrão, 0 empresas + EmptyState de leads no cenário "sem-registros", deep-link `?scenario=muitos-registros` funcionando (>100 empresas), URL atualizada a cada troca; `tsc -b`/`tsc --noEmit`, `pnpm lint` e `pnpm test` (73 testes no total: 39 + 33 do design system + 1 do app web) sem erros nos 5 pacotes; `pnpm build` e o smoke test Playwright de Fase 0 (`e2e/tests/smoke.spec.ts`) continuam verdes. Decisões novas registradas: itens 14, 15 e 16 acima (escopo da modelagem de entidades, fixtures do funil como fonte de verdade sobre a story do Kanban da Fase 2, e o padrão de rota `*/api/...` dos handlers MSW).

### Fase 4 — Router, App Shell e todas as ~50 rotas (stub) — **concluída em 29/07/2026**
TanStack Router com toda a árvore do doc 05 §5 (placeholders onde ainda não implementado). App Shell completo: sidebar (grupos abertos por padrão), colapsar, topbar com busca/⌘K, criar, notificações, tema, trocador de organização simulada. Navegação adaptada por permission set simulado. Guard simples de rota.
**Valida:** Playwright navega todas as rotas sem 404/crash; só um item de nav ativo por vez; sem quebra em 1366px/390px. Commit.
**Executado em:** `cmcrm-dev-01` (192.168.3.197). `@tanstack/react-router` 1.170.x adicionado ao workspace (roteamento code-based, ver decisão 18); `design-system` virou dependência real de `apps/web` pela primeira vez (até a Fase 3, `apps/web` só consumia `mock-data` — `Button`/`EmptyState`/etc. nunca tinham sido renderizados fora do Storybook), com `packages/design-system` ganhando um `exports` map (`./styles.css`) para que `apps/web/src/index.css` importe tokens+Tailwind do design system em vez da própria pilha genérica da Fase 0. As ~48 rotas mínimas (login, 6 de `/setup`, 22 de `/app`, 19 de `/app/admin`) foram geradas a partir de uma tabela única (`apps/web/src/routes/config.ts`) sobre um componente `StubPage` (título + `EmptyState`), e `/` passou a redirecionar para `/app/today` (autenticado) ou `/login` (decisão nova, não prevista no doc 05: a raiz não tinha tela própria e ficava sem rota). Guard duplo via `beforeLoad`: sessão simulada ausente → `/login`; `/app/admin/*` sem `session.permissions.canManageTeam` → `/app/today` (permissão só concedida ao cenário "usuário gestor", doc 05 §7 cenário 8). Sidebar reproduz a estrutura de `design/app-shell-meu-dia-v1.html` (org-switch com organizações simuladas, 4 grupos + Meu Dia/Comunicações fixos no topo, contadores de Comunicações/Aprovações/Leads vindos de `/api/*`, menu do usuário) com recolhimento manual e recolhimento automático abaixo de 768px (decisão nova, necessária para o critério de 390px — o wireframe do Gate C é desktop-first e não define esse comportamento); topbar com `⌘K`/Ctrl+K abrindo um command menu funcional (filtra e navega pelos itens de nav), menu "Criar", notificações e alternância de tema claro/escuro por `data-theme` no `<html>` (mecanismo da decisão estrutural 5). Dois bugs reais de implementação encontrados e corrigidos durante a validação visual: (1) a classe utilitária `.icon` do wireframe (16×16, `stroke: currentColor`, `fill: none`) nunca tinha sido portada para `design-system` — sem ela, todo `<svg>` de ícone caía no tamanho/preenchimento padrão do navegador e renderizava como um bloco preto enorme; adicionada como `@utility icon` em `packages/design-system/src/styles.css`, ao lado do `skeleton-line` já existente; (2) o wrapper `Icon()` de `apps/web/src/shell/icons.tsx` espalhava `{...props}` depois de `className="icon"`, então qualquer ícone chamado com seu próprio `className` (ex. o chevron do org-switch) perdia a classe inteira — corrigido fazendo o wrapper mesclar as classes. Também descoberto e corrigido: o `<Link>` do TanStack Router define `aria-current`/`data-status` sozinho sempre que `to` bate com a URL atual, ignorando props do chamador — isso quebrava tanto os apelidos de nav (decisão 17) quanto o item "Administração" (que precisa ficar ativo em qualquer sub-rota); a sidebar passou a navegar via `useNavigate()`/`<a onClick>` em vez de `<Link>`, com `aria-current` 100% controlado pela lógica própria de item "canônico" por caminho. Critérios de validação confirmados via `pnpm --filter web exec tsc -b`, `pnpm lint`, `pnpm test` (apps/web ganhou `routes/config.test.ts`, 5 testes cobrindo a tabela de rotas; total do workspace: 77 testes), `pnpm build`, e uma suíte Playwright nova (`e2e/tests/routes.spec.ts`, 8 testes): guard de autenticação, guard de administração (bloqueado para executivo, liberado para o cenário gestor), as 22 rotas de `/app` e as 19 de `/app/admin` carregando sem 404/crash, exatamente um item de nav com `aria-current="page"` por vez (amostra incluindo o caso ambíguo `/app/opportunities`), e ausência de overflow horizontal (`scrollWidth`/`clientWidth`) em 1366px e 390px; `e2e/tests/smoke.spec.ts` (Fase 0) foi atualizado para refletir o novo comportamento da raiz, já que a asserção antiga dependia do harness de smoke-test da Fase 3 removido nesta fase. Decisões novas registradas: itens 17 e 18 acima.

### Fase 5 — Login e Setup (12 etapas)
`/login` + `/setup/*` com o stepper de 12 etapas do `administracao-setup-v1.html` (Administrador/IA/Revisão detalhados), React Hook Form + Zod.
**Valida:** navegação por teclado completa; validação de formulário consistente com o design system; screenshots sem overflow. Commit.

### Fase 6 — Meu Dia (5 estados)
Faixa de KPIs com sparklines, Agora, Recomendações, painéis Aguardando/Agenda/Revisões/Tarefas (grade de 4 colunas). Interações completas do doc 05 §9.2.
**Valida:** 5 estados obrigatórios reproduzíveis via cenário; Roteiro A executável em até 3 min; screenshots nas 4 resoluções prioritárias. Commit.

### Fase 7 — Comunicações (6 estados)
3 colunas (filas/conversas/thread) + contexto recolhível + diálogo de associação ambígua. Interações do doc 05 §9.3.
**Valida:** 6 estados reproduzíveis; Roteiro C executável sem compromisso indevido, histórico preservado. Commit.

### Fase 8 — Empresas + Empresa 360 (5 estados)
Lista com DataTable+SidePanel; 360 com 9 abas incluindo SOW, poder de compra e mapa de hierarquia/influência (doc 07 §2.9).
**Valida:** 5 estados reproduzíveis; painel lateral funcional em 1366px; nenhum dado genérico. Commit.

### Fase 9 — Oportunidades + Oportunidade 360
Tabela/Kanban do funil de 7 etapas com popover de definição por etapa; validação/conflito ao mover card; 360 com 10 abas.
**Valida:** Kanban sem scroll horizontal em 1366px; estados de validação/conflito distintos sem depender só de cor. Commit.

### Fase 10 — Reuniões + Aprovações
Lista + Antes/Depois da reunião (processamento IA, pacote de ações) + Aprovações (filas, diff, evidência).
**Valida:** Roteiro B executável de ponta a ponta; aprovação parcial reproduzível. Commit.

### Fase 11 — Administração parte 1
Sidebar contextual + Organização (somente leitura, "vinda do CMSaaS") + editor de perfis de acesso + Pipelines + Integrações (conectar/reconectar simulado).
**Valida:** Roteiro F executável; permissões com estados visíveis. Commit.

### Fase 12 — Administração parte 2 (IA)
Editor de agente completo (abas, tools, dry-run, trace, publicar/versão imutável) + custo de IA com projeção de fatura (doc 07 §2.17).
**Valida:** Roteiro E executável sem conhecimento de código; estados rascunho/publicado/teste/limite. Commit.

### Fase 13 — Rotas remanescentes sem wireframe dedicado
Tarefas standalone, Grupo Econômico, Leads, Pessoas restantes, Produtos, Propostas, Relatórios — reaproveitando padrões já aprovados.
**Valida:** todas as ~50 rotas com conteúdo real; nenhuma vazia ou genérica. Commit.

### Fase 14 — Automação Playwright: roteiros, teclado, responsividade, screenshots
Specs para os 6 roteiros A-F; navegação só-teclado para A/B/C; screenshots nas 4 resoluções prioritárias + verificação das 7 do doc 05 §11; zoom 200%/`prefers-reduced-motion`.
**Valida:** suíte Playwright passa; screenshots organizados, sem overlay de cenário visível. Commit.

### Fase 15 — Checklist final dos 18 critérios + relatório de validação
Checklist do doc 05 §15 item a item com evidência; `VALIDATION_REPORT.md` (cenários, decisões locais, screenshots, itens aprovados/pendentes); revisão dos itens proibidos do doc 05 §18; lista das saídas do doc 05 §19 como próximos passos pós-aprovação.
**Valida:** 18 critérios marcados; item 18 (aprovação visual do proprietário do produto) fica como decisão humana pendente, não falha técnica. Commit.

## Dependências entre fases

| Fase | Depende de |
|---|---|
| 0 | — |
| 1 | 0 |
| 2 | 1 |
| 3 | 0 (paralelizável com 1/2) |
| 4 | 1, 3 |
| 5 | 4 |
| 6–12 | 2, 3, 4 (entre si, só App Shell/dataset em comum — podem ser reordenadas) |
| 13 | 2, 3, 4, 8 |
| 14 | 5–13 |
| 15 | 14 |

## Verificação end-to-end

Cada fase tem seu próprio critério de validação (acima). Ao final da Fase 15, a verificação completa do Gate D é: `pnpm --filter e2e exec playwright test` verde cobrindo os 6 roteiros + navegação por teclado + responsividade, `pnpm test` (Vitest) verde, Storybook com paridade visual completa ao design system aprovado no Gate C, e o `VALIDATION_REPORT.md` preenchido — seguido da aprovação visual manual do proprietário do produto (não automatizável), que fecha o Gate D.

## Protocolo de execução por fase (novo, fixado nesta versão)

Cada fase é executada em uma conversa nova, seguindo este protocolo:

1. O usuário abre uma conversa nova e cola o prompt de handoff fornecido ao final da fase anterior (ou o prompt da Fase 0, gerado junto com este plano).
2. O agente executa **apenas** a fase indicada no prompt, sem adiantar fases seguintes.
3. Ao concluir (todos os critérios de validação da fase atendidos), o agente:
   - atualiza este documento se alguma decisão nova tiver sido tomada durante a fase (registrando como as demais decisões do projeto, com justificativa);
   - atualiza a Artifact do painel de fases (mesmo `file_path`, para manter a mesma URL), marcando a fase como concluída e gerando o prompt de handoff da fase seguinte;
   - informa ao usuário, no chat, a URL do painel e o prompt da próxima fase.
4. Se a fase não puder ser concluída integralmente, o agente registra o que falta e não marca a fase como concluída — nem no painel, nem aqui.

---

| Versão | Data | Alteração |
|---|---|---|
| 1.0 | 28/07/2026 | Plano aprovado pelo proprietário do produto; painel de fases publicado |
| 1.1 | 28/07/2026 | Fase 0 concluída (commit `c2247a2` em cmcrm-dev-01); fixado o ambiente canônico de execução (`cmcrm-dev-01`, 192.168.3.197); registrada decisão de usar TypeScript 6.0.3 (item 10 das decisões estruturais) |
| 1.2 | 28/07/2026 | Fase 1 concluída (commit `5bc03ba` em cmcrm-dev-01); registrada decisão de mapear tokens via `@theme` do Tailwind v4 em CSS, não `tailwind.config.ts` (item 11 das decisões estruturais) |
| 1.3 | 28/07/2026 | Fase 2 concluída (commit `1137520` em cmcrm-dev-01); registrada a implementação do Kanban com @dnd-kit e largura mínima de coluna 180px (item 12) e a correção de contraste WCAG 2 AA em `--neutral-500`/`--warning`/`--success` do tema claro (item 13) |
| 1.4 | 29/07/2026 | Fase 3 concluída (commit `cb621ae` em cmcrm-dev-01); registrado o escopo pragmático da modelagem de entidades (item 14), a correção de fidelidade do funil de oportunidades ao doc 05 §6 (item 15) e o padrão de rota `*/api/...` dos handlers MSW (item 16) |
| 1.5 | 29/07/2026 | Fase 4 concluída em cmcrm-dev-01; registrado o mapeamento dos itens de nav sem rota própria (item 17) e a decisão de não registrar `Register` do TanStack Router para as rotas geradas por `.map()` (item 18) |
