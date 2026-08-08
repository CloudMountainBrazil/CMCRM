# CMCRM — Plano de Fidelidade de Interface & Enriquecimento Visual (pós-Gate F) v1.1

**Status:** produzido em 07/08/2026, a pedido explícito do proprietário do produto, após ele constatar ao vivo que a interface de produção não corresponde ao protótipo/wireframes aprovados — apesar do Gate F ter sido declarado fechado na Fase 14. **Revisado em 07/08/2026 (v1.1):** este documento absorve o antigo `docs/CMCRM_13_PLANO_ENRIQUECIMENTO_VISUAL_v1.0.md` (gráficos 21st.dev) — o proprietário do produto apontou que não havia razão para manter dois planos e dois painéis (Artifacts) separados quando um é sequencialmente dependente do outro. O plano de enriquecimento visual agora vive como as Fases 8-11 deste mesmo documento; `docs/CMCRM_13...` foi convertido num stub apontando para cá (ver nota no topo daquele arquivo).
**Objetivo:** (a) corrigir a divergência real entre o que foi aprovado (protótipo navegável do Gate D + `docs/CMCRM_04_WIREFRAMES_FUNCIONAIS_v1.0.md`) e o que a produção (`production/apps/web`) hoje entrega, em fases executáveis uma por vez — mesmo protocolo do Gate D/E/F (doc 08/09/10); (b) depois disso fechado, dar aos gráficos que o CMCRM ainda não tem (funil de conversão, distribuição em pizza, e outros que o proprietário do produto ainda vai escolher) uma base visual consistente com o design-system real do produto.
**Este plano NÃO reabre nem contradiz o Gate F** — os 27 módulos de backend, RLS, segurança e a suíte E2E permanecem válidos e não são o problema. As Fases 0-7 tratam especificamente da camada de apresentação (a produção nunca portou o shell de navegação real do protótipo, e nenhuma fase do Gate F auditou fidelidade visual tela a tela contra o que foi aprovado). As Fases 8+ tratam de escopo visual **novo** (gráficos que nunca existiram no protótipo aprovado) — não é correção de divergência, é extensão deliberada, por isso só começam depois que a auditoria de fidelidade (Fases 0-7) fechar.

---

## 0. Nota de correção do registro (por que este plano existe) + nota de fusão

A Fase 14 (doc 10, hardening e release) declarou o Gate F fechado e o produto pronto (doc 10 §6 v1.17, doc 11 §4) com base em: suíte E2E verde, checklist de segurança sem pendência crítica, instalação dedicada validada. Nenhum desses critérios cobria fidelidade visual contra o protótipo/wireframes aprovados — a suíte E2E testa *comportamento* (dado persiste, guard bloqueia, redirect acontece), não *aparência*. Esse foi um buraco real no processo de fechamento, não só desta fase: nenhuma das 15 fases do Gate F incluiu como critério de validação "a tela bate visualmente com o protótipo correspondente".

**Achado concreto que expôs o problema:** ao logar pela primeira vez como usuário real, a tela inicial ("Visão geral") mostrava um painel de diagnóstico interno (token, `org_id`, `SELECT 1 sob RLS`) — resíduo da Fase 0 (doc 10 §6 v1.1), nunca substituído. Corrigido nesta mesma sessão (redirect para `/app/today`, mesmo comportamento do protótipo) antes deste plano ser escrito — mas o achado revelou o problema maior: a produção usa `AppShellLayout.tsx`, uma barra de navegação de topo simplificada criada do zero na Fase 1 (doc 10 §6 v1.2, "nav de topo, não a sidebar completa do protótipo... ainda não portada"), nunca substituída pelo shell real (`prototype/apps/web/src/shell/`, ~1073 linhas: `Sidebar.tsx`, `Topbar.tsx`, `CommandMenu.tsx`, `icons.tsx`, `theme.ts`, `nav.ts`, `useSession.ts`) em nenhuma das 13 fases seguintes.

**Divergência de referência registrada, não escondida (mesma natureza de outras já registradas no pacote, ex. doc 00 §6 vs doc 09 §5):** `docs/CMCRM_04_WIREFRAMES_FUNCIONAIS_v1.0.md` §6 (wireframe ASCII de "Meu Dia") tem a regra explícita "nenhum KPI grande sem ação" e não desenha os 4 cards de KPI com sparkline — mas `design/app-shell-meu-dia-v1.html` (o mockup HTML de alta fidelidade, citado como fonte por `prototype/apps/web/src/shell/nav.ts`) TEM os 4 KPIs com sparkline, e foi o que o protótipo do Gate D efetivamente implementou e teve aprovação visual. Este plano trata o protótipo (Gate D, já validado) como a referência prática de "o que foi aprovado" — é o artefato mais recente e mais concreto — e registra a divergência doc04/mockup HTML para o proprietário do produto resolver quando tiver tempo, sem bloquear este plano.

**Nota de fusão (v1.1):** o plano de enriquecimento visual (gráficos 21st.dev) nasceu como documento separado (`docs/CMCRM_13...`) porque injetar componentes novos numa tela ao mesmo tempo em que essa tela está sob auditoria "antes/depois vs. protótipo" (Fases 3-6 deste plano) contaminaria o método de comparação — essa razão técnica continua válida e **não foi removida pela fusão**: as Fases 8-11 (gráficos) continuam com pré-requisito de as Fases 0-7 (fidelidade) estarem fechadas, só que agora como fases sequenciais do mesmo documento em vez de dois documentos com uma regra de bloqueio entre eles. Isso elimina o risco real de alguém abrir uma conversa nova a partir do prompt errado (ou de um painel desatualizado) sem perceber a dependência.

---

## 1. Decisões estruturais

### 1.1 Fidelidade de interface (Fases 0-7)

1. **Reuso, não redesenho:** todo componente do shell (`prototype/apps/web/src/shell/*`) é portado por adaptação, não reescrito — troca-se `useSession.ts` (mock) por dados reais já existentes (sessão OIDC, `/api/session`, `/api/organizations/me`), mantém-se a estrutura visual e os componentes de `design-system` tal qual.
2. **Nenhuma tela de negócio já religada em fases anteriores é redesenhada do zero** — este plano AUDITA fidelidade e corrige divergências pontuais reais (espaçamento, componente errado, dado faltando), não reconstrói páginas que já funcionam.
3. **Nenhum módulo novo de backend é criado silenciosamente para preencher uma lacuna de nav** — "Grupos econômicos" (item real do nav do protótipo, sem módulo correspondente nos 27 do Gate F) é uma decisão do proprietário do produto (Fase 1 deste plano), não uma escolha técnica unilateral.
4. **Toda fase entrega comparação visual real** (print de produção lado a lado com o protótipo/mockup correspondente), não só "compilou"/"typecheck passou" — esse foi exatamente o critério que faltou no Gate F.
5. **Cada fase fecha com o mesmo protocolo do Gate F** (doc 10 §5): commit, push para `origin/master`, checagem de vulnerabilidade (`pnpm audit --prod`, `gh` CLI seguindo indisponível), revisão de segurança independente quando a fase alterar autorização/dado sensível.

### 1.2 Enriquecimento visual — gráficos 21st.dev (Fases 8-11, valem só a partir daí)

