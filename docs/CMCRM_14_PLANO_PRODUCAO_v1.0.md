# CMCRM — Doc 14: Plano de Produção v1.0

**Status**: aprovado pelo dono do produto em 12/08/2026
**Origem**: conversa de levantamento (16 itens + 2 auditorias independentes)
**Painel de acompanhamento**: ver §7
**Regra de ouro**: nenhuma fase fecha sem prova real. Nada de mock, nada de "deve
funcionar". Se não foi provado, o relatório de fechamento diz que não foi provado.

---

## §1 — Visão e princípios

### 1.1 O que este plano é
O CMCRM tem muita funcionalidade construída e **não está pronto para produção**. Duas
auditorias independentes (Administração e runtime de IA) confirmaram lacunas
estruturais — não de acabamento, mas de ausência: não é possível desativar um usuário,
não existe uma linha de código de LGPD/retenção, e o painel de orçamento de IA reporta
menos do que a fatura real.

Este documento sequencia a correção em **7 fases**, cada uma executada em **uma conversa
nova**. O §6 traz o prompt de abertura de cada fase.

### 1.2 Princípios inegociáveis
1. **Bloqueadores de produção primeiro.** Conformidade e governança antes de recurso novo.
2. **Bug corrigido na fase que toca a área.** Não há fase de "limpeza" — quem constrói
   sobre uma base quebrada, conserta primeiro.
3. **IA sugere, usuário confirma.** Nenhuma ação da IA executa sozinha sem confirmação
   explícita, exceto onde o admin configurar autonomia maior.
4. **Determinístico antes de LLM.** O que dá para calcular no banco, calcula-se no banco.
   LLM só onde há raciocínio real. Isso vale dinheiro e confiabilidade.
5. **Honestidade sobre dado ausente.** Card sem dado suficiente diz isso. Nunca inventa.
6. **Proveniência sempre.** Todo dado enriquecido ou gerado por IA mostra origem e data.
7. **Nenhuma pendência atravessa fase em silêncio.** Toda fase termina verificando se a
   fase seguinte continua coerente com o que foi entregue — e corrigindo o plano dela
   quando não continua. O ritual está no §6.2, passo 6.

### 1.3 Ambiente
- Host: `cmcrm-dev-01` (192.168.3.197), usuário `sakae`, chave `openai_ops_ed25519`
- Repo: `~/projects/cmcrm` — subprojeto ativo `production/`
- Branch base: `master` (HEAD na abertura: `b3c6f8a`)
- Design system: antes da promoção (workspace glob, **nunca copiar**)
- Stack: NestJS/Fastify + React/Vite + PostgreSQL (RLS) + Temporal + Keycloak + Kysely

---

### 1.4 Ordem obrigatória da publicação: CMSaaS antes do CMCRM (01/01/2027)

Desde o commit `00086425`, o CMCRM exige o **CMSaaS `e88b5b21` ou posterior**. A ordem não se inverte:

1. Publicar o CMSaaS `e88b5b21` ou posterior no ambiente.
2. Conferir que a versão dele está no ar (label `org.opencontainers.image.revision` do contêiner).
3. Só então publicar o CMCRM.
4. No CMCRM, **Subscrição e Licença > Enviar sinal de vida agora**: "Licença verificada", resultado "Sucesso" e nenhum aviso de assinatura ausente.

Com o CMSaaS anterior, o sinal de vida e a licença seguem, mas não entram comandos remotos, o aviso de versão nova, as notas da versão, o texto das mensagens nem o faturamento de IA. Comando e mensagem recusados **não são reenviados** pelo CMSaaS: têm de ser pedidos de novo.

---

## §2 — As 7 fases

### Fase 1 — Conformidade, governança e ciclo de vida
**Por que primeiro**: são os três bloqueadores absolutos de produção. Nenhum cliente
sério assina um CRM em que não se desliga um funcionário e que não tem política de dados.

**Escopo**
1. **Ciclo de vida de usuário**: desativar, reativar e remover usuário.
   Hoje `users.status` só aceita `ativo`/`convite-pendente` (migration 0003:151) e o
   controller só tem GET / `PATCH me` / `POST invite` / `PATCH :id/assignment`.
   Inclui: revogação de sessão no Keycloak, reatribuição de carteira do usuário
   desativado, e bloqueio de login.
2. **Perfis de permissão editáveis**. Hoje são 4 perfis fixos (migration 0003:51-101),
   tabela **sem `organization_id` e sem RLS**, e a autorização real está hardcoded por
   slug em `business-write.guard.ts:59`, `ai-governance.guard.ts:59`,
   `sales-target-write.guard.ts:51`, `approvals/approval-decider.guard.ts:53-54`.
   Entregar: perfis por organização, permissões como **dados** (não texto descritivo),
   guards lendo do banco, CRUD na Administração.
3. **Equipes**: renomear, trocar gestor, desativar, excluir (hoje só criam).
4. **LGPD e retenção** — hoje **zero linhas** no repositório inteiro:
   política de retenção configurável por tipo de dado, expurgo agendado,
   anonimização de contato, atendimento a direito ao esquecimento, retenção de
   `audit_log` (hoje cresce indefinidamente).
5. **Exportação de dados** do tenant (não existe nenhuma; só há import de CSV).

**Critério de aceite**
- Usuário desativado não consegue autenticar e some das listas de atribuição — provado e2e.
- Um 5º perfil é criado pela UI, restringe um módulo de verdade, e o guard respeita —
  provado e2e com dois usuários de perfis diferentes.
- Expurgo roda e apaga dado real de teste; audit_log registra a operação.
- Export gera arquivo íntegro e reimportável.
- Suite completa verde + revisão de segurança sem Alto/Crítico aberto.

**Riscos**
- Mexer em guards de autorização é a mudança mais perigosa do plano inteiro. Exige teste
  com múltiplos perfis e revisão de segurança dedicada.
- Migração dos 4 perfis existentes para o modelo novo sem quebrar organizações atuais.

---

### Fase 2 — Runtime de IA: custo, confiabilidade e modelo por tarefa
**Por que agora**: o sistema está gastando dinheiro que não contabiliza, e todas as fases
seguintes constroem em cima do runtime de IA. Consertar depois significa refazer.

**Escopo — correções (todas verificadas na auditoria)**
1. **Retry com backoff** no caminho de IA. Hoje um 429 aborta a execução
   (`agent-runtime.ts:1226-1239`), a activity grava `falha` **sem lançar exceção**
   (`activities.ts:1084-1087`) e o retry do Temporal (`workflows.ts:318-321`) nunca
   dispara — os tokens já pagos são perdidos. Tratar `Retry-After` (o adapter Microsoft
   já faz isso; a IA não).
2. **Cache de prompt**. Hoje zero (`grep cache_control` = 0). Guardrail + system prompt
   + todos os schemas de tools são reenviados em cada um dos até 5 passos.
   ⚠ Verificar o mínimo cacheável do modelo escolhido antes de prometer economia
   (varia por modelo; em alguns é 4096 tokens, e prefixo menor não cacheia).
3. **Janela de contexto do copiloto**. Hoje `copilot.service.ts:144-151` carrega a
   conversa inteira, sem limite — custo cresce quadraticamente.
4. **Contabilizar TODO custo de IA**: briefing de reunião descarta `usage`
   (`activities.ts:661-662`), transcrição descarta `costUsd`, OCR de CNPJ não mede nada.
   Nenhum checa `ai_enabled` nem orçamento. **O painel de orçamento mente hoje.**
5. **`autonomy_level` passa a ter efeito real.** Hoje é configurável na UI e
   `grep autonomy` em `infra/temporal/` retorna **zero**.
6. **`dry_run` para de gastar dinheiro real** (`activities.ts:1065`).
7. **Execução truncada deixa de contar como sucesso** (`agent-runtime.ts:1408-1417`).
   Revisar `MAX_STEPS = 5`.
8. **Tool calls em paralelo** (`agent-runtime.ts:1264-1396` roda em série).
9. **Structured output com `strict: true`** nos agentes; falha de parse deixa de ser
   engolida (`:1266-1271`) e vira erro visível no trace.
10. **Tools analíticas param de fazer full table scan** (`query_seller_activity`,
    `query_win_rate_series`, `query_lead_origin_performance`) — filtro no SQL, não em JS.
11. **Disparo automático do `comunicacao` respeita o toggle** (`ai-agent-trigger.ts:58-94`
    hoje bypassa `ai-agents.service.ts:238`).
12. **Catálogos duplicados sincronizados** — `list_opportunity_activities` é anunciada
    pela API e exibida na UI, e não existe no runtime.
13. **OCR de CNPJ movido para Activity do Temporal** (hoje roda dentro do request HTTP,
    contrariando a regra do próprio repo, bloqueando por até 30s).

**Escopo — modelo por tarefa**
Hoje TODA tarefa usa o mesmo modelo barato, um por provedor
(`agent-runtime.ts:41-45`), sem distinção entre extrair um CNPJ e analisar uma conta.
Entregar: **seleção de modelo por tipo de tarefa**, configurável, com fallback entre
provedores (hoje inexistente).

Eixo de decisão (validar preço/disponibilidade na implementação — muda rápido):
| Tipo de tarefa | Perfil | Exemplos no CMCRM |
|---|---|---|
| Extração/classificação estruturada | modelo rápido e barato | OCR de CNPJ, extração de assinatura, qualificação inicial de lead |
| Redação assistida | intermediário | rascunho de e-mail, resumo de reunião, digest |
| Raciocínio e análise | modelo forte | inteligência de conta, análise de IA, previsão, copiloto multi-turno |
| Embeddings / transcrição | especializado | RAG de documentos, gravação de reunião |

⚠ **Consultar as referências de API (`claude-api`, `openai-api`, `gemini-api`) na hora
de implementar — nunca decidir de memória.** Registrar a tabela de preços real no código,
com data de verificação (a atual nunca foi conferida contra fatura, por admissão própria
em `agent-runtime.ts:33-40`).

**Escopo — adapters não provados**
Anthropic e Gemini **nunca foram executados de verdade** (comentários `:566-575`,
`:640-646`). O Gemini tem colisão provável de `tool_call_id` entre passos
(`:711` vs `:652-655`). Provar com credencial real ou marcar como não suportado.

**O que a Fase 1 mudou e esta fase precisa considerar** (ajuste do passo 6 do §6.2, 12/08)
- `ai_runs` passou a ter **política de retenção configurável por organização**
  (`data_retention_policies`, migration 0038). Nasce **desligada**, então nada é apagado hoje —
  mas o acumulado mensal de custo (item 4) não pode ser calculado assumindo que `ai_runs` é
  histórico eterno: se o admin ligar a retenção, as execuções antigas somem de verdade. Ou o
  acumulado passa a ser materializado em outro lugar, ou a UI diz honestamente que o histórico
  é limitado pela retenção. Vale também para o card de billing da Fase 3.
- `ai.governance` deixou de ser "quem é gestor-comercial" e virou uma **capacidade editável por
  perfil**. O `AiGovernanceGuard` continua protegendo os mesmos endpoints (agentes, autonomia,
  memória, trace/custo), com o mesmo resultado para os perfis existentes; a diferença é que a
  organização agora pode conceder ou tirar essa capacidade de qualquer perfil. Nada a mudar na
  Fase 2 por causa disso — só não presumir que "gestor" é sinônimo de "governa a IA".

**Critério de aceite**
- 429 simulado: execução se recupera, não perde tokens, e o trace mostra o retry.
- Cache de prompt medido: `cache_read` > 0 em execução repetida (ou justificativa
  documentada de por que o prefixo não atinge o mínimo do modelo).
- Custo de briefing, transcrição e OCR aparece em `ai_runs` e no acumulado mensal.
- Mudar `autonomy_level` na UI muda o comportamento do agente — provado e2e.
- `dry_run` executa sem custo — provado com o acumulado antes/depois.
- Adapter de cada provedor suportado provado com credencial real, ou marcado
  explicitamente como não suportado na UI.

---

### Fase 3 — Administração completa e catálogo de integrações
**Escopo**
1. **Credenciais de IA** (item 1): uma por provider (OpenAI/Anthropic/Gemini), lista
   sempre mostrando os 3; chave write-only (nunca volta ao front); "Testar conexão"
   real; restrito a admin da org; toda operação em `audit_log`.
   **Card de billing** com faturado-plataforma (CMSaaS `cycle_billed_cost_usd`) e
   estimado-chave-própria (`ai_runs.cost_usd`) lado a lado, total e barra de orçamento.
   → depende da Fase 2 (custo contabilizado corretamente).
2. **Integrações com abas** (item 2): E-mail / Calendário / Outras integrações.
   "Outras" é um **catálogo genérico extensível** (registry) — nova integração é uma
   entrada, não uma tela.
3. **Formulário de WhatsApp** (item 5) — o endpoint existe
   (`PATCH /organizations/me/whatsapp-config`), **nenhuma UI chama**, então
   `whatsappConfigured` nunca vira true pela interface e o menu "Mensagens" é
   inalcançável. Entra no catálogo. **Mais guard de rota** em `/app/messages`.
4. **Gate de Produtos e Propostas** (item 10): só aparecem com a integração PreSales
   configurada; menu + guard de rota, mesmo mecanismo do WhatsApp.
   A integração em si fica como **pendência registrada** (§4.3), não se implementa agora.
5. **Configurações que hoje só existem no código** (auditoria A3-A10):
   - SLA **por organização** (hoje env var global para toda a instalação:
     `activities.ts:37-38`, aplicada no loop de todas as orgs)
   - Horário comercial e feriados (hoje SLA conta dias corridos)
   - Alçadas de aprovação com faixas, níveis, prazo e escalonamento
     (hoje um único percentual global)
   - Limite de upload (hoje 10MB fixo em `main.ts:105`) — **confirmar 25MB com o dono**
   - Moeda, fuso e idioma (colunas existem em 0003:28-30, sem tela e sem endpoint;
     `BRL` hardcoded em 4 serviços e cravado no tipo do Meu Dia)
   - Taxonomias com CRUD: origens de lead, tipos de empresa, prioridades, status de
     proposta, **motivos de perda** (hoje texto livre agregado por string —
     `analytics.service.ts:332-335`)
   - Templates de notificação (hoje strings hardcoded em português no worker)
   - Rate limit global de API (hoje inexistente)
   - `stages.requires_next_action` / `requires_expected_close_date`: são **aplicados**
     (`opportunities.service.ts:486-488`) e **não existem nos DTOs nem no editor** —
     a tela mais madura da Administração não configura a única regra que o backend impõe
6. **Componente `FileDropzone`** no design system (item 4): drag-and-drop **e** botão,
   envio em lote, barra de progresso por arquivo, lista de enviados com metadados,
   validação de tipo/tamanho, erro e retry por arquivo, acessível por teclado.
   Aplicado nos 5 pontos: documentos, gravação de reunião, import CSV, cartão CNPJ e
   **anexo no compose de e-mail** (que hoje não existe — `EmailQueueView.tsx:117`).
   ⚠ Lote exige mudança no backend: os controllers leem um campo multipart único `'file'`.
   ⚠ Progresso real exige XHR ou stream — `fetch` simples não reporta progresso de upload.
   ⚠ `DocumentsPanel` hoje aceita **qualquer** tipo de arquivo — definir allowlist.

**O que a Fase 2 mudou e esta fase precisa considerar** (ajuste do passo 6 do §6.2, 12/08)
- **O card de billing precisa somar as execuções de SISTEMA, não só as de agente.** A Fase 2
  passou a registrar em `ai_runs` o custo de briefing de reunião, transcrição, OCR de CNPJ e
  embeddings, com `agent_key` no formato reservado `sistema:<tarefa>` (`sistema:briefing-reuniao`,
  `sistema:transcricao-reuniao`, `sistema:ocr-cnpj`, `sistema:embeddings-documento`). Um card que
  filtrar só pelos 10 agentes do catálogo volta a subestimar o gasto — que é exatamente o defeito
  que a Fase 2 corrigiu.
- **`ai_runs` ganhou colunas de proveniência de custo** (migration 0039): `provider`, `model`,
  `tokens_cached_input`, `tokens_cache_write`, `pricing_source`. Com modelo por tarefa e fallback
  entre provedores, o card deve mostrar POR ONDE o dinheiro saiu, não só quanto. `pricing_source =
  'fallback'` significa preço estimado (modelo fora do catálogo conferido) e deve aparecer como
  estimativa, nunca como valor exato.
- **`organizations.ai_current_month_usage_usd` passou de `numeric(10,2)` para `numeric(14,6)`**
  (achado real do e2e da Fase 2: uma execução custa ~US$ 0,0004 e somava 0,00 no acumulado — o
  painel reportava zero mesmo com o custo corretamente medido). A UI do card deve arredondar só
  na EXIBIÇÃO; o dado tem 6 casas.
- **"Testar conexão" é o mecanismo que fecha a pendência dos adapters não provados.** A Fase 2
  entregou Anthropic e Gemini marcados como NÃO VERIFICADOS na tela de credenciais
  (`PROVIDER_VERIFICATION`, duplicado em `apps/api/src/modules/ai-agents/provider-verification.ts`
  e `infra/temporal/src/ai/model-catalog.ts`). Ligue o resultado do teste real a esse indicador em
  vez de criar um segundo estado paralelo.
- **O fallback entre provedores já existe e espera as 3 credenciais.** `runAiAgentActivity` monta
  uma lista ordenada de credenciais disponíveis e cai para a próxima quando o provedor recusa de
  forma definitiva (401/403/404). Hoje a lista tem no máximo duas entradas (a BYO única + a chave
  de plataforma OpenAI); quando a Fase 3 entregar uma credencial por provedor (D01), basta
  popular a lista — o resto do mecanismo não muda.
- **Existe uma coluna nova sem tela: `organizations.ai_model_overrides`** (jsonb) — seleção de
  modelo por tipo de tarefa (`extracao`/`redacao`/`raciocinio`/`embeddings`/`transcricao`). A
  Administração é o lugar natural dessa tela; registrado em §4.3 enquanto não existir.
- **O limite de upload (item 5) agora também governa o OCR de CNPJ**, que passou a gravar o
  arquivo no storage do tenant antes de processar no Temporal (e apagá-lo em seguida).

