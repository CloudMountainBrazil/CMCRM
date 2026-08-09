# Catálogo de código-fonte colado de componentes 21st.dev

Este diretório existe porque o processo deste plano (`docs/CMCRM_12_PLANO_FIDELIDADE_INTERFACE_v1.0.md`, protocolo de execução por fase) exige código-fonte real colado pelo usuário para cada componente 21st.dev antes de adaptar — nunca reconstruído de memória. Antes desta catalogação, cada fase nova tinha que pedir para o usuário colar de novo o mesmo código, ou torcer para que uma sessão anterior ainda estivesse recuperável manualmente. Este README + os arquivos ao lado existem para que isso não precise mais acontecer: o código já colado fica arquivado aqui, uma vez, com proveniência rastreável.

| Componente | Arquivo | Status | Onde foi localizado |
|---|---|---|---|
| Gráfico de pizza — `sized-pie-chart` (`@LegionWebDev`) | `sized-pie-chart.md` | **Completo** (pie-chart.tsx com ChartContainer/ChartTooltip/ChartLegend, demo.tsx com a mecânica real de raio crescente, + Card/Badge do shadcn) | Sessão local `1c8de44b-0383-4f94-853f-2add61428374.jsonl`, mensagem #186 (role user) |
| Fundo animado de login — `Aether Flow Hero` (`@dhileepkumargm`) | `aether-flow-hero.md` | **Completo** | Sessão local `84a73d1f-6d34-4a0f-853b-0bdc6eab8190.jsonl`, mensagem #1010 (role user, colado junto com o card de estatística abaixo) |
| Card de estatística com barras — `Animated Card Chart` / `Visual3` (`@badtzx0`) | `animated-card-chart.md` | **Completo** | Sessão local `84a73d1f-6d34-4a0f-853b-0bdc6eab8190.jsonl`, mensagem #1010 (mesma mensagem do Aether Flow Hero, separado aqui em arquivo próprio) |
| Calendário / gestão de eventos — `event-manager` (`@vaib215`) | `event-manager.md` | **Completo** | Sessão local `f80b2aad-cb04-4862-98de-1baaca006e63.jsonl`, mensagem #125 (role user) |
| Gráfico de barras candidato — `glowing-bar-chart` (`@LegionWebDev`) | — | **Não encontrado** | Busca exaustiva nas 11 sessões locais que mencionam qualquer termo deste plano não encontrou nenhuma colagem deste componente — consistente com o que a seção 2 do próprio plano já registra ("código-fonte nunca foi obtido"). Não é uma falha de busca: nunca foi colado. |
| Gráfico de funil — `funnel-chart-five` (`@bklitai`) | — | **Não encontrado como colagem bruta** (mas já implementado em código real) | A colagem original aconteceu antes das 11 sessões catalogadas neste diretório (a sessão da Fase 9, `e390dc0e-764b-48f6-9370-727d07ac2dc0.jsonl`, mensagem #223, registra que o assistente "já tinha" o código-fonte recuperado de uma sessão de 07/08/2026 anterior, mas o texto colado em si não apareceu como bloco de texto pesquisável nas sessões varridas — provavelmente entrou via contexto já resumido/compactado daquela sessão, não como paste fresco). **Não vale a pena caçar mais**: o componente já foi adaptado e commitado como código real funcionando em `prototype/packages/design-system/src/components/FunnelChart/` (Fase 9, commit `69bf18c`) — esse código real É a referência válida daqui pra frente, não a colagem bruta original.

## Como usar

Ao iniciar qualquer fase que precise adaptar um destes componentes, leia o `.md` correspondente aqui antes de pedir para o usuário colar de novo. Só peça para colar de novo se o componente não estiver nesta tabela como "Completo".

## Método de busca (para repetir se aparecer componente novo)

Sessões locais do Claude Code ficam em `~/.claude/projects/-home-sakae/*.jsonl` (um arquivo por sessão, JSON por linha). Cada colagem do usuário segue o padrão: bloco de texto contendo `You are given a task to integrate an existing React component` + blocos ```tsx``` com o(s) arquivo(s) reais + `Copy-paste these files for dependencies`. Busca eficiente: `rg -l <slug-do-componente> -g '*.jsonl' -g '!*/tool-results/*' -g '!*/subagents/*'` a partir de `~/.claude/projects/-home-sakae/`, depois abrir o(s) arquivo(s) candidato(s) com um script Python (`json.loads` linha a linha) filtrando `message.role == "user"` e concatenando os blocos `type == "text"` do campo `content`.
