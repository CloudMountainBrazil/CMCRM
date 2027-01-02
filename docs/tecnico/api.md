# API

A API HTTP fica sob o prefixo `/api`. A referência viva e completa é o Swagger em `/api/docs` (JSON em `/api/docs-json`), disponível só fora de produção. Os tipos gerados dele estão em `production/packages/contracts`.

## Convenções

- Corpo e resposta em JSON.
- Autenticação por token Bearer, obtido em `POST /api/auth/login` (`{ "email", "senha" }`, com `accessToken` e `refreshToken` na resposta).
- Todo dado é isolado pela organização da sessão. Não há como pedir dado de outra organização.
- Cada módulo expõe um controller em `apps/api/src/modules/<modulo>`. As rotas abaixo são as de uso mais comum. Para a lista exata, consulte o controller ou o Swagger.

## Rotas principais

| Área | Prefixo | O que faz |
|---|---|---|
| Saúde | `GET /api/health`, `GET /api/health/readiness` | Liveness e readiness |
| Instalação | `POST /api/organizations/bootstrap` | Cria a primeira organização. Uso único, sem sessão |
| Autenticação | `/api/auth/*` | Login, renovação, troca de senha, saída. Login: 5 falhas por conta e 20 por IP em 15 min viram 429 com `Retry-After`, mesmo com a senha certa; a resposta é igual para conta inexistente. Renovação: 5 por minuto por token, 120 por IP |
| Empresas | `/api/companies` | Cadastro, lista, dono da conta, importação. Executivo e Visualizador: só as próprias (404 nas de outro dono; CRM-B) |
| Pessoas | `/api/people` | Contatos das empresas. Executivo e Visualizador: só as próprias (404 nas de outro dono; CRM-B). `GET /api/people/export` e `GET /api/leads/export` (CRM-L14): CSV `;` com BOM, mesma consulta e recorte da lista, anonimizado fora, teto 500, exige `reports.view`, grava `people.export`/`leads.export` em audit_log. Id fora do formato UUID em qualquer `/:id`: 400. `POST /api/users/:id/reactivate` no modo gerido: conta local reativa; vinculada ao CMIaM, 409 `MANAGED_BY_CMIAM`. `GET /api/users?includeInactive=true` traz `linkedToCmiam` |
| Grupos econômicos | `/api/economic-groups` | Agrupa empresas relacionadas |
| Oportunidades | `/api/opportunities` | Lista, detalhe, atribuição e troca de responsável (`PATCH /sem-dono/:id/dono`: Administrador, Gestor da equipe e Diretor trocam, inclusive dono inativo; destino ativo com perfil comercial; a empresa sem dono acompanha), fila sem dono (inclui dono inativo) |
| Funil | `/api/pipelines` | Etapas e pipeline |
| Motivos de perda | `/api/pipelines/loss-reasons` | `GET`: ativos, exige `business.write` (quem pode perder). `GET /all`, `POST`, `PATCH /:id`, `DELETE /:id`: só Administrador. Com motivos ativos, `PATCH .../stage` e `PATCH /opportunities/:id` (em negócio perdido) só aceitam um deles, ou `Outro: explicação` se "Outro" estiver cadastrado |
| Criar oportunidade | `POST /api/opportunities` | `stageId` de etapa ganha/perdida responde 400: a oportunidade nasce em etapa aberta e fecha pelo `PATCH .../stage` (CRM-Q3 c) |
| Mover etapa | `PATCH /api/opportunities/:id/stage` | Ganha/perdida volta a aberta (limpa o desfecho, grava histórico); mesma etapa responde 400 |
| Reaberturas | `GET /api/opportunities/:id/reopenings` | Desfecho anterior (ganha/perdida), motivo da perda, quem reabriu e quando; vem da migration 0148 |
| Linha do tempo do negócio | `GET /api/opportunities/:id/timeline` | Marcos de negócio da oportunidade, das propostas e das aprovações (criação, etapa, proposta enviada ao cliente ou, quando vem do CMPCP, entregue pelo CMPCP, aprovações, aceite/recusa, ganho/perda, responsável), sem detalhe técnico; 404 fora do escopo de visibilidade (CRM-CADEIA) |
| Cadeia da trilha | `GET /api/audit-log/chain/verify` | Só Administrador. Confere a cadeia de hashes do `audit_log` da organização: `ok`, primeiro registro quebrado e `headHash` (âncora). Migration 0158 |
| Download de documento | `GET /api/documents/:id/content` | Entrega os bytes pela própria API, com o nome do arquivo (`Content-Disposition`). Confere na hora perfil, carteira, acesso à reunião, antivírus (só `clean`; senão 403) e SHA-256 (409). Não há URL de armazenamento: a rota `download-url` foi removida |
| Produtos e propostas | `/api/products`, `/api/proposals` | Catálogo e propostas. `PATCH` só move `enviada` para `aceita` ou `recusada`; outra mudança de status é 409 |
| Tarefas e agenda | `/api/tasks`, `/api/calendar-events`, `/api/meetings` | Atividades do dia a dia |
| Meu Dia | `/api/today` | Painel pessoal |
| Comunicação | `/api/communications` | E-mail |
| Proposta do PreSales | `/api/proposals`, `/api/opportunity-products/approved-bom` | CRM-L10: `POST /proposals/:id/discard` (`business.write`) descarta a proposta LOCAL em rascunho, reusando `descartarVersao` e a marca `presalesDiscardedAt`; 409 se não for rascunho ou já descartada, 400 se veio do Pre-Sales, 403 sem escrita; `PATCH` e o envio recusam proposta descartada (409). CRM-RES-B: `POST /proposals/:id/archive` (`business.write` + gestão: Administrador, Gestor, Diretor; Executivo 403, também no `PATCH archived:true`) arquiva em qualquer estado, inclusive enviada e de origem Pre-Sales; só grava `archivedAt` (idempotente), sem evento ao Pre-Sales, sem mexer em valor/trilha; `includeArchived=true` lista as arquivadas; desarquivar segue só org_admin; o BOM ignora arquivada também no caminho pela trilha. CRM-ENT: `GET /proposals` traz `documentFilename`/`documentSizeBytes`/`documentReceivedAt` (arquivo recebido); `GET /proposals/:id` traz `presales.approvals` (uma entrada por `proposal_step_approved` da versão: `step`, `stepsTotal`, `approvedByName` — de `details.approver_name`, opcional, ou do ator do evento —, `approvedAt`); `GET /proposals/:id/document` baixa o PDF (404 fora do recorte). O status `sent` do PreSales é gravado como `enviada`; o rótulo "Entregue pelo Pre-Sales" é de exibição. `approved-bom` devolve a proposta mais recente de origem Pre-Sales (sem ela, a que decidiu o valor, D21). A reentrega da mesma versão responde `fields_updated` quando validade, condições, tipo, link ou desconto por item mudaram. CRM-ENT2 (migration 0151): `GET /proposals/:id` traz, por item, `partNumber`, `manufacturer`, `unit`, `category`, `specification`, `confidence`, `taxPercent`, `taxes` e, em `presales`, `taxIncluded`, `deliveryDays`, `commercialAssumptions`, `exclusions`, `bomSource` (todos nulos quando o envelope não os trouxe); `approved-bom` devolve o mesmo detalhe. A entrada do `POST .../proposals` aceita os campos opcionais correspondentes (`snake_case`; 422 se o tipo for errado; margem, custo e markup são ignorados) CRM-DISC: `GET /proposals` e `GET /proposals/:id` trazem `presalesDiscardedAt` (instante em que o Pre-Sales descartou o rascunho, `null` = vigente); o BOM aprovado ignora a versão marcada. CRM-FINAL2: `GET /proposals` traz `presalesVersion` (versão do Pre-Sales; a tela mostra esta, `version` é só a ordem no CRM) e `presalesEstado` (estado vivo: envelope + eventos `proposal_submitted`/`proposal_ready`); `presales.approvals[]` ganha `approverRole` (do `details.approver_role`), uma linha por etapa. |
| Aprovações | `/api/approvals` | Fila de decisões por alçada. Aprovar e rejeitar: gestor direto do vendedor ou administrador; a ordem das respostas é escopo (404), alçada (403), estado (409): quem não vê a aprovação recebe 404, quem não tem alçada recebe 403 em qualquer estado, e o 409 (proposta fora de `aguardando_aprovacao`) só chega a quem tem acesso e alçada |
| Usuários e equipes | `/api/users`, `/api/teams`, `/api/permission-profiles` | Convites, perfis e equipes |
| IA | `/api/ai-analysis`, `/api/ai-agents`, `/api/ai-runs` | Análises, agentes e execuções |
| Integrações | `/api/integrations` | Google, Microsoft, e-mail próprio, Read.ai |
| Privacidade | `/api/privacy` | Pedidos de titulares, retenção, exportação |
| Pesquisa e relatórios | `/api/search`, `/api/analytics`, `/api/report-definitions` | Busca global e indicadores. Leitura exige `reports.view`; gravar ou remover relatório manual (`POST`/`DELETE /report-definitions`) e salvar/apagar análise de IA exigem também `business.write` (o Visualizador só lê; CRM-AUD2). `GET /analytics/forecast` traz `ownerUserId` da meta pessoal |
| Operação | `/api/platform-operations`, `/api/system-health` | Licença, atualização e saúde |

