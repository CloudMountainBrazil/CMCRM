# CMCRM — Runbook operacional de gestão de vulnerabilidades (Fase 5)

## 1. De onde vêm os achados

| Fonte | O que cobre | Onde aparece |
|---|---|---|
| Dependabot (nativo GitHub) | SCA — dependências npm com CVE conhecido | Aba Security > Dependabot do repositório |
| `sast` (semgrep) | Código próprio — padrões inseguros TS/Nest/OWASP | Artifact do run de CI (SARIF) — **não** GitHub Security tab, GHAS não habilitado neste repo privado (D9 corrigido) |
| `sca` (pnpm audit) | SCA redundante/complementar ao Dependabot, roda a cada PR (Dependabot é assíncrono/diário) | Artifact `sca-report` do run de CI |
| `secrets` (gitleaks) | Segredo commitado (chave, token, senha) em código-fonte/histórico | Job de CI (todo PR) + `artifacts/security/fase-05/gitleaks-historico-completo.json` (baseline) |
| `iac-scan` (Trivy config) | Misconfiguração de Dockerfile/docker-compose.yml | Artifact do run de CI (SARIF) |
| `container-scan` (Trivy image) | CVE em pacote OS/linguagem dentro da imagem final | Artifact do run de CI (SARIF, só push) |
| Release (Syft+Grype) | SBOM + correlação de CVE por release/tag | `artifacts/sbom/<tag>/` |

## 2. Processo de triagem (toda vez que uma ferramenta reporta algo novo)

1. **Confirmar que é real, não ruído.** Abrir o achado, ler o contexto (não confiar só no
   nome da regra/CVE). Casos conhecidos de ruído neste repositório: qualquer coisa dentro de
   `usr/local/lib/node_modules/npm/**` ou `root/.cache/node/corepack/**` numa imagem
   (ferramenta de build empacotada, não app — ver CMCRM-P5-005); qualquer "secret" dentro de
   `node_modules`/pnpm store de terceiro sem ser em `production/` ou na validação do Gate E próprios (ver
   CMCRM-P5-002 — checar sempre o conteúdo real do arquivo antes de descartar OU de tratar
   como real).
2. **Atribuir severidade** usando a Convenção de Severidade de
   `00-matriz-de-achados.md` (Crítica/Alta/Média/Baixa) — a severidade nativa da ferramenta
   (CRITICAL/HIGH/MEDIUM/LOW do Trivy, ERROR/WARNING do semgrep) é um insumo, não a palavra
   final; cruzar com exploração real (é alcançável pelo usuário final? está atrás de
   autenticação? precisa de acesso já privilegiado?).
3. **Registrar na Matriz** (`00-matriz-de-achados.md`) com um ID novo `CMCRM-P5-NNN` (ou da
   fase corrente, se rodar depois da Fase 5) — mesmo que a decisão final seja "não corrigir
   agora". Preencher todas as colunas, especialmente Severidade/Prazo/Responsável.
4. **Decidir o caminho:**
   - **Corrigir** — segue para a seção 3.
   - **Suprimir por ser falso positivo/não aplicável** — precisa de justificativa técnica
     verificável (não "acho que não afeta"), registrada no achado E na ferramenta
     (`.trivyignore.yaml` com comentário, `.gitleaksignore` com fingerprint, etc.) — nunca
     uma supressão "muda", sempre rastreável de volta ao ID da Matriz.
   - **Aceitar o risco** — só para Média/Baixa sem aprovação extra. Para Alta/Crítica,
     precisa de decisão explícita do usuário/dono do produto (mesma regra já usada em
     `CMCRM-P3-023`/`CMCRM-P4-001`) — com controle compensatório E data de expiração, nunca
     aceite indefinido.

## 3. Corrigir → retestar → fechar

1. Branch dedicada (ou dentro da branch de fase em andamento), commit isolado (ver
   `00-estrategia-de-branches.md`).
2. Aplicar a correção real (upgrade de dependência, patch de código, ajuste de config) — não
   só suprimir a ferramenta.
