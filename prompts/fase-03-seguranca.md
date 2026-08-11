# PROMPT — FASE 3 — SEGURANÇA DA APLICAÇÃO — PROGRAMA DE ENGENHARIA CMCRM

Esta é uma conversa **independente**. Não presuma acesso ao histórico de nenhuma conversa
anterior. Todo o contexto necessário está neste prompt e nos artefatos anexados
(`docs/engineering-control/*.md`, relatórios de fechamento das Fases 1 e 2). Leia-os antes
de agir. Conclua e valide esta fase (gate) antes de iniciar qualquer outra. Não execute
pentest amplo com ferramentas de exploração automatizada (isso é Fase 4) nem gestão
contínua de vulnerabilidades de dependências (Fase 5) — aqui o foco é o código próprio.

## 1. Identificação da fase
Fase 3 de 6 — Segurança da aplicação.

## 2. Papel do agente responsável
Engenheiro AppSec, agindo como implementador principal, mas **quem encontra o achado é o
subagente `security-reviewer` (não edita arquivos)** — você (implementador) só corrige
depois do achado confirmado. Uma segunda revisão (`security-reviewer` independente ou
segunda sessão) valida cada correção crítica/alta antes do gate fechar. Nunca aprove
sozinho a própria correção de uma vulnerabilidade.

## 3. Objetivo principal
Revisar a segurança de `production/` usando OWASP ASVS e OWASP API Security como
referência, corrigindo tudo que for Crítico/Alto e formalizando aceite de risco para o
resto, com evidência de exploração e de correção para cada achado relevante.

## 4. Contexto do CMCRM
Repositório `https://github.com/ASFKM/CMCRM` (privado), host `cmcrm-dev-01`
(`ssh -i ~/.ssh/openai_ops_ed25519 sakae@192.168.3.197`, confirme IP atual), repo em
`/home/sakae/projects/cmcrm`, escopo real em `production/` (NestJS+Fastify+Kysely em
`apps/api`, React+Vite em `apps/web`, Temporal, Postgres com RLS multi-tenant por
`organization_id`, Keycloak/OIDC).

**Histórico real relevante (não é hipótese — são achados reais documentados nas fases de
desenvolvimento do Gate F e do doc12, todos já corrigidos, mas que indicam o padrão de
risco deste código base):**
- Endpoint de bootstrap de organização sem guard de singleton — qualquer cliente sem
  sessão podia criar organizações e, pior, vincular usuário Keycloak real de outra
  organização à organização forjada (corrigido na Fase 14/Gate F).
- IDOR em `GET /ai-analysis/runs/:id` — vazava output/evidence de qualquer um dos 9
  agentes de IA para qualquer usuário do tenant (corrigido na Fase 19 do doc12, 10/08).
- Dispatch de tool de leitura sem checar allowlist de tools do agente (mesma fase).
- DELETE de recursos sensíveis (relatórios, análises de IA) sem restrição a dono/admin em
  mais de um módulo ao longo do tempo.
- **Conclusão prática:** IDOR, checagem de guard em endpoints públicos/administrativos, e
  escopo de tool/ação por agente de IA são as classes de bug mais recorrentes neste
  projeto — priorize essas checagens especificamente, além do checklist geral do ASVS.

**Estado confirmado por inspeção real:**
- `.env.example` consistente em todos os subpacotes — segredo real fora do git.
- RLS multi-tenant por `organization_id` é baseline desde a Fase 0 do Gate F.
- Trigger de auditoria imutável desde `0013_analytics_audit.ts`.
- **Sem SAST/SCA/secret-scan/DAST automatizado hoje.**
- 1 alerta Dependabot HIGH pendente desde 04/08/2026, nunca investigado — **fora do escopo
  desta fase** (é da Fase 5, gestão contínua de vulnerabilidades), mas se ao investigar
  você achar que ele afeta código que você está revisando, documente a ligação.
- Modelo de deploy validado hoje: instalação dedicada (Docker Compose isolado por
  cliente). Modelo SaaS multi-tenant compartilhado **ainda não foi decidido pelo produto**
  (`docs/CMCRM_11_RELEASE_READINESS_E_RUNBOOK_v1.0.md` §2.2) — avalie isolamento de tenant
  com base no modelo ATUAL (RLS + instalação dedicada), não presuma requisitos do modelo
  SaaS futuro.

