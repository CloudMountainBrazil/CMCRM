# CMCRM — Plano de Fidelidade de Interface (correção pós-Gate F) v1.0

**Status:** produzido em 07/08/2026, a pedido explícito do proprietário do produto, após ele constatar ao vivo que a interface de produção não corresponde ao protótipo/wireframes aprovados — apesar do Gate F ter sido declarado fechado na Fase 14.
**Objetivo:** corrigir a divergência real entre o que foi aprovado (protótipo navegável do Gate D + `docs/CMCRM_04_WIREFRAMES_FUNCIONAIS_v1.0.md`) e o que a produção (`production/apps/web`) hoje entrega, em fases executáveis uma por vez — mesmo protocolo do Gate D/E/F (doc 08/09/10): cada fase roda numa conversa nova, a partir do prompt de handoff gerado ao final da fase anterior.
**Este plano NÃO reabre nem contradiz o Gate F** — os 27 módulos de backend, RLS, segurança e a suíte E2E permanecem válidos e não são o problema. O problema é especificamente a camada de apresentação: a produção nunca portou o shell de navegação real do protótipo, e nenhuma fase do Gate F auditou fidelidade visual tela a tela contra o que foi aprovado.

---

## 0. Nota de correção do registro (por que este plano existe)

A Fase 14 (doc 10, hardening e release) declarou o Gate F fechado e o produto pronto (doc 10 §6 v1.17, doc 11 §4) com base em: suíte E2E verde, checklist de segurança sem pendência crítica, instalação dedicada validada. Nenhum desses critérios cobria fidelidade visual contra o protótipo/wireframes aprovados — a suíte E2E testa *comportamento* (dado persiste, guard bloqueia, redirect acontece), não *aparência*. Esse foi um buraco real no processo de fechamento, não só desta fase: nenhuma das 15 fases do Gate F incluiu como critério de validação "a tela bate visualmente com o protótipo correspondente".

**Achado concreto que expôs o problema:** ao logar pela primeira vez como usuário real, a tela inicial ("Visão geral") mostrava um painel de diagnóstico interno (token, `org_id`, `SELECT 1 sob RLS`) — resíduo da Fase 0 (doc 10 §6 v1.1), nunca substituído. Corrigido nesta mesma sessão (redirect para `/app/today`, mesmo comportamento do protótipo) antes deste plano ser escrito — mas o achado revelou o problema maior: a produção usa `AppShellLayout.tsx`, uma barra de navegação de topo simplificada criada do zero na Fase 1 (doc 10 §6 v1.2, "nav de topo, não a sidebar completa do protótipo... ainda não portada"), nunca substituída pelo shell real (`prototype/apps/web/src/shell/`, ~1073 linhas: `Sidebar.tsx`, `Topbar.tsx`, `CommandMenu.tsx`, `icons.tsx`, `theme.ts`, `nav.ts`, `useSession.ts`) em nenhuma das 13 fases seguintes.

**Divergência de referência registrada, não escondida (mesma natureza de outras já registradas no pacote, ex. doc 00 §6 vs doc 09 §5):** `docs/CMCRM_04_WIREFRAMES_FUNCIONAIS_v1.0.md` §6 (wireframe ASCII de "Meu Dia") tem a regra explícita "nenhum KPI grande sem ação" e não desenha os 4 cards de KPI com sparkline — mas `design/app-shell-meu-dia-v1.html` (o mockup HTML de alta fidelidade, citado como fonte por `prototype/apps/web/src/shell/nav.ts`) TEM os 4 KPIs com sparkline, e foi o que o protótipo do Gate D efetivamente implementou e teve aprovação visual. Este plano trata o protótipo (Gate D, já validado) como a referência prática de "o que foi aprovado" — é o artefato mais recente e mais concreto — e registra a divergência doc04/mockup HTML para o proprietário do produto resolver quando tiver tempo, sem bloquear este plano.

---

## 1. Decisões estruturais (valem para todas as fases deste plano)

