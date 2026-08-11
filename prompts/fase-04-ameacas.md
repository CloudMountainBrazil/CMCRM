# PROMPT — FASE 4 — MODELAGEM DE AMEAÇAS E ANÁLISE MANUAL — PROGRAMA CMCRM

Esta é uma conversa **independente**. Não presuma acesso ao histórico de nenhuma conversa
anterior. Todo o contexto necessário está neste prompt e nos artefatos anexados
(`docs/engineering-control/*.md`, relatório de fechamento da Fase 3, incluindo a matriz de
autorização e a superfície de ataque mapeada). Leia-os antes de agir. Conclua e valide esta
fase (gate) antes de iniciar qualquer outra.

## 0. Handoff real da Fase 3 (fechada em 2026-08-11)

Preencha esta seção com o que a Fase 3 realmente entregou (confirme com `git log`/execução
real antes de confiar cegamente — pode ter mudado entre o fechamento da Fase 3 e a abertura
desta conversa):

- **Branch:** `eng/fase-03-seguranca`, empurrada para `origin` (20 commits acima de
  `master`). PR aberto, pronto para revisão — merge NÃO feito (decisão do usuário, mesmo
  padrão das Fases 1 e 2). **Confirme com o usuário se o merge já aconteceu** antes de
  decidir se você trabalha a partir de `master` ou de `eng/fase-03-seguranca` diretamente.
- **Gate: APROVADO COM RESSALVAS** (revisor de segurança independente, 2 rodadas — a
  primeira REPROVOU por um bug bloqueante real introduzido pelo próprio implementador,
  corrigido e revalidado ao vivo antes da segunda rodada aprovar).
- **Matriz de autorização completa e não amostrada:** `artifacts/security/fase-03/
  matriz-de-autorizacao.md` — 170/170 rotas de `apps/api`, guard real por rota, perfil
  esperado. **Use isso como ponto de partida direto para os DFDs**, não remapeie do zero.
- **34 achados de segurança registrados** (`CMCRM-P3-001` a `034`) em
  `docs/engineering-control/00-matriz-de-achados.md` — 1 Crítico + 5 Altos (3 corrigidos, 1
  mitigado com controle compensatório, **1 aberto exigindo decisão do usuário**) + ~28
  Médios/Baixos (7 corrigidos, resto registrado). Leia o relatório de fechamento completo
  (`docs/engineering-control/fase-03/relatorio-fechamento.md`) antes de modelar ameaças —
  ele já mapeia a superfície de ataque por área.
- **Achado mais grave da fase, já corrigido (CMCRM-P3-001, Crítico):** IDOR completo em
  `calendar-events` — qualquer usuário da organização lia/editava/apagava o evento de
  calendário de outro, com efeito real (apagava/reescrevia de verdade no Google/Outlook
  pessoal do dono, via os tokens OAuth dele). **Relevante para seus casos de abuso de
  regra de negócio:** este é o padrão mais recorrente do projeto (IDOR + guard ausente),
  confirme se existe algum análogo em módulo que a Fase 3 não tenha coberto por amostragem
  (ela cobriu 170/170 rotas, mas a profundidade de teste manual variou por módulo).
- **Achado estrutural NÃO eliminado, apenas mitigado (CMCRM-P3-005, Alto):**
  `withScheduler()` (`packages/db/src/tenant-context.ts`) ativa 5 policies RLS permissivas
  cross-tenant sem recorte de coluna — hoje seguro por convenção de código (9 call sites,
  todos leem só colunas mínimas), não por restrição de banco. Um `select *` novo em
  qualquer um desses 9 pontos vazaria credencial de integração cifrada de TODOS os
  tenants. Controle compensatório real existe (`apps/api/test/unit/
  with-scheduler-allowlist.spec.ts`, quebra o CI se um novo call site aparecer fora da
  lista), mas o fix estrutural completo (reescrever as policies como views
  `security_barrier` de coluna restrita) não foi feito — **candidato real de árvore de
  ataque desta fase** (STRIDE: Information Disclosure/Elevation of Privilege).
- **Achado ABERTO exigindo decisão do usuário (CMCRM-P3-023, Alto):** Keycloak em
  `start-dev` + tráfego HTTP em claro na instalação dedicada
  (`infra/dedicated/docker-compose.yml`). Fora do escopo de "código próprio" da Fase 3
  (mudança de topologia de deploy), mas real e documentado. **Não é responsabilidade da
  Fase 4 corrigir isso**, mas modele a ameaça de interceptação de sessão/senha admin
  nessa topologia mesmo assim (dado real, não hipótese) — e verifique com o usuário se uma
  decisão já foi tomada antes de tratar como ainda pendente.
