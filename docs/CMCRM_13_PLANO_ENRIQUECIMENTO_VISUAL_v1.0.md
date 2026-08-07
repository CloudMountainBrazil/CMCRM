# CMCRM — Plano de Enriquecimento Visual (componentes 21st.dev) v1.0

**Status:** produzido em 07/08/2026, a partir de discussão explícita com o proprietário do produto sobre usar componentes do marketplace 21st.dev (React/Tailwind/shadcn) para enriquecer telas específicas de visualização de dados do CMCRM.
**Objetivo:** dar aos gráficos que o CMCRM ainda não tem (funil de conversão, distribuição em pizza, e outros que o proprietário do produto ainda vai escolher) uma base visual consistente com o design-system real do produto — sem quebrar tema claro/escuro, sem introduzir convenções concorrentes (shadcn vs. design-system próprio), e mantendo cada componente trocável no futuro sem reescrever a tela que o usa.
**Este plano NÃO é uma sub-fase do `docs/CMCRM_12_PLANO_FIDELIDADE_INTERFACE_v1.0.md`** — ver seção 0 para o porquê.

---

## 0. Por que este plano é separado do doc 12

O doc 12 audita a produção contra o protótipo/wireframes **já aprovados** (Gate D) e corrige divergência real — decisão estrutural 2 do doc 12 é explícita: "nenhuma tela já religada é redesenhada do zero... este plano AUDITA fidelidade e corrige divergências pontuais, não reconstrói". O protótipo não tem nenhum gráfico (Relatórios e Kanban são 100% tabela/badge/`StatTile`, `Sparkline` é o único traço de visualização e é SVG puro sem biblioteca) — então adicionar um gráfico novo não é "corrigir divergência do que foi aprovado", é escopo novo por definição. Rodar as Fases 3-6 do doc 12 (auditoria tela a tela contra o protótipo) ao mesmo tempo em que se injeta um componente novo na mesma tela contaminaria a comparação "antes/depois vs. protótipo" que é o método daquelas fases.

Por isso: **este plano só começa depois que o doc 12 fechar a Fase 7** (fechamento formal, registrado em doc10 §6/doc00). Até lá, este documento existe só como registro da decisão e do inventário de componentes já aprovados.

---

## 1. Decisões estruturais (valem para todas as fases deste plano)

1. **Fundação única no pacote `design-system`, não cópia por tela.** `prototype/packages/design-system` não é um projeto shadcn/ui — não tem `components.json`, não tem pasta `/components/ui`, não usa `cn`/`class-variance-authority` como convenção base, usa tokens próprios (`--accent`, `--ink`, `--mist`, `--neutral-0..900`, `--success/warning/danger/inactive`, `--surface`, `--border`, `--text*`) mapeados para `--color-*` do Tailwind v4 via `@theme` em `styles.css`. Nenhum componente do 21st.dev entra "copy-paste" como o prompt de integração do marketplace sugere — cada um é adaptado e passa a viver em `src/components/<Nome>/` com o mesmo trio de arquivos dos componentes existentes (`<Nome>.tsx` + `.stories.tsx` + `.test.tsx`), exportado em `src/index.ts`, igual a `Sparkline`, `Kanban`, `DataTable` etc.
2. **Paleta de gráfico é adicionada uma vez, a `tokens.css`.** Não existe hoje `--chart-1..N`, `--foreground`, `--muted-foreground` nem qualquer variável que os componentes do 21st.dev pedem por padrão. Este plano introduz uma escala `--chart-1..6` (ou o tamanho que a Fase 0 decidir) em `tokens.css`, nos três mecanismos de tema já usados por todos os outros tokens (`:root`, `@media (prefers-color-scheme: dark)`, `:root[data-theme]`), com o mesmo cuidado de contraste WCAG 2 AA que o arquivo já documenta ter aplicado a `--warning`/`--success`/`--neutral-500`. Cores pontuais de cada gráfico (`--accent`, `--mist`, `--neutral-*`) continuam preferíveis a uma paleta categórica nova quando o gráfico não precisa distinguir muitas séries.
3. **Interface trocável — a decisão central desta sessão.** Cada tela consumidora importa um wrapper nomeado pelo que ele representa no domínio do CRM (ex. `<PipelineFunnelChart data={...} />`, exportado por `design-system`), nunca o componente do 21st.dev diretamente. A implementação interna do wrapper (qual biblioteca, qual desenho) pode ser trocada depois sem tocar na tela — é o mesmo princípio que já rege `Sparkline`/`StatTile` hoje (a tela não sabe que é SVG artesanal por baixo). Isso é o que permite aprovar componentes aos poucos (funil e pizza agora, barras e outros depois) sem acumular inconsistência.
4. **Dependência é isolada por capacidade, nunca preventiva.** Hoje o pacote não tem `motion`, `clsx`, `recharts` nem `class-variance-authority`. `motion`+`clsx` só entram quando um componente do "estilo funil" (animação por spring, `motion/react`) for realmente adaptado; `recharts`+`class-variance-authority` só entram quando um componente do "estilo pizza/shadcn chart wrapper" (`ChartContainer`/`ChartTooltip`/`ChartLegend`) for adaptado. Nenhuma dependência é instalada "por via das dúvidas" para componentes ainda não escolhidos.
5. **Toda fase entrega comparação visual real** (print do componente integrado na tela real, tema claro e escuro) e roda `pnpm audit --prod` ao fechar — mesmo protocolo do doc 12/doc 10.

