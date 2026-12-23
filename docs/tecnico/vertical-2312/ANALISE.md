# CMCRM: vertical e subvertical da oportunidade (análise, proposta e plano)

23/12/2026. Só análise e desenho; nenhum código do produto mudou. Base lida: branch `formularios-cmpcp-2312` (d1f6f9cd). Caminhos relativos a `production/`. `API/` = apps/api/src/modules, `WEB/` = apps/web/src, `MIG/` = packages/db/migrations. Desenho: `index.html` e `capturas/`.

## 1. O que existe hoje

A oportunidade **tem** a coluna `vertical` (texto livre, MIG/0092:47), mas não tem campo de cadastro, não aparece na ficha, na lista, no kanban nem em relatório.

| Onde | Quem escreve | Quem lê | Arquivo |
|---|---|---|---|
| `opportunities.vertical` | só o "aceitar" da sugestão da IA | o próprio painel de sugestões; o rascunho da ficha de Pré-vendas | API/opportunities/opportunity-enrichment-suggestions.service.ts:61-64; API/presales/presales.service.ts:188 |
| Sugestão da IA do edital | worker (prompt pede "setor/mercado do cliente", texto livre) | painel Enriquecimento | infra/temporal/src/documents/opportunity-enrichment.ts:46-48,107 |
| Ficha de Pré-vendas | vendedor digita texto livre; IA propõe | envelope da demanda; `presales_demands.sheet` | WEB/pages/opportunities/PresalesPanel.tsx:1127-1131; API/presales/presales-sheet.ts:25,41,131,253 |
| Envio ao CMPCP | `sheet.vertical` (obrigatória no contrato) | CMPCP | API/presales/presales.service.ts:831,862 |
| Oportunidade criada a partir do CMPCP | o contrato não traz vertical | — | API/presales-inbound/presales-inbound.service.ts:2645 |
| Aditivo (CMPEX) | cria oportunidade filha sem vertical | — | API/cmpex/cmpex-inbound.service.ts:541 |
| Trilha | rótulo "Vertical" | tela de auditoria | WEB/pages/admin/AdminAuditTrailPage.tsx:445 |
| Relatórios | não há dimensão vertical | — | API/report-definitions/report-metrics.ts:19 |
| Exportação da instalação | a coluna vai junto (select *) | importador | API/privacy/tenant-export.ts:21 |
| Importação/exportação CSV de oportunidade | **não existe** (só pessoas, leads e empresas) | — | — |
| Campo personalizado | admin pode criar um "Vertical" de lista | ficha, lista, filtro, relatório `custom:<id>` | um nível só, sem dependência entre campos, e não vai ao CMPCP |

### Onde a vertical se perde
1. O vendedor digita na ficha de Pré-vendas: vai no envelope e **não volta** para a oportunidade.
2. Sugestão da IA não aceita: a coluna fica vazia.
3. Oportunidade nascida no CMPCP e aditivo: nascem sem vertical.
4. Mesmo quando preenchida, nenhuma tela de negócio a mostra.
5. Texto livre dos dois lados: grafias diferentes viram verticais diferentes (caso "Infrastructure"/"Infraestrutura" do CMPCP, src/lib/verticalTaxonomy.ts).

### Setor e segmento são a mesma coisa?
Não. São **dois campos de texto da empresa** (MIG/0004:50-51), com entradas, colunas de CSV e colunas de banco próprias (API/companies/companies.service.ts:1298-1300).
- **Setor** é preenchido pela descrição do CNAE na consulta de CNPJ (WEB/pages/companies/CreateCompanyDialog.tsx:330) e define a comparação entre contas (API/account-intelligence/account-facts.service.ts:830).
- **Segmento** é opcional e manual. A tela usa o segmento e, sem ele, mostra o setor (WEB/pages/companies/format.ts:8-9); por isso parecem um só.
- **Vertical** é outra coisa: a classificação comercial **do negócio**. O prompt da ficha a descreve como "o setor do comprador", mas nada a liga aos campos da empresa. Proposta: não fundir nem derivar.

## 2. Proposta