6. **Fundação única no pacote `design-system`, não cópia por tela.** `prototype/packages/design-system` não é um projeto shadcn/ui — não tem `components.json`, não tem pasta `/components/ui`, não usa `cn`/`class-variance-authority` como convenção base, usa tokens próprios (`--accent`, `--ink`, `--mist`, `--neutral-0..900`, `--success/warning/danger/inactive`, `--surface`, `--border`, `--text*`) mapeados para `--color-*` do Tailwind v4 via `@theme` em `styles.css`. Nenhum componente do 21st.dev entra "copy-paste" como o prompt de integração do marketplace sugere — cada um é adaptado e passa a viver em `src/components/<Nome>/` com o mesmo trio de arquivos dos componentes existentes (`<Nome>.tsx` + `.stories.tsx` + `.test.tsx`), exportado em `src/index.ts`, igual a `Sparkline`, `Kanban`, `DataTable` etc.
7. **Paleta de gráfico é adicionada uma vez, a `tokens.css`.** Não existe hoje `--chart-1..N`, `--foreground`, `--muted-foreground` nem qualquer variável que os componentes do 21st.dev pedem por padrão. A Fase 8 introduz uma escala `--chart-1..6` (ou o tamanho que ela decidir) em `tokens.css`, nos três mecanismos de tema já usados por todos os outros tokens (`:root`, `@media (prefers-color-scheme: dark)`, `:root[data-theme]`), com o mesmo cuidado de contraste WCAG 2 AA que o arquivo já documenta ter aplicado a `--warning`/`--success`/`--neutral-500`. Cores pontuais de cada gráfico (`--accent`, `--mist`, `--neutral-*`) continuam preferíveis a uma paleta categórica nova quando o gráfico não precisa distinguir muitas séries.
8. **Interface trocável — a decisão central desta parte do plano.** Cada tela consumidora importa um wrapper nomeado pelo que ele representa no domínio do CRM (ex. `<PipelineFunnelChart data={...} />`, exportado por `design-system`), nunca o componente do 21st.dev diretamente. A implementação interna do wrapper (qual biblioteca, qual desenho) pode ser trocada depois sem tocar na tela — é o mesmo princípio que já rege `Sparkline`/`StatTile` hoje (a tela não sabe que é SVG artesanal por baixo). Isso é o que permite aprovar componentes aos poucos (funil e pizza agora, barras e outros depois) sem acumular inconsistência.
9. **Dependência é isolada por capacidade, nunca preventiva.** Hoje o pacote não tem `motion`, `clsx`, `recharts` nem `class-variance-authority`. `motion`+`clsx` só entram quando um componente do "estilo funil" (animação por spring, `motion/react`) for realmente adaptado; `recharts`+`class-variance-authority` só entram quando um componente do "estilo pizza/shadcn chart wrapper" (`ChartContainer`/`ChartTooltip`/`ChartLegend`) for adaptado. Nenhuma dependência é instalada "por via das dúvidas" para componentes ainda não escolhidos.
10. **Toda fase entrega comparação visual real** (print do componente integrado na tela real, tema claro e escuro) e roda `pnpm audit --prod` ao fechar — mesmo protocolo das Fases 0-7.

---

## 2. Inventário de componentes 21st.dev (Fases 8+)

| Componente | Fonte 21st.dev | Uso pretendido | Status |
|---|---|---|---|
| Gráfico de funil | `@bklitai/components/funnel-chart/funnel-chart-five` | Funil de conversão do pipeline, aba "Relatórios" (`ReportsPage.tsx`) — hoje 100% tabela, sem visualização | **Aprovado para entrar na implementação** |
| Gráfico de pizza | `@LegionWebDev/components/pie-chart/sized-pie-chart` | Distribuição (estágio, origem ou equipe) — tela exata ainda em aberto, ver Fase 10 | **Aprovado para entrar na implementação** |
| Gráfico de barras | `@LegionWebDev/components/bar-chart/glowing-bar-chart` (candidato) | Ainda não definido | Pendente — código-fonte ainda não obtido (página do 21st.dev é client-rendered, `WebFetch` não trouxe o `.tsx`; precisa ser colado manualmente numa fase futura) |
| — | — | — | Proprietário do produto vai escolher mais componentes; adicionar como nova linha aqui + nova fase na seção 3 quando isso acontecer |

Achados reais de compatibilidade por componente (base para a Fase 8):

- **Funil (`funnel-chart-five`):** usa `motion/react` (spring physics em hover/entrada), `clsx`, `tailwind-merge` (já existe no pacote), variáveis `var(--chart-1..5)`, `var(--chart-grid)`, `var(--chart-line-primary)`, `var(--color-muted)`, classes `text-foreground`/`text-muted-foreground`/`bg-foreground`/`text-background` — nenhuma dessas variáveis/classes existe no design-system real. Tem `"use client"` (resíduo de Next.js App Router, sem efeito em Vite/TanStack Router, remover na adaptação).
- **Pizza (`sized-pie-chart`):** não é um componente solto — é o wrapper de gráfico completo do shadcn (`ChartContainer`/`ChartStyle`/`ChartTooltip`/`ChartTooltipContent`/`ChartLegend`/`ChartLegendContent`), mais `Card`/`Badge` do shadcn, mais `recharts` e `class-variance-authority` como dependências novas. Decisão maior que a do funil: se aprovado, o `ChartContainer` (ou uma versão adaptada dele) vira a base de **todo** gráfico baseado em `recharts` que entrar depois neste plano — não só da pizza. Mecânica visual real (confirmada por screenshot, não pelo código sozinho): cada fatia tem raio interno FIXO e raio externo CRESCENTE proporcional ao valor (efeito "pinwheel" escalonado, ordenado do menor para o maior valor) — NÃO é uma pizza comum de fatias uniformes.

---

## 3. Fases

### Fase 0 — Shell real: Sidebar, Topbar, busca (⌘K), ícones, tema
**Entrega:** substituir `production/apps/web/src/pages/AppShellLayout.tsx` (nav de topo) pelo shell real portado de `prototype/apps/web/src/shell/` — `Sidebar.tsx` (agrupado: Trabalho/Relacionamentos/Vendas/Inteligência + Administração, com contadores reais de Comunicações/Aprovações/Leads, não mockados), `Topbar.tsx` (título de página, busca, alternância de tema), `CommandMenu.tsx` (busca ⌘K), `icons.tsx`, `theme.ts` (dark/light). `useSession.ts` do protótipo (mock) substituído por dados reais já existentes: sessão OIDC (`apps/web/src/auth/oidc.ts`), `GET /session`, `GET /organizations/me`.
**Não inclui:** os itens de nav sem rota própria (ver Fase 1) nem os KPIs de "Meu Dia" (ver Fase 2).
**Valida:** print de produção (`https://192.168.3.197:5173/app/today` após login real) comparado lado a lado com `prototype` (`http://localhost:5180/app/today`, ou o mockup `design/app-shell-meu-dia-v1.html`) — mesma estrutura de sidebar, mesmos grupos, contadores reais (não "2"/"4" fixos do protótipo). Suíte e2e completa continua verde.

### Fase 1 — Decisão: "Grupos econômicos" e os 3 itens de nav sem rota própria
**Não é uma fase de implementação por padrão** — é uma decisão do proprietário do produto, documentada aqui como pré-requisito antes de portar `nav.ts` por completo:
- `Grupos econômicos` (`/app/groups`): existe no nav do protótipo, ZERO módulo de backend nos 27 do Gate F. Opções: (a) construir o módulo (schema, API, tela — trabalho real, escopo a definir), (b) apontar para a tela existente mais próxima até uma fase futura (mesmo padrão já usado pelo próprio protótipo para os 3 itens abaixo, decisão 17 do doc 08), (c) remover do nav até decisão.
- `Pipeline`, `Pipeline em risco`, `Qualidade dos dados`: já é comportamento do protótipo apontar para Oportunidades/Relatórios (não são bugs a corrigir, são o comportamento correto a portar).
**Entrega desta fase:** registro da decisão (neste documento, seção 6) + `nav.ts` real portado para produção com o resultado da decisão aplicado.