## Portas de máquina

| Porta | Quem chama | Autenticação |
|---|---|---|
| `/api/external/presales/v1/*` | PreSales | Chave de par no cabeçalho `x-pair-key`. Cobre verificação do par, empresa, oportunidade, eventos, proposta e documento. `GET .../event-catalog` lista os eventos aceitos |
| `/api/external/cmiam/*` | CMIaM | Token de máquina do contrato do CMIaM. Erros no envelope `{contract_version, request_jti, error}` |
| `/api/integrations/webhooks/*` | Google, Microsoft, Read.ai | Token de push ou segredo de webhook por provedor |

Cancelar demanda do PreSales: o pedido de cancelamento de demanda já `returned`, `cancelled` ou `completed` no PreSales responde **409** `{error:"demand_closed"}` (antes 400); demanda que não chegou ao PreSales (`pendente`, `falhou`) responde **409** `{error:"demand_not_delivered"}`. A demanda **espelho** (`delivery_status = 'espelho'`, criada pelo PreSales) aceita o pedido: o mesmo rito de aprovação do líder, e aprovado ela fecha só no CRM (`remote_status = 'cancelled'`, pedido com `outcome = 'cancelled'`), sem chamada ao PreSales nem worker (CRM-RES-A). Nenhum pedido é gravado. `proximaTentativa: { em } | null` acompanha a demanda pendente ou em entrega e a mensagem pendente quando o CMPCP não respondeu (lido do Temporal, nada é gravado). O cancelamento enviado ao CMPCP leva `requested_by: {crm_user_id, name}`, repetido sem o campo se a resposta for 400 ou 422. Demanda com cancelamento já aprovado e sem `send_error` responde **409** `{error:"cancellation_approved"}`; o worker grava `send_error` quando o envio falha (e o limpa no sucesso), o que libera novo pedido. Ficha incompleta no envio ao PreSales segue **400** do validador (a tela só habilita "Enviar" com a ficha completa e mostra o que falta; o 422 `faltamNaFicha` só vale para valor malformado que passa do validador).

Edição (lacunas-crm-2412): `PATCH /api/people/:id` e `PATCH /api/meetings/:id` aceitam `expectedUpdatedAt` (o `updatedAt` lido); se a linha mudou, 409 e nada é gravado. Reunião: `title`, `scheduledAt`, `attendeeNames` e `archived`; arquivada não se edita (409). Pessoa anonimizada não recebe nome, cargo, departamento, e-mail nem telefone (409). Cargo e departamento acompanham o vínculo atual (`company_people`) que repetia o valor antigo.

Leitura da ficha de empresa (CRM-L12): para Executivo e Visualizador, `GET /api/companies/:id`, `GET /api/companies/:id/intelligence`, `GET /api/companies/:id/enrichment` e `/enrichment/runs`, `GET /api/account-objections?companyId=` e `GET /api/company-products?companyId=` aceitam empresa do viewer OU sem dono (mesmo critério da lista `?semDono=true`); empresa de outro dono segue 404. Predicado: `resolveCompanyReadCondition` (`permissions/row-scope.ts`), usado por `CompaniesService.findById(..., { read: true })`. A ESCRITA e os guardas de vínculo de outros módulos (tarefa, reunião, documento, grupo econômico, geração de IA, `PATCH`/`run` de enriquecimento, resolver objeção) usam o recorte estrito de dono (`resolveOwnerRowCondition`). Busca global, exportação, contagem da carteira, dedup e vínculo de pessoa não mudam.

CRM-L12b: o `or dono nulo` de `resolveCompanyReadCondition` vale só para quem acessa a fila de oportunidades sem dono (`perfilComercialPodeAtribuir`: Administrador, Executivo, Gestor); o Visualizador lê só a empresa própria (404 na sem dono). `?semDono=true` na lista é filtro opcional, não caminho de tela, e não mudou.

Recorte de linhas nas rotas por id (CRM-E passo 0): `/api/companies/:id/enrichment*` (empresa), `/api/value-trail/opportunities/:id` e `/api/presales/opportunities/:id/*` e `/api/presales/demands/:id/*` (oportunidade ou demanda) respondem 404 ao Executivo e ao Visualizador quando o registro é de outro dono. A regra de oportunidade está em `permissions/opportunity-scope.ts`.

O contrato do PreSales é versionado (`cmcrm-inbound.v1`). Caminho fora do contrato responde 404 mesmo com chave válida.