### Catálogo (dois níveis, por organização)
Duas tabelas, `verticals` e `subverticals` (a profundidade fica garantida pelo esquema):
- `id, organization_id, name, name_key` (sem acento, minúsculo, aparado), `sort_order, is_active, first_used_at, created_at, updated_at`; a subvertical tem `vertical_id`.
- Único: `(organization_id, name_key)` na vertical; `(organization_id, vertical_id, name_key)` na subvertical.
- Criar, renomear, ordenar, desativar, reativar. Desativada some das listas de escolha e **continua** nas oportunidades, filtros e relatórios, marcada "(desativada)".
- Excluir só se `first_used_at` for nulo (nunca usada, mesmo que hoje nenhuma oportunidade aponte). Vertical com subvertical usada também não se exclui. A trava fica no banco.

### Oportunidade
`vertical_id` e `subvertical_id`, nulos:
- FK composta `(organization_id, vertical_id)` e `(organization_id, vertical_id, subvertical_id)`: o banco recusa catálogo de outra organização (FK simples não olha RLS) e subvertical de outra vertical.
- `check (subvertical_id is null or vertical_id is not null)`.
- A coluna de texto `vertical` **fica** como está, só leitura ("informada antes: …").

### Isolamento, trilha, permissão e licença
- RLS ligada e forçada, 4 políticas por `current_org_id()`, grant a `cmcrm_app` (mesmo molde de MIG/0110).
- Gatilho `audit_log_capture_ext('', '', 'full')` nas duas tabelas (molde de MIG/0162). O teste `audit-coverage-0154` já reprova tabela de tenant sem gatilho.
- Manter o catálogo: administrador da organização (`OrgAdminGuard`, como campos personalizados). Ler: qualquer usuário autenticado. Escolher na oportunidade: quem já a edita (`business.write` + escopo).
- Licença: o guard global já bloqueia escrita em "somente leitura"; a tela usa `ComEscrita`.

### Dados antigos
O catálogo nasce vazio, então a migração **não liga nada**. A tela de cadastro mostra os textos que existem nas oportunidades e nas fichas enviadas, com a contagem, e o administrador aciona **Ligar**:
- liga sozinho só **nome igual** (ignorando acento, caixa e espaços nas pontas);
- fonte: `opportunities.vertical`; se vazia, a vertical da última demanda enviada;
- nunca preenche quem já tem vertical; sem sinônimo, sem aproximação, sem IA;
- o resto fica **"Sem vertical"**, com o texto antigo visível na ficha;
- subvertical antiga não existe: fica vazia.
Cada ligação passa pela trilha.

### Caminho até o CMPCP
CMCRM:
- A ficha de Pré-vendas troca o texto por dois seletores já preenchidos pela oportunidade; o que o vendedor escolher ali **grava na oportunidade**.
- `sheet.vertical` = nome da vertical; novo `sheet.subvertical` = nome (opcional).
- Organização sem nenhuma vertical ativa: a ficha continua com texto livre, senão o envio travaria (a vertical é obrigatória no contrato).

CMPCP precisa:
1. Aceitar `sheet.subvertical` no contrato `presales-inbound.v1` (`ProjectSheet`: hoje sem o campo e sem `additionalProperties: false`). **Não conferi** o validador do servidor do CMPCP: a cópia disponível só tem a tela. Publicar o CMPCP antes.
2. Coluna de subvertical no projeto e na demanda; o projeto criado da demanda copia as duas.
3. Mostrar a subvertical em "Campos do projeto" (src/components/modals/ProjectFieldsForm.tsx:165-181) e na gaveta da demanda (src/components/DemandDetailDrawer.tsx:344).
4. Catálogo com dois níveis (hoje um: src/components/AdminConsole.tsx:551-582, 2020) — conforme a pergunta 2.
5. Opcional, no sentido contrário: mandar vertical/subvertical em `POST /opportunities`; o CMCRM liga por nome igual e, sem igual, guarda o texto.

**Nomes diferentes nos dois lados:** compara-se o nome normalizado. Sem igual, o CMPCP guarda o texto recebido e o mostra marcado "veio do CRM" (como já faz com "sugerida pela IA", ProjectFieldsForm.tsx:176-179). Não se cria item de catálogo automaticamente e não há tabela de equivalência.

## 3. Onde aparece