### Fase 2 — Meu Dia: seção "Agora", fila de recomendações real, 4º quadrante, KPIs
**Entrega:** upgrade de `production/apps/web/src/pages/today/*` (hoje só 3 cards vazios) para a estrutura completa do protótipo/mockup: seção "AGORA" (próxima reunião/ação real, reaproveitando `meetings`/`opportunities` já religados), "RECOMENDAÇÕES" (fila real, reaproveitando `ai-agents`/`approvals` já existentes — Fase 10 do Gate F já prova o agente "Qualidade do CRM" ponta a ponta, esta fase RELIGA a UI a esse dado real, não cria agente novo), 4º quadrante "Revisões pendentes", e os 4 KPIs com sparkline — **estes precisam de endpoint(s) novos de agregação no backend** (pipeline sob responsabilidade do usuário, tempo médio de resposta, taxa de aprovação de recomendações de IA, cobertura de stakeholders) — trabalho de backend real, não só frontend, dimensionar ao iniciar a fase.
**Valida:** com dado real semeado (empresas/oportunidades/tarefas reais, não vazio), print bate estruturalmente com o protótipo — números reais, não os mesmos valores fixos do mockup.

### Fase 3 — Auditoria de fidelidade: Trabalho (Tarefas, Reuniões, Aprovações)
**Entrega:** comparação real tela a tela (produção logada, dado real, vs. protótipo) de cada rota do grupo "Trabalho"; catalogar e corrigir divergências reais (não every pixel — o que muda a experiência: componente errado, dado ausente que deveria aparecer, ação que existe no protótipo e não existe em produção).
**Valida:** prints lado a lado anexados ao registro da fase (seção 6), cada divergência real com antes/depois.

### Fase 4 — Auditoria de fidelidade: Relacionamentos (Empresas, Pessoas, Leads)
Mesmo formato da Fase 3, para o grupo "Relacionamentos" — inclui a Empresa 360 (9 abas, algumas ainda vazias por fase futura não chegada, isso é esperado e não é divergência a corrigir aqui).

### Fase 5 — Auditoria de fidelidade: Vendas (Oportunidades, Produtos, Propostas)
Mesmo formato, para "Vendas" — inclui o Kanban de Oportunidades e a Oportunidade 360.

### Fase 6 — Auditoria de fidelidade: Inteligência (Relatórios) e Administração
Mesmo formato, para "Relatórios" e todas as sub-rotas de "Administração" (Dados e branding, Usuários e equipes, Integrações, Regras comerciais, Trilha de auditoria, e as 8 rotas de IA — Agentes/skills, Conhecimento, Autonomia, Credenciais, Execuções, Privacidade, Auditoria de IA). **Importante para as Fases 8+:** esta fase audita `ReportsPage.tsx`, a mesma tela onde o funil (Fase 9) e possivelmente a pizza (Fase 10) vão entrar — por isso as Fases 8+ só começam depois desta fase (e da Fase 7) fecharem, para não contaminar a comparação "antes/depois vs. protótipo".

### Fase 7 — Fechamento da fidelidade: registro formal e correção do painel/doc10
**Entrega:** atualizar `docs/CMCRM_10_PLANO_GATE_F_PRODUCAO_v1.0.md` §6 com uma entrada de correção explícita (o "Gate F fechado"/"produto pronto" da Fase 14 cobria backend/segurança/E2E, não fidelidade visual — este plano fechou essa lacuna real); atualizar `docs/CMCRM_00_INDICE_E_GOVERNANCA_v1.0.md` se a Situação do Gate F citar fidelidade de interface; atualizar este painel (seção 6) com as Fases 0-7 marcadas como concluídas. **Esta fase NÃO encerra o documento** — ao final dela, as Fases 8-11 (enriquecimento visual) ficam liberadas para começar.

### Fase 8 — Fundação de gráficos no `design-system`
**Pré-requisito:** Fase 7 deste mesmo plano fechada (seção 6 abaixo).
**Entrega:** escala `--chart-1..N` em `tokens.css` (light/dark/`data-theme`, contraste WCAG AA verificado, mesmo padrão de comentário de justificativa já usado para `--warning`/`--success`/`--neutral-500`); decisão + instalação das dependências realmente necessárias para os componentes já aprovados (`motion`, `clsx` para o funil; `recharts`, `class-variance-authority` + um `ChartContainer` adaptado aos tokens reais para a pizza); convenção de pasta/export confirmada com um componente de exemplo mínimo (Storybook + teste) antes de tocar em qualquer tela real.
**Não inclui:** religar nenhuma tela de negócio — isso é Fase 9/10.
**Valida:** Storybook do `design-system` mostrando os novos tokens de gráfico em ambos os temas; `pnpm test` do pacote verde.

### Fase 9 — Gráfico de funil no pipeline (Relatórios)
**Entrega:** `FunnelChart` (nome final a confirmar) adaptado de `funnel-chart-five` — sem `"use client"`, cores via `--chart-*`/tokens reais, classes `text-foreground` etc. trocadas por `text-text`/`text-text-muted`/equivalentes reais, `motion`/`clsx` como dependência isolada desta fase. Integrado em `ReportsPage.tsx` (aba de pipeline), com dado real (estágios × valor/contagem já calculados ali, não novo endpoint).
**Valida:** print da aba Relatórios com o funil real (dado da organização semeada), tema claro e escuro, `pnpm test`/Storybook do componente.

### Fase 10 — Gráfico de pizza (tela a definir — decisão do proprietário do produto)
**Não é fase de implementação livre por padrão**, mesmo espírito da Fase 1 ("Grupos econômicos"): antes de integrar, apresentar ao proprietário do produto as telas candidatas reais (ex.: distribuição de oportunidades por estágio, por origem de lead, ou por equipe/vendedor em Relatórios; ou composição de produtos numa proposta) e aguardar a escolha — não decidir sozinho onde o gráfico entra.
**Entrega:** `ChartContainer` adaptado (reaproveitando o que a Fase 8 já preparou) + componente de pizza específico da tela escolhida, integrado com dado real, preservando a mecânica real de raio crescente (ver seção 2).
**Valida:** print da tela escolhida com o gráfico real, tema claro e escuro, comparado com o screenshot real da página do componente em 21st.dev.

### Fase 11+ — Reservado para próximos componentes
Cada novo componente que o proprietário do produto aprovar (gráfico de barras já cotado, `@LegionWebDev/components/bar-chart/glowing-bar-chart`, código ainda pendente de coleta manual — ou outros) vira uma nova linha na seção 2 e uma nova fase numerada aqui, reaproveitando a fundação da Fase 8 (não reabrindo a decisão de tokens/dependência-base a cada vez).

---

## 4. Protocolo de execução por fase

Mesmo protocolo do Gate F (doc 10 §5) para todas as fases deste plano (0 a 11+): uma conversa nova por fase, prompt de handoff colado no início, agente executa só a fase indicada. Ao concluir: atualiza este documento (seção 6) com o achado real e o print antes/depois (tema claro e escuro quando aplicável), commita, dá push para `origin/master`, checa vulnerabilidade (`pnpm audit --prod`, `gh` CLI seguindo indisponível), revisão de segurança independente quando a fase alterar autorização/dado sensível, e entrega o prompt da próxima fase.

---

## 5. Prompts de handoff por fase

Cole o prompt correspondente numa conversa nova para iniciar aquela fase. Cada prompt é autocontido (não depende de você lembrar contexto de conversas anteriores).

### Prompt — Fase 0 (Shell real)

