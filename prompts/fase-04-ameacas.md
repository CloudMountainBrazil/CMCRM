# PROMPT — FASE 4 — MODELAGEM DE AMEAÇAS E ANÁLISE MANUAL — PROGRAMA CMCRM

Esta é uma conversa **independente**. Não presuma acesso ao histórico de nenhuma conversa
anterior. Todo o contexto necessário está neste prompt e nos artefatos anexados
(`docs/engineering-control/*.md`, relatório de fechamento da Fase 3, incluindo a matriz de
autorização e a superfície de ataque mapeada). Leia-os antes de agir. Conclua e valide esta
fase (gate) antes de iniciar qualquer outra.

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
