# Inventário real dos 22 specs e2e (Fase 2)

Data: 2026-08-11. Cada entrada abaixo foi confirmada lendo o conteúdo do spec, não inferida
pelo nome do arquivo.

Nota: `production/e2e/tests/*.spec.ts` contém 23 arquivos, não 22 — a lista de entrada desta
fase citava 22 nomes, mas todos os 23 arquivos presentes no diretório foram lidos e
documentados abaixo, para não deixar nenhum spec real de fora do inventário.

## account-intelligence.spec.ts
- Cobre: empresa NÃO estratégica só enriquece sob demanda (botão "Enriquecer"); empresa
  marcada como estratégica dispara o MESMO fluxo automaticamente no servidor (transição
  false→true); chamada de IA real (OpenAI) chega na aba "Inteligência" (`/app/companies/:id`);
  cooldown real bloqueia reclique imediato em "Enriquecer" (controle de custo).
- Não cobre (lacuna): o enriquecimento real de CONTATOS via Econodata nunca é exercitado de
  ponta a ponta — falta `ECONODATA_API_KEY` no ambiente, então o teste só prova que o erro é
  real e visível (`EconodataNotConfiguredError`), não que contatos/mapa de influência real
  aparecem. O nome do arquivo sugere "inteligência de conta" completa; na prática só a
  orquestração (gatilho + síntese de IA sobre dado vazio) está provada, não o enriquecimento
  externo em si.
- Casos negativos: sim — cooldown (reclique bloqueado) e ausência de credencial Econodata
  (erro real, não simulado).

## ai-agents.spec.ts
- Cobre: lead incompleto (sem nome/mensagem) → agente "Qualidade do CRM" (IA real,
  OpenAI gpt-4o-mini) sugere `create_task` → fila `/app/approvals` (aba "IA") → aprovação real
  → tarefa real criada, evidência/confiança visíveis em `/app/admin/audit`; 2º teste: IA
  desativada por organização (`ai_enabled=false`) não quebra o resto do produto (leads, tasks,
  opportunities continuam funcionais), sem mexer no `.env` real.
- Não cobre (lacuna): caminho de REJEIÇÃO de uma sugestão de IA (só aprovação é testada aqui);
  os outros 7 agentes de IA do sistema não são exercitados neste arquivo (parcialmente cobertos
  em outros specs).
- Casos negativos: sim — 2º teste é inteiramente um cenário de degradação (IA desligada).

## ai-analysis.spec.ts
- Cobre: prompt em linguagem natural na tela "Inteligência — Análise de IA" gera resposta rica
  real (IA real com tool-calling, `query_pipeline_snapshot`) com resumo + bloco (gráfico/
  tabela); salvar análise; reload da página; reabrir análise salva com dado real.
- Não cobre (lacuna): nenhum caso de erro (prompt vazio, IA indisponível, falha ao salvar) nem
  permissão (quem pode ver Análise de IA).
- Casos negativos: não — só happy path.

## analytics-audit.spec.ts
- Cobre: editar uma empresa gera linha real em `audit_log` (trigger de banco) visível em
  `/app/admin/audit-trail` com filtro por tabela ("Empresas") e por ação ("Criação"/"Edição");
  `/app/reports` reflete contagem real (0→1 empresa) após a criação, não estático.
- Não cobre (lacuna): não testa RBAC de quem pode ver a trilha de auditoria (rota é
  `org_admin`-restrita segundo o comentário do próprio spec, mas isso não é exercitado aqui);
  não cobre outras entidades além de "Empresas" na trilha.
- Casos negativos: não — só happy path.

## approvals-real-effect.spec.ts
- Cobre 4 fluxos reais de efeito de aprovação de IA (Fase 17): (1) "Qualidade do CRM" resolve
  `contact_name` sozinho via `update_lead_field` quando já existe contato enriquecido
  correspondente (sem criar tarefa, efeito real no campo do lead, confirma zero tarefas `ia`
  criadas); (2) "Inteligência de Oportunidade" marca risco real (`mark_opportunity_at_risk`)
  a partir de sinais reais (valor alto + baixa probabilidade + data vencida); (3) "Gestor
  Comercial" sinaliza concentração real de pipeline cross-oportunidade, provando que usa a
  ferramenta agregada real (marca a oportunidade DOMINANTE, não uma aleatória); (4) "Reuniões"
  extrai itens de ação reais de uma reunião com áudio de fala real (TTS), cria 1 tarefa real por
  item (`origin:'reuniao'`).
