# CMCRM — Plano do Gate E e Caminho até a Operação v1.0

**Status:** proposto — aguardando aprovação do proprietário do produto
**Data:** 04 de agosto de 2026
**Objetivo:** sequenciar os 12 spikes técnicos obrigatórios do Gate E (doc 06 §22), amarrar a eles as 5 decisões de escopo fechadas em 04/08/2026 (doc 07 §2.19) e a trilha cross-project no CMSaaS, e definir o critério de saída que autoriza o PRD executável e o início do Gate F — sem pular etapas de governança (doc 00 §4).
**Não faz parte deste plano:** o PRD executável em si e o sequenciamento detalhado do Gate F (desenvolvimento de produção). Por governança (doc 00 §3, regra 1), essas duas coisas só podem ser produzidas depois que os spikes abaixo estiverem concluídos e registrados como ADRs — planejá-las agora seria antecipar decisões que dependem do resultado dos spikes.

---

## 1. Princípio transversal — backend-first

Premissa operacional fechada em 04/08/2026: **tudo que for possível deve rodar no backend**, para que nenhuma tarefa se perca se o frontend for atualizado ou a sessão do usuário reiniciar. Isso reforça o que o doc 06 §3.3 já chama de "Backend-first workflows" e vira critério de aceite explícito para os spikes 2, 3, 4, 6, 7, 8 e 10 abaixo:

- nenhuma execução longa (sincronização de e-mail, processamento de reunião, execução de agente de IA, follow-up) pode depender da aba do navegador permanecer aberta;
- todo estado de job é consultado via API/SSE, nunca mantido só na memória do cliente;
- autorização e regras críticas vivem no backend, nunca só no frontend.

Cada spike abaixo que envolve execução longa ou estado persistente deve validar explicitamente esse critério antes de ser considerado concluído.

---

## 2. Pré-requisito imediato — fechar o Gate D

O Gate D está tecnicamente completo (16/16 fases, doc 08 v1.12), mas falta:

1. **Fase 12** — as 8 rotas de administração de IA hoje em `StubPage` (`/admin/ai/skills`, `/ai/knowledge`, `/ai/autonomy`, `/ai/credentials`, `/ai/runs`, `/admin/privacy`, `/admin/audit`, `/ai/agents/communication/test`) precisam de UI navegável (ainda sem backend real, como o resto do protótipo).
2. **Aprovação visual final** do proprietário do produto — 18º e último critério do checklist técnico do Gate D, decisão humana, não técnica.

Isso não bloqueia o início dos spikes do Gate E (que rodam em paralelo, sem depender da UI), mas bloqueia o encerramento formal do Gate D no doc 00.

---

## 3. Gate E — sequenciamento dos 12 spikes

Cada spike produz um ADR (Architecture Decision Record) e, quando aplicável, um protótipo técnico isolado (não é código de produção — é validação). Nenhum spike autoriza sozinho o início do Gate F.

### Trilha paralela, sem dependências (pode começar imediatamente)

**Spike 1 — Design system e tabela de dados densa**
Decidir entre AG Grid Community e uma tabela controlada com TanStack Table para as telas de lista (Empresas, Oportunidades, etc.). Não depende de backend; pode rodar em paralelo com tudo abaixo, inclusive reaproveitando o design system já validado no Gate C/D.

### Grupo 1 — Fundação (bloqueia todo o resto)

**Spike 2 — PostgreSQL + RLS**
Modelo de dados multi-tenant com Row-Level Security, incorporando desde já: busca full-text (pg_trgm + unaccent + FTS, decisão fechada em 04/08 — já era baseline do doc 06, sem custo incremental de stack) e a tabela de auditoria de negócio (decisão fechada em 04/08, tarefa padrão deste spike, não uma decisão de arquitetura à parte).

**Spike 3 — Keycloak**
Identidade, SSO, 2FA, e a base de multi-tenancy que o RLS do Spike 2 vai aplicar. Sem isso, nenhuma integração ou agente de IA pode ser autorizado corretamente.

**Spike 4 — Temporal**
Motor de workflows duráveis. Dado o princípio backend-first (§1), tratar como prioridade alta e não opcional: é a peça que garante que sincronização de e-mail, processamento de reunião e execuções de agente sobrevivam a reinícios de sessão ou do frontend. Validar operacionalmente (é a condição que o doc 06 já impõe) antes dos Grupos 2 e 3 dependerem dele.

### Grupo 2 — Núcleo de IA

**Spike 5 — AI runtime**
Vercel AI SDK 6 + camada própria de providers e tools, já desenhado para os 7 agentes especializados e incorporando a decisão fechada em 04/08: regras determinísticas leves para casos críticos (reatribuição de lead parado, alerta de SLA) rodando ao lado da IA, não substituídas por ela. Depende do Spike 4 (Temporal) para execução durável.

**Spike 6 — MCP**
Fronteira externa de ferramentas (tools internas continuam nativas e tipadas, MCP só para integrações externas). Depende do Spike 5.

### Grupo 3 — Integrações externas (ordem de prioridade de diferenciação de produto)