## Limites

Limite global por IP na interface de 600 requisições por minuto. A porta do CMIaM tem baldes próprios (ver variáveis). A consulta de CNPJ sem sessão aceita 5 por minuto por IP e 30 por minuto no total. Com sessão, 20 por minuto por IP.

### Totais por moeda e estado vivo da proposta (CRM-FINAL4)
- Toda resposta com soma de valor traz o total por moeda ao lado do numérico: `openPipelineValueByCurrency`, `wonValueByCurrency`, `totalValueAtRiskByCurrency`, `openValueByCurrency`, `weightedForecastValueByCurrency`, `pipelineComparison[].openValueByCurrency`, `sellerComparison[].openValueByCurrency`, `funnel[].valueByCurrency`, `pipelineOwned.valueByCurrency`, `openPipelineValueByCurrency` (grupos econômicos, empresas e inteligência). O campo numérico soma só BRL.
- `GET /opportunities` traz `latestProposalPresalesEstado` (`draft`, `in_approval`, `approved`, `revised`, `rejected`, `sent`, `accepted`, `expired` ou nulo), o mesmo `presalesEstado` da lista de propostas.

### Tarefa idempotente (CRM-L5, 09/12/2026)
`POST /tasks` aceita `clientRequestId` (UUID, opcional). Com a chave, o pedido repetido do mesmo autor na mesma organização devolve a tarefa já criada (mesmo `id`, 201) em vez de criar outra; o índice único parcial `tasks_client_request_uniq` (migration 0156) decide a corrida. Sem a chave nada muda. `PATCH /tasks/:id` não aceita a chave. Código: `tasks/tasks.service.ts` (`create`). A edição de título e descrição já era aceita pelo `PATCH /tasks/:id` (escopo e `business.write` iguais aos de concluir); a tela ganhou o "Editar".

## Edição parcial: ausente, vazio e nulo (CRM-CNPJ)

No `PATCH` de empresa, produto, grupo econômico, conhecimento da IA e stakeholder: campo **ausente** não muda nada; campo opcional **vazio ou `null`** apaga o valor (no CNPJ da empresa, `tax_id` e `cnpj_root` ficam nulos e a resposta já traz o valor novo); campo **obrigatório** (nome da empresa; código, nome e unidade do produto) vazio ou `null` responde 400 com a mensagem. O 409 de CNPJ repetido segue valendo para quem tenta reusar um CNPJ ainda gravado.

## Seletor de dono e sino (CRM-VIDEO5, 09/12/2026)

- `GET /api/users?eligibleOwner=true`: usuários ATIVOS com perfil comercial: perfil `executivo-comercial` ou `gestor-comercial`, ou `role = org_admin` COM perfil comercial (CRM-VIDEO5b: os dois acima ou `diretor-comercial`; administrador sem perfil comercial fica fora e diretor sem `org_admin` também), projeção mínima. A regra do seletor vive em `opportunities/perfis-que-atribuem.ts` (`perfilComercialPodeSerDono`, constantes `PERFIS_COMERCIAIS_*`); a de QUEM USA a fila "Sem dono" é outra, `perfilComercialPodeAtribuir` (usada por `OpportunitiesService.perfilPodeAtribuir`), e não mudou. É só filtro de lista: `assertOwnerAssignable` (usuário ativo da organização) segue sendo o que a API de atribuição exige. `assignable=true` não mudou (agenda, tarefas).
- `PATCH /api/notifications/read-all`: marca como lidos todos os avisos não lidos do usuário autenticado e devolve `{ marked }`. `PATCH /api/notifications/:id/read` marca um.
- `GET /api/notifications`: aviso cuja `route` aponta para `/app/opportunities/<id>` de oportunidade existente sai com o nome ATUAL no `title` (`notifications/titulo-atual.ts`, que reconhece os moldes de `tituloDoMarco` e afins). Título fora dos moldes sai como foi gravado. O banco não é reescrito.
- Aviso de aceite do cliente (`proposal_accepted`, CMPCP item 3): a `route` gravada é `/app/opportunities/<id>?ganhar=1`. A query é só um pedido para a tela abrir o diálogo de ganho; a API não ganha nada por isso, e `POST /opportunities/:id/move` segue exigindo `business.write`, valor maior que zero e data de fechamento. O aviso só vira lido quando o ganho acontece: `moveStage` marca como lidos (de todos os destinatários) os avisos `…/opportunities/<id>?ganhar=1` da oportunidade, na mesma transação; abrir o diálogo e cancelar não marca (o web não chama `PATCH /notifications/:id/read` para esse aviso). "Marcar como lido" continua valendo.


## Validações e limites acrescentados pelo piloto de auditoria (15/12/2026)
- `POST /proposals`: `currency` precisa ser código ISO 4217 (400 caso contrário).
- `POST`/`PATCH /opportunities`: `probability` inteira de 0 a 100; `name` até 500 caracteres; `nextAction` até 2000; `risks` até 100 itens de 1000.
- `POST /companies/cnpj-analysis`: 20 chamadas por minuto por IP (mesmo teto de `/cnpj-enrichment/lookup`).
- `GET /companies/:id/intelligence/runs/:runId`: 404 se a execução não for da empresa do caminho.
- `PUT /external/presales/v1/demands/:ref/proposals/:version/document`: sem `X-Pair-Key` válido o corpo não é lido (401/403 antes do parse).

- `GET/PATCH /api/ai/org-settings` (CRM-Q3 b): além de `aiEnabled` e `monthlyBudgetUsd`, trazem `autoAnalysisPerUserDaily` (0 a 1000; 0 desliga a análise automática de empresa por IA) e `autoAnalysisPerUserDailyDefault` (20). O `PATCH` é só do Administrador e a mudança é auditada.
- `monthlyBudgetBrl` (no mesmo `org-settings`): limite opcional em reais; `null` retira.
- `GET /api/ai/cost-notice/:acao` (autenticada): `{disponivel, mensagem, maximoUsd, maximoBrl}`. Ações: `ficha`, `explicacao`, `teste-ia`, `cnpj-imagem`, `gravacao`, `documento`, `agente:<chave>`; outra responde 404. Não gasta IA.

## Par CMCRM ↔ CMPEX (17/12/2026, branch `cmpex-f7`)

