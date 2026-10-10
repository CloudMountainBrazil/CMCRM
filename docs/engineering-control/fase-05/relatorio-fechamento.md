# CMCRM — Relatório de Fechamento — Fase 5 (Sistema de Análise e Gestão de Vulnerabilidades)

**Programa:** Engenharia CMCRM (6 fases) · **Fase:** 5 de 6 · **Data:** 2026-08-11/12
**Branch:** `eng/fase-05-vulnerabilidades` (a partir de `eng/fase-04-ameacas`) · **PR:** aberto contra `eng/fase-04-ameacas` ao final deste documento
**Implementador:** sessão única (background job), com 2 subagentes independentes (`infra-reviewer`, `security-reviewer`)

## 1. Resumo executivo

A Fase 5 integrou SAST (semgrep), SCA (pnpm audit + Dependabot), secret scanning (gitleaks),
container/IaC scanning (Trivy) e SBOM (Syft+Grype) ao pipeline de CI/CD real do CMCRM,
com SLA de correção por severidade, bloqueio de merge/release para achado Crítico/Alto não
triado, e um dashboard mínimo (Matriz de Achados + artifacts de CI). **13 achados
registrados** (`CMCRM-P5-001` a `013`), incluindo a triagem retroativa dos 18 alertas
Dependabot já fechados e o scan completo de segredos no histórico (0 real).