- Não cobre (lacuna): o caminho "sem dado enriquecido → cria tarefa" é deliberadamente NÃO
  repetido aqui (o spec documenta que já é coberto por `ai-agents.spec.ts`); não testa rejeição
  de nenhuma dessas 4 aprovações, só aprovação.
- Casos negativos: parcial — validação implícita de "escolheu o alvo certo, não um aleatório"
  em 2 dos 4 casos, mas nenhum teste de rejeição/erro explícito.

## approvals.spec.ts
- Cobre os 3 caminhos reais do módulo de aprovação de desconto: proposta com desconto ABAIXO
  do limite (5%<10%) → aprovação automática, sem fila; proposta com 2 itens ACIMA do limite
  (30%/40%) → escalonamento real para `/app/approvals`; decisão parcial real — 1 item aprovado
  (mantém desconto pedido) + 1 item rejeitado (capado de volta ao limite, não cancelado) — com
  efeito real no `total_value` recalculado pelo backend (100→130→160), refletido na 360.
- Não cobre (lacuna): não testa RBAC de quem pode aprovar/rejeitar; não testa limite de
  desconto customizado (só o default 10%).
- Casos negativos: sim — rejeição real de item com efeito real no valor (capado ao limite).

## billing-platform-operations.spec.ts
- Cobre: heartbeat real do CMSaaS refletido em "Dados e branding"/"Assinatura e contrato"
  (`/app/admin/organization`) com dado real (plano, licença Ed25519, add-on ia_kb); botão
  "Testar chamada de IA governada" prova clique real → Temporal → CMSaaS ai-proxy → provedor de
  IA real → custo real bilhetado.
- Não cobre (lacuna): não testa RBAC de quem acessa a tela de billing; não testa cenário de
  orçamento de IA excedido, CMSaaS indisponível, ou heartbeat com erro (401 voltando).
- Casos negativos: não — só happy path.

## cnpj-enrichment.spec.ts
- Cobre: wizard de Setup com CNPJ real (Magazine Luiza) autopreenche CNAE/razão social da
  organização; cadastro de Empresa do CRM com CNPJ real distinto (Petrobras) autopreenche
  CNAE/razão social também; agente de IA real ("Comunicação") usa o dado de CNAE no contexto e
  cita o ramo de atuação real no resumo (prova que o enriquecimento chega ao contexto da IA).
- Não cobre (lacuna): não testa CNPJ inválido/inexistente, nem fonte externa (BrasilAPI) fora
  do ar.
- Casos negativos: não — só happy path (2 CNPJs reais válidos).

## communications-queue.spec.ts
- Cobre: webhook assinado (HMAC, mesmo mecanismo real da Meta) insere mensagem inbound real,
  aparece na fila real via polling (`/app/messages`, sem reload); "Assumir" atribui a
  conversa ao admin; reentrega do MESMO `wa_message_id` prova idempotência real (não duplica);
  envio de resposta sem credencial WhatsApp configurada retorna erro real e visível (nunca
  finge sucesso).
- Não cobre (lacuna): conexão/envio real via Meta Cloud API (credencial ausente em todo o
  ecossistema, documentado no próprio spec); roteamento de mensagens para múltiplos agentes/
  conversas simultâneas.
- Casos negativos: sim — idempotência e erro real de envio sem credencial.

## companies-people.spec.ts
- Cobre 2 testes: (1) CRUD real de empresa, busca full-text real com unaccent (Postgres,
  não filtro em memória) incluindo caso "nenhum resultado", pessoa vinculada via aba da 360,
  import de CSV dentro do limite E acima do limite (2001 linhas → rejeição real 400, mensagem
  de limite excedido); (2) perfil Visualizador recebe 403 real do backend ao tentar criar
  empresa (`BusinessWriteGuard`), leitura continua liberada (200).
- Não cobre (lacuna): edição/exclusão de pessoa; import de CSV malformado (colunas erradas).
- Casos negativos: sim — import acima do limite (400) e RBAC 403 real.