- **Gap de processo real, exposto por um incidente real nesta própria fase
  (CMCRM-P3-034, Médio, aberto):** nenhum teste automatizado da suíte atual detecta
  `@Inject()` faltando em construtor Nest, porque o ambiente de teste (Vitest+SWC) emite
  metadata de decorator que o runtime real (`tsx`/esbuild) não emite. Foi exatamente essa
  lacuna que permitiu um bug bloqueante (endpoint retornando 500 para todo mundo) passar
  por todos os testes automatizados da Fase 3, só pego pela revisão adversarial ao vivo
  contra o processo real. **Não é modelagem de ameaças clássica** (é confiabilidade/
  qualidade de wiring, não um agente malicioso), mas se você tocar `apps/api` por qualquer
  motivo nesta fase, considere isso ao avaliar confiança no "código já revisado".
- **Autenticação: robusta, testada com PoC ao vivo real** — a Fase 3 rodou tokens
  adversariais de verdade contra o processo em execução (`alg=none`, confusão HS/RS, forja
  de assinatura RS256 com `kid` real, `iss` errado, expirado) e todos foram rejeitados
  corretamente. **Não redescubra isso** — é ponto de partida seguro para a modelagem STRIDE
  do fluxo de autenticação (foque em Spoofing residual: sem revogação/logout forçado,
  CMCRM-P3-024, aberto — usuário desativado no Keycloak continua com token válido por até
  o tempo de vida do access token).
- **Isolamento multi-tenant: 43/46 tabelas confirmadas sob `withTenant()`/RLS** por
  enumeração exaustiva de todo ponto de acesso a banco (não amostragem). As 3 exceções
  (`permission_profiles`, `platform_installation_status`, `job_runs`) são por decisão de
  design (catálogo global/dado de instalação), não bug — exceto `job_runs`, que tem um
  achado real associado (CMCRM-P3-012, Médio, aberto: `GET /jobs/active` vaza
  `organization_id` de outros tenants e mensagem de erro crua).
- **Allowlist de tools de IA não uniforme (CMCRM-P3-008, Médio, aberto):** as tools
  terminais `submit_account_analysis`/`submit_ai_report` (`infra/temporal/src/ai/
  agent-runtime.ts`) são despachadas sem checar a capability do agente, diferente das
  tools de leitura (que checam corretamente desde a Fase 19 do doc12). **Candidato real
  de caso de abuso desta fase:** o agente `comunicacao` lê texto de terceiro externo não
  confiável (`get_latest_inbound_message`) — um e-mail com instrução de injeção pode
  induzir o modelo a chamar uma dessas duas tools sem que o agente tenha essa capability,
  suprimindo silenciosamente o fluxo de aprovação humana.
- **Endpoints que gastam recurso pago sem teto (CMCRM-P3-014/015, Médios, abertos):**
  `POST /billing/ai-proxy-test` sem rate limit/teto de custo; `POST /ai/agents/:agentKey/
  run` contorna o rate limit do copiloto e o cooldown de inteligência de conta (ambos
  existem só nas rotas dedicadas, não no caminho comum `AiAgentsService.run()`). Relevante
  para STRIDE Denial of Service/custo real.
- **OWASP ZAP baseline rodado** (passivo, sem autenticação, sem OpenAPI importado) —
  confirma só a camada de headers, NÃO é prova de ausência de vulnerabilidade de
  aplicação. Cobertura real com `zap-api-scan.py` em modo ativo contra o OpenAPI completo
  foi deliberadamente NÃO executada na Fase 3 (scan ativo real, POST/PUT/DELETE contra
  banco/webhooks vivos) — **candidato natural para o pentest manual autorizado desta
  Fase 4**, já com o OpenAPI completo disponível em `/api/docs-json` (não-produção).

## 1. Identificação da fase
Fase 4 de 6 — Modelagem de ameaças e análise manual.

## 2. Papel do agente responsável
Especialista em modelagem de ameaças, agindo como implementador principal da modelagem.
Use `security-reviewer` para os testes manuais/pentest assistido em `cmcrm-dev-01`. Uma
revisão adversarial independente (segunda sessão com mentalidade de red team, ou segunda
instância de `security-reviewer`) valida achados críticos e mitigações antes do gate.

## 3. Objetivo principal
Produzir um modelo de ameaças formal (STRIDE) dos fluxos reais de maior valor do CMCRM,
documentar e testar manualmente casos de abuso de regra de negócio, e realizar pentest
autorizado e limitado em `cmcrm-dev-01`, com mitigação dos achados críticos.

## 4. Contexto do CMCRM
Repositório `https://github.com/ASFKM/CMCRM` (privado), host `cmcrm-dev-01`
(`ssh -i ~/.ssh/openai_ops_ed25519 sakae@192.168.3.197`, confirme IP atual), repo em
`/home/sakae/projects/cmcrm`, escopo real `production/`.

