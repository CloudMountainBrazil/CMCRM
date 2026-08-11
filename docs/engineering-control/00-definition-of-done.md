# CMCRM — Definition of Done Global do Programa

O programa completo só é considerado concluído quando **todos** os itens abaixo forem
verdadeiros. Adaptado ao estado real do CMCRM identificado na Conversa 0 (não é uma lista
genérica — cada item tem um "hoje" e um "feito" verificável).

1. As 6 fases foram executadas em conversas independentes, cada uma com handoff formal.
2. Todos os gates de fase foram avaliados (APROVADO / APROVADO COM RESSALVAS / REPROVADO),
   nenhum pulado.
3. `production/` tem baseline de qualidade registrado (lint, typecheck, build, complexidade,
   duplicação) — **hoje: inexistente, ESLint/Prettier não configurados**.
4. Quality gates automatizados em CI — **hoje: `.github/workflows/` não existe**.
5. Fluxos críticos cobertos por teste automatizado (não apenas e2e manual) — **hoje: 22
   specs Playwright e2e, zero unit/integration**.
6. Testes de autorização (RBAC) e isolamento multi-tenant (RLS) aprovados por teste
   automatizado, não só por inspeção de código.
7. Isolamento entre organizações (`organization_id`) validado com teste real de vazamento
   cross-tenant.
8. Testes de performance com baseline e limites (performance budget) registrados —
   **hoje: nenhum teste de carga existe**.
9. Nenhuma vulnerabilidade crítica explorável conhecida em `production/`.
10. Vulnerabilidades altas corrigidas ou formalmente aceitas com expiração — **hoje: 1
    alerta Dependabot HIGH pendente desde 04/08/2026, nunca investigado**.
11. Modelo de ameaças documentado (STRIDE ou equivalente) cobrindo os fluxos reais do CRM
    (pipeline de vendas, aprovações, IA, integrações).
12. Casos de abuso críticos avaliados, incluindo abuso de regras de negócio (ex. desconto,
    aprovações — já existe motor real desde a Fase 9 do Gate F).
13. Sistema de gestão de vulnerabilidades operacional (scan contínuo + triagem + SLA) —
    **hoje: nenhum scanner automatizado rodando**.
14. SBOM gerada por release — **hoje: não existe**.
15. Scans (SAST/SCA/secret/container) integrados ao CI/CD.
16. Logs estruturados implementados em `apps/api` — **hoje: logger padrão do Nest/console,
    sem `pino`/`winston`**.
17. Métricas e traces correlacionados (trace_id ponta a ponta) — **hoje: zero
    observabilidade, nenhuma menção a OpenTelemetry/Sentry/Prometheus/Grafana**.
18. Auditoria funcionando end-to-end — **base já existe** (trigger imutável desde a
    migration `0013`); falta validar cobertura completa e correlação com logs/traces.
19. Alertas configurados e testados (não só definidos em papel).
20. Sistema de análise de bugs (error tracking com agrupamento/fingerprint) funcionando —
    **hoje: não existe**.
21. Bugs corrigidos durante o programa possuem teste de regressão associado.
22. Dashboards mínimos disponíveis (saúde, latência, erros, segurança, bugs, negócio).
23. Runbooks concluídos (deploy, rollback, resposta a incidente) — parcialmente já existe
    (`CMCRM_11_RELEASE_READINESS_E_RUNBOOK_v1.0.md`), a completar nas Fases 5/6.
24. Backlog técnico remanescente priorizado (dívida técnica que não foi resolvida no
    programa, mas está registrada e ordenada).
25. Riscos residuais registrados na Matriz de Riscos/Achados, todos com dono.
26. Rollback documentado e testado nos pontos críticos (migrations, CI, deploy).
27. Documentação (`docs/`) atualizada refletindo as mudanças do programa.
28. Revisões independentes concluídas em todas as 6 fases (implementador ≠ aprovador).
29. Evidências armazenadas em `artifacts/` (ou referenciadas quando grandes demais para git).
30. Relatório final consolidado produzido ao fechar a Fase 6.

## Observação sobre o modelo SaaS

Os critérios 6, 7, 11 e 12 devem ser satisfeitos para o modelo **atualmente validado**
(instalação dedicada). Se o modelo SaaS multi-tenant compartilhado for decidido e
implementado depois deste programa, ele exigirá sua própria rodada de segurança/ameaças —
isso é declarado explicitamente como **fora do escopo da Definition of Done atual**, não
uma lacuna do programa.