```
Você vai executar a Fase 0 do plano docs/CMCRM_12_PLANO_FIDELIDADE_INTERFACE_v1.0.md — Shell real (Sidebar, Topbar, busca ⌘K, ícones, tema). Leia o documento inteiro antes de começar, especialmente a seção 0 (por que este plano existe) e a seção 1.1 (decisões estruturais de fidelidade).

Contexto: CMCRM é um CRM B2B da CloudMountain em desenvolvimento em cmcrm-dev-01 (192.168.3.197, acesso: ssh -i ~/.ssh/openai_ops_ed25519 sakae@192.168.3.197), repositório canônico em /home/sakae/projects/cmcrm. O Gate F (produção, docs/CMCRM_10_PLANO_GATE_F_PRODUCAO_v1.0.md) está tecnicamente fechado (backend, segurança, E2E) mas a interface nunca portou o shell real do protótipo — usa apenas uma barra de topo simplificada criada na Fase 1 do Gate F.

Ambiente de dev: apps/api (porta 3000), apps/web (porta 5173), Keycloak (porta 8280 HTTP / 8443 HTTPS), todos já rodando via tsx watch/vite/docker. Login real: bootstrap uma organização nova via POST /organizations/bootstrap (ORGANIZATIONS_BOOTSTRAP_ALLOW_MULTIPLE=true já setado em apps/api/.env para isso) ou reaproveite a organização "CloudMountain" já semeada com dado real (5 empresas, 5 pessoas, 3 produtos, 4 oportunidades, 2 tarefas) — usuário admin@cloudmountain.com, senha CloudMountain@2026.

Objetivo: portar prototype/apps/web/src/shell/ (Sidebar.tsx, Topbar.tsx, CommandMenu.tsx, icons.tsx, theme.ts, nav.ts, ~1073 linhas) para production/apps/web, substituindo production/apps/web/src/pages/AppShellLayout.tsx. useSession.ts do protótipo é mock — troque por dados reais já existentes: GET /session (retorna organization/user reais, ver production/apps/api/src/modules/identity/identity.controller.ts) e GET /organizations/me. Contadores de nav (Comunicações/Aprovações/Leads) precisam ser reais (contagem real via API), não os valores fixos do protótipo.

NÃO faça nesta fase: os itens de nav sem rota própria (Grupos econômicos, Pipeline, Pipeline em risco, Qualidade dos dados — isso é a Fase 1, uma decisão do proprietário do produto, não sua para tomar aqui) nem os KPIs/recomendações de "Meu Dia" (Fase 2). Se nav.ts do protótipo referenciar esses itens, pode portar a lista tal qual (o comportamento de apontar itens sem rota própria para a página mais próxima já é o padrão correto do protótipo, decisão 17 do doc 08) — só não construa nada novo para eles.

Validação obrigatória: screenshot real de produção logada (Playwright headless, https://192.168.3.197:5173, ignoreHTTPSErrors:true) comparado com o protótipo (http://localhost:5180, já rodando nesse host) ou com design/app-shell-meu-dia-v1.html — mesma estrutura de sidebar, mesmos grupos, ícones. Rode a suíte e2e completa (production/e2e, pnpm test) e ESPERE ELA TERMINAR de verdade (pode levar vários minutos) antes de reportar qualquer resultado — não declare a fase concluída com a suíte ainda rodando em segundo plano.

Ao concluir: registre o achado real (com print antes/depois) na seção 6 deste plano, commit, push para origin/master, pnpm audit --prod (gh CLI indisponível), e gere o prompt de handoff da Fase 1 (ele já existe pronto neste documento — só confirme que nada mudou).
```

### Prompt — Fase 1 (Decisão: Grupos econômicos)

```
Você vai executar a Fase 1 do plano docs/CMCRM_12_PLANO_FIDELIDADE_INTERFACE_v1.0.md — decisão sobre "Grupos econômicos" e os itens de nav sem rota própria. Leia o documento inteiro, especialmente a seção 3 "Fase 1".

Esta fase é PRINCIPALMENTE uma decisão do proprietário do produto, não implementação livre. "Grupos econômicos" existe no nav do protótipo (prototype/apps/web/src/shell/nav.ts) mas não tem NENHUM módulo de backend nos 27 módulos do Gate F (docs/CMCRM_10_PLANO_GATE_F_PRODUCAO_v1.0.md §3) — verifique isso você mesmo antes de assumir (grep em production/apps/api/src/modules por qualquer coisa relacionada a "group"/"grupo econômico"; se achar algo, esta fase muda de escopo, registre o que achou em vez de seguir cegamente este prompt).

Apresente ao usuário as 3 opções da seção 3 do plano (construir o módulo completo, apontar para tela existente até fase futura — mesmo padrão já usado pelo protótipo para "Pipeline"/"Pipeline em risco"/"Qualidade dos dados" — ou remover do nav até decisão) e AGUARDE a resposta antes de agir. Não escolha por conta própria.

Depois da decisão: aplique o resultado em production/apps/web/src/shell/nav.ts (já portado na Fase 0) e valide com screenshot real. Registre a decisão e a justificativa na seção 6 deste plano (mesmo padrão de outras decisões registradas no pacote CMCRM). Feche a fase com o protocolo padrão (commit, push, pnpm audit --prod) só depois da decisão estar aplicada e validada.
```

### Prompt — Fase 2 (Meu Dia: Agora, recomendações, KPIs)

```
Você vai executar a Fase 2 do plano docs/CMCRM_12_PLANO_FIDELIDADE_INTERFACE_v1.0.md — Meu Dia completo (seção "Agora", fila de recomendações real, 4º quadrante "Revisões pendentes", 4 KPIs com sparkline). Leia o documento inteiro, especialmente a seção 0 (nota sobre a divergência doc04/mockup HTML) e a seção 3 "Fase 2".

Contexto: mesmo ambiente das fases anteriores (cmcrm-dev-01, 192.168.3.197). A Fase 0 e 1 deste plano já portaram o shell real (Sidebar/Topbar) — não mexa nisso. production/apps/web/src/pages/today/ hoje só tem 3 cards vazios (Aguardando resposta, Agenda de hoje, Tarefas) — falta a estrutura completa do protótipo (prototype/apps/web/src/pages/today/TodayPage.tsx e prototype/apps/web/src/shell/useSession.ts para a forma dos dados) ou do mockup design/app-shell-meu-dia-v1.html.

Isto é trabalho de BACKEND real, não só frontend: os 4 KPIs (pipeline sob responsabilidade do usuário, tempo médio de resposta, taxa de aprovação de recomendações de IA, cobertura de stakeholders) precisam de endpoint(s) novos de agregação — dimensione o esforço real ao começar, não assuma que é só religar UI a endpoint existente. A fila de "RECOMENDAÇÕES" reaproveita o módulo ai-agents/approvals já existente e provado (Fase 10 do Gate F, agente "Qualidade do CRM" com efeito real ponta a ponta) — é religar UI a dado real, não criar agente novo. A seção "AGORA" reaproveita meetings/opportunities já religados.

Regra de módulo ABSOLUTA continua valendo (doc 10 §2 item 3): se os KPIs precisarem de dado de outro módulo, use o serviço do módulo dono, nunca SELECT direto.

Validação: com a organização "CloudMountain" (admin@cloudmountain.com / CloudMountain@2026, já tem 5 empresas/5 pessoas/3 produtos/4 oportunidades/2 tarefas reais) OU dado adicional que você mesmo criar via API real, screenshot de Meu Dia deve mostrar números REAIS (não os valores fixos do mockup) na estrutura completa (Agora + Recomendações + 4 quadrantes + KPIs). Rode a suíte e2e completa e espere ela terminar antes de reportar.

Ao concluir: registre o achado (com print) na seção 6 do plano, commit, push, pnpm audit --prod, gere o prompt de handoff da Fase 3 (já existe pronto no documento).
```

### Prompt — Fase 3 (Auditoria: Trabalho)