---

## 2. Inventário de componentes (o que já foi decidido nesta sessão)

| Componente | Fonte 21st.dev | Uso pretendido | Status |
|---|---|---|---|
| Gráfico de funil | `@bklitai/components/funnel-chart/funnel-chart-five` | Funil de conversão do pipeline, aba "Relatórios" (`ReportsPage.tsx`) — hoje 100% tabela, sem visualização | **Aprovado para entrar na implementação** |
| Gráfico de pizza | `@LegionWebDev/components/pie-chart/sized-pie-chart` | Distribuição (estágio, origem ou equipe) — tela exata ainda em aberto, ver Fase 2 | **Aprovado para entrar na implementação** |
| Gráfico de barras | `@LegionWebDev/components/bar-chart/glowing-bar-chart` (candidato) | Ainda não definido | Pendente — código-fonte ainda não obtido (página do 21st.dev é client-rendered, `WebFetch` não trouxe o `.tsx`; precisa ser colado manualmente numa fase futura) |
| — | — | — | Proprietário do produto vai escolher mais componentes; adicionar como nova linha aqui + nova fase na seção 4 quando isso acontecer |

Achados reais de compatibilidade por componente (base para a Fase 0):

- **Funil (`funnel-chart-five`):** usa `motion/react` (spring physics em hover/entrada), `clsx`, `tailwind-merge` (já existe no pacote), variáveis `var(--chart-1..5)`, `var(--chart-grid)`, `var(--chart-line-primary)`, `var(--color-muted)`, classes `text-foreground`/`text-muted-foreground`/`bg-foreground`/`text-background` — nenhuma dessas variáveis/classes existe no design-system real. Tem `"use client"` (resíduo de Next.js App Router, sem efeito em Vite/TanStack Router, remover na adaptação).
- **Pizza (`sized-pie-chart`):** não é um componente solto — é o wrapper de gráfico completo do shadcn (`ChartContainer`/`ChartStyle`/`ChartTooltip`/`ChartTooltipContent`/`ChartLegend`/`ChartLegendContent`), mais `Card`/`Badge` do shadcn, mais `recharts` e `class-variance-authority` como dependências novas. Decisão maior que a do funil: se aprovado, o `ChartContainer` (ou uma versão adaptada dele) vira a base de **todo** gráfico baseado em `recharts` que entrar depois neste plano — não só da pizza.

---

## 3. Fases

