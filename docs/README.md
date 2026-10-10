# CMCRM — Documentação de Produto

**Varredura:** 09/09/2026, feita lendo o código e o banco diretamente (sem dossiê, sem fonte externa).
**Commit de referência:** `4f9d2c8` (2026-09-01 15:03 -0300), branch `master`, host `cmcrm-dev-01`, checkout `/home/sakae/projects/cmcrm`, código medido em `production/`.
**Banco medido:** container `cmcrm-dedicated-postgres` (Postgres 18.4), banco `cmcrm`, mesmo host — ambiente de desenvolvimento, sem dado de negócio real (ver `docs/02-DOMINIO.md`).

## Índice

| arquivo | responde a pergunta |
|---|---|
| [`00-VISAO.md`](00-VISAO.md) | o que o CMCRM é, quem usa, que problema resolve, o que ele NÃO faz |
| [`01-ARQUITETURA.md`](01-ARQUITETURA.md) | stack, serviços, topologia, host, portas, como sobe, como se acessa |
| [`02-DOMINIO.md`](02-DOMINIO.md) | entidades, modelo de dados, invariantes, migrações com número |
| [`03-FLUXOS.md`](03-FLUXOS.md) | fluxos de ponta a ponta, cada passo com arquivo:linha |
| [`04-INTEGRACOES.md`](04-INTEGRACOES.md) | com quem fala, por qual contrato, em que direção, o que quebra se cair |
| [`05-DECISOES.md`](05-DECISOES.md) | decisão, data, razão, o que ela proíbe daqui para frente |
| [`06-LICOES.md`](06-LICOES.md) | o que já quebrou, como se detecta, o que nunca mais se faz |
| [`07-PROVA.md`](07-PROVA.md) | como se prova que está de pé — comando real, saída esperada |
| [`08-PENDENCIAS.md`](08-PENDENCIAS.md) | o que falta, quem destrava, o que bloqueia |

## O que está VENCIDO

Este pacote (`docs/00-` a `docs/08-`) é novo. Ele convive com a documentação de produto que já existia neste repositório, com numeração diferente: `docs/CMCRM_00_...` a `docs/CMCRM_22_...`, `docs/adr/0001` a `0014`, `docs/engineering-control/*`, `docs/manual/MANUAL_DO_USUARIO.md`. Este pacote não a substitui e não a reescreve — mede o estado atual do código e do banco e registra onde diverge do que aquela documentação afirma.

Divergência confirmada nesta varredura:

- **CONTRADIÇÃO — RESOLVIDA em 09/09/2026.** `docs/adr/0004-keycloak-identidade-multi-tenant.md` (04/08/2026) decidia Keycloak como identidade multi-tenant; o código medido em `master` (commit `4f9d2c8`) já não usava mais Keycloak, substituído por autenticação própria (`apps/api/src/modules/auth/`, `apps/api/src/modules/identity/`). Em 09/09/2026 o dono decidiu, literal, que "Keycloak foi aposentado, não usamos mais" — decisão que fecha formalmente a divergência: **o código (autenticação própria) venceu, o ADR 0004 está VENCIDO**. A decisão também proíbe propor, reintroduzir ou documentar Keycloak como estado atual do CMCRM daqui para frente. Detalhe em [`05-DECISOES.md`](05-DECISOES.md) e [`03-FLUXOS.md`](03-FLUXOS.md).
- Qualquer número de `docs/CMCRM_*` ou `docs/adr/*` sobre volume de dado, contagem de rota, tabela ou teste é anterior a esta varredura e não foi conferido além do que este pacote mede.

## O que esta varredura NÃO cobriu

- (removida em 08/10/2026) a árvore descartável de validação do Gate E: protótipo de design e spikes técnicos, que explicitamente não era código de produção (`README.md` da raiz do repositório) — não inventariado aqui.
- `docs/manual/MANUAL_DO_USUARIO.md`, `docs/reference/`, `docs/evidence/`, `docs/design/` — não lidos nesta varredura.
- Ambiente de produção real (se existir fora de `cmcrm-dev-01`) — esta varredura mediu o host de desenvolvimento autorizado, cujo banco está vazio de dado de negócio. Não há acesso nem menção a outro host nesta varredura.
- Módulos individuais além dos citados em `03-FLUXOS.md` e `04-INTEGRACOES.md` não foram lidos linha a linha — o inventário de `01-ARQUITETURA.md` é estrutural (contagem, mapa), não uma leitura completa dos 62 módulos.