1. **Reuso, não redesenho:** todo componente do shell (`prototype/apps/web/src/shell/*`) é portado por adaptação, não reescrito — troca-se `useSession.ts` (mock) por dados reais já existentes (sessão OIDC, `/api/session`, `/api/organizations/me`), mantém-se a estrutura visual e os componentes de `design-system` tal qual.
2. **Nenhuma tela de negócio já religada em fases anteriores é redesenhada do zero** — este plano AUDITA fidelidade e corrige divergências pontuais reais (espaçamento, componente errado, dado faltando), não reconstrói páginas que já funcionam.
3. **Nenhum módulo novo de backend é criado silenciosamente para preencher uma lacuna de nav** — "Grupos econômicos" (item real do nav do protótipo, sem módulo correspondente nos 27 do Gate F) é uma decisão do proprietário do produto (Fase 1 deste plano), não uma escolha técnica unilateral.
4. **Toda fase entrega comparação visual real** (print de produção lado a lado com o protótipo/mockup correspondente), não só "compilou"/"typecheck passou" — esse foi exatamente o critério que faltou no Gate F.
5. **Cada fase fecha com o mesmo protocolo do Gate F** (doc 10 §5): commit, push para `origin/master`, checagem de vulnerabilidade (`pnpm audit --prod`, `gh` CLI seguindo indisponível), revisão de segurança independente quando a fase alterar autorização/dado sensível.

---

## 2. Fases

### Fase 0 — Shell real: Sidebar, Topbar, busca (⌘K), ícones, tema
**Entrega:** substituir `production/apps/web/src/pages/AppShellLayout.tsx` (nav de topo) pelo shell real portado de `prototype/apps/web/src/shell/` — `Sidebar.tsx` (agrupado: Trabalho/Relacionamentos/Vendas/Inteligência + Administração, com contadores reais de Comunicações/Aprovações/Leads, não mockados), `Topbar.tsx` (título de página, busca, alternância de tema), `CommandMenu.tsx` (busca ⌘K), `icons.tsx`, `theme.ts` (dark/light). `useSession.ts` do protótipo (mock) substituído por dados reais já existentes: sessão OIDC (`apps/web/src/auth/oidc.ts`), `GET /api/organizations/me`, `GET /api/session`.
**Não inclui:** os itens de nav sem rota própria (ver Fase 1) nem os KPIs de "Meu Dia" (ver Fase 2).
**Valida:** print de produção (`https://192.168.3.197:5173/app/today` após login real) comparado lado a lado com `prototype` (`http://localhost:5180/app/today`, ou o mockup `design/app-shell-meu-dia-v1.html`) — mesma estrutura de sidebar, mesmos grupos, contadores reais (não "2"/"4" fixos do protótipo).

### Fase 1 — Decisão: "Grupos econômicos" e os 3 itens de nav sem rota própria
**Não é uma fase de implementação por padrão** — é uma decisão do proprietário do produto, documentada aqui como pré-requisito antes de portar `nav.ts` por completo:
- `Grupos econômicos` (`/app/groups`): existe no nav do protótipo, ZERO módulo de backend nos 27 do Gate F. Opções: (a) construir o módulo (schema, API, tela — trabalho real, escopo a definir), (b) apontar para a tela existente mais próxima até uma fase futura (mesmo padrão já usado pelo próprio protótipo para os 3 itens abaixo, decisão 17 do doc 08), (c) remover do nav até decisão.
- `Pipeline`, `Pipeline em risco`, `Qualidade dos dados`: já é comportamento do protótipo apontar para Oportunidades/Relatórios (não são bugs a corrigir, são o comportamento correto a portar).
**Entrega desta fase:** registro da decisão (neste documento, seção 5) + `nav.ts` real portado para produção com o resultado da decisão aplicado.

### Fase 2 — Meu Dia: seção "Agora", fila de recomendações real, 4º quadrante, KPIs
**Entrega:** upgrade de `production/apps/web/src/pages/today/*` (hoje só 3 cards vazios) para a estrutura completa do protótipo/mockup: seção "AGORA" (próxima reunião/ação real, reaproveitando `meetings`/`opportunities` já religados), "RECOMENDAÇÕES" (fila real, reaproveitando `ai-agents`/`approvals` já existentes — Fase 10 do Gate F já prova o agente "Qualidade do CRM" ponta a ponta, esta fase RELIGA a UI a esse dado real, não cria agente novo), 4º quadrante "Revisões pendentes", e os 4 KPIs com sparkline — **estes precisam de endpoint(s) novos de agregação no backend** (pipeline sob responsabilidade do usuário, tempo médio de resposta, taxa de aprovação de recomendações de IA, cobertura de stakeholders) — trabalho de backend real, não só frontend, dimensionar ao iniciar a fase.
**Valida:** com dado real semeado (empresas/oportunidades/tarefas reais, não vazio), print bate estruturalmente com o protótipo — números reais, não os mesmos valores fixos do mockup.