### Fase 0 — Fundação no `design-system`
**Pré-requisito:** `docs/CMCRM_12_PLANO_FIDELIDADE_INTERFACE_v1.0.md` Fase 7 fechada (confirmar antes de começar).
**Entrega:** escala `--chart-1..N` em `tokens.css` (light/dark/`data-theme`, contraste WCAG AA verificado, mesmo padrão de comentário de justificativa já usado para `--warning`/`--success`/`--neutral-500`); decisão + instalação das dependências realmente necessárias para os componentes já aprovados (`motion`, `clsx` para o funil; `recharts`, `class-variance-authority` + um `ChartContainer` adaptado aos tokens reais para a pizza); convenção de pasta/export confirmada com um componente de exemplo mínimo (Storybook + teste) antes de tocar em qualquer tela real.
**Não inclui:** religar nenhuma tela de negócio — isso é Fase 1/2.
**Valida:** Storybook do `design-system` mostrando os novos tokens de gráfico em ambos os temas; `pnpm test` do pacote verde.

### Fase 1 — Gráfico de funil no pipeline (Relatórios)
**Entrega:** `FunnelChart` (nome final a confirmar) adaptado de `funnel-chart-five` — sem `"use client"`, cores via `--chart-*`/tokens reais, classes `text-foreground` etc. trocadas por `text-text`/`text-text-muted`/equivalentes reais, `motion`/`clsx` como dependência isolada desta fase. Integrado em `ReportsPage.tsx` (aba de pipeline), com dado real (estágios × valor/contagem já calculados ali, não novo endpoint).
**Valida:** print da aba Relatórios com o funil real (dado da organização semeada), tema claro e escuro, `pnpm test`/Storybook do componente.

### Fase 2 — Gráfico de pizza (tela a definir — decisão do proprietário do produto)
**Não é fase de implementação livre por padrão**, mesmo espírito da Fase 1 do doc 12 ("Grupos econômicos"): antes de integrar, apresentar ao proprietário do produto as telas candidatas reais (ex.: distribuição de oportunidades por estágio, por origem de lead, ou por equipe/vendedor em Relatórios; ou composição de produtos numa proposta) e aguardar a escolha — não decidir sozinho onde o gráfico entra.
**Entrega:** `ChartContainer` adaptado (reaproveitando o que a Fase 0 já preparou) + componente de pizza específico da tela escolhida, integrado com dado real.
**Valida:** print da tela escolhida com o gráfico real, tema claro e escuro.

### Fase 3+ — Reservado para próximos componentes
Cada novo componente que o proprietário do produto aprovar (gráfico de barras já cotado, `@LegionWebDev/components/bar-chart/glowing-bar-chart`, código ainda pendente de coleta manual — ou outros) vira uma nova linha na seção 2 e uma nova fase numerada aqui, reaproveitando a fundação da Fase 0 (não reabrindo a decisão de tokens/dependência-base a cada vez).

---

## 4. Protocolo de execução por fase

Mesmo protocolo do doc 12/doc 10: uma conversa nova por fase, prompt de handoff colado no início, agente executa só a fase indicada. Ao concluir: atualizar este documento (seção 5) com o achado real e o print antes/depois (tema claro e escuro), `pnpm audit --prod`, e gerar o prompt da próxima fase.

### Prompt — Fase 0 (Fundação)

