# Spike 11 — Cliente OpenAPI + governança de integrações no CMSaaS

Gate E, doc 09 §3 Grupo 4 / doc 06 §22 "Spike 11 — OpenAPI client". Ver ADR 0011
(`docs/adr/0011-cliente-openapi-e-governanca-cmsaas.md`) para o registro completo da decisão.

## Estrutura

- `openapi/presales-propostas.v1.yaml` — contrato **desenhado** (endpoint ainda não existe no
  PreSales) para a integração bidirecional Propostas.
- `openapi/cmsaas-governance.v1.yaml` — contrato **real**, reverse-engineered do código vivo do
  CMSaaS (heartbeat + ai-proxy) — o mesmo que o CMCRM precisa implementar como cliente.
- `src/generated/*.ts` — tipos TypeScript gerados por `openapi-typescript` (não editar à mão,
  rodar `pnpm codegen`).
- `src/presalesClient.ts`, `src/cmsaasGovernanceClient.ts` — clientes finos (`openapi-fetch`)
  sobre os tipos gerados. `cmsaasGovernanceClient.ts` é o hook real que o CMCRM vai usar.
- `src/sse.ts`, `src/pagination.ts` — helpers escritos à mão para dois gaps do codegen (SSE não
  é modelado por nenhuma das ferramentas avaliadas; iteração de paginação também não).

## CA interna

`internal-ca.crt` é o certificado público (não é segredo) da "Infra Interna Root CA", a mesma
CA compartilhada por saasmanager-01 e home-comercial-01 (copiado de
`home-comercial-01:/home/sakae/tls-staging/ca.crt`, onde o PreSales já a usa via
`NODE_EXTRA_CA_CERTS` no seu próprio `.env`). Os scripts `prove:errors-real`, `prove:union` e
`prove:upload` já exportam `NODE_EXTRA_CA_CERTS=./internal-ca.crt` — sem isso, `fetch` contra
esses hosts falha com `UNABLE_TO_VERIFY_LEAF_SIGNATURE` (confirmado ao rodar pela primeira vez).

## Rodando

```bash
pnpm install
pnpm codegen          # gera src/generated/*.ts a partir das specs YAML
pnpm typecheck
pnpm test             # unit tests dos helpers, sem rede
pnpm prove:codegen
pnpm prove:errors-real     # rede real contra saasmanager-01 + home-comercial-01
pnpm prove:union
pnpm prove:pagination
pnpm prove:upload           # parte real (rede), parte mock local
pnpm prove:sse
```

## O que foi validado contra infraestrutura real vs. mock local

Ver ADR 0011 §6 para o detalhamento critério a critério.
