# ANALISE-K1 — mapa para os manuais do CMCRM (fase 1 do lote K)

Base: master 48fcc4f5 (ondas 1, 2 e 3 das correções). Só análise: nenhum manual escrito, nenhum diff de produto.
Branch: k-crm-a1. Fontes lidas só no código; nada rodado contra demo ou dev publicado.

Status: completo (seções 1 a 5).

## 1. Públicos e manuais

**Limite desta análise:** os modelos CMPCP e CMIaM NÃO foram lidos. O token do `gh-token` devolve 404 para os dois repositórios
(a leitura está no time `frota-leitura`, que esta identidade não enxerga no GitHub), o clone local é barrado pelo hook da estação e a
chave do agent-cmcrm no .110 não tem acesso a eles no Forgejo. A estrutura abaixo segue as escolhas do contrato. Antes da fase 2,
alguém com leitura precisa colar o `README.md` e o `build-manual.mjs` do CMIaM (ver pergunta de acesso, seção 5).

### Perfis (nomes exibidos, confirmados no código)

| Perfil | Onde está o nome | Observação |
|---|---|---|
| Administrador (da organização) | papel `org_admin`; rodapé mostra "Administrador" (`shell/JobsFooter.tsx:30-33`); aviso diz "Administrador da organização" (`pages/admin/acesso.ts:79-80`) | não é perfil de acesso, é papel estrutural; passa em tudo |
| Diretor Comercial | `permission-profiles.service.ts:59-60` | o contrato diz "Diretor"; o nome exibido é **Diretor Comercial** |
| Gestor Comercial | `permission-profiles.service.ts:39-40` | |
| Executivo Comercial | `permission-profiles.service.ts:27-28` | |
| Pré-vendas | `permission-profiles.service.ts:73-74` | perfil do CMCRM, distinto do produto PreSales |
| Visualizador | `permission-profiles.service.ts:79-80` | |

Todo usuário que não é administrador aparece no rodapé como "Membro" (`JobsFooter.tsx:32`), sem o nome do perfil (defeito D-12).
Os perfis de fábrica podem ser renomeados e ter capacidades editadas; o `slug` é fixo. O manual deve falar do perfil de fábrica e dizer
que a organização pode ter mudado.

### Quem usa o quê

| Público | Precisa saber | Documento hoje |
|---|---|---|
| Usuário de negócio (Executivo, Gestor, Diretor, Pré-vendas, Visualizador) | entrar, Meu Dia, empresas/pessoas, leads, oportunidades, funil, tarefas, agenda, reuniões, e-mail, aprovações, relatórios, IA, PreSales (aba da oportunidade), minha conta | `usuario/guia-usuario.md` (73 linhas), `manual/MANUAL_DO_USUARIO.md` (230, só PreSales) |
| Administrador da organização | tudo de Administração: usuários, perfis, equipes, pipelines, regras, campos, automações, integrações (Google, Microsoft, e-mail, Read.ai, PreSales, CMIaM), IA, privacidade/retenção, licença, auditoria, duplicatas | `usuario/guia-administrador.md` (76) |
| Operador da instalação | instalar, publicar, backup, retenção agendada, recuperar acesso, variáveis | `production/infra/dedicated/INSTALACAO.md`, `INSTALACAO-DEMO-VM-NOVA.md`, `PUBLICACAO-DEMO.md`, `docs/tecnico/instalacao-e-configuracao.md`, `operacao.md` |

### Manuais propostos (3, mais o do operador que já existe)

1. **Manual do Usuário** (`MANUAL_DO_USUARIO.md`): o dia a dia comercial. Capítulo por perfil só onde a tela muda (Meu Dia, Metas, Agenda, Sem dono).
   Por quê: é o público de maior volume e o único que não tem ajuda fora do produto; hoje o único manual "de verdade" é o do PreSales.
2. **Manual de Administração** (`MANUAL_DE_ADMINISTRACAO.md`): a área Administração inteira, por tarefa. Em modo integrado ganha CMIaM (login único,
   modo gerido, contingência) e PreSales (pareamento no CMSaaS, estado, cancelamento). Por quê: o administrador decide perfis, licença e LGPD; erro aqui
   é de segurança, e o contrato exige CMIaM e PreSales neste manual.