- **`/api/external/cmpex/v1`** (máquina, `X-Pair-Key` com o lado `cmpex`; `X-Crm-Organization-Id` quando mais de uma organização liga o par): `GET pair/verify`, `GET outbox?after&limit`, `GET opportunities/{id}`, `PUT opportunities/{id}/projects/{desdobramento}`, `POST addendum-events`. Corpo de erro `{error, message, details?}`. Outro caminho: 404 com chave válida, 401 sem. Mais de 20 falhas de autenticação por origem em 5 minutos: 429.
- **`/api/integrations/cmpex/outbox`** (administrador da organização): `GET` lista o que não foi entregue, sem o conteúdo; `POST :id/resume` retoma um evento rejeitado ou pausado (auditado).
- **`PUT /api/integrations/catalog/cmpex`**: configura o par. `eventsUrl` é o endereço do CMPEX: https, nome completo, sem caminho (a entrega vai a `{eventsUrl}/api/external/cmcrm/v1/eventos`); a chave de saída não é campo, vem da licença (`pair_key_cmpex`); `wonRequiresAcceptedProposal` só liga com o par do PreSales ativo (400 caso contrário).
- **`moveStage`** responde 400 ao ganho sem proposta aceita quando a organização ligou essa opção.
- Contrato completo: `docs/tecnico/cmpex/CMCRM.v2.md`.

## Regras de automação: teste com um registro

`POST /api/automation-rules/simulate` (JWT + Administrador da Organização; só leitura, na transação da própria organização). Corpo: `entityType`, `triggerType`, `entityId` (UUID) e `condition` (opcional). Resposta: `{ passou, condicao }`, em que `condicao` repete a árvore enviada com `passou` em cada nó, `valor` (o que o registro tem) nas cláusulas e `filhos` nos grupos. Registro inexistente ou de outra organização: 404. Não enfileira nem executa. Criar, editar e testar recusam com 400 condição com grupo sem lista, campo vazio ou operador desconhecido.

Os campos nativos que a condição enxerga têm uma fonte só: `AUTOMATION_NATIVE_FIELDS` (`automation-snapshot.ts`). `stage_id` e `status` da oportunidade só entram nos gatilhos `mudanca_etapa` e `chegar_data`. As datas `expected_close_date`, `next_action_date` e `deadline` entram no retrato como `AAAA-MM-DD`.

**Gatilho `chegar_data`.** `triggerField` é uma dessas datas (só oportunidade) ou `custom:<id>` de um campo de data do mesmo tipo de registro; `triggerDays` é um inteiro de -3650 a 3650 (negativo = antes, 0 = no dia). Vence no dia `data + triggerDays`, no fuso da organização. Uma execução por regra, registro, campo e valor da data. Nada vence antes do dia em que a regra foi ligada pela última vez (criar, religar ou trocar data ou prazo renova essa marca). Arquivado ou excluído não entra; ganho e perdido entram, salvo condição sobre a situação. Em `simulate`, envie `triggerField` e `triggerDays`; `entityId` passa a ser opcional e a resposta traz `pegariaHoje`.

### Datas que andam

Operadores de condição para campo de data, calculados no disparo no dia de `organizations.timezone`: `next_days` (de hoje até hoje+N), `older_than_days` (antes de hoje−N), `today`, `this_week` (segunda a domingo) e `this_month`. `next_days` e `older_than_days` levam `value` inteiro de 0 a 3650; os outros não levam valor. Data vazia não passa. A data fixa (`eq`, `gt`, `lt` etc.) continua valendo.

### Dado do registro na tarefa

`title` e `description` de `criar_tarefa` aceitam peças gravadas como `\uE000<nome>\uE001`. Lista fechada por entidade: oportunidade `empresa`, `negocio`, `valor`, `vertical`, `responsavel`; empresa e pessoa `empresa`, `responsavel`; lead `responsavel`. Peça fora da lista ou marcador solto: 400. A troca acontece no worker, ao criar a tarefa, numa passada só, e apenas com o que o responsável pela tarefa pode ler; sem acesso, sai "não disponível". Campo vazio vira "sem valor", "sem vertical" etc. O texto fica gravado na tarefa: não muda se o registro mudar, e quem vê a tarefa vê o texto. `simulate` aceita `taskTitle` e `taskDescription` e devolve `tarefa: { titulo, descricao, responsavel }`. Contrato em `packages/db/src/automation-task.ts`.

## Rotas de 24/12/2026 (funcional-2412)

- `POST /ai/autonomy/internal/ping`: só o worker (segredo do canal); 204, sem efeito.
- `GET /auth/cmiam/contingency/grants`: só o administrador; diz se a contingência está aberta e quais liberações aguardam o segundo administrador. Não devolve código.
- `GET /integrations` e as leituras de calendário passam a trazer `appConfigured`.

## Acréscimos de 24/12/2026 (crm-completo-2412)

- `GET /api/approvals/pending-count` → `{ count }`: pendentes que o usuário enxerga, pelo mesmo recorte de `GET /api/approvals`. Só exige sessão.
- `GET /api/platform-operations/status` traz `heartbeat_failures` e `heartbeat_failing_since`.
- `POST /api/platform-operations/force-heartbeat` sem rede responde `ok: false` com a mensagem, em vez de erro 500.

## Ações sem volta, pedidos de titular e envios ao CMPEX (24/12/2026)

| Rota | O que faz |
| --- | --- |
| `GET /privacy/confirmacao` | Como confirmar a identidade nesta sessão: `senha` ou CMIaM recente (10 min). |
| `GET /privacy/retention-policies/:dataType/preview?dias=` | Quantos registros um prazo ainda não salvo apagaria e a data de corte. Só administrador. |
| `GET /audit-log?autor=pessoas\|sistema` | Filtra por quem fez; a resposta traz `names` (nome de cada identificador citado na página). |
| `GET /privacy/export` | Situação da última exportação (não devolve o arquivo). Só administrador. |
| `POST /privacy/export` | Pede a exportação; 409 se já há uma em preparo. O worker gera o arquivo. |
| `POST /privacy/export/:id/cancel` | Cancela a que está em preparo. |
| `GET /privacy/export/:id/file` | Entrega o arquivo pronto, por 24 horas. Registra na trilha. |
| `GET /privacy/retention/preview` | Quantos registros o expurgo apagaria, por tipo. |
| `GET /privacy/data-subject-requests/:id/preview` | O que o esquecimento elimina, anonimiza e guarda. |
| `POST /privacy/data-subject-requests/:id/file` | Prepara o arquivo de acesso (HTML) ou portabilidade (JSON). |
| `POST /privacy/data-subject-requests/:id/deliver` | Registra forma e resposta da entrega e conclui o pedido. |
| `POST /privacy/data-subject-requests/:id/close` | Encerra acesso ou portabilidade preso em registro ilegível: `motivo` (`chave_perdida` ou `registro_danificado`), `senha` e, com `chave_perdida` ou se faltar versão de chave no servidor, `confirmaPerdaDaChave: true` (sem ela, 409 com `code` `CHAVE_AUSENTE`). Exige a entrega registrada do arquivo que diz o que não abriu. Devolve `ressalva`. |
| `POST /integrations/cmpex/outbox/:id/discard` | Desiste do envio, com motivo (10 a 500 letras). |
| `GET /entity-merges` | Mesclagens recentes. |