```
Você vai executar a Fase 0 do plano docs/CMCRM_13_PLANO_ENRIQUECIMENTO_VISUAL_v1.0.md — fundação de gráficos no pacote design-system. Leia o documento inteiro antes de começar, especialmente as seções 0, 1 e 2.

Pré-requisito: confirme que docs/CMCRM_12_PLANO_FIDELIDADE_INTERFACE_v1.0.md Fase 7 está fechada (seção 5 daquele doc) antes de tocar em qualquer coisa. Se não estiver, pare e avise — este plano não deve rodar em paralelo com as auditorias de fidelidade do doc 12.

Contexto: CMCRM é um CRM B2B da CloudMountain em desenvolvimento em cmcrm-dev-01 (192.168.3.197, acesso: ssh -i ~/.ssh/openai_ops_ed25519 sakae@192.168.3.197), repositório canônico em /home/sakae/projects/cmcrm. O design-system real do produto (prototype/packages/design-system) NÃO é um projeto shadcn/ui: sem components.json, sem pasta /components/ui, tokens próprios em src/tokens.css (--accent, --ink, --mist, --neutral-0..900, --success/warning/danger/inactive, --surface, --border, --text*) mapeados para --color-* do Tailwind v4 via @theme em src/styles.css. Componentes seguem o padrão <Nome>/<Nome>.tsx + .stories.tsx + .test.tsx, exportados em src/index.ts (ver Sparkline, Kanban, DataTable como referência).

Dois componentes do marketplace 21st.dev já foram aprovados pelo proprietário do produto para entrar (seção 2 do plano): um gráfico de funil (usa motion/react + clsx, variáveis --chart-1..5/--chart-grid/--chart-line-primary inexistentes hoje) e um gráfico de pizza (é o wrapper ChartContainer/ChartTooltip/ChartLegend completo do shadcn, usa recharts + class-variance-authority, também variáveis --chart-* inexistentes).

Objetivo desta fase: (1) adicionar uma escala --chart-1..N a tokens.css nos três mecanismos de tema já usados por todo o resto do arquivo (:root, @media prefers-color-scheme, :root[data-theme]), validando contraste WCAG 2 AA como o arquivo já faz para --warning/--success/--neutral-500 (comentário no topo do arquivo explica o histórico) — não invente cores soltas, derive de uma paleta coerente com --accent/--ink/--mist já existentes. (2) Instalar motion + clsx (dependência do componente de funil) e recharts + class-variance-authority (dependência do componente de pizza) só no package.json do design-system, e criar uma versão adaptada do ChartContainer/ChartStyle/ChartTooltip do shadcn que usa os tokens reais (nada de --foreground/--muted-foreground/--background — troque por --text/--text-muted/--surface reais). (3) Criar UM componente de exemplo mínimo (pode ser um Storybook stub) provando que a fundação funciona nos dois temas antes de sair da fase — sem religar nenhuma tela real ainda, isso é Fase 1/2.

Ao concluir: atualize a seção 5 do plano com o que foi decidido (paleta exata escolhida, valores de contraste medidos), commit, push, pnpm audit --prod, gere o prompt de handoff da Fase 1 (já existe pronto no documento, só confirme que nada mudou).
```

### Prompt — Fase 1 (Funil no pipeline)

```
Você vai executar a Fase 1 do plano docs/CMCRM_13_PLANO_ENRIQUECIMENTO_VISUAL_v1.0.md — gráfico de funil de conversão em Relatórios. Leia o documento inteiro, especialmente a seção 2 (achados de compatibilidade do componente) e a seção 3 "Fase 1". A Fase 0 já deixou pronta a fundação de tokens --chart-* e as dependências motion/clsx no design-system — não refaça essa parte, só confirme que existe antes de começar.

Componente de origem: 21st.dev @bklitai/components/funnel-chart/funnel-chart-five (código completo já foi colado numa conversa anterior — se você não tiver o código-fonte em mãos, peça ao usuário para colar novamente antes de prosseguir, não tente reconstruir de memória).

Objetivo: adaptar o componente para prototype/packages/design-system/src/components/FunnelChart/ (nome final a seu critério, mantendo claro que é um funil de conversão) seguindo o trio .tsx/.stories.tsx/.test.tsx do pacote. Remova "use client" (resíduo de Next.js, sem efeito aqui). Troque toda variável/classe shadcn (var(--chart-1..5), text-foreground, text-muted-foreground, bg-foreground, text-background) pelos tokens reais criados na Fase 0. Integre em production/apps/web/src/pages/reports/ReportsPage.tsx (aba de pipeline), usando o dado de estágio×valor já calculado ali — não crie endpoint novo.

Validação: screenshot real da aba Relatórios logada (mesma credencial das fases do doc 12/doc10: admin@cloudmountain.com / CloudMountain@2026), tema claro E escuro (alternância já existe no Topbar portado pela Fase 0 do doc 12). pnpm test do design-system verde.

Ao concluir: registre o achado (print antes/depois, decisão de nome do componente) na seção 5 do plano, commit, push, pnpm audit --prod, gere o prompt de handoff da Fase 2.
```

