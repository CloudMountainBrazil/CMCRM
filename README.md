<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/assets/logo-escuro.png">
    <img src="docs/assets/logo-claro.png" alt="CMCRM" width="240">
  </picture>
</p>

<h1 align="center">CMCRM</h1>

CRM B2B da CloudMountain. Registra empresas, pessoas e oportunidades, leva cada negócio pelo funil até o fechamento e põe a comunicação, as reuniões, os documentos e a IA no mesmo lugar em que o vendedor trabalha.

Cada cliente roda a própria instalação, com banco e fila próprios. Dentro dela, cada organização enxerga só os próprios dados (isolamento por linha no PostgreSQL).

## Para quem serve

- **Equipes comerciais** que vendem para empresas: executivos, gestores e diretores comerciais.
- **Pré-vendas**, que recebe demandas e devolve proposta e valor. Na versão integrada o PreSales ENTREGA a proposta no CMCRM, com aviso ao dono da oportunidade e o PDF dentro dela (no aceite do cliente, o aviso traz "Marcar como ganha", e o vendedor confirma o ganho); nem o CMCRM nem o PreSales envia ao cliente. Quando a instalação está pareada com o PreSales, cada oportunidade ganha uma aba própria.
- **Administradores da organização**, que cuidam de usuários, perfis de acesso, integrações, privacidade e licença.
- **Equipe de operação**, que instala, atualiza e faz backup.

## O que ele faz

- **Funil de vendas**: empresas, grupos econômicos, pessoas, leads, oportunidades, produtos, propostas, metas e pipeline por etapa.
- **Meu Dia**: tarefas, agenda, contas em risco, contas sem dono e mensagens do pré-vendas num só painel.
- **Comunicação**: envio de e-mail por SMTP (a leitura de caixas está em revisão desde 22/12/2026), calendário, reuniões com transcrição e mensagens.
- **IA sobre o funil**: análise de documentos e editais, agentes, base de conhecimento, copiloto, ações com aprovação e medição de autonomia. O custo de uso é governado pelo CMSaaS.
- **Enriquecimento por CNPJ**, detecção e fusão de duplicados.
- **Aprovações por alçada** (o solicitante vê quem decide) e trilha de auditoria legível, com o campo e o valor de cada alteração.
- **Privacidade (LGPD)**: pedidos de titulares, exportação por organização e retenção com prazo configurável.
- **Integração com o PreSales** por contrato HTTP versionado, pareada pelo CMSaaS.
- **Login único com o CMIaM**, opcional. O padrão é a autenticação própria do produto.

O CMCRM não emite nota nem cobra o cliente final, não tem módulo de suporte pós-venda, de campanhas de marketing ou de telefonia. O módulo de cobrança trata só do custo de uso de IA.

## Como começar

**Quero usar.** Peça o endereço da instalação ao administrador e leia o [guia do usuário](docs/usuario/guia-usuario.md).

**Quero administrar.** Leia o [guia do administrador](docs/usuario/guia-administrador.md).

**Quero instalar uma instalação de cliente.** Siga o [roteiro de instalação por imagem](production/infra/dedicated/INSTALACAO.md) e a [instalação e configuração](docs/tecnico/instalacao-e-configuracao.md).

**Quero desenvolver.** Requisitos: Node.js 24 ou superior, pnpm 12.25.1 e Docker.

```bash
cd production
cp packages/db/.env.example packages/db/.env    # edite as senhas
pnpm install
pnpm --filter db db:up
pnpm --filter db bootstrap:roles
pnpm --filter db migrate:up
pnpm --filter db seed:dev-tenant
pnpm --filter db build
cp apps/api/.env.example apps/api/.env
cp apps/web/.env.example apps/web/.env
pnpm --filter api dev      # API em http://localhost:3000/api, Swagger em /api/docs
pnpm --filter web dev      # interface em http://localhost:5173
```

Testes: `pnpm test` (Vitest). Tipos: `pnpm typecheck`. Lint: `pnpm lint`. Mais detalhes em [production/README.md](production/README.md).

## Documentação

| Documento | Para quê |
|---|---|
| [docs/usuario/guia-usuario.md](docs/usuario/guia-usuario.md) | Guia do usuário comum, passo a passo |
| [docs/usuario/guia-administrador.md](docs/usuario/guia-administrador.md) | Guia do administrador da organização |
| [docs/usuario/faq.md](docs/usuario/faq.md) | Perguntas frequentes |
| [docs/manual/MANUAL_DO_USUARIO.md](docs/manual/MANUAL_DO_USUARIO.md) | Manual da integração com o PreSales |
| [docs/tecnico/arquitetura.md](docs/tecnico/arquitetura.md) | Componentes, banco, filas e integrações |
| [docs/tecnico/instalacao-e-configuracao.md](docs/tecnico/instalacao-e-configuracao.md) | Instalação e variáveis de ambiente |
| [docs/tecnico/operacao.md](docs/tecnico/operacao.md) | Deploy, backup, logs e saúde |
| [docs/tecnico/api.md](docs/tecnico/api.md) | Rotas principais da API |
| [docs/tecnico/decisoes.md](docs/tecnico/decisoes.md) | Decisões de arquitetura e onde estão registradas |
| [docs/tecnico/cmpex/CMCRM.v2.md](docs/tecnico/cmpex/CMCRM.v2.md) | Contrato dos eventos de venda para o CMPEX e porta `external/cmpex/v1` (branch `cmpex-f7`) |
| [CHANGELOG.md](CHANGELOG.md) | Versão e mudanças recentes |
| [docs/README.md](docs/README.md) | Índice completo da documentação de engenharia (visão, domínio, fluxos, lições, pendências) |

## Repositório

O repositório oficial fica no Forgejo da CloudMountain. Este espelho no GitHub existe para leitura e consulta. A organização do código:

- `production/apps/api`: API em NestJS 11 sobre Fastify 5.
- `production/apps/web`: interface em React 19 com Vite.
- `production/packages/db`: esquema, migrações e isolamento por organização.
- `production/infra`: Docker Compose de instalação, worker Temporal e observabilidade.
- `docs/`: documentação.