3. **Manual de Operação** (`MANUAL_DE_OPERACAO.md`): NÃO escrever do zero. Reunir por ponteiro e resumo os documentos que já existem
   (INSTALACAO, PUBLICACAO-DEMO, instalacao-e-configuracao, operacao). Por quê: o público é outro (acessa o servidor), o conteúdo existe e é
   mantido junto do código; duplicar o texto o deixaria velho. Se o dono quiser só dois manuais, este vira um capítulo-índice no de Administração.

O manual do PreSales atual (`docs/manual/MANUAL_DO_USUARIO.md`, 230 linhas, 6 capturas) vira o **capítulo "PreSales"** do Manual do Usuário, só no modo
integrado, e o texto de pareamento vai para a Administração. O arquivo antigo some do caminho `docs/manual/` (a fase 2 deixa um redirecionamento de uma linha).

### Edições por modo (blocos `<!-- modo:... -->`)

- **Sem integração** (autônomo): CMCRM sozinho; "Mensagens", "Propostas" e a aba/botão PreSales não existem (`shell/nav.ts`, `requiresPresales`); login só pelo formulário local.
- **Integrado**: PreSales ligado (menu Mensagens e Propostas, aba PreSales, botão "Enviar para pré-vendas", cancelamento com aprovação) e CMIaM (botão de
  login único em `/login`, retorno em `/auth/cmiam/retorno`, usuários gerenciados fora, bloqueio do cadastro local em modo `managed`).

São 2 edições de cada um dos 2 manuais (Manual de Operação não tem modo): 4 HTML + 4 versões de impressão. O modo muda os capítulos de integração e
alguns parágrafos (login, "Usuários e Acessos"), nunca a numeração dos guias por tarefa.

## 2. Mapa tela × documentação

Legenda: GU = `docs/usuario/guia-usuario.md`; GA = `docs/usuario/guia-administrador.md`; FAQ = `docs/usuario/faq.md`; MP = `docs/manual/MANUAL_DO_USUARIO.md`.
Rotas de `production/apps/web/src/routes` e `router.ts`; rótulos de `shell/nav.ts` e `pages/admin/grupos.ts`. "ok" = confere com o código;
"desatualizado" = existe mas falta o que as ondas 1–3 mudaram; "ausente" = tela sem texto (ou texto que diz "a confirmar"); "FALSO" = o texto diz o contrário do código.
Os números de linha da documentação são desta base (48fcc4f5). As colunas "Estado" são contadas no fim.

### 2.1 Entrada e instalação

| Tela / fluxo (rota) | O que a documentação diz | Estado |
|---|---|---|
| Entrar (`/login`, botão do CMIaM) | GU:7-14 (e-mail, senha, botão do login único) | ok |
| Login de contingência local, retorno `/auth/cmiam/retorno` | só técnico: `03-FLUXOS.md:103` (1d), `:94` (1c). Nenhuma frase para o usuário | ausente |
| Troca de senha (`/senha`) e requisitos | GU:12; política: GA:27 diz "a confirmar" | ok (usuário) |
| Limite de falhas de login (CRM-D) | FAQ:6-7 | ok |
| Assistente de primeira instalação (`/setup/welcome`, `/setup/organization`) | GA:7-11 fala em "criada na instalação" e não cita o assistente nem os passos | desatualizado |

### 2.2 Telas de negócio (menu lateral)