### Prompt — Fase 2 (Pizza — decisão de tela + implementação)

```
Você vai executar a Fase 2 do plano docs/CMCRM_13_PLANO_ENRIQUECIMENTO_VISUAL_v1.0.md — gráfico de pizza. Leia o documento inteiro, especialmente a seção 2 (achados de compatibilidade do componente) e a seção 3 "Fase 2". Confirme que as Fases 0 e 1 deste plano já estão concluídas (fundação de --chart-*/ChartContainer no design-system, motion+clsx e recharts+class-variance-authority instalados, funil já integrado) antes de começar — se não estiverem, pare e avise.

Esta fase é PRINCIPALMENTE uma decisão do proprietário do produto, mesmo padrão da Fase 1 do doc 12 ("Grupos econômicos"): NÃO escolha a tela sozinho. Apresente as telas candidatas (seção 3, Fase 2, deste plano) — distribuição de oportunidades por estágio, por origem de lead, ou por equipe/vendedor em Relatórios; ou composição de produtos numa proposta — e AGUARDE a resposta antes de implementar.

Componente de origem: 21st.dev @LegionWebDev/components/pie-chart/sized-pie-chart (código completo colado numa conversa anterior — se não tiver em mãos, peça para ser colado de novo, não reconstrua de memória). Assinatura visual real do componente (confirmada por screenshot da página real do 21st.dev, não pelo código sozinho): NÃO é uma pizza comum — cada fatia tem raio interno FIXO e raio externo CRESCENTE proporcional ao valor (efeito "pinwheel" escalonado, ordenado do menor para o maior valor). Ao adaptar, preserve essa mecânica — não simplifique para fatias de raio uniforme (achado real desta sessão: a primeira versão do mockup do painel cometeu exatamente esse erro, corrigido depois de comparar com o screenshot real, ver seção 5).

Objetivo: adaptar o wrapper ChartContainer/ChartTooltip/ChartLegend (já preparado na Fase 0) + o componente de pizza em si para prototype/packages/design-system/src/components/<Nome>/ (trio .tsx/.stories.tsx/.test.tsx), tokens reais (nada de --foreground/--muted-foreground/--background), integrado com dado real da tela escolhida pelo proprietário do produto.

Validação obrigatória: (1) screenshot real da tela escolhida, logada, tema claro E escuro; (2) comparação lado a lado com o screenshot real da página do componente em 21st.dev (Playwright headless contra a URL pública do componente — não confie só no código colado, o preview client-rendered pode divergir do que o código sozinho sugere) para confirmar que a forma (raio variável) foi preservada na adaptação; pnpm test do design-system verde.

Ao concluir: registre a decisão de tela (com justificativa do proprietário do produto) e o achado (print antes/depois, os dois temas) na seção 5 do plano, commit, push, pnpm audit --prod, gere o prompt de handoff da Fase 3 (use o template da seção 4 deste documento, preenchido com o componente que estiver aprovado nesse momento — se nenhum novo componente foi aprovado ainda, registre isso e não gere prompt).
```

### Prompt — Fase 3+ (template para o próximo componente aprovado)