**Fluxos de maior risco de abuso de regra de negócio (por natureza do produto, não
suposição):**
- **Motor de aprovações** (desconto/valor financeiro real) — desde a Fase 17 do Gate F,
  existem múltiplos `actionType` de ação real disparada por aprovação. Um bypass aqui move
  dinheiro/desconto real.
- **Runtime de 9 agentes de IA** — cada agente tem um conjunto de tools próprio; execução
  de tool consome orçamento de IA real (custo real de token). Um agente que executa tool
  fora do seu escopo, ou um prompt injection através de dado de tenant que vira contexto do
  modelo, são vetores plausíveis (já houve achado real de dispatch sem allowlist,
  corrigido na Fase 19 do doc12 — verifique se o padrão se repete em outro ponto).
- **Integrações OAuth (Google/Microsoft) e webhooks (WhatsApp Cloud API)** — validação de
  assinatura/origem de webhook e escopo de token OAuth são pontos clássicos de abuso.
- **Auditoria como alvo** — a tabela de auditoria tem trigger imutável desde a migration
  `0013`; avalie se existe algum caminho (ex. operação direta no banco por um worker mal
  configurado, ou reset de sequência) que a contorne.
- **Exportação de dados e relatórios/Análise de IA** (motor de relatórios da Fase 19 do
  doc12) — superfície de exfiltração de dado agregado.

**Modelo de deploy:** instalação dedicada (validada, único modelo real hoje). Modelo SaaS
multi-tenant compartilhado **não está decidido pelo produto**
(`docs/CMCRM_11_RELEASE_READINESS_E_RUNBOOK_v1.0.md` §2.2) — modele ameaças para o modelo
ATUAL; qualquer ameaça específica de um futuro SaaS compartilhado deve ser registrada como
hipótese/nota, não como achado do modelo de ameaças fechado desta fase.

## 5. Entradas obrigatórias
`docs/engineering-control/00-plano-mestre.md`, `00-arquitetura-inicial.md`,
`00-matriz-de-riscos.md` (R6), `00-registro-de-decisoes.md` (D1, D3), 
`00-estrategia-de-branches.md`, `00-matriz-de-achados.md`, e o relatório de fechamento da
Fase 3 (matriz de autorização + superfície de ataque por área — **use isso como ponto de
partida, não remapeie do zero**).

## 6. Handoff da fase anterior
Da Fase 3: matriz de autorização completa, lista de achados de segurança (corrigidos e
aceitos), superfície de ataque por área. Se indisponível, rode uma varredura rápida das
rotas/guards de `apps/api` você mesmo antes de montar os DFDs.

## 7. Escopo
Ativos e classificação de dados; atores/perfis; DFDs dos fluxos listados na seção 4;
fronteiras de confiança; STRIDE por fluxo; casos de abuso de regra de negócio; pentest
manual autorizado em `cmcrm-dev-01`.

## 8. Fora de escopo
Qualquer teste contra a instalação dedicada de cliente real; qualquer ataque destrutivo,
de exfiltração real, ou que cause indisponibilidade mesmo em dev; decisão de produto sobre
o modelo SaaS.

## 9. Habilidades exigidas
Modelagem de ameaças, STRIDE ou equivalente; análise de abuso de regra de negócio;
pentest web/API autorizado; segurança de sistemas multi-tenant; análise de domínio do CRM
(pipeline de vendas, aprovações, IA agentic).

## 10. Agentes e subagentes
`security-reviewer` (modelagem + testes manuais) + implementador (mitigações, branch
própria) + revisor adversarial independente (segunda sessão, mentalidade de red team,
tenta ativamente invalidar as mitigações propostas antes de aprovar).

## 11. Ações autorizadas
Criar diagramas de fluxo de dados (Mermaid — suportado nativamente em Artifacts, sem
ferramenta externa); registrar ameaças/casos de abuso na Matriz de Achados; testar
manualmente em `cmcrm-dev-01` com dado sintético (criar organizações/usuários de teste
dedicados); corrigir mitigações críticas em commits pequenos numa branch própria; usar
OWASP ZAP/Burp Community **apenas contra `cmcrm-dev-01`**.

## 12. Ações que exigem aprovação
Qualquer teste fora de `cmcrm-dev-01`; qualquer ação que gere carga significativa, mesmo em
dev; qualquer simulação de ataque que envolva dado real de cliente (nunca deve acontecer,
mas se surgir a tentação de "testar com dado real para ser realista", pare e pergunte).

## 13. Plano operacional da fase
1. Inventário de ativos: o que é dado pessoal, financeiro, credencial, propriedade
   intelectual do cliente — classificar por sensibilidade.
2. Atores: usuário comum, perfis administrativos (`org_admin`, `gestor-comercial`,
   `executivo-comercial` — confirme os perfis reais no RBAC), integrações externas
   (Google/Microsoft/WhatsApp/CMSaaS), jobs/workers (Temporal).