| Tela (rota) | O que a documentação diz | Estado |
|---|---|---|
| Meu Dia (`/app/today`) | GU:16-18; não diz que as metas mostradas dependem do perfil (V/AU) | desatualizado |
| Calendário (`/app/calendar`) | GU:42; regra V (dono e participantes veem, só o dono escreve) não existe em lugar nenhum | desatualizado |
| E-mail (`/app/communications`) | GU:47 | ok |
| Mensagens (`/app/messages`, só integrado) | GU:47 (uma frase) | ok, rasa |
| Tarefas (`/app/tasks`) | GU:41 | ok, rasa |
| Reuniões (`/app/meetings`, detalhe) | GU:43; detalhe da reunião sem texto | ok, rasa |
| Aprovações (`/app/approvals`) | GU:51-53 (alçada, faixa de exceção, contador) | ok |
| Grupos econômicos (`/app/groups`, detalhe) | GU:25 | ok, rasa |
| Empresas (`/app/companies`, detalhe, consulta de CNPJ) | GU:22-24 | ok |
| Painel "Inteligência da conta" e enriquecimento na empresa | nenhuma | ausente |
| Pessoas (`/app/people`, detalhe) | GU:24 | ok |
| Leads (`/app/leads`, detalhe, converter em oportunidade) | GU:31 só cita "Leads"; conversão sem passo | ausente |
| Oportunidades (lista e detalhe, 10 abas) | GU:30-34, MP:31-33 | ok |
| Reabertura de oportunidade ganha/perdida (G3, G3b) | GU:34 (a frase inclui "Reaberturas") | ok |
| Cancelamento de oportunidade (409, aviso único de proposta — I) | MP:143-160 (seção 3.6), sem a regra 409 | desatualizado |
| Sem dono (`/app/opportunities/sem-dono`) | GU:37-38, FAQ:21; perfis certos em GA:60 | ok |
| Pipeline (`/app/pipeline`) | GU:34 e MP:34 dizem que mostra as abertas por etapa e que se move a oportunidade por ele. O código a descreve como visão gerencial (previsão, conversão, gargalo, comparação) e diz que arrastar é de Oportunidades (`shell/nav.ts`, comentário do item Pipeline) | FALSO |
| Funis visíveis a todos, edição só do administrador (V) | nenhuma | ausente |
| Metas (Meu Dia/Relatórios; regra V/AU) | nenhuma | ausente |
| Produtos (`/app/products`, catálogo) | GA lista "Produtos" em "Comercial e cadastros" (GA:31-38); no código é item do menu **Vendas**, fora de Administração (`nav.ts`, grupo Vendas) | FALSO (lugar) |
| Propostas (`/app/proposals`, só integrado) | GU:57, MP:128-141 | ok |
| Relatórios, "Pipeline em risco", "Qualidade dos dados" | GU:65 | ok |
| Relatórios salvos/manuais e remoção só do criador ou do Administrador/Executivo | nenhuma | ausente |
| Análise de IA (`/app/intelligence/ai-analysis`) | GU:61 | ok, rasa |
| Padrões (`/app/patterns`) | nenhuma (rota existe, sem item de menu em `nav.ts`) | ausente |
| Minha conta (`/app/my-account`) | GU:69 termina em "a confirmar" | ausente |
| Busca global (Ctrl+K, `shell/CommandMenu.tsx`) | GU:27 (uma frase) | ok, rasa |
| Botão "reportar problema" na barra | GU:73: "a confirmar" | ausente |
| Avisos de licença no topo (`shell/ShellNotices.tsx`) | GA:62-66 | ok |
| Rodapé de execuções em segundo plano (`shell/JobsFooter.tsx`) | nenhuma | ausente |
| Duplicatas e fila do Read.ai só para o Administrador (CRM-F) | GA:60 diz quem NÃO vê a Administração, mas não lista Duplicatas/Read.ai | desatualizado |

### 2.3 Administração (23 seções, `pages/admin/grupos.ts` + `acesso.ts`)

| Seção (rota `/app/admin/...`) | Quem abre | O que a documentação diz | Estado |
|---|---|---|---|
| Visão Geral: Organização (`organization`) | Administrador | GA:27 "a confirmar" para a política de senha; resto da página sem texto | ausente |
| Saúde do sistema (`system-health`) | Administrador | GA:70 (uma frase) | ok, rasa |
| Subscrição e Licença (`subscription`) | Administrador | GA:62-68 | ok |
| Atualizações (`updates`) | Administrador | GA:68 | ok, rasa |
| Usuários (`users`) | Administrador | GA:13-25 | ok |
| Equipes (`teams`) | Administrador | GA:23 | ok |
| Perfis de acesso (diálogos em Usuários) | Administrador | GA:25 (cinco perfis de fábrica) | ok |
| Integrações (`integrations`: Google, Microsoft, e-mail próprio, PreSales, CMIaM) | Administrador | GA:40-44; MP:45-68 para PreSales | ok |
| Fila do Read.ai (`integrations/read-ai/unmatched`) | Administrador | nenhuma | ausente |
| Regras comerciais e alçadas (`commercial-rules`) | Administrador | GA:34 | ok, rasa |
| Pipelines (`pipelines`) | Administrador | GA:33 | ok, rasa |
| Campos personalizados (`custom-fields`) | Administrador | GA:35 | ok, rasa |
| Automações (`automations`) | Administrador | GA:36 (inclui dono da tarefa, AU) | ok |
| Duplicatas (`duplicates`) | Administrador | GA:37 | ok |
| IA: Skills (`ai/skills`) | "Governar a IA" | GA:48 | ok, rasa |
| IA: Conhecimento (`ai/knowledge`) | Administrador | GA:48 | ok, rasa |
| IA: Autonomia (`ai/autonomy`) | "Governar a IA" | GA:48 | ok, rasa |
| IA: Consumo (`ai/usage`) | "Governar a IA" | GA:49 | ok |
| IA: Execuções e Ações (`ai/runs`, `ai/actions`) | "Governar a IA" | nenhuma | ausente |
| IA: Credenciais (`ai/credentials`) e teste do agente de comunicação (`ai/agents/communication/test`) | — | nenhuma | ausente |
| Privacidade (`privacy`) | "Governar a IA" | GA:52-56 | ok |
| Retenção (`data-retention`) | Administrador | GA:54 | ok |
| Auditoria da IA (`audit`) e trilha geral (`audit-trail`) | IA / Administrador | GA:70 | ok, rasa |
| Quem vê a Administração | — | GA:3 diz "visível só para o administrador"; GA:58-60 e `acesso.ts:41-60` dizem que o Gestor vê as páginas de IA. As duas frases se contradizem na mesma página | FALSO (GA:3) |
| Mesma regra no FAQ | — | FAQ:13 "Os itens de Administração só aparecem para administradores" | FALSO |