| Tela | Mudança |
|---|---|
| Administração › Comercial e Cadastros | aba nova "Verticais" |
| Nova e Editar oportunidade (mesma grade nos dois; o desenho mostra o de criar) | "Vertical" e "Subvertical" na mesma linha; a segunda lista só as da primeira e zera ao trocar; popup de 1200 px, até 4 campos por linha |
| Ficha (Detalhes comerciais) | duas linhas; texto antigo quando não ligado |
| Tabela | coluna "Vertical" (subvertical embaixo) |
| Kanban | linha no cartão |
| Filtro (tabela, kanban, fila sem responsável) | Vertical e Subvertical, com "Sem vertical". A fila com filtro por vertical já estava nas jornadas (docs/CMCRM_03, linha 762) |
| Relatórios e painéis | dimensões `vertical` e `subvertical` em valor de pipeline e taxa de vitória; cartão "Pipeline por vertical" com "Sem vertical" explícito |
| Importação/exportação | as duas tabelas entram na exportação/importação da instalação, **antes** de `opportunities`. Não há CSV de oportunidade e não se cria um |
| IA | o prompt recebe os nomes ativos; sugere vertical e subvertical; a pessoa confirma. Sem igual no catálogo, o botão vira "Escolher na lista". A IA nunca cria item. Desfazer restaura o id anterior |
| Aditivo CMPEX | herda da oportunidade de origem |

## 4. Plano de construção

Depende de `formularios-cmpcp-2312` fechada (mesmos arquivos de popup). Migração: **0174** hoje (0173 já ocupada em trabalho local da branch de login); conferir o número na hora.

| Parte | Entrega | Prova (só da área) | Risco |
|---|---|---|---|
| 1 | Migração 0174: 2 tabelas, 2 colunas, FKs, RLS, gatilhos, `first_used_at`; tipos; exportador e importador | integração em banco descartável: outra organização recusada, subvertical de outra vertical recusada, exclusão de usada recusada, trilha gravada; `audit-coverage`; ida e volta da exportação | a ordem de `EXPORTED_TABLES` segue a criação das tabelas; aqui o catálogo precisa entrar antes de `opportunities` |
| 2 | API do catálogo + "ligar por nome igual" | integração: permissão, licença, nomes repetidos, ligação não sobrescreve | volume na ligação: uma transação por vertical |
| 3 | Oportunidade: DTO, lista, detalhe, filtro; aditivo; entrada do CMPCP | integração de escrita e filtro | item desativado já ligado precisa continuar salvável |
| 4 | Web: aba Verticais, popup, ficha, tabela, kanban, filtros | teste de tela da cascata; capturas 1850/1366/390 | conflito com a sessão dos formulários |
| 5 | Ficha de Pré-vendas e envelope | unidade do envelope e da precedência | CMPCP recusar campo novo: publicar o CMPCP antes |
| 6 | IA: prompt, resolução por nome, desfazer | unidade e integração das sugestões | nome fora do catálogo |
| 7 | Relatórios e painel | integração da dimensão | soma precisa bater com o total, incluindo "Sem vertical" |
| 8 | CMPCP (outro lead) | contrato entre os dois | dependência da parte 5 |
| fim | README, docs/tecnico, docs/usuario, CHANGELOG; um teste completo | | |

Fora deste lote: vertical de equipe (citada em CMCRM_01 §7.3 e nunca construída), automações por vertical.

## 5. Perguntas do dono

**1. A vertical é obrigatória ao cadastrar a oportunidade?**
- **(Recomendado) Opcional no cadastro, obrigatória para enviar ao Pré-vendas** (o envio já exige).
- Obrigatória no cadastro e na edição (subvertical opcional): relatório completo, cadastro mais lento; antigas passam a exigir na próxima edição.
- Sempre opcional na oportunidade e obrigatória as duas no envio.

**2. Com CMCRM e CMPCP instalados, quem manda na lista?**
- **(Recomendado) Cada produto tem a sua; o nome viaja com a demanda** e o que não bater aparece "veio do CRM". O CMPCP ganha o segundo nível.
- O CMCRM é a fonte e o CMPCP recebe a lista automaticamente (integração nova, obra maior).
- O CMPCP não ganha catálogo de subvertical: só guarda o texto recebido no projeto.

**3. Como a lista começa?**
- **(Recomendado) Vazia**; o administrador cadastra e usa "Ligar" nos textos antigos.
- Com uma lista inicial que o dono fornecer.