### Fase 3 — Auditoria de fidelidade: Trabalho (Tarefas, Reuniões, Aprovações)
**Entrega:** comparação real tela a tela (produção logada, dado real, vs. protótipo) de cada rota do grupo "Trabalho"; catalogar e corrigir divergências reais (não every pixel — o que muda a experiência: componente errado, dado ausente que deveria aparecer, ação que existe no protótipo e não existe em produção).
**Valida:** prints lado a lado anexados ao registro da fase (seção 5), cada divergência real com antes/depois.

### Fase 4 — Auditoria de fidelidade: Relacionamentos (Empresas, Pessoas, Leads)
Mesmo formato da Fase 3, para o grupo "Relacionamentos" — inclui a Empresa 360 (9 abas, algumas ainda vazias por fase futura não chegada, isso é esperado e não é divergência a corrigir aqui).

### Fase 5 — Auditoria de fidelidade: Vendas (Oportunidades, Produtos, Propostas)
Mesmo formato, para "Vendas" — inclui o Kanban de Oportunidades e a Oportunidade 360.

### Fase 6 — Auditoria de fidelidade: Inteligência (Relatórios) e Administração
Mesmo formato, para "Relatórios" e todas as sub-rotas de "Administração" (Dados e branding, Usuários e equipes, Integrações, Regras comerciais, Trilha de auditoria, e as 8 rotas de IA — Agentes/skills, Conhecimento, Autonomia, Credenciais, Execuções, Privacidade, Auditoria de IA).

### Fase 7 — Fechamento: registro formal e correção do painel/doc10
**Entrega:** atualizar `docs/CMCRM_10_PLANO_GATE_F_PRODUCAO_v1.0.md` §6 com uma entrada de correção explícita (o "Gate F fechado"/"produto pronto" da Fase 14 cobria backend/segurança/E2E, não fidelidade visual — este plano fechou essa lacuna real); atualizar `docs/CMCRM_00_INDICE_E_GOVERNANCA_v1.0.md` se a Situação do Gate F citar fidelidade de interface; publicar um painel próprio deste plano (mesmo padrão dos outros Gates, novo Artifact) com as 8 fases (0-7) e seus entregáveis.

---

## 3. Protocolo de execução por fase

Mesmo protocolo do Gate F (doc 10 §5): uma conversa nova por fase, prompt de handoff colado no início, agente executa só a fase indicada, ao concluir atualiza este documento (seção 5) com o achado real e o print antes/depois, commita, dá push para `origin/master`, checa vulnerabilidade (`pnpm audit --prod`), e entrega o prompt da próxima fase.

---

## 4. Prompts de handoff por fase

Cole o prompt correspondente numa conversa nova para iniciar aquela fase. Cada prompt é autocontido (não depende de você lembrar contexto de conversas anteriores).

### Prompt — Fase 0 (Shell real)