Expurgo, esquecimento e `POST /privacy/anonymize` recebem `senha` no corpo (conta local) e recusam com 403 e `code` `REAUTH_REQUIRED`, `WRONG_PASSWORD` ou `IDENTITY_UNCONFIRMED`. Sessão de contingência é recusada.

## Campos acrescentados em 25/12/2026

| Rota | Campo | O que diz |
|---|---|---|
| `GET /api/approvals`, `GET /api/approvals/:id` | `viewerIsRequester` | Quem vê fez o pedido e a organização não libera decidir o próprio. Mesma função que responde 409 em `PATCH .../items/:itemId`. |
| `GET /api/approvals/pending-count` | — | Não conta o pedido da própria pessoa. |
| `GET /api/today/overview` | `pending.approvals[].aguardandoDe` | Preenchido no pedido próprio: com quem está. |
| `GET /api/today/overview` | `focus.opportunities[].hasNextAction` | Há próxima ação registrada. |
| Demandas da oportunidade (CMPCP) | `cancelamentos[].viewerCanDecide` | Líder nomeado ou administrador; o próprio solicitante só quando não há outra pessoa habilitada. `approverIsRequester` e `selfDecided` marcam esse caso. |
| `GET /api/auth/cmiam/contingency/grants` | `pending[].viewerCanApprove` | `false` para quem pediu e para o alvo. |

No web, toda frase de erro de chamada sai de `apps/web/src/api/mensagem-de-erro.ts`, e resposta 200 sem corpo vira `null`.

## Pedido de titular: responsável (25/12/2026)

`POST /privacy/data-subject-requests` aceita `responsibleUserId` (opcional). `POST /privacy/data-subject-requests/:id/responsible` troca o responsável de um pedido pendente. Só administrador; o responsável precisa ser usuário ativo da mesma organização. A troca vai à trilha (`privacy.request_assigned`). Colunas: migrações 0182 (cria) e 0183 (valida).

## Campos novos (25/12/2026)

- `GET /analytics/pipeline-overview` (visão do funil): `funnelPipelineName` traz o nome do funil do gráfico quando há mais de um; senão é `null`.
- `GET /ai-analysis/suggestions`: `good` diz se a variação é boa; `changePct` é `null` quando o mês anterior é zero.

## Inteligência da conta: alcance (25/12/2026)

- `GET /companies/:id/intelligence`: `facts` sai recortado pelo alcance de oportunidades e tarefas de quem pede.
- Quem não enxerga todas as oportunidades não excluídas da conta recebe `generated: null`, `run: null`, `facts.watermarkAt: null` e `aiUnavailableReason`.
- Para essa pessoa, `POST .../intelligence/generate`, `POST .../intelligence/ask`, `GET .../intelligence/runs/:runId` e `POST /ai-agents/inteligencia-conta/run` (alvo empresa) respondem 403.
- `GET /ai-runs` e `GET /ai-runs/:id` devolvem essas execuções sem entrada, saída, evidência e erro.
- `GET /companies`: `sowPercent`, `purchasingPowerLevel` e demais campos da análise vêm nulos (e não entram nos filtros).
- O recorte de tarefas está em `modules/permissions/task-scope.ts`, cópia do de `TasksService`, com teste de paridade.
- `facts.benchmark` e `adoptedByAccounts`: para quem tem recorte, as contas comparadas são as que a pessoa lê (`resolveCompanyReadCondition`) e cujas oportunidades vê por inteiro (`resolveWholeAccountCondition`); o mesmo conjunto no numerador e no divisor. Menos de 3: `metrics: []`. `purchased`/`offered` da conta aberta continuam limitados às oportunidades visíveis.
- `facts.digest` e `meetings90d`: conversas, reuniões e documentos usam a regra de linhas do módulo dono (`communication-scope.ts`, `meeting-scope.ts`, `document-scope.ts`), a mesma das listas de cada módulo.
- Nome de pessoa nas novidades e no risco `decisor_hostil_sem_plano` segue `resolveOwnerRowCondition(..., "people")`, como em `GET /people`; as contagens de contatos não são recortadas.

## Saída (`POST /api/auth/logout`)

Recebe o token de renovação, encerra a sessão local e responde 204 mesmo para token desconhecido. Se a sessão veio do CMIaM, encerra também as demais sessões locais do mesmo `sid` e enfileira o aviso de saída ao CMIaM, sem esperar a resposta. A tela chama antes `POST /api/auth/cmiam/logout` (token de acesso); quando ela já revogou a sessão, não há segundo aviso.

## Recorte por carteira em análises, grupos econômicos e Read.ai (25/12/2026)

Executivo Comercial e Visualizador (`row-scope.ts`); os demais perfis continuam vendo tudo.

| Rota | Para quem só vê o seu |
|---|---|
| `GET /ai-analysis/saved`, `saved/:id`, `schedules` | só o que a própria pessoa criou (`saved/:id` alheio: 404) |
| `POST /ai-analysis/saved` | só execução própria (senão 404) |
| `GET /economic-groups`, `/:id` | só grupo com empresa visível (mesmo recorte da lista de Empresas); dentro dele, só essas empresas, controladora visível e pessoas-chave visíveis |
| `PATCH /economic-groups/:id`, empresas e pessoas-chave | mesmo recorte (404). Exceção: grupo ainda sem empresa, sem responsável alheio, aceita a primeira |
| `GET /integrations/read-ai/unmatched` | lista vazia; `match` e `discard`: 404 |

`PATCH /economic-groups/:id` sem campo nenhum responde 400. Os campos do próprio grupo (resumo, riscos, notas, faturamento estimado) aparecem para quem tem empresa nele.

`POST /ai-analysis/schedules` e `toggle` com `enabled: true` aplicam a trava do pedido direto (403). A varredura (`analysis-schedule-sweep.ts`) repete a conferência na hora de rodar: desliga o agendamento (`pulado_sem_permissao`) e notifica o dono.

**Correção (25/12):** em análises salvas, agendamentos e fila do Read.ai o critério é o recorte de oportunidade (`org-wide-viewer.ts`): pré-vendas e gestor comercial também só veem o que é seu, e nada da fila. A tabela acima, com Executivo e Visualizador, vale só para grupos econômicos.

## Ações da IA recentes: recorte (25/12/2026)

`GET /ai-actions/undoable` e `POST /ai-actions/:id/undo` seguem, por tipo de registro, a regra da lista dona (tarefa, oportunidade, lead, pessoa, objeção). Tipo fora dessa lista não aparece para quem tem recorte. Entrada fora do recorte responde 404 no desfazer (403 antes disso, sem `business.write`). Quem tem recorte é o mesmo de oportunidade, e vale o perfil de HOJE. Em contato, gestor comercial e pré-vendas alcançam o que é seu, o da equipe que gerenciam e o que aprovaram, com qualquer responsável, sem que isso abra a ficha. Executivo Comercial, Visualizador, perfil próprio `own` e pessoa sem perfil só alcançam contato de que são responsáveis, tenham aprovado ou não. Contato apagado não aparece para quem tem recorte. Em objeção, ter aprovado também só conta para gestor comercial e pré-vendas, dentro do recorte de empresa. O contato criado pela IA nasce com quem aprovou como responsável (a regra de `PeopleService.create`; sem aprovação, fica sem responsável).