### 2.4 Outros textos conferidos

- `GU:5`: diz que Executivo Comercial e Visualizador veem só os próprios registros. Não diz nada de Pré-vendas, nem que Visualizador SÓ lê. Conferir `data_scope` por perfil na fase 2: **desatualizado**.
- `MP:34`: "Novo Lead e as seguintes até o fechamento" como nomes de etapa; as etapas vêm do pipeline configurado: **desatualizado** (inclui no FALSO do Pipeline).
- `02-DOMINIO.md`: seções numeradas repetidas (`5-E` em :118 e :127; `5-F` em :134, :159, :165). É documento técnico, fora dos manuais; só registro.
- `03-FLUXOS.md:132` ("O que não foi traçado") continua a ser a lista de fluxos sem texto. `04-INTEGRACOES.md` não tem Read.ai fila nem CMIaM modo gerido para quem administra. Servem de fonte para o operador, não para os manuais.

### 2.5 Contagem

61 linhas mapeadas: **38 ok** (15 delas "rasas", com uma frase só e sem passo a passo), **5 desatualizado**, **14 ausente**, **4 FALSO** (Pipeline em GU:34 e MP:34; Produtos em "Comercial e cadastros", GA:38; "só o administrador" em GA:3; FAQ:13). Os 4 FALSOS e os 5 desatualizados são correção obrigatória da fase 2, antes de qualquer captura.

## 3. Defeitos de tela (só leitura de código)

Caminhos relativos a `production/apps/web/src/`. Varredura por padrão (enum cru, ID na célula, JSON na tela, inglês, rótulo ambíguo) em `pages/` e `shell/`.
O código está limpo em inglês e em enum cru nas listas principais: a varredura de textos em inglês só achou "Status" e "Pipeline" (empréstimos aceitos no português
de negócio). Os defeitos abaixo são os que a leitura sustenta; **as capturas da fase 2 vão achar mais** (valor vindo da API que o código só repassa). Nada foi consertado.