**Spike 7 — WhatsApp Cloud API**
Modelo híbrido já decidido (número de equipe + número pessoal, doc 01 §12.1). Prioridade alta: é a integração que diferencia o CMCRM do TwentyCRM (que não tem WhatsApp nativo).

**Spike 8 — Google Workspace**
Decisão fechada em 04/08: inbox completo via IMAP/SMTP (não só agenda/reuniões), nos moldes do TwentyCRM. É o spike de integração mais pesado do grupo — força uma decisão de retenção/criptografia de e-mail durante o próprio spike, reaproveitando o framework de SLA/RPO/RTO já fechado para o PreSales.

**Spike 9 — Microsoft 365**
Mesma profundidade e mesma decisão de retenção/criptografia do Spike 8, adaptada ao Graph API da Microsoft.

**Spike 10 — Documentos e reunião**
Processamento de reunião (transcrição, briefing, decisões) e documentos. Depende dos Spikes 4 (Temporal, para jobs longos de transcrição/análise) e 5 (AI runtime).

### Grupo 4 — Plataforma e operação

**Spike 11 — Cliente OpenAPI + governança de integrações no CMSaaS**
Duas coisas amarradas pela decisão fechada em 04/08: (a) cliente para consumir a API do PreSales Compliance Platform (integração bidirecional obrigatória); (b) os hooks que o CMCRM precisa expor para que o CMSaaS centralize a governança de outras integrações e o custo/token de IA (ativação, limites, credenciais, bilhetagem de tokens, escolha de modelo por tarefa) — a metade CMSaaS dessa governança é trabalho cross-project, ver §4.

**Spike 12 — Topologia dedicada**
Docker Compose para instalação dedicada (cliente on-premise) vs. Kubernetes/Helm para o SaaS multi-tenant operado pelo CMSaaS. Só faz sentido depois que os Spikes 2–4 estiverem validados (é sobre como empacotar o que já foi decidido, não uma decisão nova de arquitetura de dados).

---

## 4. Trilha paralela — pendências cross-project no CMSaaS

Fora do repositório do CMCRM, sem bloquear os spikes acima, mas bloqueando a operação multi-tenant real mesmo depois do Gate E pronto. Nenhuma das 5 existe hoje do lado do CMSaaS:

1. Roadmap do CMCRM dentro do CMSaaS → Sistemas, idêntico ao do PreSales.
2. Planos/preços/limites do CMCRM geridos no CMSaaS, mesmo modelo do PreSales.
3. Dados de organização/branding e informações de assinatura/contrato do CMCRM expostos (leitura) pelo CMSaaS.
4. CMCRM envia (push) logs/vulnerabilidades/bugs para o CDC do CMSaaS, submenu idêntico ao já existente para o PreSales.
5. **(novo, 04/08)** Governança de custo/token de IA e escolha do melhor modelo por tarefa, centralizada no CMSaaS — mesmo modelo já usado para o PreSales, permite bilhetar uso de tokens.

Recomendação: abrir esses 5 itens como uma frente de trabalho própria no repositório do CMSaaS, em paralelo ao Gate E do CMCRM — não são spikes técnicos de validação, são desenvolvimento direto (o padrão já existe, replicado do PreSales).

---

## 5. Critério de saída do Gate E

O Gate E está pronto para autorizar o PRD executável quando:

- os 12 spikes têm ADR registrado (decisão + motivo + alternativas descartadas);
- o critério backend-first (§1) foi validado explicitamente nos spikes 4, 5, 7, 8, 9 e 10;
- o Gate D está formalmente encerrado (§2);
- as 5 pendências cross-project (§4) têm pelo menos a governança de dados definida no CMSaaS (não precisam estar 100% implementadas, mas o contrato de dados entre CMCRM e CMSaaS precisa existir).

Só então o doc 00 autoriza a produção do PRD executável e do plano de construção do Gate F — que vai sequenciar os 26 módulos já listados no doc 06 §3.1 (identity, organizations, companies, opportunities, ai-agents, billing, etc.) em fases de implementação, seguindo o mesmo protocolo de fases-em-chats-novos que funcionou para o Gate D.

---

## 6. Protocolo de execução

Mesmo protocolo validado no Gate D: cada spike (ou grupo de spikes sem dependência entre si) roda como uma fase em uma conversa nova, com prompt de handoff apontando para este documento e para o ADR do spike anterior quando houver dependência. Recomenda-se um painel de acompanhamento (como `design/gate-d-painel-fases.html`) se o proprietário do produto quiser o mesmo nível de visibilidade que teve no Gate D — não criado neste documento, a decidir.

---

## 7. Registro de alterações

| Versão | Data | Alteração |
|---|---|---|
| 1.0 | 04/08/2026 | Primeira versão. Sequenciamento dos 12 spikes do Gate E em 5 grupos por dependência, amarrado às 5 decisões de escopo do doc 07 §2.19 e ao princípio backend-first. Trilha cross-project CMSaaS (5 itens) documentada como paralela. Critério de saída do Gate E definido. |
