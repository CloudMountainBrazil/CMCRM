# 00 — Visão

## O que o CMCRM é

Um CRM B2B — fonte: `README.md` da raiz do repositório ("CRM B2B da CloudMountain — repositório oficial"), linha 3.

É um dos produtos da frota CloudMountain, não um sistema isolado: fala com uma plataforma central chamada CMSaaS/SaaSManager (heartbeat de instalação, governança de custo de IA — `docs/adr/0013-integracao-cmsaas.md`) e com um produto separado de pré-vendas ("PreSales", fora deste repositório) por um contrato HTTP versionado (`external/presales/v1` — `apps/api/src/modules/presales-inbound/presales-inbound.controller.ts:26,53`). O código comenta explicitamente a fonte do contrato: `fleet-manager:docs/cdc/16-integracao-cmcrm-presales.md` — um repositório externo ao CMCRM, não lido nesta varredura (fora do mandato: outro produto).

Instalação: cada cliente roda uma cópia dedicada via Docker Compose (`production/infra/dedicated/docker-compose.yml`), ou — segundo `docs/adr/0012-topologia-dedicada.md` — Kubernetes/Helm no modo operado pela CloudMountain ("SaaS"). Multi-tenant dentro de cada instalação: uma organização é uma linha em `organizations`, e a tabela `users` tem RLS forçada por `organization_id` (medido em `docs/02-DOMINIO.md`).

## Quem usa

Extraído dos guards e comentários de autorização encontrados no código (não há um documento único de personas conferido nesta varredura):

- **Administrador da organização** — `OrgAdminGuard`, ex.: `apps/api/src/modules/billing/billing.controller.ts` (ação administrativa de billing de IA).
- **Gestor comercial / Executivo** — acesso à fila de oportunidades sem dono: `apps/api/src/modules/opportunities/opportunities.controller.ts:53-60` ("só administrador, executivo ou gestor comercial").
- **Pré-vendas** — visão restrita às oportunidades vinculadas: mesmo controller, `list()`, linha 30-44 (comentário "Pré-vendas: só vinculadas").
- **Operador de plataforma** (CloudMountain, não o cliente) — tabela `platform_operators`, módulo `platform-operations` (`apps/api/src/modules/platform-operations/`).
- **Máquina** (o produto PreSales, via CMSaaS) — não é uma pessoa: entra pela porta `external/presales/v1` com uma chave de par, não com login (`presales-inbound.controller.ts:30-34`).

## Que problema resolve

Medido pelos módulos existentes em `apps/api/src/modules/` (62 diretórios, listagem completa em `01-ARQUITETURA.md`):

- Funil de vendas: `companies`, `people`, `stakeholders`, `opportunities`, `pipelines`, `products`, `opportunity-products`, `proposals`, `sales-targets`.
- Handoff pré-vendas → comercial entre dois produtos da frota: `presales`, `presales-inbound`, `opportunity-messaging`.
- Aprovação hierárquica de decisão comercial ("alçadas"): `approvals`, `approval-tiers` (dentro de `permissions/`).
- Assistência e automação por IA sobre o funil: `ai-analysis`, `ai-agents`, `ai-actions`, `ai-autonomy`, `ai-knowledge`, `ai-memory`, `ai-runs`, `copilot`, `account-intelligence`.
- Comunicação e agenda: `communications` (envio de e-mail por SMTP; leitura de caixas em revisão desde 22/12/2026), `calendar-events`, `meetings` (com integração Read.ai), `notifications`.
- Enriquecimento de dado de empresa por CNPJ: `cnpj-enrichment`, `enrichment`, `economic-groups`, `dedup` (fusão de registro duplicado).
- Privacidade/LGPD: `privacy` (tem `data_subject_requests`, `data_retention_policies` — ver `02-DOMINIO.md`).
- Governança de custo de uso de IA, centralizada no CMSaaS: `billing` (`billing.controller.ts:14-18` — não é faturamento ao cliente final, é custo/token de IA).
- Observabilidade e saúde do produto: `system-health`, `health`, `jobs`, `audit`.

## O que ele NÃO faz

Verificado pela ausência na lista de 62 módulos (`apps/api/src/modules/`, listagem completa medida — ver `01-ARQUITETURA.md` §4) e pela leitura de `billing`:

- **Não fatura o cliente final.** O único módulo com "billing" no nome trata de custo/token de consumo de IA reportado ao CMSaaS, não de cobrança de assinatura ou nota fiscal (`billing.controller.ts:14-18`).
- **Não tem atendimento/suporte pós-venda.** Não há módulo de ticket ou suporte na lista de 62 diretórios.
- **Não tem automação de marketing/campanha.** Não há módulo correspondente na lista.
- **Não tem discador/telefonia nativa.** Não há módulo correspondente; `communications` cobre e-mail (SMTP/IMAP), não voz.
- **Não hospeda mais autenticação em um IdP externo.** Tinha Keycloak (`docs/adr/0004`, VENCIDO); não tem mais — autenticação é própria, dentro do produto. Aposentadoria do Keycloak ratificada pelo dono em 09/09/2026 (ver `05-DECISOES.md` e `03-FLUXOS.md`; contradição entre ADR e código, antes em aberto no `README.md`, está resolvida).

Estas ausências são o que não foi encontrado nos 62 módulos listados nesta varredura — não é uma garantia de que a funcionalidade não exista de nenhuma forma (ex.: dentro de outro produto da frota, fora do mandato desta varredura).