**Estado em 12/08/2026 — entrega PARCIAL, fase NÃO fechada.** Itens 1 e o schema do 5 estão
entregues e provados (PR #12). Itens 2, 3, 4, 6 e a UI do 5 seguem abertos, detalhados no §4.3
item 20. Dois ajustes que quem continuar precisa saber: a faixa 1 das alçadas foi ancorada no
teto real de cada organização (10%), não nos 15% do desenho, para nenhuma passar a auto-aprovar
mais do que antes; e o SLA por organização existe como coluna mas **o worker ainda lê a env var**
(§4.3 item 22).

**Critério de aceite**
- As 3 credenciais de IA gerenciáveis, chave nunca retornando ao front, teste real
  batendo no provedor, tudo em audit_log.
- Card de billing bate com a soma de `ai_runs` do período (conferido à mão).
- WhatsApp configurável pela UI → item "Mensagens" aparece; rota bloqueada quando não.
- SLA configurado numa org não afeta outra — provado com duas organizações.
- Upload em lote de 5 arquivos com progresso individual e 1 falha isolada.

---

### Fase 4 — Dados de empresa e contato
**Escopo**
1. **Econodata corrigida e real** (item 2). A API foi **validada em 12/08** e o código
   atual está 100% quebrado — 4 erros fatais:
   | # | Código atual | Real (HTTP 200 confirmado) |
   |---|---|---|
   | 1 | header `x-api-token` | **`Authorization: Bearer`** (o atual dá 401 sempre) |
   | 2 | body `{cnpj}` | **`{"criterios":{"cnpj":"..."}}`** |
   | 3 | não envia seleção | **`"incluir":[...]`** obrigatório, senão volta vazio |
   | 4 | `body.decisores[]` | **`body.empresa.contatosAvancados.decisores.itens[]`** |
   Campos do decisor também errados: o real é `{nome, cargos[] (ARRAY), tipo,
   nivelDecisao, classificacaoMacro[], classificacaoMicro[], emails (array|null),
   urlFoto, redesSociais[], dataDado}` — `cargo`→`cargos[]`, `email`→`emails[]`, e
   **`telefone` não existe** no decisor. **Paginação obrigatória** (`total`, `temMais`).
   5 buckets validados: `cadastro`, `estrategico`, `perfilNegocio`, `contatosBasicos`,
   `contatosAvancados`. Doc: econodata-tecnologia.github.io/api-v4-docs
   ⚠ Chave `ek_live_...` está em `production/.env` e **passou pelo histórico do chat —
   ROTACIONAR antes de produção.**
   ⚠ Cada chamada consome cota real: pedir buckets sob demanda, com teto configurável.
2. **Orquestrador único de enriquecimento**: hoje BrasilAPI (`cnpj-enrichment/`) e
   Econodata (`account-intelligence/`) são módulos independentes com colunas duplicadas
   em `companies` e `leads`. Unificar com **proveniência por campo** (fonte + data +
   confiança). A Econodata devolve `origem` de cada dado (ex.: headcount "Linkedin",
   faturamento "Documentos financeiros") — usar isso.
   **Regra dura: nunca sobrescrever campo editado à mão pelo usuário.**
3. **Histórico e re-enriquecimento**: versionar cada enriquecimento, sinalizar dado
   velho, reprocessar. Disparo **manual + agendado periódico + teto de cota**
   (não automático na criação).
4. **Visualização** (item 3): hoje `selectDetail()` já devolve `cnaeCode`,
   `registrationStatus`, `companySize`, `address`, `enrichedAt` etc. no
   `GET /companies/:id` — e o `CompanyDetailDto` do front **não declara nenhum**, e o
   card "Dados da empresa" não mostra nenhum. O dado é buscado, gravado, trafegado e
   **descartado na UI**. Entregar: **card próprio** na ficha + colunas/filtros na lista.
   Situação cadastral irregular é risco comercial — destaque visual.
5. **Pessoas enriquecidas** (item 6): a aba Pessoas hoje mostra só nome + cargo,
   ignorando e-mail, telefone, departamento e influência que **já vêm da API**.
   Campos novos: data de nascimento (⚠ LGPD — entra na retenção da Fase 1) e entrada na
   empresa; LinkedIn, foto, idioma, fuso; força de relacionamento (coluna
   `relationship_strength` **existe e não é usada em lugar nenhum**), responsável,
   canal preferido, notas; assistente/gatekeeper (nome, telefone, e-mail).
6. **Postura como dimensão nova** (`stance`: sponsor/neutro/ofensor/…), mantendo
   `influence` (alta/media/baixa) e `decision_role`.
   ⚠ `decision_role` já tem o valor **"patrocinador"** (= sponsor) — renomear o rótulo
   para não colidir na tela.
   ⚠ Unificar os enums divergentes: `people` usa `alta/media/baixa`,
   `AccountIntelligencePanel` usa `alto/medio/baixo`.
7. **Aba HIERARQUIA (organograma)**: campo "reporta a" (self-FK) manual + **sugestão
   automática** por cargo/nível que o usuário confirma.
   ⚠ Guardas obrigatórias: ciclo (A→B→A) e pessoa de outra empresa/organização.
   ⚠ Raízes múltiplas e empresas com muitos contatos precisam de tratamento visual.

**Ajustes vindos da Fase 3 (passo 6 do §6.2, 12/08/2026) — a Fase 4 segue coerente, com dois
pontos que mudaram a favor dela:**
1. **A credencial Econodata por organização (D05) já tem onde morar.** A Fase 3 criou
   `integration_settings` (migration 0044) com jsonb de configuração + blob cifrado de segredos, e
   um catálogo extensível onde "nova integração é uma entrada, não uma tela". Então D05 **não
   precisa de migration nova nem de tela nova**: é uma entrada em
   `integrations/integration-catalog.ts` com `storage: "generic"` e um campo marcado
   `secret: true`. O serviço já separa segredo de configuração, cifra com a mesma chave AES-256-GCM
   e registra em `audit_log` sem o segredo.
2. **`stance` e `influence` devem virar taxonomia, não enum novo.** O escopo pede um campo novo
   (`stance`) e a unificação dos enums divergentes de influência (`people` usa `alta/media/baixa`,
   `AccountIntelligencePanel` usa `alto/medio/baixo`). A Fase 3 criou `taxonomy_terms` justamente
   para tirar esse tipo de lista do código — cravar dois `as const` novos agora seria recriar o
   problema A8 na mesma semana em que ele foi resolvido. Use um `kind` novo (`contact_stance`,
   `contact_influence`), semeado no bootstrap como os outros.
   ⚠ Note que a validação por taxonomia **ainda não está ligada** nos DTOs existentes (§4.3 item
   20a): a Fase 4 provavelmente é quem liga, ao menos para os `kind` que ela criar.
3. **A Fase 4 herda taxonomia sem CRUD — decida de propósito, não por omissão.** Ajuste acrescentado
   ao fechar a Fase 3 (12/08/2026): como a Fase 3 fechou com o item 20a em aberto, não existe tela de
   administração de `taxonomy_terms`. Se a Fase 4 criar `contact_stance`/`contact_influence` como
   taxonomia, os termos ficam **editáveis só por seed/migration** — o que é pior que o enum atual em
   um aspecto: o enum ao menos é honesto sobre ser fixo, enquanto uma tabela de taxonomia sugere ao
   administrador que ele pode editar. Duas saídas aceitáveis, e a escolha tem que estar escrita no
   fechamento da Fase 4: (a) a Fase 4 entrega o CRUD do item 20a junto — é o caminho recomendado,
   porque ela já vai mexer em DTO de pessoa e fecharia dois itens de uma vez; ou (b) semeia e declara
   explicitamente que a lista é fixa nesta fase, deixando o item 20a apontado para quem vier.

**Critério de aceite**
- Enriquecimento real de uma empresa com CNPJ verdadeiro, mostrando faturamento,
  headcount, sócios e decisores na tela, com fonte e data em cada campo.
- Campo editado à mão sobrevive a um re-enriquecimento — provado.
- Organograma monta a partir de dados reais e recusa ciclo.
- Cota respeitada: consumo visível e bloqueio ao atingir o teto.

---

### Fase 5 — Pipeline, oportunidades, metas e relatórios
**Escopo**
1. **Separar Oportunidades de Pipeline** (item 9). Hoje `nav.ts:96-97` aponta os dois
   para o **mesmo path** `/app/opportunities` — são dois itens de menu para uma tela.
   - **Pipeline** vira visão **gerencial**: previsão de fechamento, conversão etapa a
     etapa, gargalos com tempo médio, comparação entre pipelines e por vendedor.
     Sem arrastar card.
   - **Oportunidades** mantém Kanban + tabela.
2. **Multi-pipeline funcional por tipo de negócio**. Hoje é inútil: o próprio código
   admite que "o Kanban continua deliberadamente dirigido só pelo pipeline padrão" e que
   criar um pipeline novo **não muda nada**. Entregar: tipo associado ao pipeline
   (nova venda / renovação / expansão), oportunidade caindo no pipeline certo pelo tipo,
   substituindo `resolveDefaultPipelineAndStage`.
   ⚠ Definir regra de migração das oportunidades existentes (hoje todas no padrão).
3. **IA na tela de Pipeline**: gargalos e negócios parados, previsão com probabilidade
   explicada, higiene do funil (reusar o agente `qualidade-crm`), sugestão de próxima
   etapa.
   ⚠ **Pré-requisito**: gargalo e tempo-médio-na-etapa exigem **histórico de transição
   de etapa**. Verificar se `audit_log` cobre; se não, criar tabela dedicada — e ser
   honesto de que a métrica só fica confiável após acumular histórico.
4. **Metas multi-métrica** (item 11). Hoje `sales_targets` só tem `amount` + `currency`
   — meta exclusivamente monetária. Generalizar para `metric_key` + `unit` +
   `target_value` + `direction` (ciclo de venda e tempo de resposta são "menor é
   melhor") + `parent_target_id` (cascata) + `source` (líder/pessoal).
   4 grupos de métricas: resultado, atividade (leading), pipeline, qualidade.
   **Cascata** organização → equipe → vendedor, com quanto falta alocar.
   **Metas pessoais** que o próprio usuário define, visíveis só para ele, fora do
   forecast oficial — e exibidas como indicadores no Meu Dia (Fase 6).
   IA: projeção do período, risco por vendedor com causa, sugestão de meta,
   "o que fazer para bater a meta".
5. **Pipeline em risco e Qualidade dos dados** (item 12): hoje `nav.ts:106-107` aponta
   ambos para `/app/reports` **sem selecionar a aba** — por isso "não tem nada". O
   conteúdo existe nas abas `pipeline-risco` e `qualidade-dados`. Corrigir o link
   (aba via query string; hoje `ReportsPage` não lê a aba da URL) e **enriquecer**:
   severidade, impacto financeiro, responsável, ação em lote, evolução no tempo,
   IA priorizando o que corrigir primeiro.

**Ajustes vindos da Fase 4 (passo 6 do §6.2, 13/08/2026) — a Fase 5 segue coerente, com dois
pontos que mudaram:**
1. **"Qualidade dos dados" (escopo 5) ganhou sinais reais que antes não existiam.** A Fase 4
   passou a gravar, por empresa: situação cadastral vinda da Receita (`companies.registration_status`,
   com a lista de irregulares já definida em `enrichment-fields.ts#isIrregularRegistration`), se a
   empresa já foi enriquecida e quando (`enriched_at`), e o histórico de cada tentativa
   (`enrichment_runs`, incluindo as bloqueadas por cota). A aba de qualidade pedia "severidade,
   impacto financeiro, responsável, ação em lote" — **CNPJ irregular é o caso mais claro de
   severidade alta com impacto financeiro direto** (não se fatura contra CNPJ baixado), e o
   filtro server-side `?irregular=true` em `GET /companies` já existe e varre a base inteira. Use
   o que está pronto em vez de recalcular: a Fase 4 deliberadamente pôs esses três campos em
   COLUNA escalar de `companies` (e não só no jsonb de proveniência) justamente para permitir
   filtro e ordenação com índice.
2. **A taxonomia passou a governar validação — para dois `kind`, e ainda sem CRUD.** Se a Fase 5
   criar lista de escolha nova (tipo de pipeline, grupo de métrica, motivo de gargalo), o padrão
   agora existente é `PeopleService.assertTaxonomyTerm` (consulta `taxonomy_terms`, filtra por
   `is_active`), não um `as const` no DTO. Mas a **tela de administração de taxonomias continua
   não existindo** (§4.3 item 26): um `kind` novo nasce editável só por seed. Decida de propósito,
   como a Fase 4 teve de decidir.

**Critério de aceite**
- Menu sem itens duplicados; cada item leva ao lugar certo.
- Criar oportunidade de renovação a coloca no pipeline de renovação automaticamente.
- Meta de reuniões e meta de taxa de vitória convivem com meta de receita, cada uma
  apurada corretamente, incluindo uma métrica "menor é melhor".
- Cascata soma e sinaliza o não distribuído.
- "Qualidade dos dados" abre na aba certa com severidade e ação em lote funcionando.

---

### Fase 6 — Inteligência de conta, Meu Dia e Análise de IA
**Escopo**
1. **Aba Inteligência** (item 7) — 4 grupos, 13 recursos:
   - **Base**: sumário executivo com data e fonte; SOW estruturado (% , potencial,
     atual, gap — hoje é string livre); buying power justificado (hoje badge sem porquê,
     agora ligado a faturamento/porte reais da Fase 4); mapa de influência ligado ao
     organograma.
   - **Saúde e risco**: health score 0-100 com fatores explicados; riscos e alertas
     (situação cadastral irregular, conta com um único contato, decisor **ofensor** sem
     plano, oportunidade parada, silêncio prolongado).
   - **Ação e contexto**: próximas melhores ações com botão de executar (sugere, usuário
     confirma); "o que mudou desde sua última visita"; briefing pré-reunião.
   - **Conversa e comparação**: temas/objeções/sentimento; Q&A em linguagem natural com
     escopo travado na conta; whitespace de cross-sell pelo catálogo de produtos;
     benchmark contra contas similares.
   ⚠ **Pré-requisito**: ampliar as tools do `inteligencia-conta` — hoje só tem 4
   (`get_company`, `get_account_contacts`, `list_company_opportunities`,
   `list_recent_communications`) e não enxerga reuniões, documentos/RAG, tarefas nem
   propostas. Sem isso os grupos de ação e comparação não têm matéria-prima.
   ⚠ **Whitespace depende do catálogo de produtos**, que a Fase 3 colocou atrás do gate
   do PreSales — resolver a dependência (mesmo gate ou fonte alternativa).
   ⚠ Hoje `sowEstimate`/`purchasingPower`/`influenceMap` são **opcionais** e o modelo
   pode responder só texto — a tela fica vazia de forma imprevisível. Exigir schema.
   **Geração**: UMA chamada estruturada com todas as seções + cache, invalidado por
   evento (nova comunicação, mudança de estágio), idade (>7 dias) ou botão. Abrir a
   conta lê cache = custo zero. **Health score, riscos e digest são determinísticos —
   calcular no banco, sem LLM.**
2. **Meu Dia como centro de operação** (item 8) — 4 blocos:
   - **Central de pendências**: aprovações de TODAS as categorias (hoje só `ia`;
     desconto com valor/alçada/prazo não aparece), tarefas vencidas, SLA estourado,
     fechamentos atrasados, comunicações aguardando resposta.
   - **Painel comercial com gráficos**: meta do mês (medidor), evolução do pipeline
     (linha), funil, distribuição por origem (pizza). A infra existe:
     `BarChart`/`LineChart`/`PieChart`/`FunnelChart`/`Sparkline`/`StatTile`/`MeterTile`
     e tokens `--chart-1..6`.
   - **Briefing do dia por IA**: 3 linhas, 1 chamada/dia/usuário em cache.
   - **Foco e contas em risco**: 3 oportunidades do dia com o porquê + contas cujo
     health score caiu (reusa o motor da aba Inteligência).
   - **Adapta ao papel**: vendedor vê o próprio; gestor vê equipe, ranking e onde
     intervir. **Layout fixo com blocos que o usuário liga/desliga**, preferência salva.
   - Indicadores das **metas pessoais** da Fase 5.
   ⚠ Hoje já são 7 hooks independentes; somando blocos vira uma dezena de requisições.
   **Criar endpoint agregador** — é a tela mais usada do CRM.
3. **Análise de IA redesenhada** (item 13). Hoje é literalmente um `Textarea` + um botão
   "Analisar" — folha em branco. Entregar: layout novo (resultado protagonista,
   sugestões e salvas na lateral, campo ancorado), galeria de análises prontas,
   sugestões a partir do dado real (**detecção determinística de variação; IA só
   redige**), refinamento conversacional (reusar o mecanismo do copiloto), reaproveitar
   e agendar (com guarda de orçamento).
   ⚠ O agente `analise-ia` tem só 4 tools — ampliar, senão a galeria promete o que
   não entrega.

**Ajustes vindos da Fase 5 (passo 6 do §6.2, 13/08/2026) — a Fase 6 segue coerente, com quatro
pontos que mudaram:**
1. **As metas pessoais existem e o Meu Dia já tem de onde lê-las.** O escopo 2 pede "indicadores
   das metas pessoais da Fase 5" — elas são linhas de `sales_targets` com `source = 'pessoal'`,
   criadas por qualquer usuário para si (o servidor força `user_id` = usuário autenticado) e
   visíveis **só para o dono**, inclusive para o `org_admin`. Já vêm apuradas em
   `GET /analytics/forecast`, com `actualValue`, `attainmentRatio` (já corrigido pela direção da
   métrica) e `status` (`atingida`/`no_caminho`/`em_risco`/`sem_dado`) — o Meu Dia **não precisa
   recalcular nada**, só filtrar por `source === "pessoal"`. ⚠ Se a Fase 6 criar o endpoint
   agregador que o próprio escopo pede, é lá que essa leitura deve entrar, em vez de virar a
   oitava requisição da tela.
2. **Health score, riscos e digest não começam do zero.** A Fase 5 criou dois motores
   determinísticos que o escopo 1 da Fase 6 descreve quase palavra por palavra:
   `assessOpportunityRisk()` (severidade em 4 níveis com os fatores explicados — risco declarado,
   sem próxima ação, fechamento vencido, parada na etapa, silêncio prolongado, sem responsável) e
   `QUALITY_ISSUE_CATALOG` (que já inclui "situação cadastral irregular" e "conta com um único
   contato" pela via de `empresa_cnpj_irregular`/`pessoa_sem_telefone`). **Reuse — não recrie**:
   duas implementações da mesma regra divergindo é o que o §4.3 item 29 registra como classe de
   bug. O que falta para o health score de CONTA é agregar por empresa e dar uma nota 0-100.
3. **Já existe padrão de série temporal para "o que mudou / caiu desde a última visita".**
   `pipeline_health_snapshots` (migration 0052) grava contadores brutos por organização por dia,
   pela varredura diária do Temporal (`pipelineHealthSnapshotWorkflow`), e a leitura interpreta.
   Se a Fase 6 precisar de "health score que caiu", o caminho barato é a mesma forma — snapshot
   por conta, gravado pela varredura, veredito calculado na leitura — em vez de inventar outra.
   ⚠ **Nenhuma série tem passado**: o primeiro ponto é o da primeira varredura, e a tela precisa
   dizer isso (é o que a aba de Qualidade faz hoje).
4. **A tela de Pipeline já consome o agente `gestor-comercial` com 3 tools novas.** Se a Fase 6
   ampliar as tools do `inteligencia-conta` (pré-requisito dela), lembre que o catálogo de agentes
   é **duplicado** em `apps/api/src/modules/ai-agents/agent-catalog.ts` e
   `infra/temporal/src/ai/agent-catalog.ts`, e existe teste de paridade que quebra o CI se só um
   for alterado.

**Critério de aceite**
- Abrir uma conta duas vezes não gera custo na segunda (cache provado).
- Health score muda quando um fator real muda, e os fatores são exibidos.
- Aprovação de desconto aparece no Meu Dia e é decidida ali.
- Gestor e vendedor veem blocos diferentes — provado com dois usuários.
- Análise de IA: clicar num card da galeria produz gráfico real.
- Antes/depois de screenshot em 3 breakpoints, com crítica visual real (não só "renderizou").

---

### Fase 7 — Automação e produtividade
**Escopo**
1. **O CRM se preenche sozinho** (item 15, eixo 1):
   - **Reunião → CRM**: hoje a IA extrai action items e eles **morrem como texto**
     (`briefing.ts:43` pede `{summary, actionItems}`, `workflows.ts:184` grava em
     `briefing_action_items`, `MeetingDetailPage.tsx:160` só renderiza a lista).
     Passar a criar tarefas reais, contatos novos, objeções na conta e sugestão de
     mudança de estágio — com confirmação.
   - **E-mail → CRM**: compromissos, troca de decisor, sinal de risco, tarefa.
   - **Nota de voz**: áudio curto pós-visita atualiza a oportunidade (reusa o pipeline
     de transcrição das reuniões).
2. **Read.ai** (item 16): integração específica, no catálogo da Fase 3, credencial por
   organização. Webhook com **verificação de assinatura obrigatória**.
   Traz: resumo + transcrição + capítulos; action items → tarefas reais;
   participantes → contatos; tópicos e perguntas-chave → objeções da conta.
   ⚠ **Ponto crítico: casar a reunião com a empresa/oportunidade certa** (domínio de
   e-mail, evento de calendário, participante cadastrado). Prever fila de "reuniões não
   associadas" para resolução manual — é onde integrações assim falham.
   ⚠ **Decisão do dono: guardar as duas análises (Read.ai e CMCRM) e comparar.**
   Isso paga IA em dobro. Definir critério e prazo de saída: após N reuniões, escolher
   a fonte vencedora e desligar a outra. Sem isso vira custo recorrente esquecido.
   ⚠ Transcrição de reunião com cliente é dado pessoal — entra na retenção da Fase 1.
3. **Operação mais rápida** (item 15, eixo 2):
   - **Busca global (Cmd+K) com ações** — não existe nada hoje. `search_vector` já
     existe em `people`; verificar cobertura em companies/opportunities/leads.
   - **Ações em massa e edição inline** nas listas.
   - **Deduplicação assistida** de empresas e pessoas — não existe módulo nenhum.
     ⚠ Merge é destrutivo: exige preview, reversibilidade e audit_log.
4. **Confiança na IA** (item 15, eixo 3):
   - **Desfazer** em um clique para toda ação da IA.
   - **Proveniência padronizada** (converge com a Fase 4).
   - **Digest proativo** matinal por e-mail/WhatsApp, degradando com elegância quando
     o canal não estiver configurado.

**Ajustes vindos da Fase 6 (passo 6 do §6.2, 14/08/2026) — a Fase 7 segue coerente, com cinco
pontos que mudaram:**
1. **O digest matinal não começa do zero — e não pode virar uma segunda chamada paga.** O item 4
   pede "digest proativo matinal por e-mail/WhatsApp". A Fase 6 criou `daily_briefings`
   (migration 0054): o briefing do dia daquele usuário, em cache, com índice único
   `(organização, usuário, dia)` que garante **uma chamada de IA por dia por usuário no BANCO**.
   O digest da Fase 7 deve **entregar esse texto por outro canal**, não gerar outro. Gerar de
   novo dobraria o custo diário de IA por usuário para dizer a mesma coisa — exatamente o tipo
   de custo recorrente esquecido que o §2 desta fase manda evitar no caso do Read.ai.
   ⚠ Hoje o briefing é gerado **sob pedido** (botão), nunca sozinho, por D16. Um digest
   proativo muda isso: ele vai precisar gerar sem clique. Isso é uma decisão de produto real
   (quem paga o quê, e para quantos usuários), não um detalhe de implementação — decida
   explicitamente e registre.
2. **"Desfazer em um clique para toda ação da IA" ganhou um caso novo.** A aba Inteligência
   agora transforma "próximas melhores ações" em **tarefa real** (`POST /tasks`, `origin: 'ia'`,
   com confirmação do usuário). É ação de IA com efeito no banco e entra no escopo do desfazer.
3. **A proveniência já tem um padrão desenhado — adote-o, não invente um terceiro.** A aba
   Inteligência separa visualmente, cartão a cartão, "Calculado no banco" de "Gerado por IA", e
   toda saída de IA carrega data de geração, modelo e confiança. O item 4 pede "proveniência
   padronizada": o padrão a estender é este.
4. **Agendar com guarda de orçamento já está pronto para reuso.** `ai_analysis_schedules` +
   varredura horária (`analysisScheduleSweepWorkflow`) já resolvem "o que roda sozinho, quando
   roda, e o que acontece quando o teto mensal de IA estoura" — a varredura grava
   `pulado_orcamento`/`pulado_ia_desligada` e a tela mostra. Se o digest proativo for agendado,
   é este mecanismo, não um novo.
5. **A suíte completa cresceu.** A Fase 6 acrescentou 2 specs (`phase6-intelligence-my-day-
   analysis.spec.ts` e `phase6-visual.spec.ts`) e **atualizou 2 existentes**
   (`account-intelligence.spec.ts` e `ai-analysis.spec.ts`) porque as duas telas mudaram de
   comportamento — não de acabamento. Ao rodar a suíte completa (gate do programa), conte com
   isso: um spec de fase anterior que falhe por causa do redesenho da Fase 6 é regressão real e
   deve ser tratado como achado, não como spec desatualizado.

⚠ **O que NÃO mudou**: os action items de reunião continuam morrendo como texto — a Fase 6 só
passou a **lê-los** (tool `list_company_meetings`), sem transformá-los em nada. O item 1 desta
fase continua inteiro e o diagnóstico do §2 segue exato.

**Critério de aceite**
- Uma reunião real vira tarefa real atribuída, provado ponta a ponta.
- Cmd+K encontra empresa, pessoa e oportunidade e executa uma ação.
- Merge de duplicata é revertido com sucesso.
- Digest chega pelo canal configurado.

---

## §3 — Decisões do dono do produto (registro normativo)

| # | Tema | Decisão |
|---|---|---|
| D01 | Credenciais de IA | Uma por provider (até 3), lista sempre mostrando os 3 |
| D02 | Billing de IA | Faturado-plataforma e estimado-chave-própria lado a lado |
| D03 | Segurança de credencial | Write-only + testar conexão + só admin + audit_log |
| D04 | Integrações | Catálogo genérico extensível (registry) |
| D05 | Credencial Econodata | Por organização, cifrada no banco (sai do `.env`) |
| D06 | Enriquecimento | 4 frentes: mais dados, decisores→Pessoas, histórico, proveniência |
| D07 | Disparo de enriquecimento | Manual + agendado + teto de cota (NÃO automático) |
| D08 | Dados enriquecidos | Ficha **e** lista, em **card próprio** |
| D09 | Uploads | Drag-and-drop + botão + lote + progresso + lista com metadados |
| D10 | Menu Mensagens | Já implementado; falta UI de config e guard de rota |
| D11 | Postura de contato | Campo NOVO, mantendo `influence` e `decision_role` |
| D12 | Hierarquia | Manual + sugestão automática confirmada pelo usuário |
| D13 | Campos de contato | Datas, redes, relacionamento, assistente — todos os 4 grupos |
| D14 | Aba Inteligência | Todos os 4 grupos (13 recursos) |
| D15 | Geração de inteligência | 1 chamada estruturada + cache por evento/idade/botão |
| D16 | Autonomia da IA | Sugere e pré-preenche; **nada executa sem confirmação** |
| D17 | Meu Dia | 4 blocos; adapta ao papel; blocos liga/desliga com preferência salva |
| D18 | Pipeline vs Oportunidades | Pipeline = gerencial; Oportunidades = Kanban+tabela |
| D19 | Multi-pipeline | Por tipo de negócio, automático |
| D20 | IA no Pipeline | Gargalos, previsão, higiene, sugestão de etapa |
| D21 | Produtos e Propostas | Só com integração PreSales; integração fica pendente |
| D22 | Metas | 4 grupos de métricas + cascata + metas pessoais no Meu Dia |
| D23 | Risco/Qualidade | Corrigir link para a aba certa e enriquecer a aba |
| D24 | Análise de IA | Redesenho completo + galeria + sugestões + refino + agendar |
| D25 | Ordem das fases | Bloqueadores de produção primeiro |
| D26 | Bugs das auditorias | Distribuídos nas fases temáticas (sem fase 0) |
| D27 | Registro | Doc versionado + artifact + prompt de handoff por fase |
| D28 | Read.ai | Implementação específica; guardar as duas análises e comparar |
| D29 | Sugestões próprias | Os 3 eixos aprovados (preenchimento, velocidade, confiança) |

---

## §4 — Achados críticos e pendências

### 4.1 Bugs confirmados que a implementação DEVE corrigir
Ver Fase 2 (13 itens de runtime de IA) e Fase 4 (4 erros fatais da Econodata).
Destaques por gravidade:
1. Econodata **nunca funcionou** — header e payload errados, 401 sempre.
2. Painel de orçamento de IA **subestima o gasto** — briefing, transcrição e OCR não
   são contabilizados.
3. `autonomy_level` é configurável e **não tem efeito nenhum**.
4. Sem retry: um 429 transitório **perde os tokens já pagos**.
5. `dry_run` **gasta dinheiro real**.
6. Execução truncada é gravada como **sucesso**.
7. Não é possível **desativar um usuário** (compliance).
8. **Zero código de LGPD/retenção/exportação**.
9. Action items de reunião são **descartados**.
10. `list_opportunity_activities` é exibida na UI e **não existe**.

### 4.2 Armadilhas de nomenclatura
- `opportunities.presales_user_id` é **pré-vendas como papel de usuário interno**, NÃO
  tem relação com o produto Pre-Sales Compliance Platform. Quase toda ocorrência de
  "presales" no repo é esse campo.
- `decision_role` = "patrocinador" ≠ `stance` = "sponsor" (D11).
- Enums de influência divergentes entre `people` e `AccountIntelligencePanel`.

### 4.3 Pendências registradas (fora do escopo destas 7 fases)
1. **Integração com o Pre-Sales Compliance Platform** (`commercial-assistant-ai`,
   host `home-comercial-01` 192.168.3.166). **FECHADA em 26/08/2026** — as cinco perguntas
   que este item registrava foram respondidas no intake: contrato (duas specs em
   `fleet-manager:docs/cdc/16-contratos/`), direção do sincronismo (o CRM envia a demanda; o
   PreSales devolve marcos, valor, proposta, riscos, POC e escopo), autenticação (chave do par,
   emitida e revogada pelo CMSaaS), dono do catálogo (**nenhum dos dois** — não há sincronismo,
   os itens da proposta casam por código) e o que acontece com o que já existe (nada
   automático; vínculo manual). Decisão no **ADR 0014**; plano de fases em
   `fleet-manager:docs/cdc/16-integracao-cmcrm-presales.md`. Continua fora do escopo das 7 fases
   deste plano, mas deixou de ser pergunta em aberto.
2. **Rotação da chave Econodata** `ek_live_...` — passou pelo histórico de chat. **Decisão do dono (14/08/2026): não rotacionar.** Registrado e aceito conscientemente; não é mais recomendação pendente, é decisão tomada.
3. **Realm do Keycloak** — auditado na Fase 12 (14/08/2026, doc 14 §8.3, doc **15**
   completo). Nenhuma configuração alterada nesta fase (decisão do dono: correção exige
   autorização explícita, mesmo sendo a última fase). Achados nos itens 53-57 abaixo.
4. **Conector genérico multi-fornecedor de inteligência de reuniões** (Fathom,
   Fireflies, Gong) — o dono optou por implementação específica do Read.ai.
5. **Fila de aprovação de desconto não tem decisão de "aprovar" possível** (achado da Fase 1,
   12/08). Um item só entra na fila por exceder o teto de desconto da organização, e
   `proposals.service.ts#markItemDiscountApproved` bloqueia aprovar qualquer item acima desse
   mesmo teto (fix de CMCRM-P4-001, Fase 6 do programa de engenharia). Resultado: na prática
   só é possível REJEITAR (o desconto é capado no limite) — "aprovação parcial" existe na UI
   mas nunca pode ter um item aprovado. Falta a **segunda alçada** que aquele fix já declarou
   inexistente. **Decisão do dono do produto**: definir o modelo de alçada (quem aprova acima
   do teto e até quanto) — a Fase 3 já vai mexer em "alçadas de aprovação com faixas, níveis,
   prazo e escalonamento", que é o lugar natural para resolver isto. O e2e `approvals.spec.ts`
   foi atualizado nesta fase para afirmar o comportamento real (antes afirmava o contrário e
   nunca rodava — ver item 7).
6. **Retenção não cobre `job_runs`, `opportunity_stage_history` e `sla_events`** — as três não
   têm GRANT de DELETE para `cmcrm_app` e não entraram no catálogo de retenção da Fase 1 (a
   regra adotada foi: só entra tipo de dado que a varredura sabe apagar por completo). São
   tabelas de trilha/telemetria sem dado pessoal direto; se um dia precisarem de expurgo,
   exigem migration de GRANT/policy própria.
7. **Exportação do tenant é síncrona e carrega tudo em memória** (achado Médio da revisão de
   segurança da Fase 1). `GET /privacy/export` lê o tenant inteiro numa transação, serializa
   duas vezes (checksum + resposta) e só então envia; sem streaming, sem paginação e sem
   limite de concorrência. Num tenant grande, alguns pedidos simultâneos derrubam o processo
   por memória. **Recomendação**: virar job assíncrono no Temporal escrevendo NDJSON em
   storage, entregue por URL assinada — o mesmo padrão que a varredura de retenção já usa. O
   rate limit global de API que faltava para conter o abuso já está no escopo da **Fase 3**.
8. **`cmcrm_retention` é mínima por tabela, não por tenant** (achado Médio). A role tem apenas
   `select, delete` em `audit_log` e nada mais, mas a policy filtra por `current_org_id()`, uma
   GUC definida por quem detém a conexão — quem comprometer o worker do Temporal consegue ler
   e apagar o ledger de qualquer organização, uma de cada vez. Mitigação estrutural: expor
   apenas uma função `SECURITY DEFINER` (`purge_audit_log(org, cutoff)`) e revogar o DELETE
   direto. Registrado, não corrigido nesta fase — exige rodada dedicada de migração e teste.
9. **`audit_log` é a maior concentração de dado pessoal do sistema** e continua legível por
   `cmcrm_app`. A Fase 1 passou a redigir a trilha do titular no direito ao esquecimento, mas
   o ledger segue guardando `to_jsonb(old)` de todas as demais operações. Cifrar ou reduzir o
   `changes` para colunas não sensíveis é a única mitigação estrutural.
10. **Duas policies permissivas de scheduler sem recorte de role** — a nova
    `data_retention_policies_select_scheduler` herda a mesma classe do CMCRM-P3-005 já
    registrado (dado pouco sensível: tipo, prazo, ligado/desligado). Segue o mesmo plano de
    correção por views `security_barrier`.
11. **`GET /permission-profiles` é legível por qualquer membro autenticado** (necessário para
    a tela de convite). Expõe o mapa de permissões da organização a um `visualizador`.
    Avaliar restringir a `org_admin` servindo a tela de convite por outro caminho.
12. **Identidade é uma conta por realm, compartilhada entre organizações.** A Fase 1 fechou o
    dano imediato (desligar/remover agora só desabilita ou apaga a conta quando ela pertence
    exclusivamente àquela organização; convidar um e-mail que já é de outra é recusado), mas o
    acoplamento permanece: o mesmo e-mail em dois tenants continua sendo uma única conta.
    Decisão de arquitetura de identidade, fora do escopo destas 7 fases.
13. **`approvals-real-effect.spec.ts` depende de uma decisão do LLM.** O teste
    "Inteligência de Oportunidade marca risco real" só passa quando o modelo escolhe chamar a
    tool `mark_opportunity_at_risk`; numa execução de suíte completa ele falhou com
    `concluido` em vez de `aguardando_aprovacao`, e passou nas execuções isoladas seguintes.
    Não é regressão — é ausência de determinismo. **Recomendação para a Fase 2** (que já vai
    mexer em structured output e `strict: true`): tornar a decisão verificável sem depender de
    sorte, por exemplo exigindo schema de saída ou fixando o caminho da tool no modo de teste.
14. **15 specs de e2e não carregavam o `.env`** e só funcionavam por efeito colateral da ordem
   de execução (outro spec importava `dotenv/config` no mesmo processo e populava
   `CMCRM_API_URL_BASE` para os seguintes). O `approvals.spec.ts` — que roda antes de qualquer
   um deles na ordem alfabética — falhava desde que a Fase 0 do doc 12 ligou HTTPS, batendo em
   `http://localhost:3000`. Corrigido nesta fase (import explícito nos 15). **Fica a
   recomendação**: mover o carregamento para `playwright.config.ts`, para que nenhum spec novo
   volte a depender de ordem.

15. **Adapters Anthropic e Gemini seguem NÃO verificados** (Fase 2, 12/08). Ambos foram
    revisados e corrigidos nesta fase — o Gemini teve a colisão real de `tool_call_id` entre
    passos consertada (o id sintético reiniciava em 0 a cada passo e o mapa nome↔id passava a
    resolver a tool errada), o Anthropic ganhou cache de prompt explícito e contabilização de
    `cache_read`/`cache_creation` — mas **nenhum dos dois foi executado contra uma credencial
    real**: não havia chave Anthropic nem Google no ambiente. Estão marcados como NÃO
    VERIFICADOS na tela de Credenciais de IA. Fecha-se com o "Testar conexão" real da **Fase 3**,
    ou antes disso bastando uma credencial de cada provedor.
16. **`dry_run` deixou de exercitar o julgamento do modelo** (Fase 2, decisão registrada). Para
    parar de gastar dinheiro real, o modo de teste virou execução SECA: monta o prompt real,
    roda as tools de leitura de verdade contra o Postgres (dado real, custo zero) e informa
    provedor/modelo que a execução real usaria — mas não chama o provedor. Quem quiser testar a
    decisão do modelo roda em modo real e paga, agora sabendo disso. Se a Administração quiser
    um "teste com custo" explícito no futuro, é uma tela nova, não uma volta atrás.
17. **O OCR de CNPJ do wizard de Setup continua síncrono e sem contabilização** (Fase 2, item
    13). O OCR saiu do request HTTP para uma Activity do Temporal em todo o uso do CRM, mas o
    wizard de Setup roda ANTES de a primeira organização existir: sem tenant não há `ai_runs`
    para registrar custo nem sessão para acompanhar um job assíncrono. Aquele caminho segue
    chamando a OpenAI dentro do request. É uma execução por instalação, com a chave da
    plataforma. Resolver exige decidir a quem cobrar o custo pré-organização.
18. **`organizations.ai_model_overrides` não tem tela** (Fase 2). A seleção de modelo por tipo
    de tarefa é configurável por organização no banco e respeitada pelo runtime, mas só editável
    por SQL. Lugar natural: a Administração da **Fase 3**.
20. **Pendências carregadas da Fase 3, que foi FECHADA com elas em aberto (12/08/2026, decisão do
    dono).** A fase não ficou parcial à espera destes itens: eles passaram a ser dívida rastreada do
    programa, e quem os implementar não precisa reabrir a Fase 3 — entra na fase em que o item
    encostar. Entregues e provados: credenciais de IA por
    provedor com "testar conexão" real (D01/D03), card de billing somando `sistema:*` (D02),
    catálogo extensível de integrações em abas (D04), formulário de WhatsApp + guard de rota
    (D10), gate de Produtos/Propostas (D21), alçadas em faixas com níveis e capability por faixa
    (corrige o item 5 desta lista) — **mas sem o escalonamento por prazo, ver item 25** —, SLA
    por organização **com efeito real no worker** + dias úteis e feriados,
    limite de upload por organização, moeda/fuso/idioma via endpoint, rate limit global (A10), e
    `FileDropzone` com lote, progresso real por XHR, allowlist e retry individual.

    **Não entregues, com o schema já pronto** (reduz o que falta a serviço + tela — é por isso
    que fechar a fase com eles abertos foi aceitável: nenhum exige migration nova):
    (a) **CRUD de taxonomias** — `taxonomy_terms` (migration 0043) está criada e semeada em toda
    organização, e os DTOs continuam validando pelos `as const` antigos: a taxonomia existe como
    dado e **ainda não governa a validação**. Trocar isso exige mexer em `create-company.dto.ts`,
    `create-lead.dto.ts`, `create-task.dto.ts` e `update-proposal.dto.ts` para consultarem o banco.
    (b) **CRUD de templates de notificação** — `notification_templates` criada; o worker segue com
    as strings em português cravadas (`activities.ts:315`, `324`, `378`, `393`, `402`, `1697`).
    (c) **Anexo no compose de e-mail** — o único dos 5 pontos do `FileDropzone` que exige backend
    novo (storage + scan + envio com anexo); `communications.service.ts` não sabe anexar.
    (d) `FileDropzone` na gravação de reunião e no cartão CNPJ — o backend dos dois já aplica
    allowlist e limite por organização, falta só trocar o `<input type="file">` na tela.
    (e) `stages.requires_next_action`/`requires_expected_close_date` nos DTOs e no editor de
    pipeline — continuam aplicados pelo backend e invisíveis na tela mais madura da Administração.
    (f) Tela de `ai_model_overrides` — o endpoint aceita o campo (`UpdateOrgAiSettingsDto`), falta
    a interface.


24. **Revisão de segurança da Fase 3 (12/08/2026) — resultado.** Executada por agente dedicado
    sobre `git diff 0f24978...HEAD`, com verificação ao vivo no banco e por requisições HTTP reais.
    **Nenhum Crítico ou Alto.**

    **Corrigidos nesta fase (4 Médios + 2 Baixos):**
    - *Rate limit media por IP, não por usuário, e a cota pesada era esgotável SEM autenticação.* O
      guard é `APP_GUARD` e roda antes do `JwtAuthGuard`, então `authClaims` está sempre vazio nele —
      o revisor mediu `401 401 401 401 401 429 429 429` em `GET /privacy/export`, provando que o
      limiter decidia primeiro. Um cliente anônimo negava a exportação para os admins do mesmo IP. A
      cota pesada saiu do guard e virou `HeavyQuotaService`, consumida dentro do handler, por usuário.
      Verificado depois da correção: **8 × 401, nenhum 429**. O teste unitário que injetava
      `authClaims` à mão foi reescrito — ele validava um comportamento que o wiring nunca produziu.
    - *Upload em lote sem teto agregado de memória*: 20 arquivos × 25MB = ~500MB de `Buffer` numa
      requisição (antes da fase o mesmo endpoint lia 1 arquivo de 10MB). Agora há
      `MAX_AGGREGATE_BYTES` (60MB) e `limits.files: 20` na borda do `@fastify/multipart`.
    - *`integration_settings.config` aceitava chave arbitrária do cliente*, gravava em claro,
      devolvia a qualquer membro autenticado em `GET /integrations/catalog` e copiava para
      `audit_log.changes` (ledger imutável). O `else` era catch-all e a única integração `generic`
      declara `fields: []`. Agora chave não declarada é 400.
    - *A semeadura da migration 0042 podia abortar o deploy*: uma organização com teto de 70% faria
      `tier3.max = 105`, violando o check `max_percent <= 100` e derrubando a migration com rollback.
      Corrigido com `least(..., 100)` e `where` contra faixa vazia.
    - *Policies de bootstrap eram `with check (true)` sem necessidade* (migration 0049). A
      justificativa escrita estava errada: `bootstrap()` roda dentro de `withTenant`, que já define
      `app.current_org_id`. O que faltava era só o GRANT. Restringidas a
      `organization_id = current_org_id()`, removendo uma primitiva de escrita cross-tenant (inclusive
      de forjar entrada no ledger de outro tenant) deixada armada para quem viesse depois.
    - *`cmcrm_app` tinha UPDATE em `platform_settings` sem nenhuma rota que escrevesse* — quem
      obtivesse execução de query pela role da aplicação afrouxaria `rate_limit_*` e
      `upload_max_bytes_ceiling` de todos os tenants. Revogado (0049); o SELECT continua.

    **Registrados e NÃO corrigidos:**
    - **O gate de "Mensagens"/"Produtos e Propostas" é só de interface.** Nenhum endpoint verifica
      `unlocked`; um membro autenticado chama a API direto com o gate desligado. Não afeta isolamento
      de tenant (as rotas seguem com RLS e seus guards) — é empacotamento comercial. O comentário do
      catálogo foi corrigido para dizer isso; valer no servidor exige guard novo nos módulos.
    - **`organizations_bootstrap_select` é `using (true)` desde a migration 0003**: a role de
      bootstrap lê TODAS as organizações. Fora do escopo desta fase, mas enfraquece o argumento de
      minimalidade da role.
    - **Contador de rate limit vive no processo**: com mais de uma réplica o teto efetivo é
      `réplicas × limite`. Precisa de Redis/Postgres antes de escalar horizontalmente.
    - **O fallback entre provedores de IA ignora `ai_model_overrides`**: uma organização com override
      para Anthropic e credencial OpenAI cadastrada roda na OpenAI. O comentário do worker foi
      corrigido; ordenar a lista pelo provedor preferido do tipo de tarefa é trabalho pendente.

25. **`deadline_hours` das alçadas NÃO TEM EFEITO — o escalonamento por prazo não existe.** A
    migration 0042 criou `approvals.required_tier_level/current_tier_level/deadline_at/escalated_at` e
    o índice `approvals_pending_deadline_idx`, e o admin configura o prazo por faixa, mas **nada
    escreve nem lê essas colunas** — nem a API nem a varredura de SLA. `deadlineFor()` foi escrito e
    não tem chamador. O escopo do §2 pede "faixas, níveis, prazo **e escalonamento**": faixas, níveis
    e prazo-como-configuração existem; o escalonamento não. Achado da revisão de segurança, que
    encontrou a afirmação contrária no comentário da migration — corrigido lá. Quem implementar começa
    do zero na varredura.

21. **Fase 3 FECHADA em 12/08/2026, com pendências de escopo em aberto — decisão do dono.** Os 6
    passos do §6.2 foram cumpridos: passo 1 (critérios de aceite — 3 dos 5 provados por e2e real,
    ver abaixo), passo 2 (testes do raio de impacto: 14 specs existentes além dos 5 da fase, mais
    **revisão de segurança dedicada** — nenhum Crítico/Alto, 4 Médios e 3 Baixos corrigidos, detalhe
    no item 24), passo 3 (este documento), passo 4 (artifact republicado na mesma URL, Fase 3 marcada
    concluída), passo 5 (PR #12 pronta para revisão, CI verde — sem merge, fica para o dono) e passo 6
    (coerência da Fase 4, declarada no §5 com 3 ajustes).

    **O que o fechamento NÃO significa.** Seis itens do escopo 5 e 6 não foram entregues (item 20
    a-f) e o escalonamento por prazo das alçadas não existe (item 25). O dono optou por fechar a fase
    e carregar isso como dívida em vez de manter a fase aberta, porque todos os seis já têm schema
    pronto — falta serviço e tela, nenhum exige migration nova. Ou seja: **o número da fase deixou de
    ser o rastreador desses itens; este §4.3 é.** Quem for implementar entra pela fase em que o item
    encostar (a taxonomia, por exemplo, encosta na Fase 4).

    A suíte e2e completa não foi executada e isso **não** é pendência: por decisão do dono em
    12/08/2026 ela roda apenas na Fase 7 (§6.2 passo 2). A revisão de segurança, que é o que
    realmente importava aqui — a fase mexeu em guard de autorização (alçadas), em armazenamento de
    credencial e em upload de arquivo —, foi feita e achou uma falha que os testes não achariam: a
    cota de rota pesada era esgotável **sem autenticação**, porque um `APP_GUARD` roda antes do
    `JwtAuthGuard` (item 24).

    Dos 5 critérios de aceite do §2: **provados por e2e** — WhatsApp configurável pela UI com item
    de menu aparecendo e rota bloqueada quando não; SLA de uma organização não afetando outra (duas
    organizações reais); upload em lote de 5 arquivos com progresso individual e 1 falha isolada.
    **Parcialmente provados** — "teste real batendo no provedor" está implementado e exercitado
    contra o contrato, mas **não foi executado com credencial Anthropic ou Gemini real** (não há
    nenhuma no ambiente), então a pendência item 15 desta lista **continua aberta**; e "card de
    billing bate com a soma de `ai_runs` do período (conferido à mão)" foi verificado apenas numa
    organização nova (soma zero), não contra um período com execuções reais.
22. **`platform_settings` e `organization_holidays`/`business_hours` existem sem consumidor**
    (migration 0041). O SLA continua lendo `sla_reassign_threshold_days`/
    `sla_alert_threshold_days`? **Não** — o worker segue usando as env vars
    `SLA_REASSIGN_THRESHOLD_DAYS`/`SLA_ALERT_THRESHOLD_DAYS` de `activities.ts:44-45`. As colunas
    por organização foram criadas e tipadas, mas **a varredura de SLA ainda não as lê**, então o
    achado A3 ("SLA por organização") está pela metade: configurável no banco, sem efeito.
    Mesma situação para horário comercial e feriados. Quem fechar a Fase 3 tem de ligar isso no
    worker, senão a tela vai mentir.

23. **Migration 0046 é uma rede permanente, não um remendo pontual.** Ela existe porque 23
    organizações reais nasceram sem faixas de alçada na janela entre `migrate:up` e o deploy da
    API no `cmcrm-dev-01`. O mesmo intervalo existe em produção. Toda migration futura que semeie
    configuração por organização precisa do par (seed no bootstrap + backfill idempotente), ou
    reabre a mesma classe de bug.

26. **A Fase 4 escolheu a opção (b) do ajuste 3: taxonomia semeada, SEM CRUD** (13/08/2026).
    O §2 da Fase 4 exigia que a escolha estivesse escrita no fechamento. Está aqui.

    **O que a fase FEZ**: criou os `kind` `contact_stance` e `contact_influence` (migration 0050,
    semeados em todas as 1994 organizações e no bootstrap) e **ligou a validação por taxonomia**
    para eles — `PeopleService.assertTaxonomyTerm` consulta `taxonomy_terms` no banco em vez de um
    `as const` no DTO, e um termo desativado sai das escolhas novas sem invalidar o histórico. Ou
    seja: o mecanismo que o item 20a pede **existe e está em uso**, para os dois `kind` novos.

    **O que a fase NÃO fez**: a tela de administração de taxonomias. Consequência honesta — os
    termos de postura e de influência são editáveis apenas por seed/migration, exatamente como um
    enum, só que numa tabela.

    **Por que (b) e não (a)**: o CRUD é uma tela de Administração, e Administração é a única
    superfície grande que esta fase não abre em nenhum outro ponto — entrar nela para uma tela
    isolada acrescentaria um sétimo escopo à fase mais larga do plano. Além disso, o risco que o
    ajuste 3 descreve ("uma tabela de taxonomia sugere ao administrador que ele pode editar") só
    se materializa **quando existe uma tela**: hoje nenhum administrador vê a tabela. O item 20a
    segue aberto e passa a ter um pré-requisito a menos — os quatro DTOs antigos
    (`create-company`, `create-lead`, `create-task`, `update-proposal`) podem seguir o mesmo
    padrão já implementado em `PeopleService`.

27. **Revisão de segurança da Fase 4 (13/08/2026) — resultado.** Executada por agente dedicado
    sobre `git diff e0f0b15...HEAD`, com verificação ao vivo no banco e por requisições HTTP reais
    (61 chamadas de ferramenta). **Nenhum Crítico. 2 Altos, 5 Médios e 5 Baixos — os 2 Altos e 8
    dos 10 demais corrigidos nesta fase.**

    **Os dois Altos eram a mesma coisa vista de dois ângulos: a cota não segurava dinheiro.**
    - *A1 — o teto era contornável por corrida.* O fluxo era ler o acumulado, checar o teto,
      gastar e só então gravar `used + tokens`, em transação separada. O revisor mostrou o furo:
      200 execuções em paralelo leem `used = 0`, todas passam no gate, todas gastam, e cada uma
      grava `0 + o próprio custo` — o acumulado final é o de **uma** execução, e o lote seguinte
      passa de novo. Corrigido com **reserva atômica antes do gasto**: um único `UPDATE`
      condicional em que o incremento e a verificação do teto acontecem na mesma instrução (o
      Postgres serializa as escritas concorrentes na mesma linha), mais `settleTokens`, que
      devolve a diferença quando a cobrança real vem menor que a estimativa — o que é frequente,
      por causa da janela de re-acesso gratuito do provedor.
    - *A2 — as páginas do organograma cobravam fora do gate.* A reserva cobria só a busca; o laço
      de `fetchPeoplePage` (até 5 páginas, 350 tokens medidos numa página de 3 pessoas) somava
      depois do fato. Uma organização com 100 tokens restantes passava com uma busca estimada em
      90 e em seguida gastava milhares. Agora **cada página é estimada e reservada antes de ser
      pedida**, e a primeira que não couber interrompe o laço e é dita no relatório da execução.

    **Médios corrigidos:**
    - *M1 — toda abertura de ficha de empresa disparava uma chamada externa à Econodata*
      (`fetchBalance`, 15s de timeout, sem cache, acessível a usuário só-leitura): recarregar a
      ficha em laço geraria 429 na conta inteira da instalação. O saldo do provedor virou
      informação de administração — só `GET /enrichment/quota` o pede.
    - *M2 — ciclo no organograma por corrida.* Estar na mesma transação não basta em READ
      COMMITTED: `setReportsTo(A,B)` e `setReportsTo(B,A)` concorrentes leem cada um o estado
      pré-commit do outro e ambos commitam. Pior: na árvore do frontend quem tem pai nunca vira
      raiz, então as duas pessoas **sumiam da tela** e o vínculo ficava irrecuperável pela única
      UI que o escreve. Corrigido com `select … for update` ordenado por id nas duas linhas
      (a ordenação é o que evita deadlock quando as requisições chegam invertidas) e, no
      frontend, com nó inalcançável a partir de raiz sendo promovido a raiz.
    - *M3 — `getCompanyHierarchy` sem teto e O(n²)*, com `Math.max(...array)` espalhando o array
      na pilha. Teto de 500 pessoas e `reduce` no lugar do spread.
    - *M4 — dado pessoal de TERCEIRO em ledger imutável.* O trigger genérico copiava o `value`
      inteiro de cada campo para `audit_log` a cada execução — e entre os campos está `partners`
      (nome, qualificação, CPF mascarado, representante legal de gente que **não é** registro de
      `people`, logo fora do alcance de `anonymizePerson`). Migration 0051 troca por função de
      auditoria dedicada que projeta fora `value`, `suggested_value` e `source_detail`: a
      auditoria responde "quem marcou este campo como manual e quando", que é o que ela precisa.
    - *M5 — pré-existente, fora do diff, confirmado ao vivo*: `audit_log` está em
      `EXPORTED_TABLES` e o trigger de `integration_connections` é o genérico, então o export
      leva as colunas `access_token_encrypted`/`refresh_token_encrypted` que
      `tenant-export.ts` diz excluir (71 de 71 linhas as contêm). **Não corrigido** — é de outro
      módulo e pede migration + redação do histórico. Registrado como item 30.

    **Baixos corrigidos**: corpo cru de erro da BrasilAPI subindo para a tela e sendo persistido
    em `enrichment_runs.error_message` (B1); `fieldKey` arbitrário em
    `PATCH /companies/:id/enrichment/field`, sem allowlist, com `"__proto__"` virando nome de
    coluna e 500 do Postgres (B2); `linkedinUrl`/`photoUrl` aceitos como string livre e
    renderizados em `href` (B3); `playwright.config.ts` despejando o `.env` de produção inteiro
    no runner quando só precisava de `ECONODATA_API_KEY` (B4); falha de `markCompanyFieldsManual`
    deixando a edição gravada **mas desprotegida**, em silêncio (B5).

    **Verificado e correto** (não achado, confirmado): RLS `force` das duas tabelas novas com
    `cmcrm_app` sem `BYPASSRLS` e `current_org_id()` fail-closed; guarda de tenant da self-FK; a
    CTE recursiva respeitando RLS; nenhuma injeção nos filtros SQL novos; nenhum SSRF (o CNPJ
    passa por `normalizeCnpj` + `isValidCnpj` + `encodeURIComponent`); **a chave da Econodata não
    vaza por nenhum caminho** — nem em `GET /integrations/catalog`, nem no `audit_log` (0 de 31
    linhas contêm o ciphertext, graças à função dedicada da Fase 3), nem em log, nem no `detail`
    do 402; migration 0050 idempotente e com backfill mais restritivo que o estado anterior.

30. **`audit_log` exportado carrega as colunas de token cifrado que a exportação declara
    excluir** (Médio M5 da revisão da Fase 4, **pré-existente e não corrigido**).
    `tenant-export.ts` exclui `integration_connections` com a justificativa "contém credencial
    cifrada", mas o trigger dessa tabela é o genérico `audit_log_capture()`, que grava
    `to_jsonb(new)` inteiro — e `audit_log` **está** em `EXPORTED_TABLES`. Verificado no banco:
    71 de 71 linhas de auditoria dessa entidade contêm `access_token_encrypted`/
    `refresh_token_encrypted` (nulos no dev por não haver conexão OAuth real; o mecanismo é
    determinístico). O contraste prova que o padrão certo já existe na casa:
    `integration_settings`, onde vive a chave da Econodata, tem função dedicada e **0 de 31**
    linhas contêm o segredo. **Correção**: variante do trigger que omita as colunas de token
    (mesmo padrão de `ai_credentials`/`integration_settings`) + redação do histórico com a role
    de retenção. Fora do escopo da Fase 4 por ser de outro módulo.

31. **Desativar um termo `is_system` de taxonomia quebra a escrita no tenant inteiro** (efeito
    colateral registrado na revisão da Fase 4). Desde que `PeopleService.assertPersonTaxonomias`
    passou a validar `influence` contra `taxonomy_terms`, desativar `alta` (por exemplo) faz toda
    criação/edição de pessoa com aquele valor receber 400. Não há tela de taxonomia hoje (item
    26), então é inalcançável na prática — mas **quem construir o CRUD do item 20a precisa
    impedir a desativação de termo `is_system` em uso**, ou o admin derruba o próprio cadastro.

28. **A estimativa de custo da Econodata é um TETO, não a cobrança** (achado desta fase, medido).
    `X-Estimate-Only: true` devolveu 3.945 tokens para uma consulta que cobrou **0**, porque caía
    na janela de re-acesso gratuito de 24h do provedor — a estimativa não conhece o que a conta já
    comprou. O gate de cota (`EnrichmentService.enrichCompany`) continua usando a estimativa, e
    isso é deliberado: bloquear uma chamada que seria grátis é recuperável (tentar de novo, ou o
    admin sobe o teto); deixar passar é gasto irreversível na conta do cliente. **Consequência
    prática para quem operar**: uma organização com o teto quase esgotado pode ver
    `bloqueado_cota` em empresas que já foram enriquecidas hoje. Se isso incomodar na prática, o
    caminho é consultar `GET /v4/account/balance` e o histórico local de `enrichment_runs` para
    refinar o gate — não afrouxá-lo.

29. **`enrichment_refresh_days` existe e é configurável, mas a varredura agendada NÃO foi
    implementada** — o escopo 3 pedia "manual + agendado periódico + teto de cota", e o agendado
    ficou de fora. É a única parte do escopo da Fase 4 não entregue, e está registrada aqui em vez
    de manter a fase aberta (mesmo critério da Fase 3, item 21).

    **O que existe**: a coluna `organizations.enrichment_refresh_days` (migration 0050, default
    `0` = desligado), e `EnrichmentService.listCompaniesDueForRefresh()`, que devolve as empresas
    vencidas de uma organização respeitando esse prazo. Falta o workflow do Temporal, a activity e
    o `scripts/ensure-enrichment-schedule.ts`.

    **Por que não foi entregue, e qual é a decisão que sobrou.** O worker do Temporal não importa
    `apps/api`: ele depende só do workspace `db`, e o padrão do repositório para lógica
    compartilhada API↔worker é ou duplicar no worker (`retention-sweep.ts`, `runSlaSweep`) ou
    exportar do pacote `db` (`RETENTION_DATA_TYPES`). Duplicar o orquestrador significaria uma
    segunda cópia do cliente da Econodata, do mapeamento de campos e — o que é grave — **da regra
    que protege campo editado à mão**: duas implementações dessa regra divergindo é exatamente a
    classe de bug que esta fase existiu para consertar. A saída certa é extrair o núcleo
    (cliente + mapeador + orquestração, todos já sem dependência de Nest exceto o decorador) para
    um pacote de workspace `packages/enrichment`, com `EnrichmentService` virando uma casca fina e
    o worker usando o mesmo núcleo. **Quem implementar o agendado faz essa extração primeiro.**
    Nenhum dos 4 critérios de aceite da Fase 4 depende deste item.

32. **A série de `pipeline_health_snapshots` só existe daqui para a frente** (Fase 5, 13/08/2026).
    A tabela e a varredura diária existem e foram provadas ao vivo (2081 organizações, 2081
    snapshots, zero erro), mas **não há histórico retroativo e não é possível criá-lo**: ninguém
    consegue saber, depois do fato, quantas oportunidades estavam sem próxima ação no dia 10. A
    aba "Qualidade dos dados" diz isso na tela em vez de desenhar uma linha reta. Consequência
    operacional: a comparação temporal só fica útil depois de algumas semanas de varredura, e o
    mesmo vale para "tempo médio na etapa" (`opportunity_stage_history` existe desde a migration
    0005, mas o volume acumulado no ambiente de dev é de poucos dias).

33. **O tempo médio por etapa e o gargalo dependem de histórico acumulado — e a tela recusa
    afirmar sem base** (Fase 5). O pré-requisito do §2 ("verificar se `audit_log` cobre; se não,
    criar tabela dedicada") foi verificado: `audit_log` **não** serve (grava mudança de linha, não
    transição, e a Fase 1 passou a REDIGIR o ledger no direito ao esquecimento — uma série
    construída sobre ele mudaria retroativamente), e a tabela dedicada **já existia**
    (`opportunity_stage_history`, migration 0005, escrita em `create()` e `moveStage()`). Nenhuma
    tabela nova foi criada para isto. `computeStageAnalytics` exige 3 saídas medidas E permanência
    média de pelo menos 1 dia para apontar gargalo; abaixo disso a tela diz que não há base.

34. **O impacto financeiro por problema, na aba de Qualidade, soma com sobreposição** (Fase 5).
    A mesma oportunidade entra no impacto de "sem responsável" e no da empresa dela em "sem grupo
    econômico" — somar as linhas dá mais que o pipeline real (medido: R$ 1,3M de "impacto" numa
    organização cujo pipeline aberto inteiro era R$ 1,09M). Deduplicar entre tipos diferentes de
    entidade não tem resposta certa (empresa e oportunidade não são a mesma unidade), então o KPI
    do topo passou a contar **cada oportunidade uma vez** (`distinctOpportunityImpact`) e a tela
    explica a diferença. Quem for construir relatório executivo em cima disso precisa saber.

35. **O item 20a (CRUD de taxonomias) continua aberto, e a Fase 5 decidiu NÃO usar taxonomia para
    `deal_type`** — decisão consciente, registrada no cabeçalho da migration 0052. Motivo: `deal_type`
    não é rótulo, é a chave que decide em que pipeline a oportunidade cai; um admin desativando
    "renovacao" numa tela de taxonomia deixaria um tipo de negócio sem destino (mesma classe do
    item 31). Lista de escolha editável pertence a rótulo; roteamento estrutural pertence ao código.

36. **`API_DEV_HTTPS=true` passou a estar em `apps/api/.env` no `cmcrm-dev-01`** (Fase 5,
    13/08/2026). Durante a fase, a API na porta 3000 apareceu servindo **HTTP puro** no meio da
    sessão (o e2e, que fala HTTPS, quebrou com `wrong version number`), embora o front em 5173 seja
    HTTPS — combinação que o navegador bloqueia como mixed content. A variável não existia em
    nenhum `.env` e o processo do `tsx watch` não a tinha no ambiente, então bastava um restart do
    watch para o TLS sumir. Foi adicionada ao `.env` da API (arquivo local, não versionado) para o
    ambiente parar de depender de como o processo foi iniciado à mão. **Não é configuração de
    produção** — em produção o TLS termina antes da aplicação.

37. **Revisão de segurança da Fase 5 (13/08/2026) — resultado.** Executada por agente dedicado
    sobre `git diff 2c72dde..HEAD`, com verificação ao vivo no banco e por requisições HTTP reais
    (86 chamadas de ferramenta, duas organizações novas e usuários `pre-vendas`/`visualizador`
    criados por convite + login OIDC real). **Nenhum Crítico. Nenhum Alto. 5 Médios e 6 Baixos —
    todos os 5 Médios e 4 dos 6 Baixos corrigidos nesta fase.**

    **Os 5 Médios, e o que os une:** nenhum era vazamento entre tenants (o isolamento foi testado
    e está correto) — os cinco são **escopo de visibilidade DENTRO do tenant** e modelo de
    permissão, ou seja, exatamente a superfície que a fase mexeu ao trocar um guard binário por
    checagem no serviço.
    - *M1 — `GET /analytics/health-trend` furava o recorte por perfil.* Todos os endpoints irmãos
      passam por `opportunities.list()` e herdam `resolveScopeCondition`; este lia
      `pipeline_health_snapshots`, que é agregado da organização inteira **por desenho**, e não
      recebia nem `viewerEmail`. Medido: um `pre-vendas` que via `openCount 0 / openValue 0` na
      tela de Pipeline lia `opportunitiesOpen 3 / 16000` na série. **Corrigido** não escopando o
      snapshot (isso destruiria a série), mas recusando servi-lo a quem tem recorte —
      `OpportunitiesService.viewerHasScopeRestriction()`, e a resposta diz por que não está
      disponível.
    - *M2 — escrita em `sales_targets` deixou de exigir qualquer capacidade.* `canManage` cobria
      a meta de liderança, mas `source = 'pessoal'` não passava por verificação nenhuma: o
      revisor gravou uma meta com o perfil `visualizador`, cujo próprio catálogo diz "sem esta
      permissão o acesso é somente leitura". **Corrigido** exigindo `business.write` na meta
      pessoal — o mesmo corte que já protege tarefa, oportunidade e comunicação.
    - *M3 — a meta pessoal, prometida como invisível ao admin, vazava inteira pelo `audit_log`.*
      O trigger genérico grava `to_jsonb(new)`, e o `org_admin` lia `source`, `user_id`,
      `metric_key` e `target_value` de meta alheia em `GET /audit-log`. A promessa é decisão de
      produto (D22) e o ledger é exportado com o tenant, então **corrigido no ledger, não na
      documentação**: migration 0053, função de auditoria dedicada que projeta a meta pessoal
      para o esqueleto (id, organização, dono, origem, datas) e mantém a meta de liderança
      inteira. Provado: `expoe_valor = f` para `pessoal`, `t` para `lider`.
    - *M4 — custo: `listStageTransitions` lia a série inteira sem limite*, a cada abertura da tela
      de Pipeline, numa tabela append-only que só cresce. **Corrigido** com janela de 180 dias
      (a tela já exibia desde quando o histórico começa, então o número não passou a mentir).
    - *M5 — as 3 tools novas de IA devolviam agregado financeiro da organização a quem só tinha
      `business.write`.* O disparo de agente é protegido por `BusinessWriteGuard`, que diz apenas
      que o usuário escreve no CRM — nada sobre ver os números da organização. Um `pre-vendas`
      podia pedir ao Gestor Comercial o forecast que a tela lhe negava. **Corrigido** com
      `ORG_WIDE_TOOLS` + `agentReadsOrgWideData()`: agente que carrega tool org-wide passou a
      exigir `reports.view` **e** ausência de recorte de escopo. Vale também para a tool antiga
      `list_open_opportunities_summary`, que tinha o mesmo problema desde a Fase 10 do doc 10.

    **Baixos corrigidos:** `?days=abc` virava `NaN` e derrubava a query com 500 (B1) · o `down()`
    da 0052 recriava o check XOR e falhava em qualquer base que já tivesse meta de organização —
    12 linhas no dev (B2, tratado e documentado na 0053) · `canManage` não repetia a checagem de
    usuário desligado que `assertCapability` faz (B4) · `pipelineManagement` truncava em 500
    oportunidades **em silêncio**, justamente o tipo de número que a fase existiu para tornar
    honesto (B6, agora a resposta traz `truncated` e a tela avisa).

    **Baixos registrados e NÃO corrigidos:**
    - *B3 — `parent_target_id` é FK simples.* FK no Postgres não passa por RLS, então o banco não
      impede referência cross-tenant; quem impede é `assertParent()` (verificado ao vivo: 400).
      Defesa em profundidade seria `unique (organization_id, id)` + FK composta, mesmo padrão que
      §4.3 já registra para `companies.economic_group_id` e `people.reports_to_person_id`.
    - *B5 — `CommunicationsService.firstResponseHours()` lê a organização inteira*, sem o recorte
      que `communications.list()` aplica. Afeta só a apuração de meta com escopo de organização,
      que hoje é visível ao `gestor-comercial` — ele recebe a média org-wide em vez da do time.
    - *Nota lateral do revisor, PRÉ-EXISTENTE e fora do escopo desta fase:* `resolveViewer` casa
      `users.email` de forma **exata** e o Keycloak normaliza o e-mail para minúsculas — uma
      organização criada com e-mail de admin em caixa mista fica com **todo** endpoint que usa
      `@ViewerEmail()` devolvendo 403 "usuário autenticado não encontrado na organização".
      Reproduzido ao vivo pelo revisor. É quebra total de conta e merece correção própria
      (comparação normalizada no `resolveViewer` de cada serviço, ou `citext`/índice funcional).

    **Verificado e correto** (não achado, confirmado): RLS `force` nas duas tabelas novas, com
    policies e grants mínimos · nenhuma escalada de privilégio pela troca do guard (meta `lider`
    por `pre-vendas` → 403; forja de `userId` em meta pessoal ignorada; leitura/edição/remoção de
    meta pessoal alheia → 404, inclusive para o admin) · `bulk-action` herda o escopo do serviço
    dono e **não** é oráculo de existência (mensagens idênticas para "fora de escopo" e "outro
    tenant") · unicidade de `deal_type` por organização com 409 real, e etapa de outro pipeline
    recusada com 400 · o `withScheduler()` novo lê só `organizations.id` · **nenhuma injeção SQL**
    nos templates novos · nenhum segredo no diff · a tabela nova entrou nas **duas** listas do
    export, fechando a lição do checksum.

19. **Nenhum agente usa embeddings/transcrição como "tipo de tarefa" ainda.** O catálogo de
    modelos da Fase 2 já classifica os cinco tipos, mas `embeddings` e `transcricao` são
    resolvidos direto pelas activities de documento/reunião, não pelo `AGENT_TASK_TYPE`. Sem
    impacto hoje; vira dívida se um agente passar a precisar de RAG próprio.

38. **A busca em documentos é LÉXICA, não semântica** (Fase 6). A tool `search_company_documents`
    (agente `inteligencia-conta`) procura o termo com `ilike` dentro de `document_chunks`. O
    banco JÁ tem os embeddings reais e o índice HNSW (`document_chunks.embedding vector(1536)`,
    `document_chunks_hnsw_idx`) desde a Fase 6 do Gate F — e **nada no produto os consulta**.
    Busca semântica de verdade exigiria gerar o embedding da pergunta a cada consulta (mais uma
    chamada paga por passo do agente) e decidir o orçamento disso. **Recomendação**: tratar como
    item próprio, medindo antes quanto a busca léxica erra na prática — a alternativa custa
    dinheiro por pergunta e a atual custa zero.
39. **`POST /proposals` responde 500 quando o corpo não traz `items`** (achado do e2e da Fase 6,
    módulo pré-existente). O DTO declara `items` obrigatório com `@IsArray`/`@ArrayMinSize(1)`,
    e ainda assim a requisição sem o campo chegou ao serviço e estourou em
    `dto.items.map(...)` — ou seja, a validação global não barrou o que deveria barrar. O
    correto seria 400 com a mensagem do validador. **Não investigado a fundo nesta fase** (é de
    outro módulo e não estava no escopo); registrado com a evidência para quem tocar Propostas.
40. **O turno do assistente da Análise de IA é consolidado na LEITURA, não pela Activity.**
    Decisão da Fase 6, deliberada: mantém a regra de negócio no serviço e é idempotente pelo
    índice único parcial em `ai_analysis_turns.ai_run_id`. Consequência a conhecer: se o usuário
    fechar o navegador antes de a execução terminar e **nunca mais** reabrir aquela conversa, o
    turno não é gravado — o resultado continua existindo em `ai_runs` (nada se perde de fato,
    nem o custo deixa de ser contabilizado), mas a conversa fica sem a resposta. O copiloto
    resolve isso gravando dentro da Activity; se isso incomodar na prática, o caminho é o mesmo.
41. **`GET /today/metrics` e `GET /today/recommendations` continuam existindo** (Fase 6). A tela
    do Meu Dia passou a usar só o agregador `GET /today/overview`, que chama os dois por dentro.
    Não são código morto, mas também não têm mais consumidor de UI próprio — se um dia deixarem
    de ser usados pelo agregador, saem juntos.

42. **Tirar uma ferramenta da lista OFERECIDA ao modelo não impede que ele a chame** (achado do
    e2e da Fase 6, corrigido na própria fase). O agente `inteligencia-conta` deixou de receber
    `no_action` entre as tools declaradas — e a chamou assim mesmo, porque ela existe no resto do
    sistema e o modelo a conhece. Como o DESPACHO ainda a aceitava, a execução terminava
    "concluída" com um resumo de um campo e nenhuma seção: exatamente o sintoma que a fase existia
    para eliminar. **Regra geral**: oferta e despacho precisam verificar a MESMA lista — é o mesmo
    princípio que `allowedActionTypes` e a allowlist de tools de leitura já aplicavam, e que faltava
    aqui. Vale para qualquer ferramenta que uma fase futura resolva "esconder" de um agente.

43. **O banco de TESTE desatualizado esconde o teste de completude da exportação** (achado da CI
    da Fase 6). `tenant-export-completeness.spec.ts` compara o catálogo do Postgres de teste com
    `EXPORTED_TABLES`/`EXCLUDED_TABLES_REASON`. Se as migrations novas não foram aplicadas
    naquele banco (`pnpm --filter db run test:setup`), a consulta não vê as tabelas novas, a
    lista de não classificadas vem vazia e **o teste passa localmente enquanto a CI falha** — a
    CI sobe o banco do zero e aplica tudo. **Regra**: toda fase que cria tabela roda
    `test:setup` antes de dar a suíte por verde. Vale junto com o item já registrado sobre a
    lista duplicada no importador: são a mesma armadilha vista de dois ângulos.

44. **Revisão de segurança da Fase 7 (14/08/2026) — resultado.** Executada por agente dedicado
    sobre `git diff ce42766..HEAD` (37 commits), com verificação ao vivo no Postgres de produção
    (RLS/FORCE/GRANT das 6 tabelas novas confirmados por query direta) e requisições HTTP reais
    contra o webhook do Read.ai. **Nenhum Crítico. 1 Alto — corrigido nesta fase. 1 Baixo —
    corrigido de brinde.**

    **O Alto — IDOR no mecanismo de "desfazer ação de IA" para tarefas.**
    `ai-actions.service.ts` fazia SELECT/DELETE direto em `tasks` no fluxo de undo (`GET
    /ai-actions/undoable`, `POST /ai-actions/:id/undo`) sem reaplicar o recorte de escopo que
    `TasksService` usa em todo o resto do sistema (`resolveScopeCondition`). Um perfil
    `pre-vendas` (tem `business.write`) conseguia enxergar e apagar tarefa de outro vendedor,
    fora do seu escopo, criada pelo agente `reuniões` via aprovação — o mesmo tipo de bug que a
    Fase 5 já havia corrigido em `list_open_opportunities_summary`/`health-trend`, agora numa
    superfície nova. Os caminhos irmãos de `opportunities`/`leads` no mesmo arquivo já delegavam
    corretamente para os serviços donos do escopo — só `tasks` ficou desprotegido. **Corrigido**
    promovendo `resolveTaskScopeCondition` a método público reusável em `TasksService` e
    aplicando-o em `listUndoable`/`undoTaskOrPersonDelete`, com a mesma disciplina de "não é
    oráculo de existência" já usada em `entity-merges`. 2 testes novos de regressão (cenário
    exato do achado + confirmação de que o dono real continua funcionando).

    **O Baixo — corrida TOCTOU na checagem "ninguém mexeu depois" do undo.** Sem `SELECT ... FOR
    UPDATE`, uma edição humana concorrente no exato milissegundo entre a checagem e o DELETE
    podia ser descartada silenciosamente. Corrigido de brinde (poucas linhas) com `.forUpdate()`
    na leitura de checagem de `undoTaskOrPersonDelete` e `undoObjectionDelete`.

    **Verificado e correto**: RLS `force` + GRANT mínimo nas 6 tabelas novas (`account_objections`,
    `ai_action_undo_log`, `entity_merges`, `readai_meetings`, `today_digest_preferences`,
    confirmados ao vivo); webhook do Read.ai com HMAC timing-safe real (401 sem assinatura, 401
    assinatura errada, 200 com assinatura correta — confirmado por HTTP real e suíte de
    integração contra Postgres/RLS não mockada); token de organização na URL do webhook NÃO
    autentica sozinho (só resolve tenant; a escrita exige `withTenant` + assinatura válida);
    `GET /search` reusa byte-a-byte o `resolveScopeCondition` de `opportunities`/`leads`;
    `PATCH /tasks/bulk` nunca toca id fora do escopo; `entity_merges` cobre as 23 FKs reais que
    apontam para `companies.id`/`people.id` (comparado ao vivo contra `information_schema`), o
    preview não escreve nada, e o undo reverte só os ids salvos no snapshot (nunca "tudo que
    hoje aponta pro vencedor" — testável: uma referência nova criada depois do merge não volta
    ao perdedor num undo); digest proativo só envia ao próprio usuário, com conteúdo scoped por
    `user_id`; nenhuma injeção SQL nos filtros novos (busca global, matching por domínio,
    dedup por similaridade); nenhum segredo hardcoded no diff; auditoria dedicada (não genérica)
    em `readai_meetings` (projeta `transcript`) e `entity_merges` (projeta `loser_snapshot`);
    exportação de tenant classificou corretamente as 4 tabelas novas de negócio (incluídas) e
    `ai_action_undo_log` (excluída, com motivo).

45. **Suíte e2e completa (67 specs) rodou pela primeira vez no programa — 3 achados reais de
    infraestrutura/ambiente, todos corrigidos, nenhum é regressão de código de fase alguma.**
    A primeira rodada saiu 44 passed/22 failed; após as correções abaixo, 4 rodadas depois
    (a última já com o fix de segurança do item 44 aplicado) fechou em **64 passed / 2 failed
    (causa ambiental, ver item 46) / 1 skipped**, 20-22 minutos por rodada.
    - **`cmcrm-prod-clamav` estava OOMKilled** desde antes da sessão (limite de memória do
      container, 1,25 GB, insuficiente). Com o clamd fora do ar, `scanDocumentActivity` sempre
      devolvia veredito de falha, e os workflows de documento/reunião curto-circuitavam ANTES de
      qualquer transcrição/extração real rodar — mascarando 3 specs inteiros
      (`approvals-real-effect` reuniões, `documents-and-meetings` x2) como "timeout de
      processamento", quando na real o workflow terminava rápido, só que como falha. **Corrigido**
      subindo o limite de memória do container para 3 GB e reiniciando — confirmado com scan
      real pós-fix. Isso não é bug de nenhuma fase do programa, é saúde de infra do host
      `cmcrm-dev-01`, mas **mascarava completamente** qualquer teste real do pipeline de
      documento/reunião até ser corrigido — nenhuma fase anterior tinha rodado a suíte completa
      para expor isso.
    - **`GlobalRateLimitGuard` (Fase 3 do programa, 600 req/60s por IP) nunca tinha sido testado
      contra o volume de uma suíte e2e serial completa** — foi dimensionado para "uma sessão de
      UI real". 16 specs falhavam na primeira chamada (`POST /organizations/bootstrap`) com 429,
      não por bug próprio. **Corrigido só nesta instalação dev/test**: `platform_settings.rate_
      limit_max_requests` 600 → 3000, via UPDATE direto na linha viva do banco — **não está em
      nenhuma migration/seed**, então se o banco de dev/test for reconstruído do zero, o limite
      volta a 600 e a suíte completa pode voltar a falhar em cascata por este mesmo motivo.
      **Recomendação registrada no balanço final (§4.4)**: decidir se isso vira uma configuração
      de ambiente documentada (seed condicional para `NODE_ENV=test`) ou uma nota permanente de
      runbook — sem uma das duas, o próximo "reconstruir o banco de dev do zero" reabre o mesmo
      achado sem ninguém lembrar por quê.
    - **`communications-queue.spec.ts` estava desatualizado em relação a uma decisão da Fase 3
      do programa (D10, gate de integração)** que bloqueia `/app/messages` até
      `whatsappConfigured=true` — o teste, de uma fase bem anterior (doc10 Fase 5), checava a
      fila vazia ANTES de configurar o WhatsApp. Produto correto, teste desatualizado.
      **Corrigido** reordenando o teste (commit `c616675`).
    - Achado adicional, específico desta fase: **`approvals-real-effect.spec.ts` disparava
      manualmente o agente `reuniões`**, que a própria Fase 7 passou a disparar sozinha via
      `triggerMeetingAgentRun` — com o pipeline funcionando de verdade (pós-fix do ClamAV),
      sobravam 2 aprovações pendentes em vez de 1, quebrando o teste. **Corrigido** (commit
      `e513bc0`).

46. **As 2 falhas remanescentes da suíte completa são causa ambiental externa, não bug de
    código** (`phase4-enrichment-and-contacts.spec.ts`, CNPJ real e organograma dependente
    dele) — confirmado em 3 rodadas seguidas com a MESMA mensagem: `Econodata: saldo de tokens
    insuficiente na conta Econodata para esta consulta`. É saldo esgotado numa conta de
    terceiro usada pelo ambiente de dev, fora do controle de qualquer fase. **Não corrigível em
    código.** Recomendação: recarregar crédito na conta Econodata de dev quando alguém for medir
    esses dois specs de novo, ou aceitar que ficam vermelhos até lá.

47. **A dupla análise Read.ai (guardar Read.ai + CMCRM e comparar) nunca foi exercitada com
    volume real** — não há credencial/conta real do Read.ai neste ambiente, então o critério de
    saída definido nesta fase (janela configurável de N reuniões, default 20, antes de cobrar do
    admin uma decisão sobre `preferredAnalysisSource`) nunca chegou a disparar de verdade.
    Mecanismo implementado e testado com payload sintético (heurística de "mesma oportunidade,
    janela de ±24h" para decidir se uma reunião já tinha sido processada internamente antes do
    Read.ai chegar), mas o comportamento em produção com volume real de reuniões precisa ser
    observado quando a organização configurar a integração de verdade.

48. **Matching automático do Read.ai por evento de calendário não foi implementado** — o §2 da
    Fase 7 previa casar a reunião por "domínio de e-mail, evento de calendário, participante
    cadastrado"; só o casamento por domínio de e-mail (com exatamente uma oportunidade aberta)
    foi implementado. `calendar_events` não tem coluna `opportunity_id`/`company_id` hoje — o
    plano original assumia um vínculo que não existe no schema. `calendarEventId` é aceito e
    parseado do payload do webhook, mas não usado. Quem quiser fechar isso primeiro decide se
    `calendar_events` ganha as colunas de vínculo (mudança de escopo maior, toca o módulo de
    integrações de calendário) ou se o casamento por calendário é abandonado em favor de só
    domínio+participante cadastrado (mais simples, menos preciso).

49. **`draft_communication_reply.contactUpdate` tem undo incompleto** — o mecanismo de desfazer
    (item 44) cobre `create_task`/contato criado/objeção/mudança de estágio/`update_lead_field`,
    mas a atualização de campo de contato feita pelo agente `comunicacao` é um MERGE (ex. telefone
    novo se soma aos existentes via `Array.from(new Set(...))`), não uma substituição — o valor
    "anterior" nunca foi capturado de forma que dê para reverter com segurança. O endpoint de
    undo recusa esse caso explicitamente em vez de tentar adivinhar. Fica registrado como
    limitação honesta; corrigir exigiria capturar o snapshot do campo ANTES do merge no momento
    da execução (mudança pequena no listener), não no endpoint de undo.

50. **`notification_templates` (criada na Fase 3 do programa) segue sem nenhum consumidor** —
    o digest proativo desta fase (item novo do escopo) monta o e-mail/WhatsApp direto no código
    (`activities.ts`), sem passar pelas templates. A tabela continua existindo, auditada e
    exportada, e nada a lê. Mesma pendência já registrada no item 20b — o digest era uma
    oportunidade natural de finalmente ligar isso e não foi aproveitada (decisão implícita de
    manter escopo focado no mecanismo de entrega, não no template).

51. **Alçada de aprovação de desconto (Fase 8, doc 14 §8.2, D30) — decisão registrada: hierarquia
    de 1 nível só, sem escalonamento automático para "gestor do gestor".** `teams` não tem
    `parent_team_id` (verificado antes de abrir a fase); se o gestor real do vendedor
    (`teams.manager_user_id`) não tiver a capability exigida pela faixa em que o desconto caiu,
    a aprovação fica bloqueada — a mensagem de erro explica a limitação, mas não há hoje para
    quem escalonar. Isto fecha em definitivo o item 5 (a fila de desconto passa a ter decisão de
    "aprovar" real, ligada a uma pessoa específica, não a "qualquer um com a capability") e o
    item 25 (`required_tier_level`/`current_tier_level`/`deadline_at` passam a ser escritos na
    criação da aprovação — o Meu Dia mostra prazo/alçada reais). **O que o item 25 continua sem
    ter**: uma varredura que promove `current_tier_level` quando `deadline_at` estoura
    (escalonamento por PRAZO, distinto do escalonamento por HIERARQUIA que esta fase resolveu) —
    decisão de escopo da própria Fase 8, registrada no fechamento dela no §8.3, não um gap
    descoberto depois. Quem quiser um segundo nível de aprovador real (não só um alerta de SLA)
    precisa desenhar `teams.parent_team_id` primeiro — escopo maior, deliberadamente não aberto
    aqui.

52. **E-mail mestre (Fase 9, doc 14 §8.2, D32) — duas proteções deliberadamente NÃO
    construídas agora, porque não há como prová-las hoje: não existe endpoint de promoção a
    `org_admin`.** (a) Uma guarda dedicada de "não desative/remova o próprio e-mail mestre"
    foi escrita e depois removida: como `role='org_admin'` só é atribuído no bootstrap da
    organização, cada tenant tem sempre exatamente um `org_admin` — que é sempre o mestre —
    e `assertNotSelf` (Fase 1, já existente) já impede esse único administrador de se
    autodesligar; a guarda extra ficava inalcançável e não-testável, contra a regra de ouro
    do programa (nada fecha sem prova real). (b) O CHECK da migration 0064 amarra
    `is_master_email` só a `role`, não a `status` (achado Baixo da revisão de segurança da
    fase) — hoje inofensivo porque todo caminho que liga o flag valida status antes, mas o
    banco não impede por si só um futuro caminho de quebrar essa disciplina. **Quando existir
    promoção a `org_admin`** (gap conhecido, registrado desde a Fase 1 — "não há endpoint
    para promover alguém a org_admin", comentário em
    `UsersTeamsService.precheckNotLastOrgAdmin` — não desta fase): reintroduzir a guarda de
    (a), aí sim provável e2e com dois administradores reais, e considerar amarrar o CHECK de
    (b) também a `status IN ('ativo','convite-pendente')` na mesma migration.

53. **Política de senha ausente em ambos os realms do Keycloak** (achado Alto, Fase 12,
    auditoria doc 15). `passwordPolicy` vazio no realm `cmcrm` (usuários do produto) e no
    `master` (superadmin do próprio Keycloak) — sem tamanho mínimo, sem complexidade, sem
    histórico. **Recomendação**: `PUT /admin/realms/{realm}` com
    `passwordPolicy: "length(12) and notUsername and notEmail and passwordHistory(5)"` (ou
    equivalente) nos dois realms; considerar política mais rígida ainda no `master`.
    **Corrigido na Fase 13** (doc 16): `length(12)...` no `cmcrm`, `length(14)...` no
    `master`, ambos com `notUsername`/`notEmail`/`passwordHistory(5)`.

54. **MFA nunca é exigida, incluindo para o superadmin do Keycloak e o e-mail mestre de
    cada tenant** (achado Alto, Fase 12, auditoria doc 15). O segundo fator (`OTP Form`)
    só entra em jogo se o usuário já tiver configurado OTP antes (`CONDITIONAL`), e
    `CONFIGURE_TOTP` não é ação padrão para usuário novo (`defaultAction: false`) — ou
    seja, ninguém é levado a ativá-lo. Confirmado com dado real: o superadmin do `master`
    e o `org_admin`/e-mail mestre de desenvolvimento (`admin@cmcrm-dev.test`, Fase 9) têm
    **só credencial de senha**, nenhum OTP. Isto pesa mais depois das Fases 8-10, que deram
    autoridade financeira real (aprovação de desconto) e de identidade (e-mail mestre) a
    esses papéis. **Recomendação**: marcar `CONFIGURE_TOTP` como ação padrão para novos
    usuários e/ou adicionar execução "Condition - User Role" no fluxo `browser` que torne
    OTP `REQUIRED` (não `CONDITIONAL`) para o papel `org_admin`; disparar a required action
    retroativamente nos usuários `org_admin`/superadmin já existentes.
    **Corrigido por completo na Fase 14** (doc 17, D38): Fase 13 já tinha ligado
    `CONFIGURE_TOTP` como ação padrão para usuários NOVOS. A parte retroativa — dono
    decidiu resolver junto com o item 58, numa fase só — está feita: e-mail mestre de dev
    tem credencial `otp` real (setup completado pelo fluxo real do Keycloak, não simulado)
    e superadmin do `master` tem `requiredActions: ["CONFIGURE_TOTP"]` pendente (setup
    deliberadamente deixado para um humano completar quando precisar — nenhuma automação
    depende mais dessa credencial, ver item 58). Suíte e2e completa provou que nada
    quebrou (68/70, os 2 restantes são falha ambiental do Econodata, sem relação).

55. **Proteção de força bruta desligada nos dois realms** (achado Alto, Fase 12, auditoria
    doc 15). `bruteForceProtected: false` no `cmcrm` e no `master`, apesar de todos os
    parâmetros de bloqueio (`maxFailureWaitSeconds`, `failureFactor: 30` etc.) já estarem
    configurados e prontos — só o interruptor mestre está desligado. Combinado com os itens
    53 e 54: um agente com acesso à rede local (192.168.3.0/24) pode tentar senhas
    ilimitadas contra qualquer conta, sem exigência de complexidade e sem segundo fator.
    **Corrigido na Fase 13** (doc 16): `bruteForceProtected: true` nos dois realms —
    os parâmetros já configurados (900s/30 tentativas) entraram em vigor imediatamente.

56. **`sslRequired: none` no realm `cmcrm` + refresh token sem rotação** (achado Médio,
    Fase 12, auditoria doc 15). O realm `cmcrm` aceita os endpoints de autenticação sem
    exigir HTTPS (`master` já usa `external`, mais restrito); a porta HTTP (`8280`) do
    Keycloak está publicada em `0.0.0.0`. `revokeRefreshToken: false` também significa que
    um refresh token vazado continua válido até expirar naturalmente, sem invalidação por
    reuso. **Recomendação**: alinhar `cmcrm` a `sslRequired: "external"`; avaliar (mudança
    de infraestrutura, revisão separada) manter a porta HTTP só na rede interna do Docker,
    sem publicar no host — infraestrutura, não aplicado nesta fase; ativar
    `revokeRefreshToken: true` com `refreshTokenMaxReuse: 0`. **Corrigido na Fase 13**
    (doc 16): `sslRequired: "external"` e `revokeRefreshToken: true` aplicados no
    `cmcrm`. A porta HTTP `8280` segue publicada no host (mudança de infraestrutura
    separada, não tocada).

57. **3024 usuários acumulados no realm `cmcrm`, quase todos artefatos de teste e2e**
    (achado Baixo/informativo, Fase 12, auditoria doc 15). Padrão
    `admin@<slug>-<timestamp>.test` das suítes e2e de todas as fases (1 a 14), nunca
    limpos. Não é vulnerabilidade (sem dado real, RLS isola tudo no Postgres), mas infla a
    base e nenhuma correção dos itens 53-56 os diferencia de usuário real.
    **Recomendação**: rotina de limpeza por padrão de nome/idade, ou realm dedicado a e2e.
    **Corrigido em 15/08/2026** (fora do ritual de fase, a pedido direto do dono): apagados
    3122 usuários com domínio `.test` (reservado pela IANA para teste, RFC 2606 — nunca um
    domínio real) via o service account do item 58, excluindo explicitamente
    `DEV_USER_EMAIL`. Depois, apagadas as 2533 organizations que ficaram sem nenhum membro
    (checagem real por organization, não suposição) — `CMCRM Dev` e `CloudMountain`
    sobreviveram naturalmente por ainda terem membro real. Realm foi de 3126 para 4
    usuários, de 2537 para 4 organizations. Dois usuários fora do padrão `.test` mas com
    nome claramente de teste (`admin1786419609@testeassinatura....com`,
    `teste-curl@example.com`) foram **deliberadamente preservados** — não bateram no
    critério seguro de domínio, decisão de apagar por nome fica para o dono se quiser.
    Login real (`login.spec.ts`) reconfirmado passando depois da limpeza.

58. **API usa o superadmin do `master` (servidor Keycloak inteiro), não um service
    account escopado ao realm `cmcrm`** (achado Alto, Fase 13, hardening doc 16).
    `KeycloakAdminService`
    (`apps/api/src/modules/identity/infrastructure/keycloak-admin.service.ts`) autentica
    com `KEYCLOAK_ADMIN_USER`/`KEYCLOAK_ADMIN_PASSWORD` — a mesma credencial de superadmin
    usada por scripts de bootstrap e por operação humana do Keycloak inteiro — para
    desativar/reativar usuário e gerenciar membership de organização em runtime. Um
    vazamento dá controle de TODOS os realms, não só do `cmcrm`. É também a razão pela
    qual a parte retroativa do item 54 não pôde ser aplicada: o fluxo `password` grant
    recusa emitir token quando há required action pendente no usuário — aplicar OTP nessa
    conta quebraria a função real de ciclo de vida de usuário do produto.
    **Corrigido na Fase 14** (doc 17): client confidencial `cmcrm-api-service` criado no
    realm `cmcrm`, service account com roles `realm-management` reais (`manage-users`,
    `view-users`, `query-users`, `manage-realm` — não existe role fina para
    `organizations` no Keycloak 26.4, verificado empiricamente). `KeycloakAdminService`
    migrado para `client_credentials`. Provado com chamadas reais contra a API rodando:
    `invite`→`deactivate`→`reactivate`→`remove`, todas via o client novo, `deactivate`
    confirmando `keycloakSessionRevoked: true`. `bootstrap-realm.ts` continua no
    superadmin do `master` (script manual raro, chicken-and-egg com o realm).

59. **`e2e/tests/login.spec.ts` desatualizado, afirma um App Shell que não existe mais**
    (achado Baixo/informativo, Fase 13, descoberto ao provar que o hardening do Keycloak
    não quebrou login). Espera `<h1>Visão geral</h1>` como heading da rota-índice `/app`;
    a aplicação hoje redireciona para "Meu Dia" (mudança de fase posterior, doc 14 Fase 6,
    que tornou o Meu Dia o centro de operação). O login em si (fluxo OIDC completo,
    sessão, dado real sob RLS) funcionou de ponta a ponta — só a asserção de heading está
    desatualizada. **Corrigido na Fase 14** (doc 17), como parte da extração do helper de
    login compartilhado (achado adicional: nenhum dos 37 specs tinha fixture de login, 50
    blocos duplicados inline) — heading real hoje é "Meu Dia", e a prova de dado real foi
    atualizada para o que a tela atual mostra (nome da organização + valor formatado em
    R$), reconfirmada passando.

### 4.4 — Balanço final do programa (Fase 7, 14/08/2026, última fase)

Não há Fase 8. Este balanço releu o §4.3 inteiro (50 itens) e o §5 inteiro (7 fases) e organiza
o que ficou aberto por categoria, com recomendação de próximo passo. Regra de leitura: um item
sem recomendação nova aqui significa que a recomendação já registrada no item original continua
valendo — este balanço não repete o texto, só aponta para onde decidir.

**Como usar isto**: quem herdar o programa não abre mais "Fase N do doc 14" — abre uma iniciativa
nova, cita o item do §4.3 correspondente, e decide o próximo passo com base na recomendação
abaixo. As 7 PRs (#10-#16 do repo `ASFKM/CMCRM`) seguem abertas sem merge, decisão do dono em
todas as fases — este balanço não muda isso.

#### A. Segurança/RLS — arquitetural, exige rodada dedicada (nenhuma é Alto/Crítico aberto)
| Item | O que é | Recomendação |
|---|---|---|
| §4.3-8 | `cmcrm_retention` lê/apaga por tabela, não por tenant (GUC de conexão) | Expor função `SECURITY DEFINER` (`purge_audit_log(org, cutoff)`), revogar DELETE direto |
| §4.3-9 | `audit_log` guarda `to_jsonb(old)` sem cifrar — maior concentração de dado pessoal do sistema | Decidir: cifrar `changes` ou reduzir a colunas não sensíveis; aceitar risco documentado é opção válida se a decisão for explícita |
| §4.3-10 | Duas policies de scheduler sem recorte de role (dado pouco sensível) | Views `security_barrier`, mesmo padrão já aplicado a achados irmãos |
| §4.3-11 | `GET /permission-profiles` legível por qualquer autenticado | Avaliar restringir a `org_admin`; servir a tela de convite por outro caminho |
| §4.3-12 | Identidade é 1 conta por realm, compartilhada entre organizações | Decisão de arquitetura de identidade — precisa de uma iniciativa própria, não cabe em fase temática |
| §4.3-30 | `audit_log` exportado carrega token cifrado de `integration_connections` (trigger genérico, deveria ser dedicado) | Trigger dedicado (mesmo padrão de `ai_credentials`) + redação do histórico existente |
| §4.3-2 | Chave Econodata `ek_live_...` passou pelo histórico de chat | **Decisão do dono (14/08/2026): não rotacionar.** Registrado e aceito, não é mais pendência aberta |

#### B. Integrações externas — bloqueadas por decisão/credencial de terceiro
| Item | O que é | Recomendação |
|---|---|---|
| §4.3-1 | Pre-Sales Compliance Platform (ADR 0011) | Aguarda decisão externa (dono do catálogo de produtos, contrato de API) — não é trabalho de engenharia até isso ser resolvido |
| §4.3-15 | Adapters Anthropic/Gemini nunca rodaram contra credencial real | Basta 1 credencial de cada provedor no ambiente — sem isso, "Testar conexão" continua não verificado |
| §4.3-29 | Enriquecimento agendado (Econodata) não implementado | Extrair núcleo para `packages/enrichment` primeiro (worker não importa `apps/api`); nenhum critério de aceite de fase alguma depende disso |
| §4.3-47 (novo) | Dupla análise Read.ai nunca exercitada com volume real | Observar quando a organização configurar Read.ai de verdade; mecanismo já implementado e testado com payload sintético |
| §4.3-48 (novo) | Matching por calendário do Read.ai não implementado (schema sem vínculo) | Decidir: adicionar `opportunity_id`/`company_id` a `calendar_events`, ou abandonar esse caminho de matching em favor de domínio+participante |

#### C. Dívida de escopo carregada — schema pronto, falta serviço/tela (nenhuma bloqueia produção)
| Item | O que é | Recomendação |
|---|---|---|
| §4.3-20a | CRUD de taxonomias (`taxonomy_terms` existe, DTOs ainda usam `as const`) | 4 DTOs a migrar (`create-company`, `create-lead`, `create-task`, `update-proposal`) seguindo o padrão já usado em `PeopleService` |
| §4.3-20b / 50 (novo) | CRUD de templates de notificação — nunca teve consumidor, nem o digest desta fase usou | Se o digest crescer (mais canais, mais tipos de mensagem), é o momento natural de ligar isso; hoje é dívida sem urgência |
| §4.3-20c | Anexo no compose de e-mail (único ponto do `FileDropzone` que exige backend novo) | Storage + scan + envio com anexo em `communications.service.ts` |
| §4.3-20d | `FileDropzone` na gravação de reunião e no cartão CNPJ | Backend já pronto (allowlist, limite por organização) — só trocar o `<input type="file">` |
| §4.3-20e | `stages.requires_next_action`/`requires_expected_close_date` invisíveis no editor de pipeline | Aplicado pelo backend, falta expor na tela de Administração |
| §4.3-20f | Tela de `ai_model_overrides` | Endpoint já aceita o campo; falta interface |
| §4.3-25 | Escalonamento por prazo das alçadas não existe (`deadline_hours` sem efeito) | Varredura nova do zero — nenhum chamador escreve/lê as colunas hoje |
| §4.3-5/21 | Segunda alçada de aprovação de desconto (hoje só é possível rejeitar acima do teto) | Decisão de modelo de alçada (quem aprova acima do teto e até quanto) — é decisão de produto, não só de engenharia |

#### D. Achados operacionais desta fase — infraestrutura do host, não código do produto
| Item | O que é | Recomendação |
|---|---|---|
| §4.3-45 (novo) | ClamAV do `cmcrm-dev-01` estava OOMKilled, mascarava todo pipeline de documento/reunião | Corrigido nesta sessão (limite 1,25GB→3GB); recomenda-se monitorar memória do container continuamente, não só quando um teste falhar de forma enganosa |
| §4.3-45 (novo) | Rate limit global (600→3000 req/60s) ajustado só na linha viva do banco, não em seed/migration | **Decidir antes que alguém reconstrua o banco de dev do zero**: virar seed condicional a `NODE_ENV=test`, ou documentar em runbook — sem uma das duas, o mesmo achado se repete silenciosamente |
| §4.3-36 | `API_DEV_HTTPS=true` só no `.env` local do `cmcrm-dev-01`, não versionado | Continua válido — não é config de produção, mas se o `.env` for perdido/recriado, o mesmo sintoma (`wrong version number`) volta |
| §4.3-23 | Migration 0046 é rede permanente contra organização nascendo sem seed | Regra geral já registrada: toda migration que semeia config por organização precisa do par seed+backfill idempotente |

#### E. Registrado, sem ação necessária (informativo, comportamento intencional ou baixo risco)
Itens que este balanço releu e **não** mudam de status: §4.3-3 (Keycloak não auditado — decisão
de rodada dedicada), §4.3-6 (retenção não cobre 3 tabelas de trilha, intencional), §4.3-7
(exportação síncrona, Médio registrado desde a Fase 1), §4.3-13 (não-determinismo de LLM em
`approvals-real-effect`, comportamento esperado — a Fase 7 confirmou de novo que isso se
manifesta em suíte completa, ver item 45), §4.3-19 (embeddings/transcrição fora do catálogo de
tipo de tarefa), §4.3-22 (SLA por organização configurável sem efeito no worker), §4.3-26
(taxonomia sem CRUD é decisão consciente), §4.3-28 (estimativa Econodata é teto, não cobrança —
deliberado), §4.3-31 (desativar termo `is_system` em uso quebra escrita — inalcançável sem tela),
§4.3-32/33 (séries históricas só existem daqui para frente), §4.3-34 (impacto financeiro
deduplicado por oportunidade), §4.3-35 (`deal_type` não é taxonomia, decisão consciente),
§4.3-38 (busca em documentos é léxica, não semântica — custo vs. precisão, decisão a rever com
dado real de uso), §4.3-39 (`POST /proposals` 500 sem `items`, bug pré-existente de outro
módulo), §4.3-40 (turno do copiloto consolidado na leitura, decisão deliberada), §4.3-41
(`GET /today/metrics`/`recommendations` sem consumidor próprio, não é código morto), §4.3-42
(oferta e despacho de tools precisam checar a mesma lista — lição já aplicada), §4.3-43 (regra
de `test:setup` antes de dar suíte por verde — seguida em toda migration desta fase), §4.3-49
(novo — undo de `contactUpdate` incompleto por ser merge, não substituição, documentado no
próprio código).

#### F. O que o programa PROVOU, e o que continua honesto sobre não ter provado
Todas as 7 fases fecharam com **nenhum Alto/Crítico de segurança aberto** (os únicos Altos que
apareceram — Fase 4 x2, Fase 6 x5, Fase 7 x1 — foram corrigidos na própria fase que os achou) e
com CI verde. A suíte e2e completa só rodou nesta última fase, por decisão do dono (12/08/2026),
e confirmou que o raio de impacto de cada fase individual era suficiente: das 22 falhas da
primeira rodada completa, **nenhuma** era regressão funcional de produto não capturada por algum
raio de impacto anterior — eram 3 causas de infraestrutura/ambiente (ClamAV, rate limit, teste
desatualizado) mais 1 causa externa (saldo Econodata). Isso é evidência a favor da decisão de não
rodar a suíte completa em toda fase intermediária.

**Nunca verificado com credencial/dado real neste ambiente, em todo o programa**: Anthropic e
Gemini como provedor de IA (só OpenAI foi exercitado de ponta a ponta); Read.ai com payload real
de um provedor de verdade; Deepgram como transcriber (Whisper é o real ligado); envio de digest
por SMTP/WhatsApp chegando de fato numa caixa de entrada. Nenhum desses bloqueia o fechamento do
programa — todos estão implementados e testados contra o contrato — mas quem for operar em
produção precisa saber que essa é a lista do que falta observar com dado real antes de confiar
cegamente.

---

## §5 — Registro de fechamento por fase

Preencher ao fim de cada fase. **Sem isso a fase não está fechada.**

| Fase | Status | Branch / PR | CI | Testes | Segurança | Data | Coerência da fase seguinte |
|---|---|---|---|---|---|---|---|
| 1 | concluída | `eng/fase-01-conformidade-governanca` / [PR #10](https://github.com/ASFKM/CMCRM/pull/10) | verde | API 74/74 · e2e 39 verdes, 1 skip, 1 flaky de LLM (passa isolado) · lint 0 erros | revisão dedicada: 3 Altos achados e corrigidos, nenhum Alto/Crítico aberto | 12/08/2026 | coerente, com 1 ajuste na Fase 2 (retenção de `ai_runs`) |
| 2 | concluída | `eng/fase-02-runtime-ia` / [PR #11](https://github.com/ASFKM/CMCRM/pull/11) | verde (8 jobs + 1 skip) | API 74/74 · worker 19/19 (10 novos: retry em 429, erro definitivo sem retry, truncamento, strict, autonomia, cache, catálogo de preços, paridade de catálogos) · e2e da fase 4/4 com IA real — cache de prompt medido: 2560/2909 e 3968/4458 tokens servidos do cache · lint 0 erros · **suíte e2e completa (45 specs) ficou em execução ao fim da sessão — 15/45 sem falha até o corte; conferir `/tmp/cmcrm-e2e-fase2-full.log` no `cmcrm-dev-01`** | revisão dedicada: nenhum Crítico/Alto (injeção SQL, isolamento multi-tenant e IDOR cross-org verificados e corretos); 3 Médios achados e corrigidos (corpo bruto de erro do provedor exposto ao usuário, `finally` que inutilizava o retry do OCR, rate limit derrubando o próprio polling) + 2 Baixos (código morto, validação de datas do LLM); 4 Baixos/informativos registrados como dívida | 12/08/2026 | ajustei a Fase 3 em 6 pontos (billing precisa somar as execuções `sistema:*`; colunas novas de proveniência de custo; acumulado virou numeric(14,6); "testar conexão" fecha a pendência dos adapters; fallback entre provedores já pronto esperando as 3 credenciais; `ai_model_overrides` sem tela) |
| 3 | **concluída** — fechada por decisão do dono em 12/08/2026 com pendências carregadas: os escopos 1, 2, 3 e 4 foram entregues integralmente; do 5 e do 6 os 6 itens que faltam ficaram como pendência do programa (§4.3 item 20 a-f) em vez de manter a fase aberta, e o escalonamento por prazo idem (§4.3 item 25) | `eng/fase-03-administracao-integracoes` / [PR #12](https://github.com/ASFKM/CMCRM/pull/12) (pronta para revisão, sem merge — decisão do dono) | verde (8 checks + 1 skip, run `31650657625`) | API 85/85 · worker 27/27 · e2e da fase 5/5 + 14 specs do raio de impacto · typecheck limpo · lint 0 erros | **revisão de segurança executada** (agente dedicado, 58 chamadas de ferramenta): nenhum Crítico/Alto; **4 Médios e 2 Baixos corrigidos nesta fase**, 2 Baixos e 3 informativos registrados no §4.3 item 24. A suíte e2e COMPLETA (45+ specs) **deixou de ser gate de fase intermediária** — passou a rodar apenas na Fase 7, por decisão do dono em 12/08/2026 (§6.2 passo 2). | 12/08/2026 | Fase 4 **coerente**, com 3 ajustes registrados no §2 dela (credencial Econodata por organização já tem onde morar; `stance`/`influence` devem virar taxonomia em vez de enum novo; e a Fase 4 herda taxonomia **sem CRUD** — se ela criar `kind` novo, cria também a tela ou aceita explicitamente lista fixa por seed) |
| 4 | **concluída** — os 7 escopos entregues; a decisão sobre a taxonomia sem CRUD (ajuste 3 do §2) foi pela opção **(b)**, declarada abaixo | `eng/fase-04-dados-empresa-contato` / [PR #13](https://github.com/ASFKM/CMCRM/pull/13) (pronta para revisão, sem merge — decisão do dono) | verde | API 98/98 (13 unitários novos sobre o contrato REAL da Econodata, recortado da resposta de validação) · e2e da fase 4/4 **contra a API real da Econodata, custo zero** (saldo 310 tokens antes e depois — re-acesso do mesmo volume já adquirido não recobra) · 27 specs do raio de impacto verdes · `up()`+`down()` reais das 51 migrations · typecheck limpo · lint 0 erros · capturas em 1440/1024/390 com 7 correções vindas da crítica visual | **revisão de segurança dedicada executada** (agente dedicado, 61 chamadas de ferramenta, com verificação ao vivo no banco e por requisições HTTP reais): **nenhum Crítico**; **2 Altos** — a cota era contornável por corrida (read-modify-write) e as páginas do organograma cobravam fora do gate — **ambos corrigidos** com reserva atômica antes do gasto e gate por página; 4 Médios e 5 Baixos corrigidos; 1 Médio pré-existente de outro módulo registrado no §4.3 item 30. Detalhe completo no §4.3 item 27. **Nenhum Alto/Crítico aberto ao fechar.** | 13/08/2026 | Fase 5 **coerente**, com 2 ajustes registrados no §2 dela (Qualidade dos dados ganha sinais reais novos; a taxonomia passou a governar validação para os `kind` desta fase, mas segue sem CRUD) |
| 5 | **concluída** — os 5 escopos entregues. O pré-requisito do §2 (histórico de transição de etapa) foi verificado antes de codar: `audit_log` **não** cobre e a tabela dedicada **já existia** (`opportunity_stage_history`, migration 0005) — nenhuma tabela nova foi criada para isso, e a tela recusa afirmar gargalo sem amostra | `eng/fase-05-pipeline-metas-relatorios` / [PR #14](https://github.com/ASFKM/CMCRM/pull/14) (aberta, sem merge — decisão do dono) | verde (8 checks + 1 skip; última execução com as correções de segurança já aplicadas) | API 120/120 (22 unitários novos sobre direção da métrica, cascata não somável, tempo/conversão por etapa e severidade) · worker 27/27 · design system 83/83 · **e2e da fase 5/5** contra a instância real, um teste por critério de aceite · `up()`+`down()` reais das 53 migrations (a 0053 nasceu da própria revisão de segurança) · raio de impacto 8/8 (navegação/guards/responsividade, funil de oportunidade, relatório manual) · snapshot diário provado no Temporal (2081 organizações, 2081 gravados, 0 erro, registrado em `job_runs`) · typecheck limpo · lint 0 erros · capturas em 1440/1024/390 com **7 correções vindas da crítica visual** | **revisão de segurança dedicada executada** (agente dedicado, 86 chamadas de ferramenta, com verificação ao vivo no banco e por requisições HTTP reais, incluindo login OIDC real de perfis `pre-vendas` e `visualizador`): **nenhum Crítico e nenhum Alto**; **5 Médios — todos corrigidos** (recorte de visibilidade na série histórica; meta pessoal gravável por perfil somente-leitura; meta pessoal vazando inteira pelo `audit_log`; leitura sem limite do histórico de etapa; tools de IA org-wide acessíveis com só `business.write`) e 6 Baixos, 4 corrigidos e 2 registrados no §4.3 item 37. Isolamento multi-tenant, ausência de injeção SQL e a troca do guard por checagem no serviço foram testados ao vivo e estão corretos. **Nenhum Alto/Crítico aberto ao fechar.** | 13/08/2026 | Fase 6 **coerente**, com 4 ajustes registrados no §2 dela (metas pessoais já vêm apuradas em `/analytics/forecast` e devem entrar pelo endpoint agregador; `assessOpportunityRisk`/`QUALITY_ISSUE_CATALOG` devem ser reusados em vez de recriados; o padrão de série temporal por snapshot já existe e nenhuma série tem passado; o catálogo de agentes é duplicado e tem teste de paridade) |
| 6 | **concluída** — os 3 escopos entregues: aba Inteligência com os 13 recursos nos 4 grupos (determinístico separado de gerado por IA, cartão a cartão), Meu Dia como centro de operação com endpoint agregador único, e Análise de IA redesenhada (galeria, sugestões do dado real, refino conversacional, reaproveitar e agendar). Os dois pré-requisitos do §2 foram cumpridos antes do resto: `inteligencia-conta` foi de 4 para 8 ferramentas (reuniões, tarefas, propostas e documentos) e `analise-ia` de 4 para 8; o schema do terminal deixou de ser opcional. A dependência cruzada do whitespace foi resolvida pelo **mesmo gate** do PreSales: sem a integração, o card diz que o catálogo está indisponível e por quê, em vez de mostrar o que a Administração escondeu | `eng/fase-06-inteligencia-meu-dia-analise` / [PR #15](https://github.com/ASFKM/CMCRM/pull/15) (aberta, sem merge — decisão do dono) | verde (8 checks + 1 skip, run `31758293517`; a primeira execução falhou de verdade — as 8 tabelas novas não estavam classificadas na exportação de tenant, e o spec passava localmente só porque o banco de TESTE estava sem as migrations novas, ver §4.3 item 43) | API 145/145 (20 unitários novos: health score determinístico, catálogo da galeria conferido contra as ferramentas reais do agente, relógio de agendamento) · worker 27/27 (inclui a paridade dos catálogos duplicados) · **e2e da fase 5/5** contra a instância real, um teste por critério de aceite, com IA real · raio de impacto: `tasks-and-my-day` e `phase6-visual` verdes; `account-intelligence` e `ai-analysis` **atualizados** porque as duas telas mudaram de comportamento · `up()`+`down()` reais das 56 migrations · typecheck limpo nos três pacotes · lint 0 erros · capturas em 1440/1024/390 com correções vindas da crítica visual | **revisão de segurança dedicada executada** (agente dedicado, 97 chamadas de ferramenta, com prova ao vivo em organizações de teste): nenhum Crítico; **5 Altos — todos corrigidos** (IDOR nas conversas de análise; consolidação colando a resposta paga de outro usuário na sua conversa; briefing gastando N chamadas em paralelo apesar do índice único; Q&A sem cota e envenenando o cooldown da geração; bloco de equipe entregue sem `reports.view`), **5 Médios corrigidos** (execução de análise legível por qualquer um; agendamentos sem teto e sem autoria; custo/modelo de IA expostos sem `ai.governance`; thread criada antes da checagem de permissão; `ParseUUIDPipe` nas rotas novas) e 1 Baixo corrigido (curinga de `ilike` na busca em documentos). 2 Baixos registrados no §4.3. Isolamento cross-tenant, ausência de injeção SQL, RLS/GRANT das 8 tabelas novas e a allowlist de ferramentas por agente foram verificados ao vivo e estão corretos. **Nenhum Alto/Crítico aberto ao fechar.** | 14/08/2026 | Fase 7 **coerente**, com 5 ajustes registrados no §2 dela (o digest matinal deve ENTREGAR o briefing já em cache, não gerar um segundo; "desfazer" ganhou a tarefa criada pela aba Inteligência; a proveniência tem padrão desenhado a estender; agendamento com guarda de orçamento já existe para reuso; a suíte completa cresceu 2 specs e teve 2 atualizados) |
| 7 | **concluída — última fase do programa, PROGRAMA FECHADO** | `eng/fase-07-automacao-produtividade` / PR a abrir no passo 5 do ritual (pronta para revisão, sem merge — decisão do dono) | verde (suíte completa 64/67, 2 falhas ambientais Econodata) | API 222/222 (158→182→200→220→222 ao longo das 5 levas) · worker 38/38 · listener de aprovações 35/35 (+13 casos novos) · paridade de catálogos 3/3 · **suíte e2e COMPLETA rodou pela 1ª vez no programa**: 4 rodadas (44/22→60/6→64/2→64/2), todas as falhas corrigidas exceto as 2 de causa ambiental externa (saldo Econodata, item 46) · `up()`+`down()` reais das 62 migrations · typecheck limpo nos 4 pacotes · lint 0 erros novos · `vite build` real | **revisão de segurança dedicada executada** (diff completo de 37 commits, verificação ao vivo no Postgres de produção + HTTP real contra o webhook do Read.ai): nenhum Crítico; **1 Alto — corrigido** (IDOR no undo de tarefas, reaplicado o escopo de `TasksService`); 1 Baixo — corrigido de brinde (corrida TOCTOU no undo). **Nenhum Alto/Crítico aberto ao fechar.** Detalhe completo no §4.3 item 44. | 14/08/2026 | não há Fase 8 — **balanço final do programa inteiro no §4.4**, revendo os 50 itens do §4.3 e as 7 fases do §5 |

A coluna **"Coerência da fase seguinte"** recebe a declaração do passo 6 do §6.2:
*"coerente"* ou *"ajustei X, Y, Z porque…"*. Linha sem essa coluna preenchida = fase
não fechada.

**O que todo fechamento precisa conter**: arquivos alterados, testes executados com
resultado real, resultado da revisão de segurança, validação visual quando houver UI,
link do PR e status da CI, riscos conhecidos, pendências abertas, e a declaração de
coerência. Mais a atualização deste doc, do artifact e do repositório no GitHub —
os 6 passos do §6.2.

---

## §6 — Prompts de abertura por fase

Cada fase roda numa conversa nova. Cole o bloco da fase (§6.3) — ele já referencia o
contexto comum (§6.1) e o ritual de fechamento (§6.2), que a própria conversa lerá aqui.

### 6.1 Contexto comum a todas as fases

**Ambiente**
- Host: `ssh -i ~/.ssh/openai_ops_ed25519 sakae@192.168.3.197`
- Repo: `~/projects/cmcrm` — código em `production/`, docs em `docs/`
- Branch: `master`, upstream `origin/master`
- Remote: `github-cmcrm:ASFKM/CMCRM.git` (alias SSH — **push funciona a partir do dev-01**)
- Design system: antes da promoção (workspace glob, **NUNCA copiar**)
- Ative o Serena apontando para o caminho correto antes da primeira edição

⚠ **Assimetria de GitHub, verificada em 12/08** — economiza tempo em toda fase:
- No `cmcrm-dev-01`: `git push` funciona; o **`gh` está instalado e NÃO autenticado**.
- No **host local**: `gh` autenticado como `asakaef`.
→ Commit e push saem do dev-01; **PR e acompanhamento de CI usam o `gh` do host local**
  (`gh pr create --repo ASFKM/CMCRM ...`, `gh run list --repo ASFKM/CMCRM`).
  Não perca tempo tentando autenticar `gh` no dev-01.

**Regras**
- Nada de mock. Sem credencial ou dado real, diga isso no relatório — nunca simule sucesso.
- IA sugere, usuário confirma (D16). O que der para calcular sem LLM, calcule sem LLM.
- Toda saída de IA mostra origem e data.
- Antes de mexer em modelo/provedor de IA, consulte as skills `claude-api` / `openai-api` /
  `gemini-api`. Nunca decida preço ou capacidade de memória.
- Não faça deploy nem merge sem pedido explícito. Commit/push/PR desta fase estão
  autorizados pelo ritual §6.2 — merge para `master`, não.

### 6.2 Ritual de fechamento — obrigatório em TODA fase

Nenhuma fase está fechada sem os 6 passos. Execute na ordem.

1. **Provar os critérios de aceite** do §2 da sua fase, um a um, com evidência real.
   Para UI: screenshots em múltiplos breakpoints com crítica visual de verdade
   (alinhamento, espaçamento, consistência) — "renderizou" não é validação.
2. **Testes do raio de impacto + revisão de segurança.** Rode os testes unitários, os e2e que a
   própria fase escreveu e os specs existentes que o seu diff pode ter afetado, mais uma revisão
   de segurança dedicada. Nenhum Alto/Crítico aberto ao fechar.

   ⚠ **A suíte e2e COMPLETA (45+ specs) roda apenas na ÚLTIMA fase (Fase 7)**, como parte da
   validação final do programa — decisão do dono do produto em 12/08/2026. Motivo: são ~2h de
   execução, com chamada real de IA em vários specs, e o raio de impacto de uma fase é conhecido e
   testável de forma direcionada. Consequência prática: em fase intermediária, suíte completa não
   executada **não é pendência de fechamento** e não deve ser registrada como tal no §4.3; na
   Fase 7, falha nela bloqueia o fechamento do **programa**.
3. **Atualizar este documento**: preencher a linha da fase no §5 (status, commit/PR,
   testes, segurança, data, observações) e registrar no §4.3 qualquer pendência nova.
4. **Republicar o artifact** do §7 — mesma URL, marcando a fase como concluída e
   atualizando a barra de progresso. *(Esquecer isto é erro recorrente registrado.)*
5. **Atualizar o repositório no GitHub**:
   ```
   # no cmcrm-dev-01
   git checkout -b eng/fase-NN-<slug>        # nunca commitar direto em master
   git add -A && git commit                   # mensagem descrevendo o que a fase entregou
   git push -u origin eng/fase-NN-<slug>
   # no host local (onde o gh está autenticado)
   gh pr create --repo ASFKM/CMCRM --base master --head eng/fase-NN-<slug> \
     --title "Fase NN — <nome>" --body "<escopo, provas, riscos>"
   gh run list --repo ASFKM/CMCRM --limit 5   # acompanhar CI até verde
   ```
   Fechar a fase com CI vermelha é fechar a fase quebrada. **Não faça merge** — o PR
   fica aberto para o dono decidir.
6. **Verificar a coerência da fase seguinte** — este passo existe para nenhuma pendência
   atravessar fases em silêncio. Antes de encerrar:
   - Releia o §2 da fase N+1 e o prompt dela no §6.3.
   - Pergunte-se, item a item: *o que a fase N+1 assume como pronto continua verdadeiro
     depois do que eu entreguei?* Cheque especialmente os pré-requisitos declarados
     ("depende de", "pré-requisito", "atenção") do cartão da fase seguinte.
   - Se sua fase **deixou pendência, mudou uma decisão, renomeou algo, ou não entregou
     algum item do escopo**, então **corrija o §2 e o §6.3 da fase seguinte agora**,
     deixando explícito o que mudou — e registre no §5 da sua própria fase.
   - Se sua fase criou trabalho novo que não cabe nela nem na seguinte, registre em §4.3.
   - No relatório final, declare em uma frase: *"a Fase N+1 está coerente"* ou
     *"ajustei a Fase N+1 em X, Y, Z porque…"*. Nunca encerre sem essa frase.

**Relatório final**: arquivos alterados, testes com resultado real, resultado da revisão
de segurança, validação visual quando houver UI, link do PR e status da CI, riscos
conhecidos, pendências abertas, e a declaração de coerência do passo 6.

### 6.3 Prompts por fase

---

**FASE 1 — Conformidade, governança e ciclo de vida**
```
Você vai executar a Fase 1 do plano de produção do CMCRM.

Leia primeiro: docs/CMCRM_14_PLANO_PRODUCAO_v1.0.md — §1 (princípios), §2 Fase 1
(seu escopo e aceite), §3 (decisões), §4 (achados e armadilhas), §5 (o que já fechou),
§6.1 (ambiente e regras) e §6.2 (ritual de fechamento, obrigatório).
Rode `git log --oneline -15` antes de começar — sessões paralelas podem ter avançado.

Sua fase entrega os três bloqueadores absolutos de produção:
1. Ciclo de vida de usuário: desativar, reativar, remover — com revogação de sessão no
   Keycloak, reatribuição da carteira e bloqueio de login. Hoje `users.status` só aceita
   ativo/convite-pendente e não existe endpoint de desativação.
2. Perfis de permissão editáveis por organização. Hoje são 4 perfis fixos, a tabela não
   tem organization_id nem RLS, e a autorização real está hardcoded por slug em quatro
   guards (business-write, ai-governance, sales-target-write, approval-decider).
   Permissões viram DADOS; os guards passam a ler do banco.
3. Equipes: renomear, trocar gestor, desativar, excluir.
4. LGPD: retenção configurável, expurgo agendado, anonimização, direito ao esquecimento,
   retenção de audit_log. Hoje há ZERO linhas disso no repositório.
5. Exportação de dados do tenant.

Atenção: mexer em guards de autorização é a mudança mais perigosa do plano inteiro.
Teste com no mínimo dois usuários de perfis diferentes e peça revisão de segurança
dedicada. Migre os 4 perfis existentes sem quebrar organizações atuais.

Encerre pelo ritual do §6.2, incluindo o passo 6 (coerência da Fase 2).
```

---

**FASE 2 — Runtime de IA: custo, confiabilidade e modelo por tarefa**
```
Você vai executar a Fase 2 do plano de produção do CMCRM.

Leia primeiro: docs/CMCRM_14_PLANO_PRODUCAO_v1.0.md — §1, §2 Fase 2, §3, §4, §5,
§6.1 e §6.2 (ritual de fechamento, obrigatório).
Rode `git log --oneline -15` antes de começar.

Sua fase conserta o runtime de IA — o sistema gasta dinheiro que não contabiliza, e
todas as fases seguintes constroem em cima disto. São 13 correções verificadas, todas
com arquivo:linha no §2. As de maior impacto:
- Sem retry: um 429 aborta a execução, a activity grava falha SEM lançar exceção, o
  retry do Temporal nunca dispara, e os tokens já pagos são perdidos.
- Zero cache de prompt: o prefixo inteiro é reenviado em até 5 passos.
- Custo invisível: briefing, transcrição e OCR descartam o usage e não checam orçamento.
  O painel de orçamento MENTE hoje.
- autonomy_level é configurável na UI e não tem uma única referência no runtime.
- dry_run gasta dinheiro real; execução truncada é gravada como sucesso.

Mais: seleção de modelo POR TIPO DE TAREFA (hoje tudo usa o mesmo modelo barato), com
fallback entre provedores. Consulte as skills claude-api / openai-api / gemini-api antes
de escolher — nunca decida preço de memória — e registre a tabela de preços no código
com data de verificação.

Os adapters Anthropic e Gemini NUNCA foram executados de verdade. Prove com credencial
real ou marque explicitamente como não suportados na UI. O Gemini tem colisão provável
de tool_call_id entre passos.

A Fase 1 fechou e deixou UM ponto que te afeta: `ai_runs` agora tem política de retenção
configurável por organização (migration 0038), que nasce desligada. Ao contabilizar custo
acumulado, não presuma histórico eterno — ou materialize o acumulado, ou diga na UI que o
histórico é limitado pela retenção. Detalhes no §2 desta fase.

Encerre pelo ritual do §6.2, incluindo o passo 6 (coerência da Fase 3 — ela depende do
custo estar contabilizado para o card de billing ser honesto).
```

---

**FASE 3 — Administração completa e catálogo de integrações**
```
Você vai executar a Fase 3 do plano de produção do CMCRM.

Leia primeiro: docs/CMCRM_14_PLANO_PRODUCAO_v1.0.md — §1, §2 Fase 3, §3, §4, §5,
§6.1 e §6.2 (ritual de fechamento, obrigatório).
Rode `git log --oneline -15` e confirme no §5 que a Fase 2 fechou — o card de billing
depende do custo de IA estar contabilizado corretamente.

A Fase 2 fechou e deixou seis pontos que te afetam diretamente (detalhe no §2 desta fase):
o custo de briefing/transcrição/OCR/embeddings agora vive em `ai_runs` com `agent_key`
`sistema:<tarefa>` e o card de billing precisa somá-lo; `ai_runs` ganhou
provider/model/cache/pricing_source; o acumulado mensal virou numeric(14,6); "testar conexão"
é o que fecha a pendência dos adapters Anthropic/Gemini marcados como NÃO VERIFICADOS; o
fallback entre provedores já existe e só espera as 3 credenciais; e `ai_model_overrides`
(seleção de modelo por tarefa) existe como coluna e ainda não tem tela.

Sua fase tira da variável de ambiente tudo o que um admin deveria configurar:
1. Credenciais de IA: uma por provider (3), write-only, testar conexão real, só admin,
   audit_log. Mais o card de billing (faturado-plataforma + estimado-chave-própria).
2. Integrações em abas (E-mail / Calendário / Outras) com catálogo genérico extensível.
3. Formulário de WhatsApp — o endpoint existe e NENHUMA UI chama, por isso o menu
   "Mensagens" é hoje inalcançável. Mais guard de rota em /app/messages.
4. Gate de Produtos e Propostas (integração PreSales fica como pendência, §4.3).
5. Configurações faltantes: SLA POR ORGANIZAÇÃO (hoje env var global para toda a
   instalação), horário comercial e feriados, alçadas com faixas e escalonamento,
   limite de upload (confirmar 25MB com o dono), moeda/fuso/idioma (colunas existem
   sem tela), taxonomias com CRUD, templates de notificação, rate limit global.
6. Componente FileDropzone no design system: arrastar-soltar E botão, lote, progresso
   por arquivo, lista com metadados, aplicado nos 5 pontos — incluindo o anexo no
   compose de e-mail, que hoje não existe.

Atenção: lote exige mudar o backend (os controllers leem um campo multipart único
'file'); progresso real exige XHR ou stream, fetch simples não reporta; DocumentsPanel
hoje aceita qualquer tipo de arquivo — defina allowlist.

Encerre pelo ritual do §6.2, incluindo o passo 6 (coerência da Fase 4).
```

---

**FASE 4 — Dados de empresa e contato**
```
Você vai executar a Fase 4 do plano de produção do CMCRM.

Leia primeiro: docs/CMCRM_14_PLANO_PRODUCAO_v1.0.md — §1, §2 Fase 4, §3, §4, §5,
§6.1 e §6.2 (ritual de fechamento, obrigatório).
Rode `git log --oneline -15` antes de começar.

Sua fase conserta e liga o enriquecimento:
1. Econodata: o código atual NUNCA funcionou. São 4 erros fatais (header, payload,
   seleção de buckets, caminho de leitura), todos com o contrato real já validado em
   12/08 no §2 Fase 4. Os campos do decisor também estão errados — cargos e emails são
   ARRAYS, e telefone não existe no decisor. Há paginação obrigatória.
   A chave está em production/.env. Cada chamada consome cota real: peça buckets sob
   demanda e respeite o teto configurável.
2. Orquestrador único BrasilAPI + Econodata com proveniência POR CAMPO (a Econodata
   devolve a origem de cada dado — use). Regra dura: nunca sobrescrever campo editado
   à mão pelo usuário.
3. Histórico, re-enriquecimento e cota.
4. Visualização: o backend JÁ devolve os campos enriquecidos no GET /companies/:id e o
   CompanyDetailDto do front não declara nenhum. Card próprio na ficha + colunas e
   filtros na lista. Situação cadastral irregular é risco comercial: destaque visual.
5. Pessoas: a aba mostra só nome e cargo, ignorando e-mail, telefone, departamento e
   influência que já vêm da API. Some os campos novos (nascimento entra na retenção da
   Fase 1), postura como campo NOVO, e unifique os enums divergentes de influência.
6. Aba HIERARQUIA: reports_to self-FK, sugestão automática confirmada pelo usuário.
   Guardas obrigatórias contra ciclo e contra pessoa de outra organização.

Atenção: decision_role já tem o valor "patrocinador" (= sponsor). Renomeie o rótulo
para não colidir com a postura nova.

Encerre pelo ritual do §6.2, incluindo o passo 6 (coerência da Fase 5).
```

---

**FASE 5 — Pipeline, oportunidades, metas e relatórios**
```
Você vai executar a Fase 5 do plano de produção do CMCRM.

Leia primeiro: docs/CMCRM_14_PLANO_PRODUCAO_v1.0.md — §1, §2 Fase 5, §3, §4, §5,
§6.1 e §6.2 (ritual de fechamento, obrigatório).
Rode `git log --oneline -15` antes de começar.

Ajustes vindos da Fase 4 (13/08/2026), já refletidos no §2 da sua fase:
- "Qualidade dos dados" (seu item 5) tem sinais reais novos para consumir: situação cadastral
  irregular por empresa, se/quando foi enriquecida, e o histórico de enriquecimento. O filtro
  server-side `GET /companies?irregular=true` já existe e varre a base — CNPJ baixado é
  severidade alta com impacto financeiro direto.
- Lista de escolha nova se valida contra `taxonomy_terms` (padrão em
  `PeopleService.assertTaxonomyTerm`), não com `as const` no DTO. Mas a tela de administração de
  taxonomias ainda não existe (§4.3 item 26) — decida de propósito.

Sua fase entrega:
1. Separar Oportunidades de Pipeline — hoje os dois itens de menu apontam para o MESMO
   path. Pipeline vira visão gerencial (previsão, conversão etapa a etapa, gargalos,
   comparação); Oportunidades mantém Kanban + tabela.
2. Multi-pipeline funcional por TIPO DE NEGÓCIO. Hoje existe no banco e é inútil: o
   próprio código admite que só o pipeline padrão dirige o Kanban e que criar um novo
   não muda nada. Defina a regra de migração das oportunidades existentes.
3. IA no Pipeline: gargalos, previsão explicada, higiene do funil (reuse o agente
   qualidade-crm), sugestão de próxima etapa.
4. Metas multi-métrica: generalize sales_targets (hoje só amount + currency) para
   metric_key + unit + target_value + direction + parent_target_id + source. Quatro
   grupos de métricas, cascata organização→equipe→vendedor, e metas pessoais.
   ATENÇÃO à direção: ciclo de venda e tempo de resposta são "menor é melhor".
5. Pipeline em risco e Qualidade dos dados: o conteúdo existe nas abas de Relatórios,
   mas o menu não seleciona a aba — por isso "não tem nada". Corrija o link (o
   ReportsPage hoje não lê a aba da URL) e enriqueça com severidade, impacto,
   responsável, ação em lote e priorização por IA.

Pré-requisito real: gargalo e tempo médio por etapa exigem histórico de transição de
etapa. Verifique se o audit_log cobre; se não, crie tabela dedicada — e seja honesto
de que a métrica só fica confiável depois de acumular histórico.

Encerre pelo ritual do §6.2, incluindo o passo 6 (coerência da Fase 6 — ela consome as
metas pessoais no Meu Dia).
```

---

**FASE 6 — Inteligência de conta, Meu Dia e Análise de IA**
```
Você vai executar a Fase 6 do plano de produção do CMCRM.

Leia primeiro: docs/CMCRM_14_PLANO_PRODUCAO_v1.0.md — §1, §2 Fase 6, §3, §4, §5,
§6.1 e §6.2 (ritual de fechamento, obrigatório).
Rode `git log --oneline -15` antes de começar.

Sua fase entrega a camada que justifica "CRM operado por IA":
1. Aba Inteligência — 13 recursos em 4 grupos (base, saúde/risco, ação/contexto,
   conversa/comparação). Geração em UMA chamada estruturada com cache invalidado por
   evento, idade ou botão: abrir a conta lê cache, custo zero.
   Health score, riscos e digest são DETERMINÍSTICOS — calcule no banco, sem LLM.
   Hoje sowEstimate/purchasingPower/influenceMap são opcionais e o modelo pode devolver
   só texto: exija schema, senão a tela fica vazia de forma imprevisível.
2. Meu Dia como centro de operação — 4 blocos, adaptado ao papel (vendedor x gestor),
   layout fixo com blocos que o usuário liga/desliga. Inclui aprovações de TODAS as
   categorias (hoje só 'ia'; desconto não aparece) e as metas pessoais da Fase 5.
   Hoje já são 7 hooks independentes: crie um endpoint agregador, é a tela mais usada.
   ⚠ As metas pessoais JÁ vêm apuradas em `GET /analytics/forecast` (`source === "pessoal"`,
   com atingimento já corrigido pela direção da métrica) — não recalcule; leia pelo agregador.
   ⚠ Reuse `assessOpportunityRisk()` e `QUALITY_ISSUE_CATALOG` (Fase 5) para risco/fatores em
   vez de escrever uma segunda versão da mesma regra.
3. Análise de IA redesenhada: hoje é um Textarea e um botão. Layout novo, galeria de
   análises prontas, sugestões vindas do dado real (detecção determinística de variação,
   IA só redige), refinamento conversacional (reuse o mecanismo do copiloto),
   reaproveitar e agendar com guarda de orçamento.

Pré-requisito: AMPLIE as tools dos agentes. O inteligencia-conta tem 4 e não enxerga
reuniões, documentos/RAG, tarefas nem propostas; o analise-ia também tem 4. Sem isso,
os grupos de ação/comparação e a galeria prometem o que não entregam.
Dependência cruzada: o card de whitespace usa o catálogo de produtos, que a Fase 3
colocou atrás do gate do PreSales — resolva (mesmo gate ou fonte alternativa).

Carregue a skill de design antes de redesenhar e valide com screenshots reais.

Encerre pelo ritual do §6.2, incluindo o passo 6 (coerência da Fase 7).
```

---

**FASE 7 — Automação e produtividade**
```
Você vai executar a Fase 7 do plano de produção do CMCRM — a última.

Leia primeiro: docs/CMCRM_14_PLANO_PRODUCAO_v1.0.md — §1, §2 Fase 7, §3, §4, §5,
§6.1 e §6.2 (ritual de fechamento, obrigatório).
Rode `git log --oneline -15` antes de começar.

Sua fase ataca o maior atrito do CRM — o vendedor como digitador:
1. Reunião → CRM: hoje a IA extrai os action items e eles MORREM como texto, sem virar
   tarefa, contato ou etapa. Passe a criar tarefas reais, contatos novos, objeções na
   conta e sugestão de mudança de estágio, sempre com confirmação.
2. E-mail → CRM e nota de voz → CRM (reuse o pipeline de transcrição das reuniões).
3. Read.ai: integração específica, no catálogo da Fase 3, credencial por organização,
   verificação de assinatura do webhook OBRIGATÓRIA. Traz resumo, transcrição,
   capítulos, action items → tarefas, participantes → contatos, tópicos → objeções.
   Decisão do dono: guardar as duas análises (Read.ai e CMCRM) e comparar — isso paga
   IA em dobro, então DEFINA critério e prazo de saída, senão vira custo permanente.
   Ponto crítico: casar a reunião com a empresa/oportunidade certa. Preveja fila de
   "reuniões não associadas" — é onde integrações assim falham.
4. Busca global (Cmd+K) com ações, edição em massa, deduplicação assistida.
   Merge é destrutivo: exige preview, reversibilidade e audit_log.
5. Desfazer em um clique para ações da IA, proveniência padronizada, digest proativo
   degradando com elegância quando o canal não estiver configurado.
   ⚠ O briefing do dia JÁ existe em cache (`daily_briefings`, 1 chamada de IA por dia por
   usuário garantida por índice único): o digest deve ENTREGAR esse texto por outro canal,
   nunca gerar um segundo. Hoje ele só é gerado sob pedido — tornar o digest proativo é uma
   decisão de custo, decida explicitamente.
   ⚠ "Desfazer" inclui a tarefa criada pela aba Inteligência a partir de "próximas melhores
   ações" (`POST /tasks`, `origin: 'ia'`).
   ⚠ Proveniência: estenda o padrão da Fase 6 ("Calculado no banco" x "Gerado por IA" + data,
   modelo e confiança), não crie um terceiro.
   ⚠ Agendar com guarda de orçamento já existe (`ai_analysis_schedules` + varredura horária,
   com `pulado_orcamento` visível na tela) — reuse.

Transcrição de reunião com cliente é dado pessoal — encaixe na retenção da Fase 1.

Encerre pelo ritual do §6.2. Duas coisas são exclusivas desta fase por ser a última:
- No passo 2, rode a SUÍTE E2E COMPLETA (45+ specs, ~2h, chamada real de IA em vários).
  As fases 1-6 rodaram só o próprio raio de impacto por decisão do dono (12/08/2026);
  é aqui que o conjunto é provado. Reserve o tempo no planejamento e trate falha como
  bloqueio de fechamento do PROGRAMA. Falha em spec de fase anterior é achado real —
  registre no §4.3 e conserte, não relativize.
- No passo 6, como não há Fase 8, faça o balanço final: releia o §4.3 e o §5 inteiros e
  produza a lista do que ficou aberto no programa, com recomendação de próximo passo
  para cada item.
```

> **Nota pós-fechamento (14/08/2026):** não havia Fase 8 planejada quando este prompt foi escrito — o balanço final do passo 6 foi feito como se o programa realmente encerrasse aqui. Depois do fechamento, o dono decidiu continuar: ver §8, que abre 5 fases novas a partir das decisões tomadas sobre os itens do balanço.

---

## §7 — Painel de acompanhamento (artifact)

URL: https://claude.ai/code/artifact/d0c14269-2571-424d-ae6c-aa6cbbdb5ddb

O artifact espelha este documento em formato visual: barra de progresso geral, cartão por
fase com escopo/entrega/resultado esperado, e o registro de fechamento.
**Republicar ao fim de cada fase** — é o mesmo erro registrado em
`feedback_cmcrm_artifact_update_forgotten`: fechar a fase e esquecer o painel.

## §8 — Continuação pós-programa (decisões do dono, 14/08/2026)

O programa original de 7 fases (§2) está concluído e mergeado em `master` (commit `0d20974`,
14/08/2026). O dono do produto decidiu continuar com 5 itens que ficaram em aberto no balanço
final (§4.4), respondendo a cada um explicitamente. Esta seção registra as decisões e sequencia
o trabalho em fases novas — mesmo ritual do §6.2, mesmo ambiente do §6.1.

### 8.1 — Decisões do dono (registro normativo, complementa §3)

| # | Tema | Decisão |
|---|---|---|
| D30 | Alçada de aprovação de desconto | Quem decide é **sempre o superior** (hierarquia real via `teams.manager_user_id`, já existente desde a Fase 1). Se/quando aprovação acima do teto é permitida, e qual o teto, viram **configuráveis no painel de Administração** — não mais um limite fixo de faixa sem aprovador dinâmico |
| D31 | Pre-Sales Compliance Platform | **Adiada** para uma fase de implementação própria e futura — não entra nesta leva de continuação |
| D32 | Identidade — conta compartilhada entre tenants | Cada tenant tem um **e-mail mestre**, responsável por gerenciar aquela instalação. É a peça que resolve o acoplamento registrado no §4.3 item 12 — desenho técnico exato (papel em `users` vs. entidade própria; como o e-mail mestre se relaciona com a regra de "um e-mail = uma conta por realm") fica para a abertura da Fase 9, não fechado aqui |
| D33 | Auditoria/mitigação do `audit_log` | Estender o **padrão já em uso no CMCRM** (função de auditoria dedicada por tabela, não cifrar a tabela inteira nem reduzir tudo genericamente) — confirmado no código: 6 tabelas já usam trigger dedicado (`ai_credentials`, `integration_settings`, `entity_merges`, `readai_meetings`, `enrichment_fields_audit`, `personal_target`), 17 ainda usam o genérico. Prioridade conhecida: `integration_connections` (§4.3 item 30, vaza token cifrado no export) |
| D34 | Matching do Read.ai por calendário | **Vale estender.** `calendar_events` ganha o vínculo com empresa/oportunidade que falta hoje |
| D35 | Rate limit por ambiente | **Deve ser configurável** — já é estruturalmente (`platform_settings.rate_limit_max_requests`, por isso o ajuste desta sessão foi um simples UPDATE), mas falta persistir o valor por ambiente (dev/test vs. produção) de forma que sobreviva a uma reconstrução do banco, em vez de ficar só na linha viva |
| D36 | Auditoria do Realm do Keycloak | Roda **na última fase** desta leva de continuação (Fase 12), não antes |
| D37 | Hardening do Keycloak | Dono decidiu, após a Fase 12 (auditoria, doc 15), abrir uma Fase 13 para corrigir os achados 53-56. Aplicado o que era seguro (senha, brute-force, TLS/refresh token, MFA para usuários novos); MFA retroativa em contas existentes ficou retida por dependência real (e2e + API), decisão de sequenciamento pendente |
| D38 | Sequenciamento de item 54 retroativo + item 58 | Dono escolheu resolver os dois juntos numa fase só (Fase 14), em vez de sequenciar (opção alternativa seria service account primeiro, MFA retroativa depois, em duas fases) |

### 8.2 — As 5 fases de continuação

**Fase 8 — Alçadas de aprovação configuráveis (hierarquia real)**
Escopo: painel de Administração ganha, por organização, o controle de permitir ou não
aprovação de desconto acima do teto, e qual o teto por faixa (a estrutura de faixas já existe
desde a Fase 3 do programa original). O aprovador deixa de ser uma capability estática por
faixa e passa a ser **o gestor real do vendedor** — `teams.manager_user_id`, resolvido em
runtime a partir de quem criou a proposta. ⚠ Verificado no schema: equipes **não têm
hierarquia recursiva** (`teams` não tem `parent_team_id`) — se o gestor direto também não tiver
alçada suficiente, não há hoje um "gestor do gestor" para escalonar. A abertura da fase precisa
decidir isso explicitamente (aceitar 1 nível só, ou desenhar hierarquia de equipes primeiro).
Fecha em definitivo §4.3 item 5/21 (fila de desconto sem decisão de aprovar possível) e dá
sentido real ao item 25 (escalonamento por prazo das alçadas, hoje sem efeito).
Critério de aceite: uma proposta com desconto acima do teto é aprovada pelo gestor real do
vendedor, provado e2e; organização com aprovação acima do teto desligada continua só rejeitando.

**Fase 9 — Identidade: e-mail mestre por tenant**
Escopo: modelar e implementar o e-mail mestre por organização (D32). Pré-requisito da abertura:
decidir o desenho técnico exato antes de codar — é papel novo em `users`, ou conceito à parte;
como ele interage com a regra atual "mesmo e-mail em dois tenants = mesma conta no Keycloak"
(o e-mail mestre vira a exceção que PODE ser compartilhada entre instalações que gerencia,
enquanto contas operacionais continuam exclusivas por tenant?). Fecha §4.3 item 12.
Critério de aceite: a decisão de desenho está escrita no fechamento; e-mail mestre criado,
visível na Administração, e a regra de exclusividade de conta operacional continua provada e2e.

**Fase 10 — Read.ai por calendário + rate limit por ambiente**
Escopo: (a) `calendar_events` ganha vínculo com `companies`/`opportunities`; o matching
automático do Read.ai passa a usar `calendarEventId` (já aceito no payload do webhook, hoje
descartado) como critério adicional, antes do casamento por domínio de e-mail. (b) o valor de
`rate_limit_max_requests` do ambiente de dev/test vira parte de um seed condicional a
`NODE_ENV`, não mais uma linha viva ajustada à mão — resolve §4.3 item 45.
Critério de aceite: uma reunião do Read.ai com evento de calendário vinculado casa
automaticamente sem depender de domínio de e-mail; reconstruir o banco de dev do zero não
reabre o achado de rate limit da suíte completa.

**Fase 11 — Integração Pre-Sales Compliance Platform**
Escopo: **bloqueada por decisão** (D31) até os pré-requisitos externos serem resolvidos
(contrato de API, direção do sincronismo, dono do catálogo de produtos — §4.3 item 1, ADR
0011). Não abrir esta fase até esses pontos estarem decididos fora deste documento.

**Fase 12 — Auditoria do Realm do Keycloak (última desta leva)**
Escopo: auditar política de senha, sessão e MFA do realm (§4.3 item 3) — fora do repositório
do CMCRM, dentro do Keycloak em si. Roda por último nesta leva (D36), depois das Fases 8-10
terem mexido em identidade/autorização, para auditar o estado final, não um intermediário.
Critério de aceite: relatório de auditoria real contra o realm de produção, achados registrados
com a mesma disciplina do resto do programa (Crítico/Alto/Médio/Baixo, nada sem prova).

### 8.3 — Registro de fechamento (fases 8-12)

| Fase | Status | Branch / PR | CI | Testes | Segurança | Data | Coerência da fase seguinte |
|---|---|---|---|---|---|---|---|
| 8 | **concluída** — aprovador resolvido em runtime como o gestor real do vendedor (`teams.manager_user_id`), capability da faixa continua exigida só dele; interruptor `discount_escalation_enabled` por organização (migration 0063); `required_tier_level`/`current_tier_level`/`deadline_at` passam a ser gravados na criação. **Decisão registrada** (§4.3 item 51): hierarquia de 1 nível só — sem `teams.parent_team_id`, gestor sem alçada suficiente não escalona para "gestor do gestor"; varredura de escalonamento por prazo não implementada (decisão de escopo) | `eng/fase-08-alcadas-aprovacao` / [PR #18](https://github.com/ASFKM/CMCRM/pull/18) (**mergeada em `master`**, commit `f466e2b`, decisão do dono) | verde (8 checks + 1 skip, run `31807087122`) | integração `approvals.spec.ts` 9/9 (2 casos novos) · API completa 223/223 · e2e dedicado 2/2 (HTTP+UI real) · raio de impacto e2e 7/7 · `up()`+`down()` reais das 63 migrations · typecheck limpo · lint 0 erros novos · capturas 1440/1024/390 sem regressão | **revisão de segurança dedicada executada** (agente dedicado, verificação ao vivo no banco de dev + suíte real): nenhum Crítico/Alto — fail-closed confirmado em todo caminho (usuário/gestor/equipe ausente nega), isolamento cross-tenant confirmado via RLS forçado, interruptor bloqueia `org_admin` de verdade (testado por HTTP), único ponto de escrita de `discount_approved=true` confirmado. 1 Baixo/informativo: TOCTOU entre resolver o gestor e gravar a aprovação — risco pré-existente à fase, não agravado. **Nenhum Alto/Crítico aberto ao fechar.** | 14/08/2026 | Fase 9 **coerente** — não depende de nada que a Fase 8 tocou (identidade/Keycloak/e-mail mestre são um assunto totalmente separado de alçadas de aprovação/equipes) |
| 9 | **concluída** — e-mail mestre modelado como papel novo em `users` (`is_master_email`, migration 0064): CHECK amarra a `role='org_admin'`, índice único parcial garante no máximo um por organização; bootstrap marca o admin fundador como mestre, convite normal nunca nasce mestre; endpoint novo `POST /users/:id/master` (idempotente, recusa alvo que não é org_admin ativo/convite-pendente). **Decisão de desenho registrada** (§4.3 item 52): o e-mail mestre NÃO ganhou nenhuma exceção à regra "1 e-mail = 1 conta por realm" — a leitura sugerida na abertura da fase (mestre compartilhado entre instalações) foi avaliada e rejeitada: `extractOrganizationId` recusa token com múltiplos `org_id` por invariante deliberada ("CMCRM ainda não modela multi-org por usuário", doc 06 §7.6), protegida por achado Alto da revisão de segurança da Fase 1; abrir essa exceção exigiria redesenho de resolução de organização na sessão (seletor de org, JWT multi-org), fora do orçamento desta fase e não é o que D32 pediu literalmente (um responsável designado POR tenant, não login único entre instalações). Uma guarda dedicada de "não desative/remova o mestre" foi escrita e removida por inalcançável hoje (ver §4.3 item 52) | `eng/fase-09-identidade-email-mestre` / [PR #19](https://github.com/ASFKM/CMCRM/pull/19) | verde (8 checks + 1 skip, run `31811691038`) | migration 0064 `up()`/`down()` provados 2x reais · API completa 223/223 · e2e dedicado 1/1 (`phase9-master-email-identity.spec.ts`: mestre nasce com o fundador e aparece na Admin, endpoint idempotente, recusa alvo não-admin com 400, autodesligamento do único admin continua bloqueado, **exclusividade cross-tenant continua recusando com 409**) · raio de impacto e2e 2/2 (`phase1-profiles-and-user-lifecycle`, `setup-and-permissions`) · captura visual 1440/834/390 · typecheck limpo · lint 0 erros novos | **revisão de segurança dedicada executada** (agente dedicado, leitura real do diff + confirmação de que a regra de exclusividade cross-tenant e `deactivateUser`/`removeUser` não foram tocadas): nenhum Crítico/Alto. 1 Médio corrigido (violação de unicidade concorrente em `setMasterEmail` virava 500 genérico — agora 409 real). 1 Baixo registrado sem corrigir (CHECK não amarra `status`, ver §4.3 item 52). **Nenhum Alto/Crítico aberto ao fechar.** | 14/08/2026 | Fase 10 **coerente** — não depende de nada que a Fase 9 tocou (calendário/Read.ai/rate limit são um assunto totalmente separado de identidade/e-mail mestre) |
| 10 | **concluída** — os dois escopos entregues: `calendar_events` ganhou `company_id`/`opportunity_id` (migration 0065), setáveis via `PATCH /calendar-events/:id` (`opportunityId`; `company_id` sempre derivado da oportunidade, nunca aceito do chamador); `readai_meetings` ganhou `calendar_event_id`, persistido pelo webhook (antes descartado); `processReadAiMeetingActivity` casa por `calendarEventId` ANTES do domínio de e-mail, com vínculo ambíguo (mesmo `external_id`, `opportunity_id` diferentes) caindo no fallback de domínio, nunca num match arbitrário. `seed-dev-tenant.ts` (já rodava em toda reconstrução do banco de dev, README) eleva `platform_settings.rate_limit_max_requests` 600→3000 fora de produção (`NODE_ENV !== "production"`, mesmo binário de `apps/api/src/main.ts`/observabilidade — as imagens Docker reais fixam `NODE_ENV=production`) | `eng/fase-10-readai-calendario-rate-limit` / [PR #20](https://github.com/ASFKM/CMCRM/pull/20) | verde (8 checks + 1 skip, run `31857850701`) | worker Temporal 41/41 (3 testes novos: calendário vence sobre domínio, fallback de domínio sem `calendarEventId`, vínculo ambíguo nunca casa) · API 222/222+6 novos = 228/228 (4 testes do vínculo CRM, 1 do webhook persistindo `calendar_event_id`) · `up()`/`down()`/`up()` reais da migration 0065 · rebuild completo do banco de TESTE do zero (65 migrations) + `seed-dev-tenant.ts` confirmado elevando 600→3000, gate `NODE_ENV=production` confirmado mantendo 600, idempotência confirmada · typecheck limpo em todos os pacotes · lint 0 erros novos (escopo do CI) · `pnpm build` completo passa | **revisão de segurança dedicada executada** (agente dedicado, leitura real do diff): nenhum Crítico/Alto. 3 Baixo/Informativo — 1 endereçado nesta fase (teste de ambiguidade adicionado), 2 riscos residuais operacionais pré-existentes ao padrão do repositório, documentados, não regressão desta fase (TOCTOU inofensivo já presente em todos os campos `merged` de `update()`; dependência do ambiente do invocador do script de seed, mesma classe de risco de qualquer script de dev rodado manualmente fora do compose). **Nenhum Alto/Crítico aberto ao fechar.** | 14/08/2026 | Fase 11 **segue bloqueada** (D31) — nada nesta fase toca Pre-Sales Compliance Platform, contrato de API, ou o catálogo de produtos; os pré-requisitos externos continuam pendentes, sem mudança |
| 11 | bloqueada (D31) | — | — | — | — | — | — |
| 12 | **concluída** — auditoria real do realm `cmcrm` e do `master` via Admin REST API (sem alterar nada), estado FINAL depois das Fases 8-10. Relatório completo em `docs/CMCRM_15_AUDITORIA_KEYCLOAK_v1.0.md`, evidência bruta (JSON exportado do Keycloak) em `docs/evidence/fase12-keycloak/`. 5 achados: **3 Altos** (política de senha ausente nos dois realms; MFA nunca exigida, incl. superadmin e e-mail mestre; força bruta desligada nos dois realms), **1 Médio** (`sslRequired: none` no `cmcrm` + refresh token sem rotação), **1 Baixo/informativo** (3024 usuários acumulados, maioria artefatos de teste e2e). Registrados no §4.3 itens 53-57, cada um com recomendação de correção. **Nenhuma configuração de produção foi alterada** — decisão do dono continua pendente de autorização explícita para aplicar as correções. | `eng/fase-12-auditoria-keycloak` / [PR #21](https://github.com/ASFKM/CMCRM/pull/21) | verde (8 checks + 1 skip, run `31859091525`, docs-only) | não aplicável — fase de auditoria, sem código alterado; nenhum teste automatizado quebrado (nenhum arquivo de `production/` tocado) | **esta fase É a revisão de segurança** — auditoria dedicada contra o realm real via Admin REST API, 8 chamadas `GET` autenticadas, achados com evidência exportada (não inferência de código). 3 Altos e 1 Médio abertos **intencionalmente**, cada um com recomendação registrada — não corrigidos porque a correção altera identidade/autenticação de produção e exige autorização explícita do dono (instrução literal do prompt de abertura, mesmo sendo a última fase). | 14/08/2026 | não há Fase 13 planejada — balanço final desta leva de continuação registrado no §8.5 abaixo |

### 8.4 — Prompts de abertura (fases 8-12)

Mesmo padrão do §6.3: cole o bloco da fase numa conversa nova. Referenciam §8.1 (decisões
D30-D36) e §8.2 (escopo) em vez de §2/§3, mas o ritual de fechamento continua sendo o §6.2.

**FASE 8 — Alçadas de aprovação configuráveis**
```
Você vai executar a Fase 8 do plano de produção do CMCRM — primeira fase da continuação
pós-programa (§8).

Leia primeiro: docs/CMCRM_14_PLANO_PRODUCAO_v1.0.md — §1, §8.1 (decisões D30-D36), §8.2
Fase 8 (seu escopo), §3, §4, §5, §6.1 e §6.2 (ritual de fechamento, obrigatório).
Rode `git log --oneline -15` antes de começar.

Sua fase entrega alçadas de aprovação de desconto configuráveis, com hierarquia real:
1. Quem decide é SEMPRE o superior do vendedor que criou a proposta — reuse
   `teams.manager_user_id` (já existe desde a Fase 1, endpoint de trocar gestor já
   funciona). Nada de capability estática por faixa: resolva o aprovador em runtime.
2. Painel de Administração: por organização, configurar se aprovação de desconto acima
   do teto é permitida, e qual o teto por faixa (as faixas já existem desde a Fase 3
   do programa original).
3. ATENÇÃO — verificado no schema antes de escrever este prompt: `teams` NÃO tem
   `parent_team_id`, ou seja, não há hierarquia recursiva de equipes hoje. Se o gestor
   direto também não tiver alçada suficiente, não existe "gestor do gestor" para
   escalonar. Decida explicitamente no início da fase: aceitar 1 nível só (documentando
   a limitação), ou desenhar hierarquia de equipes primeiro (escopo maior). Registre a
   decisão no fechamento.
4. Isso fecha em definitivo o §4.3 item 5/21 (fila de desconto sem decisão de aprovar
   possível, hoje só dá para rejeitar) e dá sentido real ao item 25 (escalonamento por
   prazo das alçadas, que hoje não tem efeito nenhum — considere ligar isso também,
   já que a hierarquia real que você está construindo é o que faltava).

Critério de aceite: uma proposta com desconto acima do teto é aprovada pelo gestor real
do vendedor, provado e2e; organização com aprovação acima do teto desligada continua só
rejeitando, como hoje.

Encerre pelo ritual do §6.2, incluindo o passo 6 (coerência da Fase 9).
```

**FASE 9 — Identidade: e-mail mestre por tenant**
```
Você vai executar a Fase 9 do plano de produção do CMCRM — continuação pós-programa (§8).

Leia primeiro: docs/CMCRM_14_PLANO_PRODUCAO_v1.0.md — §1, §8.1 (decisão D32), §8.2 Fase 9,
§3, §4 (item 12 do §4.3 — identidade compartilhada entre tenants), §5, §6.1 e §6.2
(ritual de fechamento, obrigatório).
Rode `git log --oneline -15` antes de começar.

Sua fase resolve o acoplamento de identidade registrado desde a Fase 1 do programa
original: hoje o mesmo e-mail em duas organizações é uma única conta no realm do
Keycloak. Decisão do dono (D32): cada tenant ganha um E-MAIL MESTRE, responsável por
gerenciar aquela instalação.

Isto NÃO tem desenho técnico fechado — é o primeiro trabalho da fase, antes de codar:
1. O e-mail mestre é um papel/flag num usuário já existente em `users` (ex.
   `is_master_email` ou algo equivalente a "org_owner"), ou é uma entidade separada?
2. Como ele se relaciona com a regra atual de "1 e-mail = 1 conta por realm"? A leitura
   mais provável da decisão do dono é que o e-mail mestre vira a EXCEÇÃO que pode ser
   reconhecida/compartilhada entre instalações que gerencia, enquanto contas
   operacionais comuns continuam exclusivas por tenant — mas confirme isso é
   consistente com o resto do modelo de identidade antes de implementar.
3. Registre a decisão de desenho por escrito no fechamento da fase, com a mesma
   disciplina que a Fase 4 usou para "taxonomia sem CRUD, opção (b)" — qual desenho
   foi escolhido e por quê.

Critério de aceite: decisão de desenho escrita no fechamento; e-mail mestre criado e
visível na Administração; a regra de exclusividade de conta operacional por tenant
continua provada e2e (não regrediu).

Encerre pelo ritual do §6.2, incluindo o passo 6 (coerência da Fase 10).
```

**FASE 10 — Read.ai por calendário + rate limit por ambiente**
```
Você vai executar a Fase 10 do plano de produção do CMCRM — continuação pós-programa (§8).

Leia primeiro: docs/CMCRM_14_PLANO_PRODUCAO_v1.0.md — §1, §8.1 (decisões D34/D35), §8.2
Fase 10, §3, §4 (itens 45 e 48 do §4.3), §5, §6.1 e §6.2 (ritual de fechamento, obrigatório).
Rode `git log --oneline -15` antes de começar.

Sua fase tem dois escopos independentes, ambos pequenos:
1. Matching do Read.ai por evento de calendário. Hoje o webhook do Read.ai aceita
   `calendarEventId` no payload e DESCARTA — só o matching por domínio de e-mail (com
   exatamente uma oportunidade aberta) está implementado. `calendar_events` não tem
   vínculo com `companies`/`opportunities` hoje; adicione o que faltar (coluna(s) ou
   tabela de vínculo) e ligue o matching por calendário como critério PRIMEIRO,
   antes do domínio de e-mail (mais preciso).
2. Rate limit por ambiente. `platform_settings.rate_limit_max_requests` já é
   configurável estruturalmente — a Fase 7 ajustou o valor do ambiente de dev/test com
   um UPDATE direto na linha viva do banco, porque a suíte e2e completa (67 specs
   seriais) esgotava o limite dimensionado para "uma sessão de UI real". Esse ajuste
   NÃO sobrevive a uma reconstrução do banco do zero. Vire isso num seed condicional a
   `NODE_ENV=test` (ou equivalente), documentado, para o mesmo achado não se repetir
   silenciosamente da próxima vez que alguém reconstruir o ambiente de dev.

Critério de aceite: uma reunião do Read.ai com evento de calendário vinculado casa
automaticamente sem depender de domínio de e-mail (prova real, não simulada); rodar a
suíte e2e completa contra um banco de dev recém-reconstruído do zero não falha por rate
limit.

Encerre pelo ritual do §6.2, incluindo o passo 6 (coerência da Fase 11 — hoje bloqueada,
confirme que continua bloqueada ou se algo mudou).
```

**FASE 11 — Integração Pre-Sales Compliance Platform**
```
Fase 11 — Integração Pre-Sales Compliance Platform. BLOQUEADA por decisão do dono (D31,
14/08/2026) até os pré-requisitos externos serem resolvidos: contrato de API, direção do
sincronismo, quem é dono do catálogo de produtos, o que acontece com produtos/propostas
já cadastrados (§4.3 item 1, ADR 0011). Não abra esta fase sem esses pontos decididos
fora deste documento — se abrir achando que algo mudou, comece confirmando isso
explicitamente com o dono antes de qualquer linha de código.
```

**FASE 12 — Auditoria do Realm do Keycloak**
```
Você vai executar a Fase 12 do plano de produção do CMCRM — última fase da continuação
pós-programa (§8).

Leia primeiro: docs/CMCRM_14_PLANO_PRODUCAO_v1.0.md — §1, §8.1 (decisão D36), §8.2 Fase 12,
§3, §4 (item 3 do §4.3), §5, §6.1 e §6.2 (ritual de fechamento, obrigatório).
Rode `git log --oneline -15` e confirme no §8.3 que as Fases 8, 9 e 10 fecharam antes de
começar — esta fase audita o estado FINAL de identidade/autorização depois delas mexerem
nisso, não um estado intermediário. Decisão do dono (D36): esta auditoria roda por
último de propósito.

Sua fase é uma auditoria real, não implementação: política de senha, sessão e MFA do
realm do Keycloak — hoje fora do repositório do CMCRM e nunca verificada em nenhuma das
12 fases do programa. Acesse o realm de produção/dev real (confirme qual com o dono antes
de mexer em qualquer configuração), documente o que existe hoje, e registre achados com a
MESMA disciplina do resto do programa: Crítico/Alto/Médio/Baixo, nada sem prova real.

Se achar algo que precise de correção imediata (ex. MFA desligado, política de senha
fraca, sessão sem expiração), registre como achado — mas NÃO mude configuração de
produção sem confirmação explícita do dono, mesmo sendo a última fase.

Critério de aceite: relatório de auditoria real entregue, cada achado com evidência
(captura de tela do console do Keycloak, ou config exportada), sem nenhum achado
Crítico/Alto deixado sem pelo menos uma recomendação clara de correção.

Encerre pelo ritual do §6.2 — não há Fase 13 planejada; se houver pendência, registre
como novo balanço final desta leva de continuação (mesmo espírito do §4.4 original).
```

---

### 8.5 — Balanço final desta leva de continuação (Fase 12, 14/08/2026, última desta leva)

Mesmo espírito do §4.4 original: revisão do que as 5 fases desta leva (§8) entregaram e
do que ficou pendente. (Nota: uma Fase 13 acabou sendo aberta depois — ver §8.6.)

**O que a leva entregou:**
- Fase 8: alçadas de aprovação de desconto com hierarquia real (`teams.manager_user_id`),
  fechando em definitivo o item 5/21 do §4.3. Mergeada em `master` (PR #18).
- Fase 9: e-mail mestre por tenant (D32), papel `is_master_email` em `users`, fechando o
  item 12 do §4.3. PR #19 aberta.
- Fase 10: matching do Read.ai por calendário + rate limit configurável por ambiente,
  fechando os itens 45/48 do §4.3. PR #20 aberta.
- Fase 11: segue **bloqueada** por decisão do dono (D31) — pré-requisitos externos da
  integração Pre-Sales Compliance Platform continuam sem resolução fora deste documento.
- Fase 12 (esta): auditoria real do realm do Keycloak, fechando o item 3 do §4.3. Relatório
  completo em `docs/CMCRM_15_AUDITORIA_KEYCLOAK_v1.0.md`. **5 achados novos (itens 53-57)
  — nenhum corrigido**, porque exigem mudança de identidade/autenticação de produção fora
  do escopo de uma fase de auditoria.

**O que fica pendente ao fim desta leva:**
- **3 Altos e 1 Médio de segurança abertos** (itens 53-56) — todos com recomendação
  registrada, nenhum aplicado. Diferente das 12 fases anteriores do programa (que sempre
  corrigiam Alto/Crítico antes de fechar), esta fase é auditoria pura: a correção altera
  configuração de identidade que autentica todo o produto, e o prompt de abertura instruiu
  explicitamente NÃO mudar produção sem autorização do dono, mesmo sendo a última fase.
  **Isto é uma pendência real que precisa de decisão do dono**, não um gap descoberto por
  acaso — está sinalizado aqui, no §4.3 e no painel (§7).
- Fase 11 permanece bloqueada, sem mudança de status.
- Os demais itens do §4.3 não tocados por esta leva (arquitetura de segurança,
  integrações sem credencial, dívida de escopo) continuam exatamente como o §4.4 do
  programa original os deixou.

**Atualização:** o dono decidiu agir sobre os achados 53-56 — ver §8.6 abaixo, Fase 13
(D37), aberta e concluída (com 1 item retido por decisão) logo em seguida a esta leva.

---

### 8.6 — Fase 13 — Hardening do Keycloak (D37, aberta após a Fase 12)

Não fazia parte das 5 fases originais do §8.2 — o dono decidiu abri-la depois de ler o
relatório da Fase 12 (doc 15), para corrigir os achados 53-56 em vez de deixá-los só
registrados. Mesmo ritual do §6.2.

**Escopo real e resultado:** aplicado via Admin REST API do Keycloak (`PUT`), verificado
ao vivo antes e depois — detalhe completo em `docs/CMCRM_16_HARDENING_KEYCLOAK_v1.0.md`:
- Item 53 (política de senha ausente) — **corrigido** nos dois realms
- Item 55 (força bruta desligada) — **corrigido** nos dois realms
- Item 56 (`sslRequired`/refresh token) — **corrigido** no `cmcrm`
- Item 54 (MFA nunca exigida) — **parcial**: `CONFIGURE_TOTP` virou padrão para usuários
  NOVOS; a exigência retroativa para contas já existentes (e-mail mestre, superadmin)
  ficou **deliberadamente retida** — quebraria a suíte e2e inteira (loga como o e-mail
  mestre via Playwright) e a função real de ciclo de vida de usuário da API (usa o
  superadmin do `master` em runtime). Prova de que nada quebrou:
  `npx playwright test tests/login.spec.ts` rodado depois de todas as mudanças — login
  OIDC completo funcionou, chegou no App Shell real com dado sob RLS; a única falha foi
  uma asserção de heading desatualizada de fase anterior (item 59 novo), não sintoma de
  regressão desta fase.

**Achados novos:** item 58 (Alto — API usa superadmin do `master` inteiro, não um service
account escopado ao `cmcrm`; é o motivo estrutural por trás de não poder aplicar MFA
retroativa sem antes trocar essa credencial) e item 59 (Baixo/informativo — teste de
login desatualizado, achado incidental).

**Pendência que fica para o dono decidir:** sequenciar item 58 (service account
dedicado) antes de reabrir a parte retroativa do item 54, e decidir se/quando atualizar
`login.spec.ts` para lidar com a tela de configuração de OTP.

**Atualização:** o dono decidiu resolver os dois juntos, numa fase só — ver §8.7, Fase 14 (D38). Itens 54, 58 e 59 todos fechados lá.

---

### 8.7 — Fase 14 — Service Account + MFA Retroativa Completa (D38, combinando itens 54 e 58)

Aberta por decisão explícita do dono, escolhendo combinar numa fase só o que a Fase 13 tinha
deixado como duas pendências dependentes entre si: a parte retroativa do item 54 (MFA para
contas já existentes) e o item 58 (API usando o superadmin do `master` em runtime, achado
novo da própria Fase 13). Relatório completo em
`docs/CMCRM_17_HARDENING_KEYCLOAK_MFA_RETROATIVA_v1.0.md`.

**Item 58 — service account escopado.** Client confidencial `cmcrm-api-service` no realm
`cmcrm`, roles `realm-management` reais determinadas por teste (`manage-users`,
`view-users`, `query-users`, `manage-realm` — sem role fina de `organizations` no Keycloak
26.4). `KeycloakAdminService` migrado de `password` grant no `master` para
`client_credentials` nesse client. Provado com chamadas reais:
`invite`→`deactivate`→`reactivate`→`remove` via API rodando de verdade, `deactivate`
confirmando `keycloakSessionRevoked: true`.

**Item 54 — MFA retroativa completa.** E-mail mestre de dev: setup real completado (não só
a flag), credencial `otp` real na conta. Superadmin do `master`: `requiredActions` marcado,
setup deliberadamente **não** completado (segredo do superadmin não é armazenado em lugar
nenhum — só um humano deve completar isso, via navegador, quando precisar; confirmado que o
`password` grant já recusa com "Account is not fully set up").

**Achado adicional descoberto construindo isto:** nenhum dos 37 specs de e2e tinha
fixture/helper de login — 50 blocos de código idênticos duplicados inline. Extraído para
`e2e/tests/support/keycloak-login.ts`, que resolve as duas situações reais de MFA (conta já
configurada → tela de código; conta nova criada pelo teste → tela de configurar, resolvida
descobrindo o segredo ao vivo, com cache em memória para logins repetidos da mesma conta no
mesmo teste). De caminho, fechou o item 59 (heading/prova de dado real desatualizados em
`login.spec.ts`).

**Prova: suíte e2e completa, duas rodadas.** 1ª rodada: 5 falhas no início (contas novas
caindo na tela de configurar, helper só sabia da tela de código) — corrigido, suíte
relançada do zero. 2ª rodada (completa): 67 passaram, 3 falharam — 1 era o mesmo tipo de bug
num caso mais sutil (mesma conta nova logando duas vezes no teste, segredo da 1ª vez não
cacheado), corrigido e **reconfirmado passando isoladamente**; 2 são falha ambiental do
Econodata (`econodata.client.ts`, saldo de tokens externo), confirmada sem relação com
Keycloak — mesmo padrão já registrado em fases anteriores do programa. **68/70 confirmados
reais, 2 ambientais pré-existentes, zero regressão desta fase.**

Fecha os itens 54 (por completo), 58 e 59 do §4.3. Nenhum achado novo de segurança.

---
