# ANALISE-K1 — mapa para os manuais do CMCRM (fase 1 do lote K)

Base: master 48fcc4f5 (ondas 1, 2 e 3 das correções). Só análise: nenhum manual escrito, nenhum diff de produto.
Branch: k-crm-a1. Fontes lidas só no código; nada rodado contra demo ou dev publicado.

Status: ESQUELETO. Seções são gravadas uma a uma.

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

## 4. Plano dos manuais e da captura
(pendente)

## 5. Perguntas ao dono
(pendente)