```
Você vai executar uma nova fase do plano docs/CMCRM_13_PLANO_ENRIQUECIMENTO_VISUAL_v1.0.md — integração de [NOME DO COMPONENTE], fonte 21st.dev [@autor/caminho]. Leia o documento inteiro antes de começar, especialmente as seções 1 (decisões estruturais) e 2 (inventário).

Pré-requisito: Fase 0 (fundação --chart-*/ChartContainer no design-system) já concluída — não refaça, só confirme que existe.

Passo 1 — Compatibilidade real (não pule): antes de tocar em código, tire um screenshot real da página do componente em 21st.dev (Playwright headless — o preview é client-rendered, `WebFetch` não extrai o `.tsx`) e compare com o código colado. Identifique: variáveis/classes shadcn inexistentes no design-system real (--foreground, --muted-foreground, --background, --chart-N sem correspondência), dependências novas (motion, recharts, clsx, class-variance-authority ou outras), resíduo de Next.js ("use client"), e a MECÂNICA visual real do componente (não presuma que é um gráfico "padrão" da categoria — confirme pelo screenshot, mesmo erro cometido com o funil/pizza nesta sessão, ver seção 5). Registre os achados como uma nova linha na tabela da seção 2.

Passo 2 — Se a tela de destino não estiver óbvia ou não tiver sido decidida ainda pelo proprietário do produto: apresente as opções e AGUARDE, mesmo padrão da Fase 2.

Passo 3 — Adaptar para prototype/packages/design-system/src/components/<Nome>/ (trio .tsx/.stories.tsx/.test.tsx), tokens reais, integrado à tela com dado real.

Validação obrigatória: screenshot real da tela integrada (tema claro E escuro) comparado lado a lado com o screenshot real do componente original no 21st.dev, confirmando que a forma/mecânica foi preservada. pnpm test do design-system verde.

Ao concluir: registre o achado (print antes/depois, decisões tomadas) na seção 5 do plano, commit, push, pnpm audit --prod, gere o prompt da próxima fase se houver outro componente já aprovado, ou registre que o plano fica em aberto aguardando novo componente.
```

---

## 5. Registro de decisões

| Data | Decisão |
|---|---|
| 07/08/2026 | Plano criado a partir de discussão exploratória sobre componentes 21st.dev. Confirmado: design-system real não é shadcn/ui, não tem `--chart-*`/`--foreground`/`--muted-foreground`, não tem `motion`/`clsx`/`recharts`/`class-variance-authority` como dependência hoje; único traço de visualização existente é `Sparkline` (SVG puro, sem lib). Decidido que este plano roda separado do doc 12 e só após o fechamento da Fase 7 dele (protege o método de auditoria "antes/depois vs. protótipo" das Fases 3-6). Aprovados para implementação: gráfico de funil (`@bklitai/funnel-chart-five`, destino: pipeline em Relatórios) e gráfico de pizza (`@LegionWebDev/sized-pie-chart`, destino ainda em aberto — decisão de tela cabe ao proprietário do produto na Fase 2). Gráfico de barras (`@LegionWebDev/glowing-bar-chart`) cotado mas código-fonte ainda não coletado (página 21st.dev é client-rendered; `WebFetch` não extrai o `.tsx` do preview, precisa ser colado manualmente). Decisão central: interface de cada gráfico deve ser um wrapper nomeado por domínio (`design-system`) para permitir troca de implementação sem tocar a tela consumidora, e nenhuma dependência é instalada preventivamente para componentes ainda não escolhidos. |
| 07/08/2026 | Achado real ao validar visualmente contra as páginas reais do 21st.dev (screenshot via Playwright headless, já que o preview é client-rendered e `WebFetch` não extrai o `.tsx`): a primeira versão da pré-visualização do painel (Artifact) representava o funil como barras retangulares desconectadas e a pizza como fatias de raio uniforme — nenhuma das duas refletia a forma real dos componentes aprovados. Corrigido: o funil usa a mesma curva de Bézier do `hSegmentPath` original (`funnel-chart-five`); a pizza reproduz a mecânica real do `sized-pie-chart` — raio interno fixo, raio externo crescente por valor (efeito "pinwheel" escalonado), não uma pizza comum. Painel (`design/enriquecimento-visual-painel.html` + Artifact) republicado com as duas correções, cores continuam nos tokens `--chart-*` do CMCRM. |