| # | Onde | Defeito | Correção na EXIBIÇÃO (nunca no valor gravado) |
|---|---|---|---|
| D-1 | `pages/admin/AdminAuditPage.tsx:82` | coluna do agente mostra `run.agentKey` cru (ex.: `gestor-comercial`, `qualidade-crm`); o rodapé já tem o mapa `AI_AGENT_LABEL` (`shell/JobsFooter.tsx:19-27`) | reusar o mapa de rótulos dos agentes |
| D-2 | `pages/admin/AdminAuditPage.tsx:84` | alvo da execução aparece como `targetType:primeiros-8-do-ID` em fonte monoespaçada: tipo cru e ID no lugar do nome do registro | rótulo do tipo + nome do registro (ou "registro removido"), ID só no `title` |
| D-3 | `pages/admin/AdminAuditTrailPage.tsx:609` | coluna do registro mostra `entityId.slice(0, 8)…`: ID no lugar de nome (a tabela já tem rótulo em português da entidade, `:606`) | nome do registro quando existir, ID no `title` |
| D-4 | `pages/admin/AdminAiRunsPage.tsx:344` | cabeçalho da execução mostra `selected.id.slice(0, 8)` | número/ordem ou data-hora da execução |
| D-5 | `shell/JobsFooter.tsx:30-33` e `:240` | rodapé mostra "Nome · Membro" para todo usuário que não é administrador: esconde o perfil de acesso (Gestor, Executivo, Visualizador...) e "Membro" não existe como perfil em nenhuma outra tela | mostrar o nome do perfil de acesso |
| D-6 | `pages/companies/AccountIntelligencePanel.tsx:749` | mensagem de erro com `status "${run.status}"` cru | mapa de status em português |
| D-7 | `pages/companies/CompanyEnrichmentCard.tsx:366` | valor sem tipo conhecido cai em `JSON.stringify(value)` e vai para a tela | formatar por tipo ou ocultar o campo |
| D-8 | `pages/admin/AdminAuditTrailPage.tsx:418,428` | o `title` (dica) mostra JSON das alterações; o texto visível é o resumo correto, só a dica vaza o formato | dica em frase |
| D-9 | `pages/admin/AdminAutomationsPage.tsx:781` | a condição da automação é editada como JSON cru num campo de texto: o administrador precisa conhecer o formato interno | mostrar como regra em frase (e manter o editor como "avançado") |
| D-10 | `pages/pipeline/PipelinePage.tsx:634` e `shell/JobsFooter.tsx:24` | "Gestor Comercial" é ao mesmo tempo o nome de um perfil de acesso e de um agente de IA; o manual vai precisar explicar a diferença em toda frase | renomear o agente na exibição ("Agente Gestor Comercial") |
| D-11 | `shell/nav.ts` (itens "E-mail" e "Mensagens") | os dois usam o mesmo ícone (`CommunicationsIcon`) e o mesmo agrupamento: na captura e na barra parecem duplicados | ícones distintos |
| D-12 | `shell/nav.ts` (item "Sem dono") | usa o ícone de Oportunidades; some para Diretor, Pré-vendas e Visualizador sem aviso (só o administrador, Executivo e Gestor atribuem) | ok o ocultar; falta a explicação na tela quando se chega por link (a página já tem o texto em `UnassignedOpportunitiesPage.tsx:519`) |
| D-13 | `shell/nav.ts` (itens "Pipeline em risco" e "Qualidade dos dados") | dois itens de menu levam à mesma página (`/app/reports`, abas diferentes): o rótulo promete tela própria | aceitável; descrever no manual como "abas de Relatórios" |
| D-14 | cabeçalho "Status" em `pages/admin/AdminUsersPage.tsx:343`, `AdminDataRetentionPage.tsx:316`, `AdminAutomationsPage.tsx:493,708`, `pages/communications/EmailQueueView.tsx:151` | termo em inglês; o resto das colunas usa "Situação" ou equivalente? Não conferi o uso. Baixa prioridade | padronizar um só termo |

D-1 a D-4 são o mesmo padrão ("ID no lugar de nome") e só aparecem a quem abre auditoria; D-5 aparece em TODA tela para todo usuário e é o que mais pesa na captura.
Itens lidos só no contexto do `grep` (D-4, D-6, D-7): confirmar na captura antes de abrir correção.

### 3.1 Situação das correções (K-CRM-D, 07/12/2026, branch `k-crm-d`)

Regra aplicada: conserta-se na EXIBIÇÃO; o valor gravado e o contrato da API não mudaram.

| # | Situação | O que foi feito |
|---|---|---|
| D-1 | corrigido (commit `b5ea9075`) | `AdminAuditPage` usa `AGENTE_LABEL` (`shared/rotulos.ts`, mapa único; o rodapé passou a usá-lo) |
| D-2 | corrigido | alvo = tipo em português + nome do registro (`shared/nomeDoAlvo.ts`, lê lead/oportunidade/empresa; "registro removido" se não existe); ID só no `title` |
| D-3 | corrigido | coluna "Registro" mostra o nome vindo do diff (`name`/`title`/...); sem nome, "Registro sem nome"; ID só no `title` |
| D-4 | **confirmado** e corrigido | cabeçalho do trace = agente + data/hora; modo e tipo de alvo da lista também traduzidos |
| D-5 | corrigido | `shell/perfil.ts` traduz o `profileSlug` da sessão; vale para o rodapé e para o selo do `AdminLayout` |
| D-6 | **confirmado** e corrigido | `mensagemGeracaoNaoConcluida` (dois pontos em `AccountIntelligencePanel`) |
| D-7 | **confirmado** e corrigido | `formatValue` não devolve mais JSON: mostra valores simples ou "—"; booleano vira Sim/Não |
| D-8 | corrigido | `summarizeChanges` devolve a dica em frase (todas as alterações), nunca JSON |
| D-9 | corrigido | frase da regra sob o editor (`shared/condicao.ts`); o JSON segue como edição avançada |
| D-10 | corrigido | agente exibido como "Agente Gestor Comercial" (mapa único; o texto do `PipelinePage` já dizia "o agente") |
| D-11 | corrigido | `EmailIcon` (envelope) para "E-mail" |
| D-12 | corrigido (ícone) | "Sem dono" com o ícone de Pessoas; a explicação ao chegar por link já existe em `UnassignedOpportunitiesPage` ("Sem acesso a esta fila") |
| D-13 | não é defeito | os dois itens abrem abas de Relatórios; descrever no manual |
| D-14 | não é defeito | "Status" é palavra dicionarizada em português e é o termo usado em 10+ telas; nenhuma coluna usa "Situação" no lugar, exceto Produtos e a cadastral da Receita (nomes distintos de propósito) |