```
Você vai executar a Fase 3 do plano docs/CMCRM_12_PLANO_FIDELIDADE_INTERFACE_v1.0.md — auditoria de fidelidade visual do grupo "Trabalho" (Tarefas, Reuniões, Aprovações). Leia o documento inteiro, especialmente a seção 3 "Fase 3".

Contexto: mesmo ambiente (cmcrm-dev-01, 192.168.3.197). Shell real e Meu Dia já corrigidos nas Fases 0-2 deste plano — não mexa nisso, a menos que a auditoria encontre algo real nessas telas também.

Método: para cada rota do grupo (production: /app/tasks, /app/meetings, /app/approvals), logue como admin@cloudmountain.com (senha CloudMountain@2026, organização "CloudMountain" já tem dado real) via Playwright headless (ignoreHTTPSErrors:true, https://192.168.3.197:5173), tire screenshot. Compare com a tela equivalente do protótipo (http://localhost:5180, mesmas rotas) logado com o usuário mock do protótipo (fernanda.rocha@cloudmountain.com.br / senha-de-teste). Catalogue divergências REAIS (componente ausente, ação que existe no protótipo e não em produção, dado que deveria aparecer e não aparece) — não liste diferença de pixel-perfect nem dado diferente (protótipo usa mock, produção usa dado real, isso é esperado). Corrija as divergências reais encontradas, reaproveitando componentes de design-system já usados em produção — não redesenhe.

Se uma tela de produção estiver deliberadamente incompleta por decisão de fase anterior do Gate F já registrada (ex. alguma aba da Empresa 360 ainda vazia por módulo futuro), isso NÃO é uma divergência a corrigir aqui — é escopo já decidido, só confirme que está documentado onde deveria.

Ao concluir: registre cada achado real com print antes/depois na seção 6 do plano, commit, push, pnpm audit --prod, gere o prompt de handoff da Fase 4.
```

### Prompt — Fase 4 (Auditoria: Relacionamentos)

```
Você vai executar a Fase 4 do plano docs/CMCRM_12_PLANO_FIDELIDADE_INTERFACE_v1.0.md — auditoria de fidelidade visual do grupo "Relacionamentos" (Empresas, Pessoas, Leads, incluindo a Empresa 360 completa). Leia o documento inteiro, especialmente a seção 3 "Fase 4". Mesmo método e mesmas credenciais da Fase 3 (releia o prompt da Fase 3 se precisar do passo a passo completo — não repetido aqui).

Rotas desta fase: /app/companies (+ detalhe, 9 abas — algumas ainda vazias por fase futura do Gate F não chegada, isso é esperado, não é divergência), /app/people, /app/leads. Compare contra o protótipo nas mesmas rotas.

Ao concluir: mesmo protocolo de fechamento (registro na seção 6, commit, push, pnpm audit --prod, prompt da Fase 5).
```

### Prompt — Fase 5 (Auditoria: Vendas)

```
Você vai executar a Fase 5 do plano docs/CMCRM_12_PLANO_FIDELIDADE_INTERFACE_v1.0.md — auditoria de fidelidade visual do grupo "Vendas" (Oportunidades incluindo Kanban e Oportunidade 360, Produtos, Propostas). Leia o documento inteiro, especialmente a seção 3 "Fase 5". Mesmo método das Fases 3-4.

Rotas desta fase: /app/opportunities (+ detalhe), /app/products, e a aba Propostas dentro da Oportunidade 360.

Ao concluir: mesmo protocolo de fechamento (registro na seção 6, commit, push, pnpm audit --prod, prompt da Fase 6).
```

### Prompt — Fase 6 (Auditoria: Inteligência e Administração)

```
Você vai executar a Fase 6 do plano docs/CMCRM_12_PLANO_FIDELIDADE_INTERFACE_v1.0.md — auditoria de fidelidade visual de "Relatórios" e TODAS as sub-rotas de "Administração". Leia o documento inteiro, especialmente a seção 3 "Fase 6". Mesmo método das fases anteriores.

Rotas desta fase: /app/reports, /app/admin/organization, /app/admin/users, /app/admin/teams, /app/admin/integrations, /app/admin/commercial-rules, /app/admin/audit, /app/admin/audit-trail, e as sub-rotas de IA (/app/admin/ai/skills, /app/admin/ai/knowledge, /app/admin/ai/autonomy, /app/admin/ai/credentials, /app/admin/ai/runs, /app/admin/privacy). Lembre-se: Credenciais de IA só suporta OpenAI hoje (decisão real da Fase 10 do Gate F, não bug) — se isso divergir do protótipo/wireframe, registre como achado de escopo, não conserte sozinho sem decisão do proprietário do produto (mesmo padrão da Fase 1 deste plano).

Nota importante: esta fase audita ReportsPage.tsx, a mesma tela onde as Fases 9-10 deste mesmo plano (gráfico de funil e possivelmente pizza) vão entrar depois — feche esta auditoria por completo antes de qualquer trabalho de gráfico começar (não rode em paralelo).

Ao concluir: mesmo protocolo de fechamento (registro na seção 6, commit, push, pnpm audit --prod, prompt da Fase 7).
```

### Prompt — Fase 7 (Fechamento da fidelidade)

```
Você vai executar a Fase 7 do plano docs/CMCRM_12_PLANO_FIDELIDADE_INTERFACE_v1.0.md — fechamento formal da parte de fidelidade de interface (Fases 0-6). Leia o documento inteiro, especialmente a seção 3 "Fase 7" e a seção 6 completa (registro de todas as fases 0-6 já executadas — releia antes de escrever qualquer coisa, não resuma de memória).

Tarefas: (1) adicione uma entrada de correção em docs/CMCRM_10_PLANO_GATE_F_PRODUCAO_v1.0.md §6 deixando explícito que o "Gate F fechado"/"produto pronto" da Fase 14 cobria backend/segurança/E2E, não fidelidade visual, e que este plano fechou essa lacuna real — cite os achados reais mais importantes das Fases 0-6. (2) Se docs/CMCRM_00_INDICE_E_GOVERNANCA_v1.0.md tiver alguma menção à Situação do Gate F que precise refletir isso, corrija. (3) Atualize o painel (Artifact) deste plano com as Fases 0-7 marcadas como concluídas — as Fases 8-11 (gráficos) continuam no mesmo painel, agora liberadas para começar. (4) Rode a suíte e2e completa uma última vez para confirmar que nada quebrou ao longo das Fases 0-6, esperando ela terminar de verdade antes de reportar.

IMPORTANTE: este NÃO é o fechamento definitivo do documento — as Fases 8-11 (enriquecimento visual, gráficos 21st.dev) continuam neste mesmo plano e ficam liberadas para começar assim que esta fase fechar. Ao concluir: commit, push, pnpm audit --prod, gere o prompt de handoff da Fase 8 (já existe pronto neste documento).
```

### Prompt — Fase 8 (Fundação de gráficos)

```
Você vai executar a Fase 8 do plano docs/CMCRM_12_PLANO_FIDELIDADE_INTERFACE_v1.0.md — fundação de gráficos no pacote design-system. Leia o documento inteiro antes de começar, especialmente as seções 0, 1.2 e 2.

Pré-requisito: confirme que a Fase 7 deste mesmo plano está fechada (seção 6) antes de tocar em qualquer coisa. Se não estiver, pare e avise — esta fase não deve rodar em paralelo com as auditorias de fidelidade (Fases 3-6), que tocam justamente ReportsPage.tsx, o destino do funil (Fase 9).

Contexto: CMCRM é um CRM B2B da CloudMountain em desenvolvimento em cmcrm-dev-01 (192.168.3.197, acesso: ssh -i ~/.ssh/openai_ops_ed25519 sakae@192.168.3.197), repositório canônico em /home/sakae/projects/cmcrm. O design-system real do produto (prototype/packages/design-system) NÃO é um projeto shadcn/ui: sem components.json, sem pasta /components/ui, tokens próprios em src/tokens.css (--accent, --ink, --mist, --neutral-0..900, --success/warning/danger/inactive, --surface, --border, --text*) mapeados para --color-* do Tailwind v4 via @theme em src/styles.css. Componentes seguem o padrão <Nome>/<Nome>.tsx + .stories.tsx + .test.tsx, exportados em src/index.ts (ver Sparkline, Kanban, DataTable como referência).

Dois componentes do marketplace 21st.dev já foram aprovados pelo proprietário do produto para entrar (seção 2 do plano): um gráfico de funil (usa motion/react + clsx, variáveis --chart-1..5/--chart-grid/--chart-line-primary inexistentes hoje) e um gráfico de pizza (é o wrapper ChartContainer/ChartTooltip/ChartLegend completo do shadcn, usa recharts + class-variance-authority, também variáveis --chart-* inexistentes).

Objetivo desta fase: (1) adicionar uma escala --chart-1..N a tokens.css nos três mecanismos de tema já usados por todo o resto do arquivo (:root, @media prefers-color-scheme, :root[data-theme]), validando contraste WCAG 2 AA como o arquivo já faz para --warning/--success/--neutral-500 (comentário no topo do arquivo explica o histórico) — não invente cores soltas, derive de uma paleta coerente com --accent/--ink/--mist já existentes. (2) Instalar motion + clsx (dependência do componente de funil) e recharts + class-variance-authority (dependência do componente de pizza) só no package.json do design-system, e criar uma versão adaptada do ChartContainer/ChartStyle/ChartTooltip do shadcn que usa os tokens reais (nada de --foreground/--muted-foreground/--background — troque por --text/--text-muted/--surface reais). (3) Criar UM componente de exemplo mínimo (pode ser um Storybook stub) provando que a fundação funciona nos dois temas antes de sair da fase — sem religar nenhuma tela real ainda, isso é Fase 9/10.

Ao concluir: atualize a seção 6 do plano com o que foi decidido (paleta exata escolhida, valores de contraste medidos), commit, push, pnpm audit --prod, gere o prompt de handoff da Fase 9 (já existe pronto no documento, só confirme que nada mudou).
```