**Teste ponta a ponta real, não simulado:** um CVE conhecido (`lodash@4.17.20`,
GHSA-35jh-r3h4-6jhm) foi reintroduzido deliberadamente num branch isolado (nunca em
`master`) e um PR real (#5) foi aberto contra a branch da fase. O job `sca` do GitHub
Actions **bloqueou corretamente** o merge com o CVE presente; revertido, a correção foi
confirmada limpa localmente (`pnpm audit` 0 achados). Esse mesmo teste ao vivo **encontrou
e corrigiu 3 defeitos reais de infraestrutura de CI** só visíveis num checkout limpo do
Actions (permissões de SARIF, licenciamento pago do `gitleaks-action`, falha de instalação
do `trivy-action`) — mesmo padrão de achado real já registrado como `R13` na Fase 1.

**Dois revisores independentes** (`infra-reviewer` e `security-reviewer`, sessões sem
contexto de implementação) auditaram o resultado com ceticismo real — reproduzindo comandos
via SSH/Docker, não confiando na documentação. Encontraram e eu corrigi: **1 regressão
funcional real e crítica** introduzida pela própria correção de segurança desta fase
(migração para usuário não-root quebrava upload de documentos/reuniões/comunicações — não
pega pelo smoke test manual original, corrigida e reverificada com prova real); 1 erro de
contagem em 3 documentos (7 CVEs reais suprimidos, não "~18"); 1 achado retroativo nunca
registrado formalmente (`.env` no contexto de build); gap no filtro de `paths` do CI
(corrigido); confirmação de que Trivy `config` não suporta `docker-compose.yml` em nenhuma
versão (gap de ferramenta documentado, não fabricado); e um limite estrutural real — este
repositório está no plano GitHub Free, então **o "bloqueio" de release é hoje só
convenção/CI vermelho, não uma trava de plataforma** (branch protection exige plano pago),
registrado como risco residual explícito para decisão do usuário.

Gate proposto pelo implementador e **confirmado pelo revisor de segurança independente,
após as ressalvas serem corrigidas**: **APROVADO COM RESSALVAS**.

## 2. Escopo executado (seção 13 do prompt)

| # | Item | Status |
|---|---|---|
| 1 | Triar 18 alertas Dependabot já `fixed` | ✅ `CMCRM-P5-001` — 18/18 causa raiz real confirmada (upgrade real via override / remoção de dep. não usada / patch direto), 0 falso positivo |
| 2 | `.github/dependabot.yml` | ✅ Feito — produção e validação do Gate E, semanal/mensal + github-actions + docker |
| 3 | Confirmar/integrar semgrep ao CI | ✅ Já existia (Fase 3, manual) mas nunca virou job de CI (confirmado lendo o relatório de fechamento da Fase 3) — job `sast` novo, mesmas 4 regras reaproveitadas |
| 4 | gitleaks histórico + CI | ✅ `CMCRM-P5-002` — 228+ commits, 0 real, 7 falso positivo triado; job `secrets` novo |
| 5 | Auditar `.dockerignore` (R8) | ✅ `CMCRM-P5-003` — achado real (chave TLS de dev não coberta), corrigido |
| 6 | Trivy nas 3 imagens + IaC | ✅ `CMCRM-P5-004`/`010` — 3 Dockerfiles corrigidos (root→non-root); Trivy `config` **não suporta docker-compose.yml** (gap de ferramenta confirmado e documentado, não fabricado) |
| 7 | Syft SBOM + Grype | ✅ Parcial — `web`/`worker` completo (baseline + Grype); `api` bloqueado por OOM do host de dev (2GB livres, sem swap) após repetidas tentativas; delegado ao `release.yml` real (que roda em runner do GitHub, não no host limitado) |
| 8 | Normalizar/deduplicar achados | ✅ Trivy × Grype correlacionados contra o mesmo baseline, mesmo perfil de CVE confirmado por ambas as ferramentas independentemente |
| 9 | SLA por severidade | ✅ `sla-e-bloqueio.md` — Crítica 3d / Alta 14d / Média 30d / Baixa 90d |
| 10 | Bloqueio de release | ✅ Configurado E testado ao vivo (PR #5); ressalva registrada (`CMCRM-P5-008`, sem proteção de branch real) |
| 11 | Decisão de dashboard | ✅ `D9` — Matriz + artifacts de CI (corrigida no mesmo dia: a versão original assumia GitHub Security tab, que não existe neste plano) |
| 12 | Runbook operacional | ✅ `runbook-vulnerabilidades.md` |
| 13 | Teste ponta a ponta | ✅ Detecção real confirmada no Actions (PR #5); correção confirmada localmente E reconfirmada ao vivo (PR #6, run `31549540220`: `sast`/`sca`/`secrets`/`iac-scan`/`lint`/`typecheck`/`test`/`build` — 8/8 verdes, `container-scan` skip esperado em PR) — ver seção 6 |
| 14 | Revisão independente | ✅ 2 revisores (`infra-reviewer`, `security-reviewer`), achados reais corrigidos |
| 15 | Relatório + handoff | ✅ Este documento |

## 3. Itens não executados / parciais (e por quê)

- **SBOM da imagem `api` via Syft** — o host de desenvolvimento (`cmcrm-dev-01`, 8GB RAM,
  sem swap, rodando a stack dedicada real: Keycloak, 2× Postgres, 2× Temporal, ClamAV)
  ficou sem memória repetidamente ao tentar catalogar a imagem `api` (mesmo com `--memory`
  limitado e `--exclude`). `web`/`worker` (mesma classe de imagem, ~1.2GB) funcionaram sem
  problema — falha específica e não totalmente explicada, mas não vale o risco de continuar
  forçando um host que também roda serviços reais em produção (mesmo padrão de cautela já
  registrado em `feedback_aegis_vm_ia_ops_oom_freeze`). SBOM real de `api` sairá do
  `release.yml` (roda em runner do GitHub, não neste host) na primeira tag real.
- **Trivy config scan de `docker-compose.yml`** — descoberto que a ferramenta **nunca
  suportou isso**, em nenhuma versão (`CMCRM-P5-010`). O item 6 do prompt da fase partia de
  uma premissa incorreta sobre a capacidade do Trivy. Documentado com precisão em vez de
  fabricar uma cobertura que não existe.
- **`container-scan`/`release.yml` em runner real do Actions** — bloqueio estrutural
  confirmado (`CMCRM-P5-011`): o GitHub só registra um workflow como disparável
  (`workflow_dispatch`) depois que ele existe no branch `master` — impossível de contornar
  sem alterar a branch strategy do programa (D2). Mitigado pela evidência indireta de que o
  MESMO padrão Docker-direto já funciona ao vivo em 3 outros jobs desta fase.
- **Reteste final "verde" do teste ponta a ponta em runner real** — confirmado localmente
  (`pnpm audit` limpo após reverter o CVE) e, depois de um período em que o GitHub Actions
  parou de disparar runs para os pushes do PR de teste (#5, ~1h sem novo run, sem incidente
  no githubstatus.com, sem run "queued"/"waiting" pendente, rate limit da API normal — não
  diagnosticado, hipótese mais provável é esgotamento de minutos incluídos do plano gratuito
  de Actions da organização após a rajada de ~10 runs completos em menos de 1h), o dispatch
  **voltou a funcionar sozinho** e o PR real desta fase (#6) recebeu uma run completa e
  limpa (`31549540220`): `sast`/`sca`/`secrets`/`iac-scan`/`lint`/`typecheck`/`test`/`build`
  — **8/8 verdes**, confirmando ao vivo que a regressão de storage (`CMCRM-P5-013`) e todas
  as demais correções desta fase não quebraram nada. Ver seção 6 para o relato completo do
  stall (não totalmente explicado, mas resolvido sozinho antes do fechamento).

## 4. Achados desta fase (Matriz completa: `CMCRM-P5-001` a `013`)

| ID | Título | Severidade | Status |
|---|---|---|---|
| P5-001 | Triagem 18 alertas Dependabot | — | Corrigido |
| P5-002 | Scan de segredos, histórico completo | Baixa | Corrigido |
| P5-003 | `.dockerignore` não cobria chave TLS de dev | Baixa | Corrigido |
| P5-004 | 3 Dockerfiles rodavam como root, sem HEALTHCHECK | Alta/Baixa | Corrigido |
| P5-005 | Imagens single-stage carregam toolchain de build (7 CVEs reais, contagem corrigida) | Alta | Mitigado |
| P5-006 | 3 defeitos reais de CI só em checkout limpo do Actions | Alta | Corrigido |
| P5-007 | 3 achados semgrep de supply-chain em `pnpm-workspace.yaml` | Média | Aberto (SLA 30d) |
| P5-008 | Sem proteção de branch real (plano GitHub Free) | Alta | Aberto — decisão do usuário |
| P5-009 | Filtro de `paths` do CI não cobria os próprios arquivos de config de segurança | Média-Alta | Corrigido |
| P5-010 | Trivy `config` não suporta `docker-compose.yml` (nenhuma versão) | Média | Aberto — gap de ferramenta |
| P5-011 | `container-scan`/`release.yml` nunca rodaram em runner real (bloqueio estrutural) | Média | Aberto — só resolvível após merge para `master` |
| P5-012 | `.env` no contexto de build nunca tinha registro formal (retroativo) | Alta | Corrigido (proteção já existia, só rastreabilidade) |
| P5-013 | **Regressão real: `USER node` quebrava upload de documentos/reuniões/comunicações** | Alta | Corrigido — PoC vermelho→verde |

## 5. Metodologia de revisão adversarial (o que funcionou)

Diferente de uma auditoria documental, os dois revisores desta fase reproduziram comandos
reais via SSH contra `cmcrm-dev-01` e `gh api` contra o GitHub real — não leram só a
documentação e confiaram. Isso pegou 2 classes de erro que uma leitura não pegaria:

1. **Regressão funcional real** (`CMCRM-P5-013`) — só visível rodando `mkdirSync` de
   verdade dentro do container como o usuário `node`, não por leitura de código.
2. **Erro de contagem** (`CMCRM-P5-005`) — só visível reprocessando o JSON bruto do Trivy
   com um filtro correto (`FixedVersion` presente/ausente), não por confiar no texto do
   relatório anterior.

Esse padrão (revisor reproduz, não confia) já tinha sido a lição da Fase 3
(`feedback_nestjs_di_guard_constructor_injection`) e se confirma de novo aqui — vale
manter como prática obrigatória do programa, não só recomendação.

## 6. Achado de infraestrutura externa (resolvido sozinho, causa raiz não confirmada)

Após ~10 runs completos do CI desta fase em menos de 1h (múltiplos jobs, vários builds de
imagem Docker), o GitHub Actions parou de disparar novos runs para pushes subsequentes no
PR de teste (#5) por cerca de 1h — sem erro visível, sem run pendente, sem incidente de
plataforma reportado. Investigado com as ferramentas disponíveis (rate limit de API normal,
permissões de Actions habilitadas, workflow ativo) sem chegar à causa raiz — falta escopo
`admin:org` no token disponível para checar uso/limite de minutos de Actions da
organização, hipótese mais provável (não confirmada). **O dispatch voltou a funcionar
sozinho** antes do fechamento desta fase: o PR real (#6, aberto após o #6 de teste ser
fechado) recebeu uma run completa (`31549540220`) poucos minutos depois de aberto, sem
nenhuma ação adicional além de aguardar. **Recomendação para o usuário, ainda válida como
prevenção:** verificar em `https://github.com/organizations/ASFKM/settings/billing` se o
plano gratuito de Actions está perto do limite de minutos incluídos do ciclo atual — se
sim, considerar upgrade (que também resolveria `CMCRM-P5-008`, proteção de branch) antes de
uma próxima fase que dispare CI pesado.

## 7. Ferramentas selecionadas (seção 15 do prompt — critérios)

| Ferramenta | Papel | Por quê |
|---|---|---|
| `semgrep` | SAST | OSS, já validado na Fase 3, regras TS/Nest/OWASP prontas |
| `pnpm audit` + Dependabot | SCA | Nativo do gerenciador de pacotes já em uso + integração nativa GitHub |
| `gitleaks` | Secret scanning | OSS, binário leve, roda via Docker sem instalação nativa quebrada |
| `Trivy` | Container + config scan | Mesmo padrão já validado em produção real no AEGIS v3 (D5) |
| `Syft` + `Grype` | SBOM + correlação | CycloneDX (formato padrão), OSS, mesmo padrão do AEGIS v3 |
| Matriz de Achados + artifacts de CI | Dashboard | Default do prompt na ausência de justificativa forte para DefectDojo (seção 14); GHAS indisponível descartou a alternativa "Security tab nativo" |

## 8. Testes executados

- **Teste ponta a ponta real** (item 13 do plano): CVE simulado → detecção real no Actions
  (PR #5, run `31546966751`, job `sca` falhou como esperado) → correção → confirmação
  local limpa (`pnpm audit --audit-level high`, 0 achados).
- **3 rodadas de correção real de CI**, cada uma reexecutada ao vivo no Actions até passar
  (`sast`/`secrets`/`iac-scan` — de falho a verde, run `31546966751`).
- **PoC vermelho→verde da regressão de storage** (`CMCRM-P5-013`): `mkdirSync` real dentro
  do container falhando com `EACCES` antes do fix, funcionando depois — build real, não
  simulado.
- **Smoke test de boot das 3 imagens** pós-fix de `USER node`: `whoami` → `node`;
  `api` falha esperadamente em config ausente (não em permissão); `web` sobe e responde
  HTTP 200 real; `worker` não tenta mais rebaixar pnpm da internet.
- **Gate de CVE reexecutado ao vivo** contra as 3 imagens reais pós-fix, exit code 0
  confirmado para as 3 (`artifacts/security/fase-05/trivy-image-{api,web,worker}-gate-final.json`).

## 9. Evidências

- `artifacts/security/fase-05/triagem-dependabot.md`
- `artifacts/security/fase-05/gitleaks-historico-completo.json`
- `artifacts/security/fase-05/trivy-iac-baseline.json`
- `artifacts/security/fase-05/trivy-image-{api,web,worker}-baseline.json` + `*-gate-final.json`
- `artifacts/sbom/baseline-2026-08-11/cmcrm-{web,worker}.cdx.json` + `.grype.json`
- PR #5 (`eng/fase-05-teste-cve-simulado`) — histórico completo do teste ponta a ponta, runs reais do Actions

## 10. Métricas antes/depois

| Métrica | Antes da Fase 5 | Depois da Fase 5 |
|---|---|---|
| Jobs de segurança automatizados no CI | 0 | 5 (`sast`/`sca`/`secrets`/`iac-scan`/`container-scan`) + `release.yml` |
| Alertas Dependabot triados formalmente | 0 (18 "fixed" automático, sem triagem humana) | 18/18 |
| Segredos conhecidos no histórico | Desconhecido | 0 confirmado (228+ commits) |
| Imagens Docker rodando como root | 3/3 | 0/3 |
| SBOM gerado | Nunca | Sim (2/3 imagens, `api` pendente do runner real) |
| SLA de correção formalizado | Não | Sim, por severidade |

## 11. Commits desta fase (`eng/fase-04-ameacas` → `eng/fase-05-vulnerabilidades`, 11 commits)

Ver `git log --oneline eng/fase-04-ameacas..eng/fase-05-vulnerabilidades` — de `dc21382`
(triagem Dependabot) a `4c0db0a` (achados finais dos revisores), passando pela correção da
regressão crítica de storage (`d5f7d16`).

## 12. Riscos residuais / aceitos

- **`CMCRM-P5-007`** (Média, supply-chain `pnpm-workspace.yaml`) — deferido para decisão de
  valores concretos, SLA 30 dias correndo.
- **`CMCRM-P5-008`** (Alta): sem proteção de branch real — **decisão do usuário** (upgrade
  de plano GitHub ou aceitar convenção humana como controle único).
- **`CMCRM-P5-010`** (Média): Trivy não cobre `docker-compose.yml` — gap de ferramenta,
  candidato a nova ferramenta (ex. Checkov) em fase futura.
- **`CMCRM-P5-011`** (Média): `container-scan`/`release.yml` não testados em runner real —
  resolve-se automaticamente no primeiro merge para `master`/primeira tag; registrar como
  passo explícito de validação nesse momento.
- **Riscos herdados de fases anteriores, sem mudança nesta fase:** `CMCRM-P3-005`
  (withScheduler), `CMCRM-P3-023` (Keycloak start-dev/HTTP), `CMCRM-P4-001` (alçada de
  aprovação) — todos aguardando decisão do usuário, não tocados aqui.

## 13. Riscos da Matriz de Riscos do programa — atualizados

- **R4** (alerta Dependabot pendente) — **Resolvido**.
- **R8** (contexto de build Docker = raiz do repo) — **Auditado de verdade nesta fase**
  (a Fase 3 nunca chegou a auditar, apesar do comentário legado sugerir o contrário).
- **R14** (novo, registrado nesta fase) — imagens single-stage carregam toolchain de build
  inteiro, mitigado não eliminado.

## 14. Status dos critérios de aceite (seção 23 do prompt)

| Critério | Status |
|---|---|
| Ferramentas selecionadas e justificadas | ✅ |
| Scanners integrados e automatizados | ✅ — testado ao vivo no Actions |
| Resultados centralizados/correlacionados | ✅ — Matriz + artifacts de CI |
| SBOM por release | ⚠️ Parcial — `web`/`worker` locais; `api` + release real pendente do primeiro `release.yml` em runner |
| Achados deduplicados | ✅ — Trivy×Grype correlacionados |
| SLA definido | ✅ |
| Bloqueio de release funcionando | ✅ testado ao vivo — **com ressalva de plataforma** (`CMCRM-P5-008`) |
| Dashboard disponível | ✅ — Matriz + artifacts (não Security tab, GHAS indisponível) |
| Runbook criado | ✅ |
| Teste de vulnerabilidade simulada demonstrado | ✅ detecção real (PR #5) + reteste final verde confirmado ao vivo (PR #6, 8/8 jobs) |
| Revisão independente concluída | ✅ — 2 revisores, achados reais corrigidos |

## 15. Decisão do gate

**APROVADO COM RESSALVAS**, decidido pelo revisor de segurança independente
(`security-reviewer`, sessão sem contexto de implementação), condicionado a — e confirmado
após — a correção da regressão crítica de storage (`CMCRM-P5-013`) e do registro retroativo
do achado de `.env` (`CMCRM-P5-012`).

Ressalvas (nenhuma bloqueante para fechar a fase, todas registradas na Matriz com
responsável/prazo): `CMCRM-P5-007` (supply-chain, SLA correndo), `CMCRM-P5-008` (proteção
de branch, decisão do usuário), `CMCRM-P5-010` (gap de ferramenta docker-compose),
`CMCRM-P5-011` (container-scan/release.yml aguardando merge para master), e o stall de
dispatch do Actions não diagnosticado (seção 6, provável esgotamento de quota).

## 16. Rollback

Cada job de CI é independente (sem `needs:` cruzado, confirmado pelo `infra-reviewer`) —
comentar qualquer um não afeta os demais. Ajustar o limiar de bloqueio (`--severity`,
`--audit-level`) é feito diretamente no step do scanner, sem precisar desativar a ferramenta
inteira. `git revert` dos commits desta fase reverte tudo sem efeito colateral (nenhuma
migration de banco nesta fase).

## 17. Handoff para a Fase 6

- **Componentes críticos identificados pelos scanners** (para a Fase 6 priorizar
  observabilidade): as 3 imagens Docker (api/web/worker) — agora non-root, com healthcheck
  real, prontas para métricas de container; nenhum CVE de app pendente na árvore real de
  dependências.
- **Pipeline de release real:** `.github/workflows/release.yml` (dispara por tag `v*` ou
  `workflow_dispatch`) — gancho pronto para a Fase 6 publicar metadados de release nos
  dashboards de saúde/segurança, assim que a primeira tag real existir.
- **Estado do SLA/dashboard:** Matriz de Achados (`00-matriz-de-achados.md`) + artifacts de
  CI (SARIF/JSON por run, retention 90-365 dias) — sem GitHub Security tab (GHAS
  indisponível) nem DefectDojo (decisão D9).
- **Pendência que precisa de ação no início da Fase 6 (ou de quem mergear para `master`
  primeiro):** validar `container-scan`/`release.yml` em runner real do Actions assim que
  possível (`CMCRM-P5-011`) — checklist explícito antes da primeira tag `v*` de verdade.
- **Pendência de decisão do usuário, não bloqueante:** `CMCRM-P5-008` (proteção de branch,
  custo de plano pago); stall de Actions da seção 6 se resolveu sozinho, mas recomendação
  de checar billing da organização continua válida como prevenção.

## 18. Prompt atualizado da Fase 6

Gerado em `prompts/fase-06-observabilidade.md` (a criar), incorporando: as 3 imagens
Docker prontas para métricas (non-root, healthcheck real), o gancho do pipeline de release,
e a ausência de dashboard de vulnerabilidades com URL própria (é a Matriz em Markdown do
repositório — a Fase 6 deve linkar para `docs/engineering-control/00-matriz-de-achados.md`,
não para um serviço externo).