3. DFDs dos 5 fluxos listados na seção 4 (Mermaid).
4. Fronteiras de confiança em cada DFD (onde o dado cruza de não-confiável para
   confiável: entrada de webhook, entrada de usuário, resposta de modelo de IA).
5. STRIDE por fluxo (Spoofing/Tampering/Repudiation/Information disclosure/Denial of
   service/Elevation of privilege).
6. Casos de abuso de regra de negócio concretos, por exemplo: aprovar desconto acima do
   próprio limite de alçada; manipular resposta de agente de IA para vazar dado de outro
   tenant via tool de leitura; reenviar webhook duplicado para duplicar efeito
   (idempotência); forjar assinatura/origem de webhook.
7. Priorização por impacto × probabilidade.
8. Pentest manual autorizado dos itens priorizados, em `cmcrm-dev-01`, dado sintético,
   sem causar indisponibilidade nem persistir dado real.
9. Mitigar achados críticos (código real, commit rastreável) e registrar plano formal para
   os demais.
10. Revisão adversarial independente — tenta ativamente quebrar a mitigação antes de
    aprovar.
11. Relatório de fechamento e handoff.

## 14. Ferramentas candidatas
STRIDE manual; Mermaid para DFDs (nativo em Artifacts); OWASP ZAP / Burp Community para
testes manuais assistidos, só em `cmcrm-dev-01`.

## 15. Critérios para selecionar ferramentas
Sem custo; sem necessidade de enviar dado do projeto a serviço externo (ferramentas rodam
localmente); Mermaid evita depender de ferramenta proprietária de diagramação.

## 16. Estratégia de baseline
Nenhum modelo de ameaças formal existe hoje — o "antes" é a ausência do documento. Registre
isso explicitamente no relatório, não pule a etapa.

## 17. Estratégia de implementação
Modelagem completa (DFDs + STRIDE + casos de abuso) antes de qualquer teste manual — testar
sem modelo vira "achismo direcionado", não modelagem de ameaças. Mitigações em commits
isolados, um por achado crítico.

## 18. Estratégia de testes
Cada ameaça crítica testada manualmente precisa de reprodução documentada (passo a passo)
e, quando mitigada, de um teste de regressão automatizado (reaproveitando infraestrutura
das Fases 2/3) que prove que a mitigação se mantém.

## 19. Estratégia de validação
Toda ameaça crítica relacionada a pelo menos um controle existente ou proposto e a um
teste. Revisão adversarial deve tentar contornar cada mitigação antes de aprovar o gate.

## 20. Estratégia de rollback
Mitigações são commits isolados e revertíveis. Nenhuma mudança de infraestrutura
disruptiva nesta fase.

## 21. Artefatos obrigatórios
`artifacts/security/fase-04/` (DFDs em Mermaid, registro STRIDE completo, relatório de
pentest manual com passos de reprodução, árvore de ataque para os 2-3 cenários mais
críticos), `docs/engineering-control/fase-04/relatorio-fechamento.md`.

## 22. Evidências obrigatórias
Prova de exploração (dev, sintético) + prova de mitigação por ameaça crítica; DFDs
completos; registro STRIDE por fluxo.

## 23. Critérios de aceite
Ativos e fronteiras de confiança mapeados; diagramas atualizados; ameaças críticas
identificadas e testadas; casos de abuso documentados; mitigações implementadas ou
formalmente planejadas; riscos residuais registrados; resultados reproduzíveis; pentest
documentado; revisão adversarial concluída; cada ameaça crítica ligada a controle e teste.

## 24. Gate de encerramento
**APROVADO** / **APROVADO COM RESSALVAS** / **REPROVADO**, decidido pelo revisor
adversarial independente.

## 25. Relatório final
Estrutura padrão de fechamento (20 itens). Salvar em
`docs/engineering-control/fase-04/relatorio-fechamento.md`.

## 26. Handoff para a próxima fase
Lista de componentes/dependências que a modelagem aponta como maior superfície de risco
(prioriza onde a Fase 5 foca primeiro os scanners); casos de abuso não totalmente
mitigados (a Fase 5 pode revelar dependência vulnerável relacionada).

## 27. Prompt atualizado da próxima fase
Gerar `prompts/fase-05-vulnerabilidades.md` atualizado incorporando: componentes
prioritários identificados pela modelagem de ameaças, e o estado real do achado
`CMCRM-P5-000` (o alerta Dependabot HIGH pendente desde 04/08, que a Fase 5 deve triar
como primeiro item).

---

**Esta fase foi encerrada. Abra uma nova conversa, forneça o handoff e os artefatos
indicados, e utilize o Prompt Atualizado da Fase 5.**