```
Você vai executar a Fase 0 do plano docs/CMCRM_12_PLANO_FIDELIDADE_INTERFACE_v1.0.md — Shell real (Sidebar, Topbar, busca ⌘K, ícones, tema). Leia o documento inteiro antes de começar, especialmente a seção 0 (por que este plano existe) e a seção 1 (decisões estruturais).

Contexto: CMCRM é um CRM B2B da CloudMountain em desenvolvimento em cmcrm-dev-01 (192.168.3.197, acesso: ssh -i ~/.ssh/openai_ops_ed25519 sakae@192.168.3.197), repositório canônico em /home/sakae/projects/cmcrm. O Gate F (produção, docs/CMCRM_10_PLANO_GATE_F_PRODUCAO_v1.0.md) está tecnicamente fechado (backend, segurança, E2E) mas a interface nunca portou o shell real do protótipo — usa apenas uma barra de topo simplificada criada na Fase 1 do Gate F.

Ambiente de dev: apps/api (porta 3000), apps/web (porta 5173), Keycloak (porta 8280 HTTP / 8443 HTTPS), todos já rodando via tsx watch/vite/docker. Login real: bootstrap uma organização nova via POST /organizations/bootstrap (ORGANIZATIONS_BOOTSTRAP_ALLOW_MULTIPLE=true já setado em apps/api/.env para isso) ou reaproveite a organização "CloudMountain" já semeada com dado real (5 empresas, 5 pessoas, 3 produtos, 4 oportunidades, 2 tarefas) — usuário admin@cloudmountain.com, senha CloudMountain@2026.

Objetivo: portar prototype/apps/web/src/shell/ (Sidebar.tsx, Topbar.tsx, CommandMenu.tsx, icons.tsx, theme.ts, nav.ts, ~1073 linhas) para production/apps/web, substituindo production/apps/web/src/pages/AppShellLayout.tsx. useSession.ts do protótipo é mock — troque por dados reais já existentes (sessão OIDC em apps/web/src/auth/oidc.ts, GET /api/organizations/me, GET /api/session). Contadores de nav (Comunicações/Aprovações/Leads) precisam ser reais (contagem real via API), não os valores fixos do protótipo.

NÃO faça nesta fase: os itens de nav sem rota própria (Grupos econômicos, Pipeline, Pipeline em risco, Qualidade dos dados — isso é a Fase 1, uma decisão do proprietário do produto, não sua para tomar aqui) nem os KPIs/recomendações de "Meu Dia" (Fase 2). Se nav.ts do protótipo referenciar esses itens, pode portar a lista tal qual (o comportamento de apontar itens sem rota própria para a página mais próxima já é o padrão correto do protótipo, decisão 17 do doc 08) — só não construa nada novo para eles.

Validação obrigatória: screenshot real de produção logada (Playwright headless, https://192.168.3.197:5173, ignoreHTTPSErrors:true) comparado com o protótipo (http://localhost:5180, já rodando nesse host) ou com design/app-shell-meu-dia-v1.html — mesma estrutura de sidebar, grupos, ícones. Rode a suíte e2e completa (production/e2e, pnpm test) para confirmar que nenhum teste existente quebrou com a troca do shell (os testes usam seletores de texto/role, não deveriam depender da estrutura de nav antiga, mas confirme).

Ao concluir: registre o achado real (com print antes/depois) na seção 5 deste plano, commit, push para origin/master, pnpm audit --prod (gh CLI indisponível), e gere o prompt de handoff da Fase 1 (ele já existe pronto neste documento — só confirme que nada mudou).
```

### Prompt — Fase 1 (Decisão: Grupos econômicos)

```
Você vai executar a Fase 1 do plano docs/CMCRM_12_PLANO_FIDELIDADE_INTERFACE_v1.0.md — decisão sobre "Grupos econômicos" e os itens de nav sem rota própria. Leia o documento inteiro, especialmente a seção 2 "Fase 1".

Esta fase é PRINCIPALMENTE uma decisão do proprietário do produto, não implementação livre. "Grupos econômicos" existe no nav do protótipo (prototype/apps/web/src/shell/nav.ts) mas não tem NENHUM módulo de backend nos 27 módulos do Gate F (docs/CMCRM_10_PLANO_GATE_F_PRODUCAO_v1.0.md §3) — verifique isso você mesmo antes de assumir (grep em production/apps/api/src/modules por qualquer coisa relacionada a "group"/"grupo econômico"; se achar algo, esta fase muda de escopo, registre o que achou em vez de seguir cegamente este prompt).

Apresente ao usuário as 3 opções da seção 2 do plano (construir o módulo completo, apontar para tela existente até fase futura — mesmo padrão já usado pelo protótipo para "Pipeline"/"Pipeline em risco"/"Qualidade dos dados" — ou remover do nav até decisão) e AGUARDE a resposta antes de agir. Não escolha por conta própria.

Depois da decisão: aplique o resultado em production/apps/web/src/shell/nav.ts (já portado na Fase 0) e valide com screenshot real. Registre a decisão e a justificativa na seção 5 deste plano (mesmo padrão de outras decisões registradas no pacote CMCRM). Feche a fase com o protocolo padrão (commit, push, pnpm audit --prod) só depois da decisão estar aplicada e validada.
```

### Prompt — Fase 2 (Meu Dia: Agora, recomendações, KPIs)