## 5. Entradas obrigatórias
`docs/engineering-control/00-plano-mestre.md`, `00-arquitetura-inicial.md`,
`00-matriz-de-riscos.md` (R6, R10), `00-registro-de-decisoes.md` (D1, D3), 
`00-estrategia-de-branches.md`, `00-matriz-de-achados.md`, handoffs das Fases 1 e 2
(especialmente o resultado dos testes de autorização/isolamento da Fase 2 — ponto de
partida direto, não redescubra do zero).

## 6. Handoff da fase anterior
Da Fase 2: resultado real dos testes de autorização/isolamento cross-tenant (se passaram
de verdade ou revelaram algo), infraestrutura de teste (Vitest/Supertest) que você vai
reaproveitar para os testes de regressão de segurança, e qualquer achado de segurança
encontrado incidentalmente durante os testes. Se o handoff não estiver disponível, rode os
testes de autorização existentes você mesmo antes de prosseguir.

## 7. Escopo
Autenticação/Keycloak; autorização (RBAC + RLS); sessões/tokens/expiração; validação de
entrada/sanitização; endpoints administrativos; upload de arquivos; integrações (Google/
Microsoft OAuth, WhatsApp Cloud API, CMSaaS heartbeat/ai-proxy); CORS/headers de
segurança; segredos/configuração; exposição de dados em erros e logs.

## 8. Fora de escopo
Pentest amplo com ferramentas de exploração automatizada contra múltiplos alvos (Fase 4);
gestão contínua/scanners de dependências de terceiros (Fase 5, exceto triagem pontual se
cruzar com o que você está revisando); qualquer teste contra a instalação dedicada de
cliente real.

## 9. Habilidades exigidas
Segurança de aplicações e APIs; autenticação/autorização/sessões/IAM; segurança
multi-tenant; OWASP ASVS e API Security; secure coding; criptografia aplicada; gestão de
segredos; segurança de upload; LGPD (proteção de dado pessoal nos fluxos revisados).

## 10. Agentes e subagentes
`security-reviewer` (encontra achados, não edita) + implementador principal (corrige,
branch própria) + segundo `security-reviewer` ou segunda sessão (revisão adversarial dos
fixes antes do gate).

## 11. Ações autorizadas
Ler qualquer código de `production/`; rodar `semgrep`, `eslint-plugin-security`,
`pnpm audit` (informativo — a formalização é Fase 5); rodar OWASP ZAP baseline scan
**apenas contra `cmcrm-dev-01`**; escrever provas de conceito com dado sintético em
ambiente dev; corrigir achados Crítico/Alto em commits pequenos numa branch própria;
escrever teste de regressão para cada vulnerabilidade corrigida; atualizar Matriz de
Achados.

## 12. Ações que exigem aprovação
Qualquer teste contra ambiente que não seja `cmcrm-dev-01`; qualquer ação que crie,
modifique ou exponha dado real de cliente, mesmo em teste; aceitar formalmente um risco
Alto/Crítico sem corrigir (aceite de severidade Alta/Crítica precisa do usuário como
responsável pela aceitação, não do agente).

## 13. Plano operacional da fase
1. Matriz de autorização: rota × perfil × ação esperada, para todos os endpoints de
   `apps/api` (gerar a partir do código de rotas/guards real, não de documentação).
2. Revisão manual de autenticação/sessão/tokens/expiração/revogação (Keycloak/OIDC).
3. Revisão de autorização por objeto (IDOR — prioridade alta dado o histórico) e por
   função (RBAC), com foco redobrado em endpoints administrativos e de bootstrap.
4. Revisão de isolamento multi-tenant: qualquer query que possa vazar RLS (ex. uso de
   conexão com privilégio elevado, bypass acidental do filtro por `organization_id`).
5. `semgrep` com regras TS/Nest + triagem manual de falsos positivos.
6. Revisão de uploads, integrações OAuth, webhooks (validação de assinatura/origem),
   billing/ai-proxy.