Grupo econômico da empresa (25/12/2026): em `POST /api/companies` e `PATCH /api/companies/:id`, quem só vê a própria carteira só põe a empresa em grupo que enxerga ou em grupo vazio sem responsável nem controladora alheios; fora disso, 400 `grupo econômico não encontrado`, igual ao grupo inexistente. Tirar do grupo segue permitido. Em `POST /api/economic-groups/from-cnpj`, se a holding já tem grupo fora dessa regra, a empresa é criada sem grupo e a resposta traz `group: null`. Se a própria holding já é empresa fora da carteira de quem cadastra (de outro responsável ou sem responsável), ela não é alterada e a resposta traz `group: null`, `holdingCompanyId: null` e `holdingAlreadyExisted: false`. O grupo vazio aparece para quem o criou (autor lido da trilha).

Duplicidade de CNPJ (25/12/2026): o aviso continua, sem dado de empresa que a pessoa não lê pela carteira. `POST /api/companies/cnpj-analysis` não a lista, não a conta e devolve `holding.existingCompanyId` nulo; se só ela tem a mesma raiz, a resposta é "Já existe empresa com esta raiz de CNPJ, fora da sua carteira; fale com o gestor." No 409 de `POST` e `PATCH /api/companies` e na linha ignorada de `POST /api/companies/import`, saem o nome e o `existingCompanyId`.

### Troca de texto do esquecimento (administrador da organização)

- `GET /privacy/erasure-jobs`: trocas que ficaram abertas por registro ilegível (`ilegiveis`), com etapa (`passo`/`total`), `feitos`/`registros`, `parado`, `trocas`, `duvidas`, `restam`, `aguardandoEntrega`, `pedidoId` e `avisos`.
- `POST /privacy/erasure-jobs/:id/close`: mesmo corpo do encerramento de acesso; só para troca parada apenas por registro ilegível. Antes de encerrar, roda a ocultação da trilha (`purgeSubjectAuditWorkflow`); se ela falhar, nada é encerrado. Devolve `ressalva`, que também vem em `GET /privacy/erasure-jobs` e em `GET /privacy/data-subject-requests`.
- As ações desta seção gravam a linha da trilha na transação do próprio ato (400, 404 e 409 não registram). `privacy.retention_run` é gravada depois de a varredura terminar.
- `POST /privacy/erasure-jobs/:id/resume`: executa a troca na própria requisição; o worker não executa trabalho. Com registro ainda ilegível, volta a `incompleto`.
- `GET /privacy/erasure-demands`: demandas não entregues que ainda guardam o nome (`demandRef`, `status`, `opportunityId`, `podeDescartar`).
- `POST /privacy/erasure-demands/:id/discard`: só para demanda que `falhou`; aplica a cópia sem o nome, marca `discarded_at` (0184) e bloqueia o reenvio (409). Vai à trilha (`privacy.erasure_demand_discarded`).

**Volume.** A troca roda sempre na requisição. Acima de `ERASURE_MAX_CITATIONS` (5.000 registros) a execução do pedido, a anonimização direta, a remoção de usuário e o R19 respondem 400 sem mudar nada. `GET .../preview` e `GET /users/:id/remove-preview` trazem a frase em `recusa` (`null` quando cabe).

**Desfazer cargo ou telefone.** 409 se o contato foi anonimizado ou se o que a ação gravou já não está como ela deixou; só sai o telefone que a ação somou. Lead anonimizado: 409.

**Prazo da demanda não entregue:** decisão pendente; define-se só em `PRAZO_MAXIMO_DEMANDA_NAO_ENTREGUE_DIAS` (`packages/db/src/erasure-demands.ts`).

## Mensagem da oportunidade (R11-07, R10)

`POST /api/opportunity-messaging/opportunities/:opportunityId/messages` recebe JSON no **corpo**: `body` (até 4000), `demandId` e `messageId` (UUID gerado pela tela). Texto na query e multipart são recusados (400). Repetir o mesmo `messageId` devolve a mensagem gravada; com texto ou demanda diferente, 409. `POST .../messages/:messageId/retry` reabre uma que falhou; `POST .../read` marca as recebidas como lidas. As rotas entre produtos estão em [04-INTEGRACOES](../04-INTEGRACOES.md).

## Carteira atual (R5-02)

Tarefas, atividades, reuniões, conversas e documentos têm a regra de autoria de cada módulo e, por cima dela, `permissions/carteira-atual.ts`: a troca de responsável registrada na trilha (empresa, oportunidade ou pessoa), posterior ao registro, tira-o de quem perdeu o vínculo (salvo quem ainda tem negócio na empresa) e o entrega ao responsável atual. Vale para executivo, visualizador e gestor (pela equipe), em lista, acesso direto, escrita, download, fila do dia e números da conta.

## Envio ao CMPCP e leitura pela carteira (30/12/2026, etapa 2C)

- `POST /presales/opportunities/:id/demands`: `documentIds` é obrigatório (`[]` = nenhum arquivo; ausente = 422). `documentHashes` leva o sha256 visto na tela para cada id marcado; diferente ou ausente = 409. Id fora do alcance de quem envia = 422.
- `POST /presales/opportunities/:id/sheet-draft`: devolve só os documentos que quem lê alcança e o bloco `comercial`. Corpo opcional `{documentIds}`: a IA lê só esses arquivos (e só as sugestões tiradas deles); ausente ou vazio, nenhuma chamada de IA. Id fora do alcance ou não enviável = 422.
- Worker: antes de entregar, cada documento declarado é reconferido (mesmo sha256, mesma oportunidade, liberado pelo antivírus); o conteúdo é conferido por hash antes do upload.
- `PATCH` ao CMPCP: repete a `margin_percent` do envelope daquela demanda. Quando o `pair/verify` anuncia `demand_clear_supported: true`, o campo apagado no CRM vai também em `opportunity_clear` (`value`, `probability`, `expected_close_date`, `risks`, `origin`); só entra o que tinha valor no envio ou depois dele, pela trilha. Sem o anúncio, nada muda.
- Análises salvas, execuções, conversas da Análise e do copiloto: filtradas na leitura por `permissions/texto-da-carteira.ts`. É busca por nome no texto: o nome, a razão social e o nome fantasia (apelido) são reconhecidos; abreviação fora desses três, num texto que também cite conta própria, não.
- `GET /documents/:id/content`: confere a carteira a cada download.

## Anexo no lead (migração 0195, 30/12/2026)