3. **Prova vermelho→verde real**, mesmo padrão já validado nas Fases 3/4 deste programa:
   reproduzir o achado ANTES do fix (rodar a ferramenta / `git stash` do fix / teste que
   falha), confirmar que o fix o resolve DEPOIS, sem regressão. Nunca aceitar "a ferramenta
   não reclamou mais" sem ter visto ela reclamar antes com o código real.
4. Atualizar a Matriz: `Status` → `Corrigido`, preencher `Commit` e `Teste de regressão`.
5. Se o achado tinha virado supressão temporária em alguma ferramenta (`.trivyignore.yaml`
   etc.), **remover a supressão** no mesmo commit da correção — supressão que sobrevive à
   correção é dívida técnica escondida.

## 4. SLA (ver `docs/engineering-control/fase-05/sla-e-bloqueio.md` para a tabela completa e o racional)

Resumo: Crítica 3 dias · Alta 14 dias · Média 30 dias · Baixa 90 dias, contados da triagem
(não da detecção automática).

## 5. Quando o gate de CI bloqueia e você discorda

1. Não editar o workflow para "passar por cima" sem registro — isso é a mesma classe de
   erro que o achado `CMCRM-P3-034` documentou (mudança que quebra silenciosamente o que
   deveria proteger).
2. Abrir a discussão na Matriz de Achados (seção "Divergências entre implementador e
   revisor" de `00-estrategia-de-branches.md`) com evidência de por que o achado não deveria
   bloquear.
3. Se confirmado falso positivo/não aplicável: adicionar à lista de supressão da ferramenta
   correspondente COM comentário e ID de referência (mesmo padrão de
   `.trivyignore.yaml`/`.gitleaksignore` desta fase).
4. Nunca usar `continue-on-error: true` num job de bloqueio sem decisão explícita registrada
   — isso desliga o gate silenciosamente para todo mundo, não só para o achado em questão.

## 6. Gerando SBOM/release

1. Criar tag `v*` no repositório (`git tag vX.Y.Z && git push origin vX.Y.Z`).
2. Workflow `.github/workflows/release.yml` dispara automaticamente: builda as 3 imagens,
   gera SBOM CycloneDX via Syft (`artifacts/sbom/<tag>/*.cdx.json`), correlaciona com Grype,
   publica os artifacts do run, bloqueia se houver achado Crítico/Alto não suprimido.
3. Baixar o SBOM do run do GitHub Actions (aba Artifacts) ou copiar de
   `artifacts/sbom/<tag>/` se commitado manualmente para o release.

## 7. Dashboard

Ver decisão registrada em `00-registro-de-decisoes.md` (D9, corrigida em 2026-08-11 no
mesmo dia — GitHub Advanced Security NÃO está habilitado neste repositório privado,
confirmado via `gh api repos/ASFKM/CMCRM` → `security_and_analysis: null`, achado real do
teste ponta a ponta desta fase). Hoje: a própria `00-matriz-de-achados.md` + os relatórios
SARIF/JSON publicados como **artifact de cada run de CI** (`actions/upload-artifact`,
download manual, não visualização automática no Security tab) são o dashboard operacional
— sem serviço adicional rodando. Revisar esta decisão se o volume de achados abertos
simultaneamente ultrapassar ~30 (sinal de que uma ferramenta dedicada como DefectDojo
passaria a valer o custo operacional) OU se o usuário decidir habilitar GitHub Advanced
Security (custo recorrente aceito).

## 8. Achados conhecidos, não repetir triagem do zero

- `CMCRM-P5-005` (Alto) — imagens single-stage carregam toolchain de build inteiro
  (npm/corepack/pnpm store) para dentro da imagem "de produção", gerando falso-positivo
  recorrente de CVE/secret em ferramentas de scan. Fix estrutural (multi-stage build) NÃO
  aplicado nesta fase — candidato para fase futura dedicada, com sua própria rodada de
  teste (risco real de quebrar a instalação dedicada se malfeito).
- CVEs sem fix disponível na imagem base `node:24-slim` (`perl-base`, `zlib1g`) — não são
  omissão do programa, não têm correção disponível do fornecedor Debian ainda. Revisar a
  cada atualização de base image (Dependabot `docker` ecosystem já configurado para isso).