## copilot-widget.spec.ts
- Cobre os 4 critérios da Fase 20 num único fluxo: vendedor comum pergunta prazo de proposta →
  IA cita a data real E link real e navegável para a oportunidade; pergunta de uso ("como criar
  oportunidade") → resposta cita artigo de ajuda real + link; fecha painel, dá F5, reabre →
  histórico persistido sem duplicar; gestor comercial pergunta "pior performance do meu time" →
  resposta cita corretamente o vendedor fraco DENTRO do time — e o teste de segurança mais
  importante da fase: a resposta NUNCA cita o vendedor de FORA do time do gestor (isolamento
  de escopo por `team_id` provado negativamente).
- Não cobre (lacuna): o próprio spec documenta um achado real não corrigido — a métrica de
  "performance" usada pela IA é contagem de atividade, não valor de oportunidade ganha/perdida
  (decisão de produto, fora de escopo desta validação).
- Casos negativos: sim — o teste de vazamento cross-time do gestor é uma asserção negativa de
  segurança central (dado que NÃO deveria aparecer).

## documents-and-meetings.spec.ts
- Cobre 2 testes backend-first: (1) upload real de PDF na aba Documentos da Empresa 360 →
  storage real + ClamAV real + extração/chunking/embeddings reais via Temporal, com a aba
  FECHADA de propósito durante o processamento (só `request`/polling depois) → confirma
  `scanVerdict=clean`, `numPages=2`, `numChunks>0`, `embeddedChunks===numChunks`; (2) upload de
  gravação de reunião (WAV) com o "cliente morto no meio" (`page.close()`) → Temporal completa
  sozinho (transcrição Whisper real + briefing de IA real) sem o browser aberto.
- Não cobre (lacuna): não testa arquivo malicioso/infectado (verdict != clean), formato não
  suportado, nem falha de processamento (documento/reunião que trava).
- Casos negativos: não — ambos são happy path, embora com prova forte de resiliência a
  desconexão do cliente (não é a mesma coisa que caso de erro).

## economic-groups.spec.ts
- Cobre 2 testes: (1) criar grupo econômico, vincular/desvincular 2 empresas reais, marcar/
  remover pessoa estratégica, painel agregado real (zerado corretamente sem oportunidade),
  Empresa 360 mostra o grupo via relação reversa; (2) perfil Visualizador recebe 403 real ao
  tentar criar grupo, leitura continua liberada.
- Não cobre (lacuna): não testa o painel agregado com dado real não-zero (nenhuma oportunidade
  criada no teste 1 para validar soma de valores).
- Casos negativos: sim — RBAC 403 real e desvinculação (remoção de relação, não da empresa).

## integrations.spec.ts
- Cobre 2 testes: (1) tela Integrações mostra "Desconectado" real para Google/Microsoft;
  tentar conectar sem credencial real retorna erro 400 real e visível (nunca finge sucesso),
  incluindo o fluxo de diálogo do Tenant ID da Microsoft; (2) renovação de watch do Google
  sobrevive a um restart REAL do worker Temporal — mata o processo por PID real (não por nome,
  evitando falso positivo), reinicia, confirma que a activity de renovação rodou num processo
  NOVO (PID diferente) depois do restart.
- Não cobre (lacuna — documentada explicitamente no próprio spec): os 2 primeiros critérios
  centrais da Fase 7 ("conectar uma conta real", "receber um e-mail real") NUNCA são
  exercitados de ponta a ponta — bloqueados por ausência de credencial OAuth real
  (`GOOGLE_OAUTH_CLIENT_ID`/`MS_OAUTH_CLIENT_ID`) em todo o ecossistema. Isso é uma lacuna
  estrutural, não um teste fraco.
- Casos negativos: sim — erro real de conexão sem credencial; mas o caminho positivo real de
  integração (contas conectadas de fato) é 100% descoberto (nunca provado).

## login.spec.ts
- Cobre: login real via Keycloak (Authorization Code + PKCE) contra um tenant/usuário
  PRÉ-SEEDADO (não criado pelo teste), chegando ao App Shell (`<h1>Visão geral</h1>`) com
  organização/tenant real visível e prova de `SELECT 1` sob RLS.
- Não cobre (lacuna): o teste é `test.skip()` inteiro se `DEV_USER_EMAIL`/`DEV_USER_PASSWORD`
  não estiverem no ambiente — ou seja, pode não rodar em CI nenhuma se essas variáveis não
  forem provisionadas; também não testa senha errada, conta bloqueada, ou expiração de sessão.
  O fluxo de login "de verdade" (criação de tenant novo) é melhor coberto por
  `setup-and-permissions.spec.ts`, que não depende de seed externo.
- Casos negativos: não.

## navigation-and-responsiveness.spec.ts
- Cobre 6 testes: raiz sem sessão redireciona para `/login`, `/app/*` também exige sessão;
  rotas de Setup carregam sem crash sem sessão; TODAS as 25 rotas reais do App Shell +
  Administração carregam sem erro de página (`pageerror`); exatamente 1 item de nav ativo por
  rota, batendo com o rótulo esperado; sem estouro horizontal em 1366px/390px em 4 telas
  principais; perfil Visualizador também navega por Administração (leitura aberta, escrita
  bloqueada — decisão já testada na Fase 1).
- Não cobre (lacuna): rotas de DETALHE (`/companies/:id`, `/opportunities/:id`, etc.) são
  excluídas de propósito (delegadas aos specs donos de cada módulo); responsividade só testada
  em 4 das ~25 rotas, e só 2 breakpoints (não testa tablet/largura intermediária).
- Casos negativos: parcial — o redirecionamento de guard de rota sem sessão é o único caso
  "negativo" real; o resto é smoke test de não-crash.

## opportunities-funnel.spec.ts
- Cobre: criar oportunidade real, mover pelo funil via TECLADO (acessibilidade real, mesmo
  `onCardMove` do drag real) por 3 estágios sem exigência; bloqueio real ao tentar avançar para
  "Negociação" sem `nextAction`/`expectedCloseDate` preenchidos (mensagem de erro real e
  visível); preenche campos, avança, fecha como "Ganha"; reload confirma persistência real
  (histórico de estágio no Postgres, não estado local).
- Não cobre (lacuna): não testa fechar como "Perdida"; não testa mover para trás no funil.
- Casos negativos: sim — bloqueio real de transição de estágio sem campos obrigatórios.

## products-and-proposals.spec.ts
- Cobre: criar produto no catálogo real, criar proposta real (2 itens, desconto 10%) anexada a
  uma oportunidade com valor total calculado pelo BACKEND (não estimado no frontend), reload
  confirma persistência, avançar status ("Marcar como enviada") reflete tanto na aba Propostas
  quanto no resumo da aba Visão Geral (cross-módulo).
- Não cobre (lacuna): não testa desconto acima do limite aqui (delegado a `approvals.spec.ts`);
  não testa edição/exclusão de proposta; não testa RBAC de quem cria proposta.
- Casos negativos: não — só happy path (casos de desconto/aprovação ficam em outro spec).

## report-definitions.spec.ts
- Cobre: montar relatório manual real (métrica "Valor de pipeline aberto"/dimensão "estágio",
  tipo de gráfico "Barra"), visualizar com dado real (não fixture, valor da oportunidade recém-
  criada aparece), salvar, reload, reabrir relatório salvo com o mesmo dado real.
- Não cobre (lacuna): não testa outras combinações de métrica/dimensão; não testa exclusão de
  relatório; não testa RBAC de quem pode salvar/ver relatórios.
- Casos negativos: não — só happy path.

## setup-and-permissions.spec.ts
- Cobre os 2 critérios centrais da Fase 1 num fluxo só: wizard de Setup real cria tenant do
  zero (organização+admin+equipe), persistido no Postgres (confirmado via API sob RLS do novo
  tenant); convite real de 2º usuário perfil Visualizador com senha temporária; login como esse
  usuário força troca de senha (Keycloak `UPDATE_PASSWORD`); 403 REAL do backend
  (`OrgAdminGuard`) ao tentar criar equipe como Visualizador; leitura (GET /users) continua
  liberada (200).
- Não cobre (lacuna): não testa outros perfis de permissão além de Visualizador/Admin (ex.
  `gestor-comercial`, `pre-vendas`) nesta fase (parcialmente cobertos em outros specs, ex.
  `sla-reassignment.spec.ts`).
- Casos negativos: sim — 403 real de RBAC é o segundo critério central da fase.

## sla-closing-overdue-and-jobs.spec.ts
- Cobre 3 partes no mesmo teste (Fase 21): oportunidade com `expectedCloseDate` vencida (5
  dias no passado) → sweep real (Temporal, `trigger-sweep-now`) grava `sla_events` real
  (`fechamento_atrasado`) + cria tarefa real `origin:'sistema'` atribuída ao dono; notificação
  real (sino) criada e marcável como lida; `job_runs` real do sweep visível no rodapé
  (progresso `completedSteps<=totalSteps`, best-effort se a janela de exibição já passou).
- Não cobre (lacuna): não testa oportunidade DENTRO do prazo (ausência de evento) como controle
  negativo explícito; não testa múltiplas oportunidades atrasadas simultaneamente.
- Casos negativos: não explicitamente — o teste só prova o caminho positivo do sweep, sem um
  contra-exemplo "não deveria disparar".

## sla-reassignment.spec.ts
- Cobre o critério mais crítico da Fase 3: oportunidade parada (`last_contact_at` backdatado
  20 dias direto no Postgres, via `withTenant()` real) → BROWSER FECHADO DE VERDADE
  (`page.close()`) → sweep real do Temporal disparado via CLI externo → reatribuição real do
  dono para o gestor da equipe + eventos `sla_events` (`reatribuicao` e `alerta_sla`)
  confirmados via API, provando que a regra dispara 100% no backend, nunca dependendo do
  frontend estar aberto.
- Não cobre (lacuna): não testa o caso "dentro do prazo, não reatribui" como controle negativo;
  não testa reatribuição em cascata (gestor também parado).
- Casos negativos: não explicitamente — mesma limitação do spec de closing/overdue acima
  (sem contra-exemplo negativo), mas é o teste de infraestrutura mais rigoroso da suíte
  (mata e prova ausência do frontend).

## tasks-and-my-day.spec.ts
- Cobre: criar empresa, registrar atividade real na aba Atividades, criar tarefa real vinculada
  à empresa com prazo hoje, aparece em "Meu Dia"; conclusão "em outro dispositivo" via
  `page.request` direto (SEM navegar/reload) → painel atualiza sozinho via polling real
  (`useMyDayTasks`, 15s) e a tarefa some da lista; segunda tarefa concluída pelo botão real da
  UI (fetch real do frontend, não `page.request`) para cobrir os dois caminhos de escrita.
- Não cobre (lacuna): não testa tarefa vencida/atrasada em Meu Dia; não testa múltiplos
  responsáveis vendo o painel de outra pessoa (escopo de "minhas tarefas").
- Casos negativos: não — só happy path (mas com boa cobertura dos 2 mecanismos de
  atualização: polling vs. clique direto).

## Síntese

- **Módulos de risco alto com cobertura e2e real e sólida**: autenticação/OIDC (Keycloak, via
  `setup-and-permissions.spec.ts`, repetido em quase todo spec); RBAC de escrita vs. leitura
  (403 real do backend, testado em `setup-and-permissions`, `companies-people`,
  `economic-groups`, `navigation-and-responsiveness` — todos para o perfil Visualizador);
  aprovações financeiras de desconto (`approvals.spec.ts`, incluindo rejeição real com efeito
  real no valor); aprovações de ações de IA com efeito real no dado (`approvals-real-effect.
  spec.ts`, 4 agentes diferentes); disparo de regras via Temporal independente do frontend
  (`sla-reassignment.spec.ts` — browser fechado de verdade).

- **Módulos de risco alto SEM cobertura e2e real**:
  1. **Isolamento multi-tenant/RLS entre organizações** — nenhum dos 23 specs tenta acesso
     cruzado (token de uma organização contra um ID de recurso de OUTRA organização,
     esperando 403/404). Cada spec cria um tenant isolado e só testa RBAC DENTRO do mesmo
     tenant (perfil vs. perfil). Para um CRM cuja arquitetura central é "Postgres com RLS por
     organization_id", este é o gap estrutural mais sério do inventário.
  2. **Integrações Google/Microsoft (OAuth real)** — `integrations.spec.ts` prova só o erro
     de credencial ausente e a durabilidade do Temporal; os 2 critérios centrais da Fase 7
     ("conectar conta real", "receber e-mail real") nunca rodaram de ponta a ponta em nenhum
     ambiente (lacuna já documentada pelo próprio time, não nova).
  3. **Billing/governança de custo de IA** — só happy path em
     `billing-platform-operations.spec.ts`; nenhum teste de orçamento excedido, CMSaaS
     indisponível, ou RBAC de quem acessa a tela de billing.
  4. **Rejeição de sugestões de IA** — todo o conjunto de specs de agentes de IA
     (`ai-agents`, `approvals-real-effect`, `account-intelligence`, `ai-analysis`) só testa o
     caminho de APROVAÇÃO das sugestões; nenhum spec testa rejeitar uma sugestão de IA e
     confirmar que nenhum efeito colateral ocorre.
  5. **Enriquecimento real de contatos (Econodata)** — bloqueado por credencial ausente,
     mesmo padrão do Google/Microsoft; `account-intelligence.spec.ts` só prova o gatilho e o
     erro real, não o enriquecimento em si.

- **Specs que só testam happy path (candidatos a reforço em fase futura)**: `ai-analysis`,
  `analytics-audit`, `billing-platform-operations`, `cnpj-enrichment`,
  `documents-and-meetings` (2 testes), `login`, `products-and-proposals`,
  `report-definitions`, `sla-closing-overdue-and-jobs`, `sla-reassignment`,
  `tasks-and-my-day` — 11 dos 23 specs (quase metade) não têm nenhum caso negativo/erro
  próprio. Os dois specs de SLA (`sla-reassignment`, `sla-closing-overdue-and-jobs`), apesar de
  serem dos testes de infraestrutura mais rigorosos da suíte (Temporal real, browser fechado),
  não têm um contra-exemplo negativo ("não deveria disparar quando dentro do prazo") — só
  provam o caminho positivo do sweep.