#### Varredura por classe (todo o `apps/web/src`, fora de testes)

| Classe | Achados | Corrigido |
|---|---|---|
| (a) ID cru | `AdminAuditPage.tsx` (alvo), `AdminAuditTrailPage.tsx` (registro), `AdminAiRunsPage.tsx` (trace), `AdminDuplicatesPage.tsx` (nome caía em `record.id`), `OpportunityDetailPage.tsx` (etapa desconhecida caía no ID) | todos; guarda estática em `shared/classes-de-defeito.test.ts` |
| (b) código em inglês/enum | agente, modo e tipo de alvo (`AdminAiRunsPage`), kind de job no rodapé, `PendingOwnerList` (origem), `PersonDetailPage` (situação), `AdminSubscriptionPage` (tipo de tarefa de IA, tipo de comando, motivo recusado), objeto do diff da trilha | todos, via `shared/rotulos.ts` (`rotuloDe`/`textoLegivel`) |
| (c) data/hora | todos os pontos usam `pt-BR` (24 h); nenhum formato en-US visível (`tasks/format.ts` usa en-US só para calcular fuso, sem texto na tela) | nada a corrigir |
| (d) moeda/decimal | `toFixed` com ponto em tamanho de arquivo (6 cópias) e variação percentual (`ValueTrailPanel`), `US$ {string}` em `AdminSubscriptionPage`, `formatCurrencyBRL` com `NaN`/ausente | `formatDecimalBR`, `formatUsd`, `formatCurrencyBRL(null)` = "—" |
| (e) janela nativa | `window.confirm` em `AdminCustomFieldsPage` e `AdminAutomationsPage`; `window.prompt` em `RichTextEditor`; `window.alert` em `OpportunityMessagingPanel`, `communications-shared`, `ProposalsPanel` | trocados por `Dialog`/`InlineError` do projeto |
| (f) inglês visível | só empréstimos aceitos ("Status", "Pipeline", "E-mail"); "dry-run" no seletor de modo de `AdminAiRunsPage` segue como termo técnico escolhido pelo administrador | nada a corrigir |
| (g) "Desconhecido"/undefined/null | só rótulos legítimos (`StakeholdersPanel`, `people/format.ts`); nenhum `undefined`/`null` literal na tela | nada a corrigir |

## 4. Plano dos manuais e da captura

### 4.1 Manual do Usuário (sumário)

**Parte A — Como faço para…** (passo numerado, rótulo exato em **negrito**, captura com marcações):
1. Entrar e trocar a senha (formulário local; botão do CMIaM no modo integrado).
2. Começar o dia em **Meu Dia** e ver as metas do meu perfil.
3. Cadastrar uma empresa pelo CNPJ e vincular pessoas.
4. Registrar um lead e convertê-lo em oportunidade.
5. Criar e conduzir uma oportunidade (abas, stakeholders, produtos, documentos).
6. Ganhar, perder e reabrir uma oportunidade.
7. Cancelar uma oportunidade e acompanhar a aprovação.
8. Atribuir uma oportunidade da fila **Sem dono** (Administrador, Executivo, Gestor).
9. Agendar tarefa, reunião e evento no **Calendário** (e o que o dono e os participantes veem).
10. Pedir e decidir uma aprovação.
11. Ler e enviar e-mail; ver **Mensagens** (integrado).
12. Gerar um relatório e salvar; abrir "Pipeline em risco" e "Qualidade dos dados".
13. Pedir uma **Análise de IA** e entender o que a IA propõe.
14. Ver o **Pipeline** (visão gerencial) e a diferença para arrastar em Oportunidades.
15. Mudar meus dados em **Minha conta**; reportar um problema.
16. (integrado) Enviar para o pré-vendas, acompanhar a aba PreSales, receber proposta e valor. Vem do MP, reescrito e com capturas novas.

