# CMCRM

CRM B2B da CloudMountain — repositório oficial.

## Documentação

Ponto de entrada: [`docs/CMCRM_00_INDICE_E_GOVERNANCA_v1.0.md`](docs/CMCRM_00_INDICE_E_GOVERNANCA_v1.0.md) (índice, precedência normativa, gates de aprovação e regras de condução). Todos os demais documentos numerados (`01`–`09`) e as decisões de arquitetura (`docs/adr/`) partem dali.

## Estado do projeto

Gate D (protótipo navegável) tecnicamente completo. Gate E (spikes tecnológicos) em andamento — acompanhamento em [`design/gate-e-painel-spikes.html`](design/gate-e-painel-spikes.html) e nos ADRs em `docs/adr/`.

## Repositório e acesso

Repositório oficial a partir de 04/08/2026 (ver `docs/CMCRM_00_INDICE_E_GOVERNANCA_v1.0.md` §1.1 para o detalhe completo). Cópia de trabalho canônica: host `cmcrm-dev-01`, `/home/sakae/projects/cmcrm`, branch `master`.

## Estrutura

- `docs/` — pacote de definição de produto (conceito, arquitetura da informação, jornadas, wireframes, especificação do protótipo, stack, decisões, Gate D, Gate E) e ADRs.
- `design/` — protótipos de design e painéis de acompanhamento (HTML/artifact).
- `prototype/` — monorepo pnpm do protótipo navegável (`apps/web`) e dos protótipos técnicos de validação de cada spike do Gate E (`packages/spike-*`, não é código de produção).