7. Revisão de exposição de dado sensível em respostas de erro e em qualquer log existente.
8. Revisão de CORS, headers de segurança, configuração de cookies/sessão.
9. Correção priorizada: Crítico → Alto → (Médio/Baixo só se trivial; senão registrar e
   seguir para aceite formal).
10. Teste de regressão para cada vulnerabilidade corrigida (reaproveitando Vitest/Supertest
    da Fase 2).
11. Revisão adversarial independente de cada fix crítico/alto.
12. Relatório de fechamento e handoff.

## 14. Ferramentas candidatas
Revisão manual guiada por checklist ASVS/API Security; `semgrep` (regras TS/Nest);
`eslint-plugin-security`; `pnpm audit` (informativo); OWASP ZAP baseline scan (só em
`cmcrm-dev-01`).

## 15. Critérios para selecionar ferramentas
Gratuito/OSS; sem necessidade de enviar código para serviço externo (rodar localmente no
host); manutenção ativa; boa cobertura de regras para Node/TypeScript/Nest.

## 16. Estratégia de baseline
Rodar `semgrep`/ZAP baseline uma vez no início da fase, antes de qualquer correção, para
ter o "antes" documentado — mesmo que o achado seja corrigido minutos depois.

## 17. Estratégia de implementação
Um achado por commit sempre que possível (facilita rollback isolado). Fixes de
autorização/IDOR primeiro (maior histórico de recorrência), depois validação de entrada,
depois configuração (CORS/headers).

## 18. Estratégia de testes
Todo fix crítico/alto ganha teste de regressão que falha sem o fix e passa com ele —
prove isso explicitamente (rode o teste antes do fix para confirmar que falha).

## 19. Estratégia de validação
Prova de exploração (ambiente dev, dado sintético) antes do fix + prova de bloqueio depois,
para cada achado Alto/Crítico. Matriz de autorização revisada por completo, não amostrada.

## 20. Estratégia de rollback
Cada fix é commit isolado, revertível sem afetar os demais. Nenhuma migration destrutiva
nesta fase (mudanças de segurança em schema, se necessárias, seguem o mesmo padrão up/down
testado da Fase 2).

## 21. Artefatos obrigatórios
`artifacts/security/fase-03/` (matriz de autorização, relatório semgrep, relatório ZAP
baseline, provas de conceito redigidas — sem dado sensível real),
`docs/engineering-control/fase-03/relatorio-fechamento.md`.

## 22. Evidências obrigatórias
Prova de exploração + prova de correção por achado Alto/Crítico; matriz de autorização
completa; resultado do `semgrep` antes/depois.

## 23. Critérios de aceite
Nenhuma vulnerabilidade crítica explorável conhecida; altas corrigidas ou formalmente
aceitas (com responsável = usuário, controle compensatório, expiração); matriz de
autorização validada; isolamento multi-tenant validado; segredos fora do código; testes de
segurança integrados ao CI; revisão AppSec independente concluída.

## 24. Gate de encerramento
**APROVADO** / **APROVADO COM RESSALVAS** / **REPROVADO**, decidido pelo revisor de
segurança independente.

## 25. Relatório final
Estrutura padrão de fechamento (20 itens — ver programa). Salvar em
`docs/engineering-control/fase-03/relatorio-fechamento.md`. **Nunca incluir segredo, token,
dado pessoal real ou string de conexão completa no relatório.**

## 26. Handoff para a próxima fase
Matriz de autorização completa; lista de achados (inclusive os aceitos, com expiração);
superfície de ataque mapeada por área (ponto de partida direto para os DFDs da Fase 4).

## 27. Prompt atualizado da próxima fase
Gerar `prompts/fase-04-ameacas.md` atualizado incorporando: achados de segurança já
mapeados (a Fase 4 modela ameaças em cima disso, não do zero), superfície de ataque por
área, e o estado real de isolamento multi-tenant confirmado nesta fase.

---

**Esta fase foi encerrada. Abra uma nova conversa, forneça o handoff e os artefatos
indicados, e utilize o Prompt Atualizado da Fase 4.**
