# Spike 3 do Gate E — Keycloak

Protótipo técnico de validação (`docs/CMCRM_09_PLANO_GATE_E_E_OPERACAO_v1.0.md` §3, Grupo 1 —
Fundação; critério de prova em `docs/CMCRM_06_INVESTIGACAO_E_DECISAO_DE_STACK_v1.0.md` §22,
Spike 04 — a numeração diverge entre os dois documentos, ver ADR). Decisão registrada em
`docs/adr/0003-keycloak-identidade-multi-tenant.md`.

Não é o backend de produção do Gate F — é a validação que prova, com Keycloak real, os
critérios do doc 06 antes do PRD executável. Depende do Spike 2
(`packages/spike-02-db`) já estar de pé: o claim `org_id` do token usa os UUIDs reais de
`organizations` semeados lá (tenants `acme` e `cafe-bom-dia`).

## Sequência

```bash
cp .env.example .env        # editar senhas antes de subir
pnpm install
pnpm stack:up                # Keycloak 26 + Postgres próprio + OpenLDAP, isolados
pnpm bootstrap:realm         # realm, client, Organizations (alias = UUID do Spike 2), roles
pnpm bootstrap:ldap          # usuário real no OpenLDAP + federação LDAP no Keycloak
pnpm bootstrap:totp          # enrollment real de TOTP (só a 1ª vez; depois só confirma login)
pnpm test                    # login/MFA, JWT, tenant/RLS, token, SAML, LDAP, impersonation
pnpm export:realm            # realm-export.json (ver ADR: não cobre Organizations)
```

`pnpm stack:down` derruba os containers; `pnpm stack:reset` também apaga os volumes (nesse
caso `bootstrap:totp` precisa rodar de novo, já que o secret TOTP é recriado).

## Por que isto existe fora de `apps/`

Roda contra um Keycloak, Postgres e OpenLDAP isolados (rede/portas/volumes próprios,
`127.0.0.1:8180`/`3890`, nunca o `twenty-server-1`/`twenty-db-1` do TwentyCRM de referência
já rodando em `cmcrm-dev-01`) e não depende do `web` nem do design system. Fica em
`packages/` só para entrar no workspace pnpm — não é reexportado por nenhum app.

`src/tenant-bridge.ts` é o único arquivo deste pacote que aponta para fora dele (importa
`spike-02-db/src/*`) — é a ponte que este spike existe para provar.