### Prompt — Fase 9 (Funil no pipeline)

```
Você vai executar a Fase 9 do plano docs/CMCRM_12_PLANO_FIDELIDADE_INTERFACE_v1.0.md — gráfico de funil de conversão em Relatórios. Leia o documento inteiro, especialmente a seção 2 (achados de compatibilidade do componente) e a seção 3 "Fase 9". A Fase 8 já deixou pronta a fundação de tokens --chart-* e as dependências motion/clsx no design-system — não refaça essa parte, só confirme que existe antes de começar.

Componente de origem: 21st.dev @bklitai/components/funnel-chart/funnel-chart-five (código completo já foi colado numa conversa anterior — se você não tiver o código-fonte em mãos, peça ao usuário para colar novamente antes de prosseguir, não tente reconstruir de memória).

Objetivo: adaptar o componente para prototype/packages/design-system/src/components/FunnelChart/ (nome final a seu critério, mantendo claro que é um funil de conversão) seguindo o trio .tsx/.stories.tsx/.test.tsx do pacote. Remova "use client" (resíduo de Next.js, sem efeito aqui). Troque toda variável/classe shadcn (var(--chart-1..5), text-foreground, text-muted-foreground, bg-foreground, text-background) pelos tokens reais criados na Fase 8. Integre em production/apps/web/src/pages/reports/ReportsPage.tsx (aba de pipeline), usando o dado de estágio×valor já calculado ali — não crie endpoint novo.

Validação: screenshot real da aba Relatórios logada (mesma credencial das fases anteriores: admin@cloudmountain.com / CloudMountain@2026), tema claro E escuro (alternância já existe no Topbar portado pela Fase 0). pnpm test do design-system verde.

Ao concluir: registre o achado (print antes/depois, decisão de nome do componente) na seção 6 do plano, commit, push, pnpm audit --prod, gere o prompt de handoff da Fase 10.
```

### Prompt — Fase 10 (Pizza — decisão de tela + implementação)

```
Você vai executar a Fase 10 do plano docs/CMCRM_12_PLANO_FIDELIDADE_INTERFACE_v1.0.md — gráfico de pizza. Leia o documento inteiro, especialmente a seção 2 (achados de compatibilidade do componente) e a seção 3 "Fase 10". Confirme que as Fases 8 e 9 deste plano já estão concluídas (fundação de --chart-*/ChartContainer no design-system, motion+clsx e recharts+class-variance-authority instalados, funil já integrado) antes de começar — se não estiverem, pare e avise.

Esta fase é PRINCIPALMENTE uma decisão do proprietário do produto, mesmo padrão da Fase 1 ("Grupos econômicos"): NÃO escolha a tela sozinho. Apresente as telas candidatas (seção 3, Fase 10, deste plano) — distribuição de oportunidades por estágio, por origem de lead, ou por equipe/vendedor em Relatórios; ou composição de produtos numa proposta — e AGUARDE a resposta antes de implementar.

Componente de origem: 21st.dev @LegionWebDev/components/pie-chart/sized-pie-chart (código completo colado numa conversa anterior — se não tiver em mãos, peça para ser colado de novo, não reconstrua de memória). Assinatura visual real do componente (confirmada por screenshot da página real do 21st.dev, não pelo código sozinho): NÃO é uma pizza comum — cada fatia tem raio interno FIXO e raio externo CRESCENTE proporcional ao valor (efeito "pinwheel" escalonado, ordenado do menor para o maior valor). Ao adaptar, preserve essa mecânica — não simplifique para fatias de raio uniforme (achado real desta sessão: a primeira versão do mockup do painel cometeu exatamente esse erro, corrigido depois de comparar com o screenshot real, ver seção 6).

Objetivo: adaptar o wrapper ChartContainer/ChartTooltip/ChartLegend (já preparado na Fase 8) + o componente de pizza em si para prototype/packages/design-system/src/components/<Nome>/ (trio .tsx/.stories.tsx/.test.tsx), tokens reais (nada de --foreground/--muted-foreground/--background), integrado com dado real da tela escolhida pelo proprietário do produto.

Validação obrigatória: (1) screenshot real da tela escolhida, logada, tema claro E escuro; (2) comparação lado a lado com o screenshot real da página do componente em 21st.dev (Playwright headless contra a URL pública do componente — não confie só no código colado, o preview client-rendered pode divergir do que o código sozinho sugere) para confirmar que a forma (raio variável) foi preservada na adaptação; pnpm test do design-system verde.

Ao concluir: registre a decisão de tela (com justificativa do proprietário do produto) e o achado (print antes/depois, os dois temas) na seção 6 do plano, commit, push, pnpm audit --prod, gere o prompt de handoff da Fase 11 (use o template abaixo, preenchido com o componente que estiver aprovado nesse momento — se nenhum novo componente foi aprovado ainda, registre isso e não gere prompt).
```

### Prompt — Fase 11+ (template para o próximo componente aprovado)

```
Você vai executar uma nova fase do plano docs/CMCRM_12_PLANO_FIDELIDADE_INTERFACE_v1.0.md — integração de [NOME DO COMPONENTE], fonte 21st.dev [@autor/caminho]. Leia o documento inteiro antes de começar, especialmente as seções 1.2 (decisões estruturais) e 2 (inventário).

Pré-requisito: Fase 8 (fundação --chart-*/ChartContainer no design-system) já concluída — não refaça, só confirme que existe.

Passo 1 — Compatibilidade real (não pule): antes de tocar em código, tire um screenshot real da página do componente em 21st.dev (Playwright headless — o preview é client-rendered, `WebFetch` não extrai o `.tsx`) e compare com o código colado. Identifique: variáveis/classes shadcn inexistentes no design-system real (--foreground, --muted-foreground, --background, --chart-N sem correspondência), dependências novas (motion, recharts, clsx, class-variance-authority ou outras), resíduo de Next.js ("use client"), e a MECÂNICA visual real do componente (não presuma que é um gráfico "padrão" da categoria — confirme pelo screenshot, mesmo erro cometido com o funil/pizza nesta sessão, ver seção 6). Registre os achados como uma nova linha na tabela da seção 2.

Passo 2 — Se a tela de destino não estiver óbvia ou não tiver sido decidida ainda pelo proprietário do produto: apresente as opções e AGUARDE, mesmo padrão da Fase 10.

Passo 3 — Adaptar para prototype/packages/design-system/src/components/<Nome>/ (trio .tsx/.stories.tsx/.test.tsx), tokens reais, integrado à tela com dado real.

Validação obrigatória: screenshot real da tela integrada (tema claro E escuro) comparado lado a lado com o screenshot real do componente original no 21st.dev, confirmando que a forma/mecânica foi preservada. pnpm test do design-system verde.

Ao concluir: registre o achado (print antes/depois, decisões tomadas) na seção 6 do plano, commit, push, pnpm audit --prod, gere o prompt da próxima fase se houver outro componente já aprovado, ou registre que o plano fica em aberto aguardando novo componente.
```