**Parte B — Referência tela por tela:** Meu Dia, Calendário, E-mail, Mensagens, Tarefas, Reuniões, Aprovações, Grupos econômicos, Empresas, Pessoas, Leads, Oportunidades (10 abas), Sem dono, Pipeline, Produtos, Propostas, Relatórios, Análise de IA, Minha conta, barra superior e busca, avisos de licença, rodapé de execuções.
**Parte C — Perfis:** quadro "o que cada perfil vê e escreve" (funis, metas, agenda, Sem dono, Duplicatas) e Perguntas frequentes (o FAQ atual, corrigido).

### 4.2 Manual de Administração (sumário)

**Parte A — Como faço para…:** 1 primeira entrada e segundo administrador; 2 convidar, redefinir senha, desligar e promover usuário; 3 criar equipe; 4 criar e editar perfil de acesso; 5 ajustar a política de senha; 6 configurar pipelines, regras e alçadas, campos, automações; 7 tratar duplicatas e a fila do Read.ai; 8 conectar Google, Microsoft, e-mail próprio e Read.ai; 9 configurar a IA (skills, conhecimento, autonomia) e acompanhar consumo, execuções e ações; 10 registrar pedido LGPD e ativar retenção; 11 ler a licença, os avisos e as atualizações; 12 consultar auditoria e saúde; 13 recuperar acesso. **Integrado:** 14 login único e modo gerido do **CMIaM** (usuários gerenciados fora, contingência, saída global); 15 **PreSales** (pareamento no CMSaaS, estado em Integrações, cancelamento com aprovação por líder).
**Parte B — Referência:** as 23 seções de Administração na ordem de `grupos.ts`, com "quem abre" por seção (tabela da seção 2.3).
**Parte C — Quem vê a Administração** (Administrador vê tudo; "Governar a IA" vê só IA e auditoria da IA) e Perguntas frequentes do administrador.

### 4.3 Manual de Operação
Índice e resumo do que já existe: instalação (`INSTALACAO.md`, `INSTALACAO-DEMO-VM-NOVA.md`), publicação na demo (`PUBLICACAO-DEMO.md`), backup (`README-backup.md`),
build (`README-build.md`), `docs/tecnico/instalacao-e-configuracao.md`, `operacao.md`. Sem captura de tela; sem modo.

### 4.4 Lista de capturas (fictícias, uma conta por perfil)

Empresa fictícia **Montanha Azul Ltda** (CNPJ de teste), 6 usuários fictícios com e-mail `@exemplo.test`, um por perfil. Tudo refeito do zero a cada execução.

| Faixa | Capturas | Perfil | Dado fictício |
|---|---|---|---|
| Entrada | login; login com botão do CMIaM (integrado); troca de senha; assistente /setup (2 passos) | sem sessão / admin | organização vazia |
| Meu Dia | 1 por perfil que muda (Executivo, Gestor, Diretor, Visualizador) = 4 | cada um | metas e tarefas de exemplo |
| Relacionamento | lista e detalhe de empresa; consulta CNPJ; pessoas; grupo econômico = 5 | Executivo | 8 empresas, 12 pessoas |
| Vendas | leads (lista, converter); oportunidades (lista, detalhe com abas, produtos, documentos, stakeholders); reabrir; cancelar; Sem dono; Pipeline; Produtos = 12 | Executivo / Gestor | 10 oportunidades em 4 etapas |
| Trabalho | tarefas; calendário (dono e participante = 2); reuniões; aprovações (pedir e decidir = 2) = 7 | Executivo / Gestor | |
| Comunicação | e-mail; mensagens (integrado) = 2 | Executivo | caixa fictícia |
| Inteligência | relatórios; pipeline em risco; qualidade dos dados; análise de IA = 4 | Gestor | |
| Conta e barra | minha conta; busca global; relatar problema; aviso de licença = 4 | Executivo / admin | |
| Perfis | tela Sem acesso (Visualizador abre /app/admin) ; Sem dono sem permissão = 2 | Visualizador, Diretor | |
| PreSales (integrado) | botão enviar; formulário; aba não pareada; aba pareada; proposta; cancelamento (2) = 7 (refaz as 6 atuais) | Executivo / Gestor | PreSales simulado |
| Administração | usuários (lista, convite, desligar = 3); equipes; perfis (2); organização/política de senha; pipelines; regras; campos; automações; duplicatas; Read.ai; integrações (3 modos); IA (skills, conhecimento, autonomia, consumo, execuções, ações = 6); privacidade; retenção; subscrição; atualizações; saúde; auditoria (2) ≈ 32 | Administrador | |
| CMIaM (integrado) | integrações com CMIaM; Usuários e Acessos (CMIaM) em modo gerido; aviso de contingência = 3 | Administrador | CMIaM simulado |

