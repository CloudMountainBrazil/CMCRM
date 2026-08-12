# CMCRM — SLA de correção e gate de bloqueio de release/merge (Fase 5)

## SLA por severidade

| Severidade | Prazo de correção (a partir do achado triado) | Bloqueia merge/release? |
|---|---|---|
| Crítica | 3 dias corridos | Sim — sempre, sem exceção. Nenhum agente aceita risco Crítico sozinho (mesma regra já usada para CMCRM-P3-023/P4-001). |
| Alta | 14 dias corridos | Sim, a menos que formalmente aceito pelo usuário/dono do produto com controle compensatório + data de expiração (mesmo padrão de `00-estrategia-de-branches.md`, seção "Aceite de risco"). |
| Média | 30 dias corridos | Não bloqueia automaticamente — vira item da matriz com prazo, revisado a cada fechamento de fase. |
| Baixa | 90 dias corridos (ou próximo ciclo de manutenção geral) | Não bloqueia. |

Prazos contam a partir da **data de triagem** (quando o achado ganha um ID `CMCRM-P5-NNN` ou
posterior na Matriz), não da data em que a ferramenta o detectou pela primeira vez — evita
que ruído de baseline (achado já existente, ainda não revisado por humano) já nasça
"vencido".

## O que "não triado" significa (gate automático)

O gate de CI bloqueia automaticamente (exit code ≠ 0) quando a ferramenta reporta um achado
Crítico/Alto que **não está em nenhuma lista de supressão explícita e justificada**
(`.trivyignore.yaml`, `.gitleaksignore`, `--severity=ERROR` do semgrep, `pnpm audit
--audit-level high`). Ou seja: "não triado" = a ferramenta encontrou e ninguém disse por
quê está ok. Toda supressão precisa apontar para um ID na Matriz de Achados com
justificativa — nunca uma supressão "muda" sem registro (mesmo princípio do
`00-estrategia-de-branches.md`: "Aceite sem data de expiração não é válido").

## Jobs de CI e o que cada um bloqueia

| Job | Ferramenta | O que bloqueia | O que não bloqueia (só relatório) |
|---|---|---|---|
| `sast` | semgrep | Severidade `ERROR` (mapeia Alto/Crítico) | `WARNING`/`INFO` — SARIF publicado como artifact do run (não Security tab — GHAS não habilitado, ver D9), revisão assíncrona |
| `sca` | pnpm audit | `--audit-level high` (High/Critical) | Moderate/Low — relatório publicado como artifact do run |
| `secrets` | gitleaks | Qualquer achado novo (não presente em `.gitleaksignore`) | — (secret é sempre bloqueante por natureza; não existe "secret Baixo" nesta matriz) |
| `iac-scan` | Trivy config | `CRITICAL,HIGH` | `MEDIUM/LOW` — SARIF publicado |
| `container-scan` | Trivy image | `CRITICAL,HIGH` com `ignore-unfixed: true` + `.trivyignore.yaml` (achados confirmados como tooling de build, não app — ver CMCRM-P5-005) | `MEDIUM/LOW`, e CRITICAL/HIGH sem fix disponível (documentados como risco residual aceito da imagem base, não corrigível pelo programa) |
| release (Syft+Grype) | Grype | Mesmo critério do container-scan, reaplicado contra o SBOM da tag | — |

## Por que `ignore-unfixed` + `.trivyignore.yaml` no container-scan (não é enfraquecer o gate)

Confirmado no baseline real (`artifacts/security/fase-05/trivy-image-api-baseline.json`):
sem esses dois filtros, o gate NUNCA passaria — 5 CVEs Crítico/Alto na imagem base
`node:24-slim` (`perl-base`, `zlib1g`) não têm fix disponível hoje (não é omissão nossa,
é o próprio fornecedor da imagem base), e outras 7 CVEs Alto/Crítico vêm de
`npm`/`corepack` empacotados dentro da imagem (ferramenta de build, nunca executada em
runtime — ver CMCRM-P5-005). Um gate que nunca pode passar não é um gate, é ruído que
treina a equipe a ignorar o CI. `ignore-unfixed` é padrão de mercado (mesmo usado no
AEGIS v3, `project_aegis_v3_fase7_vulnerability_pack`); `.trivyignore.yaml` está escopado
por PATH (não só por CVE ID), então um achado real futuro no `production/node_modules`
real da aplicação com o MESMO CVE ID ainda bloquearia — só o path já confirmado como
tooling de build é suprimido.

## Referência

Ver `docs/engineering-control/fase-05/runbook-vulnerabilidades.md` para o processo passo a
passo de triagem/correção/reteste/aceite de risco.