---

## 6. Registro de alterações (execução das fases)

| Versão | Data | Alteração |
|---|---|---|
| 1.0 | 07/08/2026 | Primeira versão do plano de fidelidade de interface. Plano criado a pedido explícito do proprietário do produto após constatação ao vivo de que a interface de produção diverge do protótipo/wireframes aprovados, apesar do Gate F declarado fechado na Fase 14. Achado já corrigido antes deste plano: "Visão geral" mostrava painel de debug da Fase 0 (`AppShellPage.tsx`), removido — `/app` agora redireciona para `/app/today`, mesmo comportamento do protótipo. Dados de exemplo reais semeados via API (5 empresas, 5 pessoas, 3 produtos, 4 oportunidades, 2 tarefas) para permitir avaliação com organização não-vazia. |
| — | 07/08/2026 | (Registro herdado de `docs/CMCRM_13_PLANO_ENRIQUECIMENTO_VISUAL_v1.0.md`, ver nota de fusão v1.1 abaixo) Plano de enriquecimento visual criado a partir de discussão exploratória sobre componentes 21st.dev. Confirmado: design-system real não é shadcn/ui, não tem `--chart-*`/`--foreground`/`--muted-foreground`, não tem `motion`/`clsx`/`recharts`/`class-variance-authority` como dependência hoje; único traço de visualização existente é `Sparkline` (SVG puro, sem lib). Decidido originalmente que este plano rodaria separado do plano de fidelidade e só após o fechamento da Fase 7 dele (protege o método de auditoria "antes/depois vs. protótipo" das Fases 3-6). Aprovados para implementação: gráfico de funil (`@bklitai/funnel-chart-five`, destino: pipeline em Relatórios) e gráfico de pizza (`@LegionWebDev/sized-pie-chart`, destino ainda em aberto — decisão de tela cabe ao proprietário do produto na Fase 10). Gráfico de barras (`@LegionWebDev/glowing-bar-chart`) cotado mas código-fonte ainda não coletado (página 21st.dev é client-rendered; `WebFetch` não extrai o `.tsx` do preview, precisa ser colado manualmente). Decisão central: interface de cada gráfico deve ser um wrapper nomeado por domínio (`design-system`) para permitir troca de implementação sem tocar a tela consumidora, e nenhuma dependência é instalada preventivamente para componentes ainda não escolhidos. |
| — | 07/08/2026 | (Registro herdado de `docs/CMCRM_13...`) Achado real ao validar visualmente contra as páginas reais do 21st.dev (screenshot via Playwright headless, já que o preview é client-rendered e `WebFetch` não extrai o `.tsx`): a primeira versão da pré-visualização do painel (Artifact) representava o funil como barras retangulares desconectadas e a pizza como fatias de raio uniforme — nenhuma das duas refletia a forma real dos componentes aprovados. Corrigido: o funil usa a mesma curva de Bézier do `hSegmentPath` original (`funnel-chart-five`); a pizza reproduz a mecânica real do `sized-pie-chart` — raio interno fixo, raio externo crescente por valor (efeito "pinwheel" escalonado), não uma pizza comum. Painel republicado com as duas correções, cores continuam nos tokens `--chart-*` do CMCRM. |
| 1.1 | 07/08/2026 | **Fusão dos dois planos, a pedido explícito do proprietário do produto** ("não tem por que ter dois planos e dois artifacts"). `docs/CMCRM_13_PLANO_ENRIQUECIMENTO_VISUAL_v1.0.md` foi absorvido como Fases 8-11 deste documento; o arquivo antigo foi convertido num stub apontando para cá. Painéis (Artifacts) também consolidados em um só. A regra de sequenciamento original (gráficos só depois da auditoria de fidelidade fechar) foi preservada dentro do mesmo documento, não removida — ver seção 0, nota de fusão. |
| — | 07/08/2026 | **Fase 0 (shell real): código implementado e verificado manualmente, mas FECHAMENTO BLOQUEADO por um achado de ambiente pré-existente, não relacionado a este plano.** Código: `production/apps/web/src/shell/{icons,theme,nav,Topbar,CommandMenu}.tsx` portados sem alteração; `useSession.ts` (novo) usa dados reais (`GET /session`, `GET /organizations/me`, `listCommunications({status:"aguardando_humano"})`, `listApprovals()`, `listLeads()`); `Sidebar.tsx` adaptado (sem o trocador de organização simulada do protótipo, card do usuário usa `user.email` real em vez de `jobRole` inexistente em produção, menu do usuário reduzido a "Ajuda"+"Sair" real via OIDC, `showAdmin = user?.role === "org_admin"`); `AppShellLayout.tsx` recomposto (Sidebar+Topbar+CommandMenu+Outlet, tema, ⌘K, `pageTitle` derivado de `nav.ts`). `tsc -b --noEmit` limpo (exit 0). Validação manual (Playwright, login OIDC real `admin@cloudmountain.com`): shell bate estruturalmente com o protótipo (mesmos 4 grupos, ícones, ordem), contadores reais (não os valores fixos do protótipo), tema claro/escuro e ⌘K funcionam nos dois modos. **Bloqueio real encontrado (confirmado por dois métodos independentes — reprodução isolada com `ignoreHTTPSErrors` e um teste de controle revertendo o código para a versão pré-Fase-0):** a suíte e2e completa (`production/e2e`, `pnpm test`) falha 21-23 de 23 testes, mas a causa é 100% pré-existente e independente do código desta fase — `production/apps/web/.env` (modificado às 13:19 de hoje, antes desta fase começar) aponta `VITE_KEYCLOAK_URL`/`VITE_API_BASE_URL` para `https://192.168.3.197:...` com certificado autoassinado (`CN=cmcrm-dev`, emitido 06/08/2026); o contexto padrão do Playwright (sem `ignoreHTTPSErrors` em `playwright.config.ts`) rejeita esse certificado e o fetch de discovery OIDC falha dentro de `signinRedirect()` antes de qualquer navegação — nenhum teste chega a montar o App Shell. Além disso, mesmo contornando o certificado, vários specs fazem chamadas diretas hardcoded para `http://localhost:3000/api/organizations/bootstrap` (texto plano), que passam a falhar com "socket hang up" quando a API roda em modo HTTPS (`API_DEV_HTTPS=true`, necessário para as chamadas do próprio navegador via `.env`) — as duas suposições (API só HTTP para os testes diretos vs. API HTTPS para o fetch do navegador) são mutuamente incompatíveis no estado atual do repositório. Um agente de implementação independente chegou à mesma conclusão pelo mesmo método (teste de controle com o código revertido). **Decisão pendente do proprietário do produto antes de fechar a Fase 0:** (a) atualizar `production/e2e` para HTTPS (`ignoreHTTPSErrors: true` + trocar os literais `http://localhost:3000` por uma URL configurável, mudança que toca ~10 arquivos de spec) para acompanhar o `.env` já em HTTPS; ou (b) reverter `production/apps/web/.env`/processos dev para HTTP puro em `localhost`, desfazendo a mudança feita mais cedo hoje. Sem essa decisão, a suíte e2e não pode ficar verde para NENHUMA fase futura deste plano, não só a Fase 0. **Estado do repositório:** nenhum commit/push feito; `git status` mostra `production/apps/web/src/pages/AppShellLayout.tsx` modificado + `production/apps/web/src/shell/` novo, mais as duas mudanças de documentação da fusão v1.1. Ambiente (processos `api`/`web` em cmcrm-dev-01) deixado rodando em modo HTTPS (`API_DEV_HTTPS=true`, `VITE_DEV_HTTPS=true --host 0.0.0.0`), consistente com o `.env` atual. |
| — | 07/08/2026 | **FECHAMENTO REAL DA FASE 0** (mesmo dia, mais tarde). Proprietário do produto confirmou que precisa de acesso via LAN para testar — decisão (a) escolhida: suíte e2e atualizada para HTTPS, `.env`/processos dev não revertidos. Mudanças: `playwright.config.ts` (`baseURL` https://192.168.3.197:5173, `ignoreHTTPSErrors: true`); 12 chamadas diretas hardcoded em 9 specs normalizadas para o padrão `process.env.CMCRM_API_URL_BASE ?? "http://localhost:3000/api"` (já usado em 7 pontos, agora consistente em todos os 14 specs); `CMCRM_API_URL_BASE=https://192.168.3.197:3000/api` documentado em `.env.example`/`.env`. **3 regressões reais introduzidas pela própria Fase 0, encontradas rodando a suíte de verdade e corrigidas:** (1) "Sair" virou `DropdownMenu.Item` (`role="menuitem"`) em vez de `<button>` solto — estrutura intencional (igual ao protótipo), 3 specs corrigidos para abrir o menu antes e usar `getByRole("menuitem", ...)`. (2) Seletor de "nav ativo" ficou obsoleto (`header nav` não existe mais; `Administração` fica fora do `<nav aria-label="Navegação principal">`, e `AdminLayout` tem seu próprio `<aside>` local) — corrigido para `page.locator('aside').first().locator('[aria-current="page"]')`. (3) **Achado real de comportamento, corrigido no APP, não no teste:** `Sidebar.tsx` restringia "Administração" a `role === "org_admin"` (copiando o mock do protótipo `session.permissions.canManageTeam`) — mas a decisão real já tomada e testada no Gate F (Fase 1, doc 10 §6 v1.2 item 8) é que "Administração" é visível a QUALQUER membro autenticado, só a escrita é bloqueada pelo backend (`OrgAdminGuard`). Removida a condicional `showAdmin`. **Achado operacional registrado (não bloqueia, não é bug):** host `cmcrm-dev-01` com swap quase saturado (até 4.0/4.0 GB, load 6-10) rodando Postgres+Keycloak+Temporal+Docker+API+Web em 8 GB RAM — causou falhas intermitentes não-reprodutíveis em specs de domínios não relacionados ao shell (`communications-queue`, `integrations`, `documents-and-meetings`) em algumas execuções da suíte completa; confirmado como flakiness de recurso (não regressão) ao rodar os mesmos testes isolados e vê-los passar — considerar mais RAM/swap na VM se persistir em fases futuras. **Resultado final:** `tsc -b --noEmit` limpo; `pnpm test` (`production/e2e`) **23 passed, 1 skipped, 0 failed**. Fase 0 **FECHADA**. Commit e push para `origin/master`, `pnpm audit --prod` executado. Fase 1 liberada. |
| — | 08/08/2026 | **Fase 1 (decisão: "Grupos econômicos" + nav.ts) FECHADA.** Verificação própria antes de agir (grep em `production/apps/api/src/modules`): confirmado que "Grupos econômicos" (`prototype/apps/web/src/shell/nav.ts`, `/app/groups`) não tinha NENHUM módulo de backend nos 27 do Gate F — até um comentário da Fase 11 (`analytics.service.ts`) já registrava a lacuna (`companies.economic_group_id` inexistente). Apresentadas as 3 opções da seção 3 ao proprietário do produto — **decisão: construir o módulo completo** (não o padrão b/apontar-para-tela-existente nem c/remover); escopo perguntado em seguida (MVP vs. modelo completo do doc 01 §7.4) — **decisão: modelo completo, todos os campos e as 6 relações**. Implementado: migration `0016_economic_groups.ts` (tabelas `economic_groups`/`economic_group_key_people`, RLS forçada, trigger de auditoria genérico reaproveitado da Fase 11); módulo `economic-groups` (service/controller/module/DTOs) seguindo a regra absoluta de módulo dono (doc 10 §2 item 3) — empresas via `companies.economic_group_id` (nova FK, escrita só por `CompaniesService`), pessoas estratégicas via tabela própria nova (curadoria explícita, não herdada de `company_people`), oportunidades/atividades/documentos DERIVADOS via `list()` público dos módulos donos (`OpportunitiesService`/`ActivitiesService`/`DocumentsService`) filtrado pelas empresas do grupo — nenhum SELECT direto em tabela de outro módulo; "inteligência de conta" implementada como painel agregado de dado real (pipeline aberto/ganho, contagem de riscos, pessoas-chave, última atividade), não uma feature de IA nova (decisão registrada aqui, não silenciosa). Frontend completo: lista+detalhe+criar/editar (`EconomicGroupsPage`/`EconomicGroupDetailPage`/dialogs), vincular/desvincular empresa e marcar/remover pessoa estratégica direto na tela de detalhe, via reversa surfaced na Empresa 360 (`economicGroupName` clicável no card "Dados da empresa"). `nav.ts` não precisou de nenhuma mudança — o item já apontava para `/app/groups`, que agora é uma rota real; os 3 itens sem rota própria (`Pipeline`/`Pipeline em risco`/`Qualidade dos dados`) já estavam corretos desde a Fase 0, confirmados sem alteração. **Achado de segurança real (revisão independente antes do commit):** `CompaniesService.create()`/`update()` gravavam `economic_group_id` sem checar se o grupo pertencia ao tenant do usuário — a FK do banco não é composta com `organization_id` e a checagem de integridade referencial do Postgres roda sem RLS, então um id de grupo de OUTRO tenant seria aceito (oráculo de existência cross-tenant + referência pendurada, sem vazar dado na leitura porque essa já é RLS-scoped). Corrigido com o mesmo padrão já usado em `EconomicGroupsService.linkCompany` (checagem `SELECT` no tenant corrente antes de gravar), verificado por `tsc --noEmit` limpo depois do fix. **Achado operacional (ambiente, não regressão):** o worker do Temporal (`infra/temporal`, processo Node separado dos containers Docker do servidor) estava morto ao rodar a suíte completa pela primeira vez — 8 specs dependentes de Temporal (`ai-agents`, `billing-platform-operations`, `communications-queue`, `documents-and-meetings` x2, `integrations`, `sla-reassignment`) falharam por timeout; reiniciado (`pnpm run worker` em `infra/temporal`), suíte completa re-executada do zero e fechou limpa. Validação: screenshot real (Playwright, login OIDC `admin@cloudmountain.com`) de lista e detalhe do grupo "Atlas Holding" (2 empresas reais vinculadas, 1 pessoa estratégica, 1 oportunidade real, painel agregado com pipeline real) nos temas claro e escuro, mais a via reversa na Empresa 360; spec e2e novo `economic-groups.spec.ts` (2 testes: fluxo completo real + 403 real de `BusinessWriteGuard` para perfil Visualizador); `tsc --noEmit` limpo em `apps/api` e `apps/web` (`tsc -b`); achado incidental fora de escopo registrado para as Fases 3-6 (auditoria de fidelidade): card "Oportunidades" da aba Visão Geral de Empresas ainda mostra texto obsoleto "Módulo `opportunities` ainda não existe (Fase 3)", apesar do módulo existir desde a Fase 3 do Gate F. **Resultado final da suíte completa:** `pnpm test` (`production/e2e`) **25 passed, 1 skipped, 0 failed**. Commit e push para `origin/master`, `pnpm audit --prod` executado. Fase 2 liberada. |