**Total estimado: cerca de 80 capturas** (cerca de 55 no modo sem integração e 25 só do integrado). Cada captura tem marcações numeradas feitas pelo script, não à mão.

### 4.5 O que falta para a captura automatizada

1. **Cenário fictício refazível:** um script de semente novo (dados acima, um usuário por perfil, senhas só em variável de ambiente), que parte do `seed-dev-tenant.ts` e das migrações; hoje só existe a semente de um tenant e um usuário. Não existe `docs/manuais/`, `build-manual.mjs` nem `scripts/capture-manuals.*`.
2. **Contas por perfil:** 6 contas criadas pela API de convite; o login local já funciona; a primeira senha obrigatória (`PASSWORD_CHANGE_REQUIRED`) precisa ser tratada pelo script.
3. **Captura que clica pelo rótulo visível e falha alto:** usar o Playwright já presente no repositório (`production/e2e/` tem sete conjuntos de capturas antigos e `fixtures`); estes não servem como modelo de manual (nome por fase), mas confirmam o runner e o executável de navegador no .110 (verificar na fase 2).
4. **App de teste isolada e descartável no .110:** projeto de compose próprio (`-p cmcrm-k1-<aleatório>`), banco, volumes e portas só dele, derrubado com `down -v` no fim, tudo como `ssh agent-cmcrm@192.168.3.110 'sudo -n -u sakae …'`. Sem tocar o dev publicado nem os contêineres `buildx_buildkit`. Imagens: construir a partir do commit 48fcc4f5 (ou o da fase 2); não usar o checkout principal.
5. **Modo integrado sem tocar as demos:** dois dublês dentro do mesmo projeto: um **CMIaM falso** (descoberta + JWKS + autorizar/token, para o botão de login único e o `/auth/cmiam/retorno`; já há `docker-compose.cmiam-dev.yml` no repositório como ponto de partida) e um **CMSaaS/PreSales falso** (a porta `external/presales/v1` e o webhook; já há `docker-compose.cmsaas-peer.yml`). O modo sem integração é o mesmo app com os dois desligados. Nomes por Tailscale/MagicDNS não se aplicam: o isolado fala só pela rede interna do projeto.
6. **Cuidados que os modelos já pagaram** (a conferir quando alguém com leitura enviar o CMIaM): CSP (JS externo no HTML gerado), relógio fixo para datas estáveis, marcações por seletor do rótulo e não por coordenada, uma sessão por perfil reaproveitada.

### 4.6 Ordem de execução sugerida (por dependência, sem prazo)
(a) corrigir os 4 FALSOS e os 5 desatualizados nos guias atuais; (b) consertar D-5 e D-1 a D-3 na exibição, pois aparecem nas capturas; (c) semente + app isolada + captura vazia; (d) escrever os guias por tarefa a partir das capturas; (e) HTML, impressão, CHANGELOG e checklist de publicação.

## 5. Perguntas ao dono

Decididas no contrato e **não repetidas**: guias por tarefa primeiro, referência depois, passo numerado, marcações, dois modos, CMIaM e PreSales na Administração, fonte em `docs/manuais/*.md`, captura automatizada.

**P1 — O Manual de Operação existe como terceiro manual?**
- (recomendada) **Sim, curto:** um índice e resumo dos documentos de instalação, publicação e backup que já existem, sem captura. Mantém um só lugar para o operador.
- Não: vira um capítulo no Manual de Administração (o operador e o administrador ficam no mesmo livro).

**P2 — A rota `/app/patterns` ("Padrões") não tem item de menu. Entra no manual?**
- (recomendada) **Não documentar** e tratar como tela escondida: nenhum usuário chega a ela.
- Documentar e pedir um item de menu à equipe de produto.

Não é pergunta ao dono, é pendência para o `agent-master`: **acesso de leitura aos modelos** (CMPCP e CMIaM `main` 95afdca5) para esta identidade, ou os arquivos `README.md` e `build-manual.mjs` do CMIaM colados na tarefa da fase 2.