```
Você vai executar a Fase 2 do plano docs/CMCRM_12_PLANO_FIDELIDADE_INTERFACE_v1.0.md — Meu Dia completo (seção "Agora", fila de recomendações real, 4º quadrante "Revisões pendentes", 4 KPIs com sparkline). Leia o documento inteiro, especialmente a seção 0 (nota sobre a divergência doc04/mockup HTML) e a seção 2 "Fase 2".

Contexto: mesmo ambiente das fases anteriores (cmcrm-dev-01, 192.168.3.197). A Fase 0 e 1 deste plano já portaram o shell real (Sidebar/Topbar) — não mexa nisso. production/apps/web/src/pages/today/ hoje só tem 3 cards vazios (Aguardando resposta, Agenda de hoje, Tarefas) — falta a estrutura completa do protótipo (prototype/apps/web/src/pages/today/TodayPage.tsx e prototype/apps/web/src/shell/useSession.ts para a forma dos dados) ou do mockup design/app-shell-meu-dia-v1.html.

Isto é trabalho de BACKEND real, não só frontend: os 4 KPIs (pipeline sob responsabilidade do usuário, tempo médio de resposta, taxa de aprovação de recomendações de IA, cobertura de stakeholders) precisam de endpoint(s) novos de agregação — dimensione o esforço real ao começar, não assuma que é só religar UI a endpoint existente. A fila de "RECOMENDAÇÕES" reaproveita o módulo ai-agents/approvals já existente e provado (Fase 10 do Gate F, agente "Qualidade do CRM" com efeito real ponta a ponta) — é religar UI a dado real, não criar agente novo. A seção "AGORA" reaproveita meetings/opportunities já religados.

Regra de módulo ABSOLUTA continua valendo (doc 10 §2 item 3): se os KPIs precisarem de dado de outro módulo, use o serviço do módulo dono, nunca SELECT direto.

Validação: com a organização "CloudMountain" (admin@cloudmountain.com / CloudMountain@2026, já tem 5 empresas/5 pessoas/3 produtos/4 oportunidades/2 tarefas reais) OU dado adicional que você mesmo criar via API real, screenshot de Meu Dia deve mostrar números REAIS (não os valores fixos do mockup) na estrutura completa (Agora + Recomendações + 4 quadrantes + KPIs). Rode a suíte e2e completa para confirmar que nada quebrou.

Ao concluir: registre o achado (com print) na seção 5 do plano, commit, push, pnpm audit --prod, gere o prompt de handoff da Fase 3 (já existe pronto no documento).
```

### Prompt — Fase 3 (Auditoria: Trabalho)

```
Você vai executar a Fase 3 do plano docs/CMCRM_12_PLANO_FIDELIDADE_INTERFACE_v1.0.md — auditoria de fidelidade visual do grupo "Trabalho" (Tarefas, Reuniões, Aprovações). Leia o documento inteiro, especialmente a seção 2 "Fase 3".

Contexto: mesmo ambiente (cmcrm-dev-01, 192.168.3.197). Shell real e Meu Dia já corrigidos nas Fases 0-2 deste plano — não mexa nisso, a menos que a auditoria encontre algo real nessas telas também.

Método: para cada rota do grupo (production: /app/tasks, /app/meetings, /app/approvals), logue como admin@cloudmountain.com (senha CloudMountain@2026, organização "CloudMountain" já tem dado real) via Playwright headless (ignoreHTTPSErrors:true, https://192.168.3.197:5173), tire screenshot. Compare com a tela equivalente do protótipo (http://localhost:5180, mesmas rotas) logado com o usuário mock do protótipo (fernanda.rocha@cloudmountain.com.br / senha-de-teste). Catalogue divergências REAIS (componente ausente, ação que existe no protótipo e não em produção, dado que deveria aparecer e não aparece) — não liste diferença de pixel-perfect nem dado diferente (protótipo usa mock, produção usa dado real, isso é esperado). Corrija as divergências reais encontradas, reaproveitando componentes de design-system já usados em produção — não redesenhe.

Se uma tela de produção estiver deliberadamente incompleta por decisão de fase anterior do Gate F já registrada (ex. alguma aba da Empresa 360 ainda vazia por módulo futuro), isso NÃO é uma divergência a corrigir aqui — é escopo já decidido, só confirme que está documentado onde deveria.

Ao concluir: registre cada achado real com print antes/depois na seção 5 do plano, commit, push, pnpm audit --prod, gere o prompt de handoff da Fase 4.
```

### Prompt — Fase 4 (Auditoria: Relacionamentos)

```
Você vai executar a Fase 4 do plano docs/CMCRM_12_PLANO_FIDELIDADE_INTERFACE_v1.0.md — auditoria de fidelidade visual do grupo "Relacionamentos" (Empresas, Pessoas, Leads, incluindo a Empresa 360 completa). Leia o documento inteiro, especialmente a seção 2 "Fase 4". Mesmo método e mesmas credenciais da Fase 3 (releia o prompt da Fase 3 se precisar do passo a passo completo — não repetido aqui).

Rotas desta fase: /app/companies (+ detalhe, 9 abas — algumas ainda vazias por fase futura do Gate F não chegada, isso é esperado, não é divergência), /app/people, /app/leads. Compare contra o protótipo nas mesmas rotas.

Ao concluir: mesmo protocolo de fechamento (registro na seção 5, commit, push, pnpm audit --prod, prompt da Fase 5).
```