- `POST /documents?leadId=` e `GET /documents?leadId=`: exigem enxergar o lead (400 "lead inválido"); lead convertido não recebe anexo novo.
- `POST /leads/:id/convert` grava a empresa e a oportunidade nos anexos do lead; o arquivo, o veredito do antivírus e o `lead_id` ficam.
- Carteira: antes da conversão, trocar o dono do lead move o anexo junto; depois, valem os vínculos de empresa e oportunidade.
- Copiloto (worker): tarefa, reunião e conversa passam pela mesma `pelaCarteiraAtual` da API, agora em `packages/db`.

## Data da venda, cargo e sócio (30/12/2026)

- `PATCH /opportunities/:id/stage` aceita, ao ganhar, `effectiveCloseDate` (`AAAA-MM-DD`) e `justification`. `expectedCloseDate` continua sendo a previsão.
- `PATCH /opportunities/:id/sale-date` corrige a data de uma venda ganha (mesma permissão de mover etapa). Recusa data futura, data anterior à reabertura e mês anterior sem justificativa.
- A oportunidade devolve `saleClosedAt`. Metas, painel e relatórios usam `closingDates()` (`packages/db`): data efetiva do último ganho ou, sem ela, o registro. A data confirmada entra como meio-dia UTC, o mesmo dia em qualquer fuso do Brasil.
- `opportunity_win_dates` (0210) só recebe acréscimo; a trilha guarda as datas e o autor, e a justificativa fica na própria linha.
- Vínculo pessoa-empresa: `partnerQualification`, `partnerQualificationSource` e `partnerQualificationAt` (0211). `GET /stakeholders/candidates` usa o mesmo recorte de dono da confirmação.
- Sócio sem dono só passa ao responsável da conta quando foi criado pela consulta e tem um único vínculo, na nova consulta ou quando a conta ganha responsável.

## Funil por etapa, foto e aniversário (30/12/2026)

- `GET /record-photos/:tipo/:id?tamanho=thumb|full` (`tipo`: `person`, `company`, `economic-group`): JPEG, ou 204 sem foto; `Cache-Control: private, no-store`. O acesso é o do cadastro. `POST` grava e `DELETE` remove; `POST /record-photos/check` só confere o arquivo. Aceita JPEG, PNG e WebP até 10 MB; arquivo recusado mantém a foto anterior.
- `POST`/`PATCH /people`: `birth` (`{day, month, year?}`), `birthdayReminder`, `socialLinks` (até 8 URLs). LinkedIn é só um link: não há integração.
- `GET /people/birthday-reminders`: aniversários dos próximos 7 dias das pessoas sob responsabilidade de quem chama.
- O funil do Meu Dia e o de `pipelineManagement` contam por etapa (`stageId`), separados por moeda.

## Envio ao CMPCP sem repetição (lote L5, migração 0186, 30/12/2026)

- `POST /presales/opportunities/:id/demands` exige também `clientRequestId` (UUID gerado ao abrir a prévia) e `baseSequence` (o `ultimaSequencia` devolvido pelo `sheet-draft`; 0 = nenhuma). Sem eles, 400.
- Mesma chave do mesmo autor, ou outra chave com o mesmo conteúdo e prévia anterior ao envio: devolve a demanda existente (e dispara a entrega se ela ficou `pendente`). Mesma chave com outro conteúdo, ou outro envio depois da prévia: 409. A criação trava a linha da oportunidade.
- `POST /presales/demands/:id/retry` exige `{"confirmed": true}` (400 sem). Demanda de outro `pair_id`: 409.
- Documento só é enviável com `status = processado` e `scan_verdict = clean`.
- Worker, antes do `POST` e de cada upload: impressão SHA-256 da chave do par igual à confirmada (`delivery_key_fingerprint`), mesmo checksum, mesma oportunidade, não arquivado, `processado` e `clean`. O antivírus não reescaneia: lê o veredito gravado naquele instante. Demanda anterior à 0186 não tem impressão e não é barrada por ela.
- Rodar a chave do par barra o que ainda não saiu: o reenvio confirmado grava a impressão nova.
- Testes com CMPCP substituto: `envio-confirmacao-l5.spec.ts`. A prova com o par real é outro contrato.



## Radar (Administrador)

| Rota | Faz |
|---|---|
| `GET /radar/profile` | perfil, `portais` (nome, atribuição, `ligado`, `dadosDe`, `ultimaLeitura`, `erro`, `aviso`), `dadosDe`, buscas com erro e próxima tentativa, editais pendentes e dúvidas |
| `POST /radar/profile` | salva o perfil (`ufs`, `modalities`, `terms`, `exclude`, `minHours`, `automatic`, `ownerId`, `enabled`, `revision`, `fontes` opcional: `pe`, `pb`, `rs`, `ba`, `rj`, `es`, com o estado em `ufs`) |
| `GET /radar/certames/:id/origens` | Administrador: `certameId`, `origens` (`fonte`, `nome`, `referencia`, `dadosDe`, `atribuicao`, `licenca`, `link`), `itens` (`fonte`, `lista`, `aviso`), `edital` (`fonte`, `arquivos`, `aviso`) |
| `POST /radar/profile/preview` | calibra o perfil sobre o que já foi coletado, sem criar nada |

## Desempenho de tarefas (L12, 30/12/2026)

- `GET /tasks/metrics/performance?from=&to=&assigneeUserId=`: datas `AAAA-MM-DD` no fuso da organização, padrão 90 dias, máximo dois anos. Mesmo recorte de `GET /tasks`. Devolve `atraso` (`base`, `noPrazo`, `comAtraso`, `emAtraso`, `percentual`), `resposta` (`respondidas`, `pendentes`, `medianaMinutosUteis`), `porResponsavel` e `detalhes` (até 500). `percentual` e mediana são nulos sem base.
- Base de atraso: tarefas não canceladas nem arquivadas, com prazo no período e já vencido. Base de resposta: ligadas a empresa, oportunidade ou pessoa e atribuídas no período.
- `POST /tasks/:id/client-response` `{respondedAt?}`: grava `tasks.first_response_at` (coluna da 0189; a trilha registra o autor). Vale a primeira. 400 sem cliente, sem atribuição registrada, no futuro ou antes da atribuição; 404 fora da carteira.

## Licitações (L9)

Caixa de fornecedores: `POST /supplier-events/inbound/:org` (sem sessão; assinatura HMAC-SHA256 do conector em `x-cm-signature` sobre `org.carimbo.corpo`, carimbo em `x-cm-timestamp`, janela de 5 min; corpo até 3 MiB; ver `caixa-de-fornecedores.md`), `GET|POST /supplier-events/inbox` e `POST /supplier-events/inbox/key` (administrador), `GET /supplier-events`, `POST /supplier-events/:id/{decision,assign}`. O detalhe da licitação traz `previsao` e `fuso`. `GET /supplier-events` traz `body`; a assinatura do conector aceita `body` (texto); `decision` aceita `opportunityId` (oportunidade aberta da carteira de quem decide, só para evento sem lead nem oportunidade) e devolve `taskId`.