### Prompt — Fase 5 (Auditoria: Vendas)

```
Você vai executar a Fase 5 do plano docs/CMCRM_12_PLANO_FIDELIDADE_INTERFACE_v1.0.md — auditoria de fidelidade visual do grupo "Vendas" (Oportunidades incluindo Kanban e Oportunidade 360, Produtos, Propostas). Leia o documento inteiro, especialmente a seção 2 "Fase 5". Mesmo método das Fases 3-4.

Rotas desta fase: /app/opportunities (+ detalhe), /app/products, e a aba Propostas dentro da Oportunidade 360.

Ao concluir: mesmo protocolo de fechamento (registro na seção 5, commit, push, pnpm audit --prod, prompt da Fase 6).
```

### Prompt — Fase 6 (Auditoria: Inteligência e Administração)

```
Você vai executar a Fase 6 do plano docs/CMCRM_12_PLANO_FIDELIDADE_INTERFACE_v1.0.md — auditoria de fidelidade visual de "Relatórios" e TODAS as sub-rotas de "Administração". Leia o documento inteiro, especialmente a seção 2 "Fase 6". Mesmo método das fases anteriores.

Rotas desta fase: /app/reports, /app/admin/organization, /app/admin/users, /app/admin/teams, /app/admin/integrations, /app/admin/commercial-rules, /app/admin/audit, /app/admin/audit-trail, e as sub-rotas de IA (/app/admin/ai/skills, /app/admin/ai/knowledge, /app/admin/ai/autonomy, /app/admin/ai/credentials, /app/admin/ai/runs, /app/admin/privacy). Lembre-se: Credenciais de IA só suporta OpenAI hoje (decisão real da Fase 10 do Gate F, não bug) — se isso divergir do protótipo/wireframe, registre como achado de escopo, não conserte sozinho sem decisão do proprietário do produto (mesmo padrão da Fase 1 deste plano).

Ao concluir: mesmo protocolo de fechamento (registro na seção 5, commit, push, pnpm audit --prod, prompt da Fase 7).
```

### Prompt — Fase 7 (Fechamento)

```
Você vai executar a Fase 7 (última) do plano docs/CMCRM_12_PLANO_FIDELIDADE_INTERFACE_v1.0.md — fechamento formal. Leia o documento inteiro, especialmente a seção 2 "Fase 7" e a seção 5 completa (registro de todas as fases 0-6 já executadas — releia antes de escrever qualquer coisa, não resuma de memória).

Tarefas: (1) adicione uma entrada de correção em docs/CMCRM_10_PLANO_GATE_F_PRODUCAO_v1.0.md §6 deixando explícito que o "Gate F fechado"/"produto pronto" da Fase 14 cobria backend/segurança/E2E, não fidelidade visual, e que este plano (doc 12) fechou essa lacuna real — cite os achados reais mais importantes das Fases 0-6. (2) Se docs/CMCRM_00_INDICE_E_GOVERNANCA_v1.0.md tiver alguma menção à Situação do Gate F que precise refletir isso, corrija. (3) Publique um painel próprio deste plano (novo Artifact HTML, mesmo padrão visual dos painéis do Gate D/E/F — design/gate-d-painel-fases.html ou design/gate-f-painel-fases.html como referência de estrutura), com as 8 fases (0-7) e seus entregáveis reais, marcados como concluídos. (4) Rode a suíte e2e completa uma última vez para confirmar que nada quebrou ao longo de todo o plano.

Ao concluir: commit, push, pnpm audit --prod. Não existe Fase 8 — encerre como fechamento definitivo, sem gerar prompt de próxima fase.
```

## 5. Registro de alterações (execução das fases)

| Versão | Data | Alteração |
|---|---|---|
| 1.0 | 07/08/2026 | Primeira versão. Plano criado a pedido explícito do proprietário do produto após constatação ao vivo de que a interface de produção diverge do protótipo/wireframes aprovados, apesar do Gate F declarado fechado na Fase 14. 8 fases (0-7). Achado já corrigido antes deste plano: "Visão geral" mostrava painel de debug da Fase 0 (`AppShellPage.tsx`), removido — `/app` agora redireciona para `/app/today`, mesmo comportamento do protótipo. Dados de exemplo reais semeados via API (5 empresas, 5 pessoas, 3 produtos, 4 oportunidades, 2 tarefas) para permitir avaliação com organização não-vazia. |