`GET /licitacoes?group=decidir|lead|radar|arquivo|mudancas|todas&q=&page=`, `GET /licitacoes/:id`, `GET /licitacoes/pares`; `POST /licitacoes/:id/{decisao,ciencia,data,separar,pdf}`, `POST /licitacoes/pares/:id/{decisao,desfazer}`, `POST /licitacoes/vincular`; `GET /leads/:id/licitacao`, `POST /leads/:id/vincular-oportunidade`. `POST /leads` aceita `bid` e `distinctFrom`; a conversão aceita `lots`. Recusas 409 usam códigos `BID_*`, com `candidates` quando há lead parecido ou igual. O recorte é o da carteira de quem pede; fora dela, 404.
`GET /leads/:id` traz `licitacao` com os mesmos campos de `GET /radar/certames/:id/origens`, ou `null` quando o lead não é de licitação. Segue o recorte de visibilidade do lead.
## Aviso de esquecimento entre as pontas (R10 §13, migração 0290)

- `POST /api/external/presales/v1/erasures` (chave do par): `schema_version` 1, `user_id` (identificador, sem nome nem e-mail) e `erased_at`. 201 com recibo; 400 sem `Idempotency-Key`; 422 em qualquer outro formato.
- `GET /api/privacy/pair-erasures` (administrador): `requests` (vindos do CMPCP, com `messageCount` e `opportunities`) e `undelivered` (avisos daqui sem recibo, com o motivo).
- `POST /api/privacy/pair-erasures/:id/decision` (administrador): `decision` = `swap_name`, `swap_name_remove_text` ou `keep` (exige `reason`). Uma vez só; a segunda é 409.
- Depois da decisão, a repetição de uma mensagem tratada compara só o id do autor e não restaura nome nem texto.

## P0F

`GET /leads/:id/licitacao` traz `bid.repetida`. Fontes de `GET /licitacoes` trazem `atribuicao` e `licenca`. Propostas trazem `netTotalValue`, `cbsValue`, `ibsValue`. `POST /leads/:id/vincular-oportunidade` repetido na mesma oportunidade responde o vínculo já feito.

## Relato de problema: limites (LOTE11, 31/12/2026)

`POST /report-problem` recusa com 400, antes de enviar ao CMSaaS: descrição acima de 5.000 caracteres, contexto acima de 10.000, endereço acima de 2.000 e anexo acima de 8 MB. URLs saem sem `?` e `#`; o anexo segue como está.

## Com bloqueio de licença em vigor

`PUT /platform-operations/credential` é a única gravação de administrador que passa em `read_only` e `full_lockout` (além do envio do sinal de vida). Corpo `{ apiKey }`; campo a mais dá 400. Sem login, 401; sem ser administrador, 403. Não altera o bloqueio. A trilha grava `platform.credential.updated` com `bloqueioEmVigor`.

## Assinaturas do CMSaaS (LOTE15)

CMSaaS mínimo: `e88b5b21`. Envelopes Ed25519 sobre o JSON canônico profundo; `kid` só quando o `..._signing_kid` vem.

| Campo | Envelope |
|---|---|
| `commands_signature_v3` | `type: cmsaas.commands`, `installation_id`, `issued_at`, `commands`, `latest_release` |
| `messages_signature_v2` | `type: cmsaas.messages`, `installation_id`, `issued_at`, `messages` |
| `release_notes_signature` | `type: cmsaas.release_notes`, `release_id`, `version`, `release_notes_md` |

`installation_id` e `issued_at` são os da `license` da mesma resposta. `GET /platform-operations/status` traz `cmsaas_unsigned: [{ item: comandos|mensagens|notas, reason: ausente|invalida }]`; lista vazia quando nada faltou. A marca some quando o item volta assinado.

## Estado da licença (LOTE14)

`GET /platform-operations/status`: `block_mode` é o bloqueio **em vigor**; `block_pending_confirmation` traz o modo herdado que espera o CMSaaS confirmar (sem efeito até lá). O `link` de proposta e de projeto vindos do CMPCP nunca é de rede interna (vem trocado pelo endereço público do par, ou nulo).

## Fila de envio ao CMPCP (LOTE18, 01/01/2027)

- `GET /presales/envios` (Administrador): o que ainda não chegou, com o que é, oportunidade, desde quando, motivo e próxima tentativa.
- `GET /presales/envios/falhas` (Administrador): `[{ oQue, desde }]` das rotinas de envio que estão falhando na própria organização; lista vazia quando tudo funciona.
- `POST /presales/envios/:id/retry` (permissão de escrita e visibilidade da oportunidade; sem demanda, só Administrador): envia de novo o mesmo item. Fora da fila: 404. Atrás de um envio parado da mesma demanda: 409.
- As demandas de `GET /presales/opportunities/:id/demands` trazem `envios` e `cancelamentoNaFila`.
- Removidas: `/presales/demands/:id/updates/retry` e `/presales/cancellations/:id/retry`.

## Criação sem repetir (LOTE24)

`POST` de usuário autenticado aceita `Idempotency-Key: <uuid>`. Mesma pessoa, chave, rota e corpo: um registro só, e o segundo pedido recebe a resposta do primeiro (se ele ainda roda, espera até 10 s; depois, 409). Chave malfeita: 400. Pedido que falha **sem gravar** libera a chave. Processo que morre sem gravar perde o pedido depois de 30 s sem sinal. Depois de gravar, a repetição recebe `201` com o `id` criado (ou 409 "confira a lista", se não der para saber qual). As portas de máquina seguem com o controle próprio.

## CBS e IBS na proposta recebida (LOTE24)

`POST external/presales/v1/demands/{ref}/proposals` aceita `ibs_cbs` na raiz e em `items[]`: `marca` (`informativo` ou `soma ao preco`), `cbs` e `ibs` obrigatórios dentro do objeto, `ibs_uf` e `ibs_mun` opcionais. Reentrega da mesma versão completa o que faltava; valor diferente segue a regra da versão (substitui antes do envio ao cliente, 409 depois). Reentrega sem o campo não apaga, salvo quando o conteúdo da versão é substituído. Leitura: `ibsCbs` na proposta e no item.

## Divergência de CBS/IBS (LOTE25)

A proposta recebida com soma das linhas diferente do total, `ibs_uf + ibs_mun` diferente de `ibs` ou `taxes.cbs`/`taxes.ibs` diferente de `ibs_cbs` é aceita e gravada como veio. `GET today/overview` lista em `pending.cmpcpDivergences` (`id`, `opportunityId`, `opportunityName`, `version`, `text`), só da versão vigente e do que o leitor pode ver. Desde o LOTE27 o filtro é feito no banco e não há corte de quantidade.

`PATCH /opportunities/:id` só enfileira a atualização ao CMPCP quando algum campo gravado muda (LOTE27); repetir o mesmo conteúdo não envia.
