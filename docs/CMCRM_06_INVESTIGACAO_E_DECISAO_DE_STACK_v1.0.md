# CMCRM — Investigação e Decisão de Stack Tecnológica v1.0  
  
**Status:** baseline candidata; desenvolvimento condicionado aos spikes obrigatórios   
**Data de referência:** 28 de julho de 2026   
**Escopo:** SaaS multi-tenant e instalação dedicada   
**Princípio:** o frontend solicita; o backend persiste, executa, retoma, audita e entrega o resultado.  
  
---  
  
# 1. Resumo executivo  
  
A stack recomendada para o CMCRM é uma arquitetura TypeScript em **monólito modular**, com frontend separado, PostgreSQL como núcleo, workflows duráveis para processos longos, agentes de IA com ferramentas tipadas e interfaces de integração explícitas.  
  
## Baseline candidata  
  
| Camada | Escolha candidata |  
|---|---|  
| Runtime | Node.js 24 LTS |  
| Linguagem | TypeScript 7, condicionado a compatibilidade; fallback TypeScript 6.0 |  
| Frontend | React 19.2 + Vite 8.1 |  
| Rotas e dados | TanStack Router + TanStack Query |  
| Formulários | React Hook Form + Zod |  
| UI | design system CMCRM + Radix Primitives + Tailwind CSS |  
| Tabelas | spike AG Grid Community versus tabela controlada com TanStack Table |  
| Documentação UI | Storybook |  
| Backend | NestJS 11 com Fastify 5 |  
| Contrato externo | REST + OpenAPI 3.1 |  
| Tempo real | SSE por padrão; WebSocket apenas onde necessário |  
| Banco | PostgreSQL 18 |  
| Acesso ao banco | Kysely + SQL explícito |  
| Busca | PostgreSQL FTS + pg_trgm + unaccent |  
| Vetores | pgvector 0.8.x |  
| Workflows | Temporal, condicionado a spike operacional |  
| Cache | Valkey, somente dados efêmeros |  
| Identidade | Keycloak |  
| IA | Vercel AI SDK 6 + camada própria de providers e tools |  
| MCP | fronteira externa; tools internas nativas e tipadas |  
| Storage | abstração S3-compatible |  
| Observabilidade | OpenTelemetry + métricas, logs e traces |  
| Testes | Vitest + Testcontainers + Playwright |  
| Protótipo | React/Vite isolado, MSW, Storybook, Playwright |  
| Instalação pequena | Docker Compose |  
| SaaS/HA | Kubernetes + Helm somente quando justificado |  
| Operação | CMSaaS |  
  
---  
  
# 2. Requisitos que orientam a arquitetura  
  
A stack precisa suportar:  
  
- vendas B2B e domínio relacional;  
- multi-tenancy;  
- SaaS e dedicada;  
- e-mail, calendário e WhatsApp;  
- sincronizações incrementais;  
- workflows por horas ou dias;  
- processamento de documentos e reuniões;  
- IA multi-provider;  
- BYO Key e consumo CloudMountain;  
- agentes versionados;  
- aprovações;  
- auditoria;  
- RLS;  
- LGPD;  
- busca textual e semântica;  
- páginas densas;  
- tabelas complexas;  
- instalação e atualização;  
- operação pelo CMSaaS;  
- evolução sem dezenas de microserviços.  
  
---  
  
# 3. Decisões arquiteturais  
  
## 3.1 Monólito modular  
  
### Recomendação  
  
Começar com um monólito modular, não microserviços.  
  
### Motivos  
  
- domínio ainda amadurecendo;  
- refactors frequentes;  
- menor custo operacional;  
- transações mais simples;  
- implantação dedicada menos complexa;  
- uma equipe pequena consegue operar;  
- módulos podem expor contratos internos;  
- workers podem escalar separadamente com a mesma base.  
  
### Limites obrigatórios  
  
- cada módulo possui aplicação, domínio, infraestrutura e contratos;  
- acesso direto a tabelas de outro módulo é proibido;  
- dependências verificadas no CI;  
- eventos internos versionados;  
- integrações externas atrás de adapters;  
- domínio não importa SDK de provedor;  
- extração para serviço somente por métrica e necessidade.  
  
### Módulos iniciais  
  
```text  
identity  
organizations  
users-teams  
permissions  
companies  
people  
leads  
opportunities  
pipelines  
activities  
tasks  
communications  
meetings  
documents  
products  
proposals  
approvals  
integrations  
ai-agents  
ai-knowledge  
ai-memory  
ai-runs  
analytics  
audit  
billing  
platform-operations  
presales-bridge  
```  
  
## 3.2 Separação frontend/backend  
  
### Recomendação  
  
Frontend SPA/PWA separado da API.  
  
### Motivos  
  
- aplicação autenticada e interativa;  
- SEO não é requisito central;  
- implantação dedicada simplificada;  
- interface densa;  
- navegação rápida;  
- backend pode ser versionado e escalado de forma independente;  
- contrato OpenAPI permite outros clientes.  
  
### Restrições  
  
- nenhuma regra crítica apenas no frontend;  
- nenhuma execução longa depende da aba;  
- autorização no backend;  
- frontend não acessa banco;  
- estados de job consultados por API/SSE.  
  
## 3.3 Backend-first workflows  
  
Processos longos:  
  
- sincronização de mailbox;  
- importação;  
- processamento de reunião;  
- análise de documento;  
- geração de briefing;  
- follow-up;  
- revisão mensal;  
- exportação;  
- anonimização;  
- integração PreSales;  
  
devem existir como jobs/workflows persistentes.  
  
---  
  
# 4. Runtime e linguagem  
  
## 4.1 Node.js 24 LTS  
  
### Decisão candidata  
  
Node.js 24 LTS.  
  
### Motivos  
  
- linha LTS;  
- ecossistema TypeScript;  
- compatível com frontend, backend e workers;  
- facilita compartilhamento de contratos;  
- bom suporte de containers.  
  
### Regra  
  
Não usar a linha Current em produção como baseline. Reavaliar a LTS no início da implementação.  
  
## 4.2 TypeScript  
  
### Candidata  
  
TypeScript 7, atual linha estável e nova implementação nativa do compilador.  
  
### Observação crítica  
  
A versão 7.0 não expõe ainda a API programática tradicional do compilador. Ferramentas que dependem diretamente dessa API podem continuar exigindo TypeScript 6.0 ou execução lado a lado. Portanto, a decisão deve considerar o toolchain completo, não apenas a velocidade do `tsc`.  
  
### Condição  
  
Executar matriz de compatibilidade com:  
  
- NestJS;  
- Vite;  
- React;  
- Kysely;  
- AI SDK;  
- Zod;  
- ESLint e typescript-eslint;  
- ferramentas de teste;  
- geradores OpenAPI;  
- Storybook;  
- analisadores estáticos;  
- plugins de IDE.  
  
### Fallback  
  
TypeScript 6.0 caso bibliotecas essenciais, geradores ou ferramentas de análise ainda apresentem incompatibilidades com a nova linha nativa.  
  
### Regra  
  
Não adotar versões preview ou nightly como baseline de produção. O ganho de compilação do TypeScript 7 não justifica quebrar ferramentas críticas.  
  
## 4.3 Padrões  
  
- strict mode;  
- noUncheckedIndexedAccess;  
- exactOptionalPropertyTypes após spike;  
- contratos discriminados;  
- `unknown` para entradas;  
- validação em fronteiras;  
- sem `any` em domínio;  
- branded IDs;  
- money como estrutura moeda + inteiro de menor unidade;  
- datas com UTC na persistência e fuso na apresentação.  
  
---  
  
# 5. Frontend  
  
## 5.1 React 19.2  
  
Recomendado para a aplicação e o design system.  
  
### Diretrizes  
  
- componentes funcionais;  
- estado local para interação;  
- servidor como fonte de verdade;  
- boundaries;  
- suspense apenas quando melhora UX;  
- sem store global para copiar a API;  
- componentes de negócio separados de primitives.  
  
## 5.2 Vite 8.1  
  
Recomendado para:  
  
- build rápido;  
- aplicação SPA;  
- facilidade de instalação;  
- protótipo e produção;  
- menor acoplamento a framework full-stack.  
  
### Riscos a validar  
  
- plugins;  
- Storybook;  
- testes;  
- compatibilidade com TypeScript;  
- tamanho de bundle;  
- estratégia de chunks.  
  
## 5.3 TanStack Router  
  
Responsabilidades:  
  
- rotas tipadas;  
- search params;  
- deep links;  
- loaders leves;  
- guards;  
- layouts;  
- navegação.  
  
Autorização final continua no backend.  
  
## 5.4 TanStack Query  
  
Responsabilidades:  
  
- cache de servidor;  
- invalidação;  
- mutações;  
- retry controlado;  
- optimistic UI apenas em ações reversíveis;  
- polling seletivo;  
- hidratação de estados;  
- coordenação com SSE.  
  
## 5.5 Formulários  
  
- React Hook Form;  
- Zod;  
- schemas compartilhados somente quando semântica coincidir;  
- validação no cliente para UX;  
- validação canônica no backend;  
- proteção de alterações não salvas;  
- autosave apenas em cenários aprovados.  
  
## 5.6 Design system  
  
### Recomendação  
  
Criar um design system próprio do CMCRM sobre:  
  
- Radix Primitives;  
- Tailwind CSS;  
- tokens CSS;  
- ícones curados;  
- Storybook.  
  
### Por que não usar shadcn como produto pronto  
  
shadcn pode acelerar a criação inicial, mas componentes copiados não garantem:  
  
- consistência;  
- densidade;  
- acessibilidade;  
- manutenção;  
- identidade.  
  
Pode ser usado como referência ou ponto de partida pontual, nunca como substituto do design system.  
  
### Tokens  
  
- cor;  
- tipografia;  
- espaçamento;  
- radius;  
- elevação;  
- altura;  
- foco;  
- motion;  
- breakpoints;  
- z-index.  
  
## 5.7 Tabelas  
  
### Problema  
  
O CMCRM terá tabelas com:  
  
- milhares de registros;  
- colunas configuráveis;  
- ordenação;  
- filtros;  
- agrupamento;  
- seleção;  
- edição;  
- pinning;  
- resize;  
- exportação;  
- acessibilidade;  
- virtualização.  
  
### Opção A — AG Grid Community  
  
Vantagens:  
  
- componente maduro;  
- recursos prontos;  
- virtualização;  
- menos risco de tabela improvisada;  
- licença permissiva na edição Community.  
  
Riscos:  
  
- visual padrão precisa ser completamente tematizado;  
- alguns recursos desejados podem ser Enterprise;  
- tamanho;  
- dependência de API própria.  
  
### Opção B — TanStack Table  
  
Vantagens:  
  
- headless;  
- controle completo;  
- encaixa no design system;  
- recursos composáveis.  
  
Riscos:  
  
- alto esforço;  
- acessibilidade e virtualização ficam sob nossa responsabilidade;  
- maior risco de inconsistência.  
  
### Decisão  
  
Executar spike comparativo. A preferência inicial é **AG Grid Community para o núcleo de registros**, caso os recursos necessários estejam na licença Community e o tema CMCRM seja viável.  
  
## 5.8 Editor de texto  
  
Investigar:  
  
- Lexical;  
- TipTap;  
- editor simples em textarea para MVP.  
  
Não adotar editor rico antes de definir necessidades reais de:  
  
- notas;  
- e-mail;  
- templates;  
- prompts;  
- conhecimento.  
  
## 5.9 Datas e internacionalização  
  
- biblioteca de timezone consistente;  
- Intl nativo quando suficiente;  
- Lingui ou FormatJS para i18n;  
- pt-BR inicial;  
- textos nunca hardcoded em componentes de baixo nível;  
- moeda por registro;  
- fuso por organização e usuário.  
  
---  
  
# 6. Backend  
  
## 6.1 NestJS 11  
  
### Motivos  
  
- módulos;  
- DI;  
- guards;  
- pipes;  
- interceptors;  
- OpenAPI;  
- organização adequada ao monólito modular;  
- equipe TypeScript.  
  
### Restrições  
  
- evitar magia excessiva;  
- domínio sem decorators do framework;  
- use cases testáveis;  
- controllers finos;  
- adapters explícitos;  
- módulos sem dependência circular.  
  
## 6.2 Fastify 5  
  
Adapter HTTP recomendado por performance e baixo overhead.  
  
Validar:  
  
- uploads;  
- OpenAPI;  
- cookies;  
- SSE;  
- observabilidade;  
- limites;  
- plugins necessários.  
  
## 6.3 API REST + OpenAPI 3.1  
  
### Padrões  
  
- `/api/v1`;  
- JSON;  
- IDs opacos;  
- datas RFC 3339;  
- moeda com código;  
- cursor pagination;  
- erros estruturados;  
- problem details;  
- `Idempotency-Key`;  
- `X-Request-Id`;  
- ETag ou version field;  
- comandos explícitos para operações complexas.  
  
Exemplos:  
  
```text  
POST /opportunities/:id/advance  
POST /meetings/:id/process  
POST /approvals/:id/approve  
POST /agents/:id/publish  
POST /integrations/google/connect  
```  
  
## 6.4 Cliente gerado  
  
Gerar cliente TypeScript da especificação OpenAPI.  
  
Regras:  
  
- frontend não escreve fetch ad hoc;  
- tipos gerados não entram no domínio;  
- erros normalizados;  
- versões controladas.  
  
## 6.5 Tempo real  
  
### SSE  
  
Padrão para:  
  
- progresso;  
- status de job;  
- notificações;  
- atualizações de dashboard;  
- execução de agente.  
  
### WebSocket  
  
Somente para:  
  
- inbox com presença;  
- typing;  
- atribuição concorrente;  
- funcionalidades realmente bidirecionais.  
  
Não adotar WebSocket como solução universal.  
  
---  
  
# 7. Banco de dados  
  
## 7.1 PostgreSQL 18  
  
Núcleo para:  
  
- dados transacionais;  
- auditoria;  
- outbox;  
- busca;  
- vetores;  
- read models;  
- jobs auxiliares;  
- analytics inicial.  
  
## 7.2 Kysely  
  
### Motivos  
  
- tipagem próxima de SQL;  
- CTEs;  
- SQL explícito;  
- extensões do PostgreSQL;  
- menor abstração;  
- adequado para RLS e consultas complexas.  
  
### Regras  
  
- queries de aplicação em Kysely;  
- migrations SQL revisáveis;  
- consultas complexas em módulos dedicados;  
- explicar query plans críticos;  
- nenhuma string SQL montada com entrada;  
- transação explícita.  
  
## 7.3 Por que não Prisma como baseline  
  
Riscos:  
  
- raw SQL frequente para extensões;  
- distanciamento de RLS;  
- consultas analíticas;  
- CTEs e recursos avançados;  
- migrações complexas.  
  
Pode ser reavaliado apenas se um spike mostrar vantagem concreta sem comprometer o núcleo.  
  
## 7.4 Por que não Drizzle como baseline imediato  
  
A biblioteca é promissora, mas a baseline deve privilegiar estabilidade comprovada para:  
  
- PostgreSQL avançado;  
- migrations;  
- RLS;  
- geração;  
- produção de longo prazo.  
  
Reavaliar após o início formal do desenvolvimento.  
  
## 7.5 Extensões  
  
- `pg_trgm`;  
- `unaccent`;  
- `pgvector`;  
- `citext`, se útil;  
- extensão de UUID conforme necessidade;  
- FTS nativo.  
  
## 7.6 Multi-tenancy  
  
- `organization_id` obrigatório;  
- RLS;  
- contexto por transação;  
- políticas;  
- testes negativos;  
- chaves compostas quando necessário;  
- índices começando por organização;  
- arquivos e vetores com namespace;  
- service account sem confiar em tenant recebido do body.  
  
## 7.7 Dados configuráveis  
  
Campos customizados:  
  
- metadados tipados;  
- validação;  
- permissões;  
- índice explícito;  
- limites;  
- promoção para coluna relacional quando crítico.  
  
Evitar EAV irrestrito.  
  
## 7.8 Histórico  
  
Tabelas ou eventos para:  
  
- estágio;  
- valor;  
- previsão;  
- responsável;  
- relacionamentos;  
- riscos;  
- inteligência;  
- memória;  
- aprovações.  
  
---  
  
# 8. Busca  
  
## 8.1 Busca estruturada  
  
- B-tree;  
- índices parciais;  
- campos normalizados;  
- domínios;  
- CNPJ;  
- telefones;  
- e-mails.  
  
## 8.2 Busca textual  
  
- PostgreSQL FTS;  
- dicionário por idioma;  
- pesos;  
- snippets;  
- segurança por tenant.  
  
## 8.3 Similaridade  
  
- pg_trgm;  
- unaccent;  
- aliases;  
- resolução de identidade.  
  
## 8.4 Semântica  
  
- pgvector;  
- embeddings;  
- filtros por organização e fonte;  
- versionamento;  
- threshold;  
- citações;  
- avaliação.  
  
## 8.5 OpenSearch  
  
Não entra inicialmente.  
  
Critérios para adoção:  
  
- volume;  
- facets;  
- latência;  
- relevância;  
- carga;  
- necessidade de busca distribuída;  
- evidência de que PostgreSQL não atende.  
  
---  
  
# 9. Workflows duráveis  
  
## 9.1 Temporal  
  
### Uso proposto  
  
- sincronização inicial;  
- reconciliação;  
- importação;  
- processamento de reunião;  
- documentos;  
- follow-up;  
- revisão mensal;  
- exportação;  
- anonimização;  
- onboarding técnico complexo;  
- PreSales sync.  
  
### Vantagens  
  
- estado durável;  
- timers;  
- retries;  
- heartbeat;  
- sinalização;  
- versionamento;  
- retomada;  
- visibilidade.  
  
### Riscos  
  
- operação adicional;  
- banco próprio;  
- workers;  
- compatibilidade SaaS/dedicada;  
- curva de aprendizado;  
- custo em pequenas instalações.  
  
### Decisão  
  
Temporal permanece a preferência, mas é condicionado a spike operacional.  
  
## 9.2 Alternativa de fallback  
  
Criar uma porta interna `WorkflowEngine`.  
  
Implementação alternativa:  
  
- PostgreSQL;  
- tabelas de workflow;  
- scheduler;  
- leases;  
- retries;  
- idempotência;  
- state machine.  
  
A alternativa só será adotada se Temporal tornar a instalação dedicada desproporcional.  
  
## 9.3 Outbox  
  
Toda transação que precisa iniciar efeito externo grava outbox no mesmo commit.  
  
Publicador:  
  
- lê;  
- inicia workflow;  
- marca;  
- reprocessa;  
- deduplica.  
  
## 9.4 Valkey  
  
Usar para:  
  
- cache;  
- rate limit;  
- sessão efêmera quando aplicável;  
- locks não críticos;  
- presença;  
- fanout.  
  
Não usar como única fonte de:  
  
- workflow;  
- aprovação;  
- mensagem;  
- compromisso;  
- auditoria;  
- estado comercial.  
  
---  
  
# 10. Identidade e autorização  
  
## 10.1 Keycloak  
  
Referência para:  
  
- OIDC;  
- SAML;  
- MFA;  
- federação;  
- LDAP/AD;  
- organizações;  
- SaaS e dedicada;  
- identidade corporativa.  
  
## 10.2 Responsabilidade  
  
Keycloak autentica. O CMCRM autoriza.  
  
O banco do CRM mantém:  
  
- papel;  
- equipes;  
- escopo;  
- ownership;  
- permission sets;  
- restrições de campo;  
- grants temporários.  
  
## 10.3 Modelo  
  
- RBAC para funções;  
- permission sets;  
- ABAC para organização, equipe, propriedade, território, vertical e sensibilidade;  
- field-level security;  
- RLS como defesa adicional;  
- service accounts;  
- agentes como identidades;  
- elevação just-in-time.  
  
## 10.4 Sessão  
  
- cookies seguros;  
- rotação;  
- revogação;  
- expiração;  
- reautenticação em ação crítica;  
- MFA conforme política;  
- CSRF;  
- device/session list futuro.  
  
---  
  
# 11. Inteligência Artificial  
  
## 11.1 AI SDK 6  
  
Candidato para:  
  
- streaming;  
- geração estruturada;  
- tools;  
- ToolLoopAgent;  
- aprovações;  
- múltiplos providers;  
- MCP quando necessário.  
  
## 11.2 Camada própria  
  
O domínio não deve depender diretamente da SDK.  
  
Interfaces:  
  
```text  
ModelProvider  
EmbeddingProvider  
TranscriptionProvider  
VisionProvider  
AgentRuntime  
ToolRegistry  
ApprovalGateway  
KnowledgeRetriever  
```  
  
Adapters:  
  
- OpenAI;  
- Anthropic;  
- Google;  
- gateway CloudMountain;  
- futuro local.  
  
## 11.3 Tools internas nativas  
  
Preferir funções TypeScript tipadas para tools do próprio CMCRM.  
  
Vantagens:  
  
- type safety;  
- menor latência;  
- versionamento junto da aplicação;  
- autorização;  
- testes;  
- controle de erro.  
  
## 11.4 MCP  
  
Usar como fronteira para:  
  
- agentes externos;  
- integrações;  
- extensões;  
- ferramentas fornecidas por terceiros;  
- automação autorizada.  
  
Não obrigar todo o runtime interno a passar por MCP.  
  
Antes de escolher a versão do SDK MCP, confirmar a versão estável publicada na data de implementação. Na data desta investigação, a própria documentação do SDK ainda recomendava a linha v1.x para produção enquanto a v2 seguia em desenvolvimento; portanto, nenhum componente crítico deve depender da v2 sem uma nova verificação.  
  
## 11.5 Runtime  
  
Separar:  
  
### Workflows determinísticos  
  
Para:  
  
- processamento de reunião;  
- importação;  
- aprovação;  
- atualização em lote;  
- geração de briefing.  
  
### Agentes flexíveis  
  
Para:  
  
- conversa;  
- qualificação;  
- pesquisa;  
- roteamento;  
- atendimento supervisionado.  
  
## 11.6 Controles  
  
- limite de passos;  
- limite de tokens;  
- limite de custo;  
- timeout;  
- tool allowlist;  
- tool risk;  
- aprovação;  
- memória;  
- versão;  
- trace;  
- sanitização;  
- handoff;  
- circuito de falha.  
  
## 11.7 Avaliação  
  
- golden sets;  
- cenários;  
- regressão;  
- tool success;  
- hallucination;  
- evidência;  
- custo;  
- latência;  
- aprovação;  
- correção humana;  
- comparação de modelos.  
  
## 11.8 Segurança de IA  
  
- conteúdo externo não confiável;  
- prompt injection;  
- delimitação;  
- tool authorization;  
- saída estruturada;  
- validação;  
- PII;  
- logs sanitizados;  
- separação tenant;  
- sem credenciais no prompt;  
- sem acesso irrestrito ao banco.  
  
---  
  
# 12. Conhecimento, memória e documentos  
  
## 12.1 Pipeline  
  
1. upload ou ingestão;  
2. validação;  
3. antivírus;  
4. extração;  
5. classificação;  
6. chunking;  
7. embeddings;  
8. versão;  
9. publicação;  
10. retrieval;  
11. citação.  
  
## 12.2 Storage  
  
Abstração S3-compatible.  
  
Implementações:  
  
- S3 gerenciado;  
- storage compatível;  
- opção dedicada;  
- filesystem somente para instalação pequena, se aprovado.  
  
## 12.3 Regras  
  
- URLs assinadas;  
- bucket privado;  
- checksum;  
- MIME real;  
- limites;  
- lifecycle;  
- retenção;  
- criptografia;  
- isolamento;  
- scan;  
- nenhuma URL externa permanente do provedor.  
  
---  
  
# 13. Integrações  
  
## 13.1 Google  
  
Arquitetura:  
  
- OAuth;  
- escopos mínimos;  
- Pub/Sub;  
- `watch`;  
- renovação diária;  
- cursor/history;  
- reconciliação;  
- deduplicação;  
- backfill.  
  
## 13.2 Microsoft  
  
- OAuth;  
- Graph;  
- change notifications;  
- subscription renewal;  
- delta queries;  
- reconciliação;  
- deduplicação;  
- caixas compartilhadas.  
  
## 13.3 WhatsApp  
  
Recomendação:  
  
- WhatsApp Cloud API oficial;  
- Embedded Signup;  
- webhooks;  
- templates;  
- status;  
- números comerciais;  
- políticas;  
- consentimento;  
- handoff.  
  
Não adotar APIs não oficiais como baseline de um produto comercial.  
  
## 13.4 PreSales  
  
- API versionada;  
- OAuth ou service account;  
- webhooks assinados;  
- outbox/inbox;  
- replay;  
- mapeamento;  
- divergências;  
- links em vez de duplicação.  
  
## 13.5 CMSaaS  
  
Recebe somente dados operacionais autorizados:  
  
- versão;  
- saúde;  
- capacidade;  
- backup;  
- consumo;  
- incidentes;  
- atualização.  
  
Não recebe automaticamente conteúdo comercial.  
  
---  
  
# 14. Observabilidade  
  
## 14.1 OpenTelemetry  
  
Propagar:  
  
- trace ID;  
- correlation ID;  
- organização;  
- usuário ou ator;  
- job;  
- workflow;  
- agente;  
- versão;  
- integração.  
  
Não colocar PII em atributos de alta cardinalidade.  
  
## 14.2 Stack  
  
SaaS:  
  
- Prometheus;  
- Grafana;  
- Loki;  
- Tempo;  
- OpenTelemetry Collector;  
- ou equivalente gerenciado.  
  
Dedicada:  
  
- perfil mínimo;  
- exportação ao CMSaaS;  
- logs locais;  
- diagnóstico;  
- consentimento para suporte.  
  
## 14.3 Métricas  
  
- latência;  
- erro;  
- saturation;  
- filas;  
- sync lag;  
- webhook lag;  
- workflow;  
- retries;  
- dead letters;  
- custo de IA;  
- tokens;  
- tool failures;  
- aprovação;  
- handoff;  
- banco;  
- storage.  
  
## 14.4 Logs  
  
- estruturados;  
- sanitizados;  
- níveis;  
- correlação;  
- sem body sensível por padrão;  
- sem chave;  
- sem token;  
- retenção definida.  
  
---  
  
# 15. Testes  
  
## 15.1 Unitários  
  
- domínio;  
- validações;  
- reducers;  
- matching;  
- skills;  
- policies;  
- cálculos;  
- formatadores.  
  
## 15.2 Integração  
  
- PostgreSQL real;  
- RLS;  
- migrations;  
- Kysely;  
- API;  
- outbox;  
- storage;  
- Keycloak de teste;  
- adapters fake.  
  
## 15.3 Testcontainers  
  
Subir:  
  
- PostgreSQL;  
- Temporal, se adotado;  
- Valkey;  
- storage compatível;  
- Keycloak.  
  
## 15.4 Contrato  
  
- OpenAPI;  
- webhooks;  
- integrações;  
- eventos;  
- tools;  
- schemas.  
  
## 15.5 E2E  
  
Playwright:  
  
- Chromium;  
- Firefox;  
- WebKit;  
- desktop;  
- mobile;  
- trace;  
- screenshots;  
- acessibilidade.  
  
## 15.6 Visual  
  
- Storybook;  
- screenshots;  
- regressão;  
- resoluções;  
- tema;  
- estados.  
  
## 15.7 Invariantes  
  
- isolamento;  
- auditoria;  
- idempotência;  
- autorização;  
- no duplicate send;  
- no cross-tenant;  
- published version immutability;  
- tool allowlist;  
- handoff silence;  
- outbox completeness.  
  
---  
  
# 16. Monorepo  
  
Estrutura candidata:  
  
```text  
/apps  
 /web  
 /api  
 /worker  
 /validacao-gate-e  
/packages  
 /domain  
 /application  
 /contracts  
 /database  
 /auth  
 /integrations  
 /ai-runtime  
 /design-system  
 /observability  
 /testing  
 /config  
/infrastructure  
 /compose  
 /helm  
 /keycloak  
 /temporal  
 /observability  
/docs  
 /adr  
 /product  
 /architecture  
 /runbooks  
```  
  
Ferramenta de monorepo a investigar:  
  
- pnpm workspaces;  
- Nx ou Turborepo apenas se trouxer benefício comprovado;  
- scripts simples são preferíveis a complexidade prematura.  
  
---  
  
# 17. Deployment  
  
## 17.1 Docker Compose  
  
Para:  
  
- desenvolvimento;  
- protótipo técnico;  
- piloto;  
- instalação dedicada pequena.  
  
Componentes possíveis:  
  
- web;  
- API;  
- worker;  
- PostgreSQL;  
- Keycloak;  
- Valkey;  
- storage;  
- Temporal;  
- proxy;  
- observabilidade mínima.  
  
## 17.2 Kubernetes + Helm  
  
Para:  
  
- SaaS;  
- alta disponibilidade;  
- escala;  
- pools de worker;  
- rolling deploy;  
- autoscaling;  
- políticas;  
- separação.  
  
Não é obrigatório para toda instalação.  
  
## 17.3 Imagens  
  
- imutáveis;  
- non-root;  
- health checks;  
- SBOM;  
- assinatura;  
- provenance;  
- scan;  
- versionamento;  
- rollback.  
  
## 17.4 Configuração  
  
- secrets externos;  
- variáveis por ambiente;  
- configuração de tenant no banco;  
- nenhum `.env` manual por cliente;  
- configuração via UI;  
- bootstrap controlado.  
  
---  
  
# 18. Operação pelo CMSaaS  
  
O CMSaaS deve:  
  
- inventariar;  
- monitorar;  
- atualizar;  
- verificar backup;  
- coletar diagnóstico;  
- controlar canais;  
- executar rollback;  
- receber eventos operacionais.  
  
O CMSaaS não deve:  
  
- administrar o CRM comercial;  
- duplicar usuários comerciais;  
- guardar conteúdo de e-mail;  
- acessar dados sem autorização.  

## 18.1 Diagnóstico — logs, vulnerabilidades e bugs (fechado no Gate C)

O CMCRM envia logs, vulnerabilidades e bugs para o CMSaaS Diagnostics Center (CDC) — o mesmo mecanismo já usado pelo PreSales. O CMCRM não hospeda sua própria tela detalhada de diagnóstico; a Administração do CMCRM mostra apenas um resumo com link direto para o CDC.

Em CMSaaS → Sistemas → CMCRM, a estrutura de submenu deve ser idêntica à já existente para o PreSales (Logs, Vulnerabilidades, Bugs, etc.), não uma estrutura nova. Isso soma-se às pendências cross-project já registradas (roadmap, planos, dados de organização/assinatura) — nenhuma delas está implementada ainda no CMSaaS para o CMCRM.

---  
  
# 19. Segurança  
  
## 19.1 Aplicação  
  
- headers;  
- CSP;  
- CSRF;  
- rate limits;  
- validação;  
- uploads;  
- antivírus;  
- SSRF;  
- webhook signature;  
- replay;  
- idempotência;  
- dependências;  
- secret scanning;  
- SAST;  
- DAST posterior.  
  
## 19.2 Dados  
  
- TLS;  
- encryption at rest;  
- field encryption para segredos;  
- rotação;  
- backup;  
- PITR;  
- retenção;  
- anonimização;  
- exportação;  
- acesso temporário.  
  
## 19.3 Supply chain  
  
- lockfile;  
- registry controlado;  
- SBOM;  
- images;  
- provenance;  
- assinatura;  
- updates;  
- política de licença.  
  
---  
  
# 20. Licenças  
  
## 20.1 Twenty  
  
Usar como referência de produto e UX. Não copiar código sem análise específica, pois o projeto combina licença copyleft e componentes sob licença comercial.  
  
## 20.2 DeskcommCRM  
  
A licença MIT permite maior reutilização, mas qualquer código reaproveitado deve:  
  
- preservar avisos;  
- ser revisado;  
- ser adaptado ao domínio;  
- passar por análise de segurança;  
- não importar complexidade desnecessária.  
  
## 20.3 Dependências  
  
Criar inventário com:  
  
- licença;  
- versão;  
- manutenção;  
- risco;  
- alternativa;  
- uso.  
  
Bloquear licenças incompatíveis com o modelo comercial.  
  
---  
  
# 21. Comparação de decisões  
  
## 21.1 Vite versus Next.js  
  
| Critério | Vite SPA | Next.js |  
|---|---|---|  
| CRM autenticado | Excelente | Excelente |  
| SEO | Não prioritário | Forte |  
| Separação API | Clara | Pode acoplar |  
| Dedicada | Simples | Mais runtime |  
| Flexibilidade | Alta | Convenções |  
| Recomendação | **Vite** | Não baseline |  
  
## 21.2 NestJS versus Fastify puro  
  
| Critério | NestJS | Fastify puro |  
|---|---|---|  
| Modularidade | Forte | Manual |  
| Convenções | Fortes | Leve |  
| OpenAPI | Integrado | Plugins |  
| Equipe pequena | Organiza | Pode divergir |  
| Recomendação | **NestJS + adapter Fastify** | Alternativa |  
  
## 21.3 Kysely versus Prisma  
  
| Critério | Kysely | Prisma |  
|---|---|---|  
| SQL avançado | Forte | Raw frequente |  
| RLS | Natural | Menos natural |  
| CTE/JSONB/pgvector | Próximo do SQL | Varia |  
| CRUD rápido | Bom | Excelente |  
| Recomendação | **Kysely** | Não baseline |  
  
## 21.4 Temporal versus fila simples  
  
| Critério | Temporal | Fila simples |  
|---|---|---|  
| Esperas longas | Nativo | Manual |  
| Estado | Durável | Construído |  
| Versionamento | Nativo | Manual |  
| Operação | Mais pesada | Mais simples |  
| Instalação pequena | Risco | Vantagem |  
| Recomendação | **Spike** | Fallback atrás de porta |  
  
## 21.5 Tools nativas versus MCP interno  
  
| Critério | Tools nativas | MCP |  
|---|---|---|  
| Tipagem | Forte | Contrato serializado |  
| Latência | Menor | Maior |  
| Deploy conjunto | Excelente | Desnecessário |  
| Extensão externa | Limitada | Excelente |  
| Recomendação | **Interno** | **Fronteira externa** |  
  
---  
  
# 22. Spikes obrigatórios  
  
## Spike 01 — Design system e tabela  
  
Provar:  
  
- densidade;  
- acessibilidade;  
- AG Grid Community;  
- TanStack Table;  
- 10 mil linhas;  
- colunas;  
- virtualização;  
- tema;  
- mobile;  
- licença.  
  
Saída: ADR de tabela.  
  
## Spike 02 — PostgreSQL, Kysely e RLS  
  
Provar:  
  
- contexto de organização;  
- queries;  
- migrations;  
- RLS;  
- pooling;  
- jobs;  
- testes;  
- pgvector;  
- FTS;  
- performance.  
  
## Spike 03 — Temporal SaaS e dedicada  
  
Provar:  
  
- Compose;  
- Helm;  
- workflow de 7 dias;  
- timer;  
- retry;  
- upgrade;  
- backup;  
- observabilidade;  
- custo;  
- operação CMSaaS.  
  
Saída: adotar Temporal ou fallback.  
  
## Spike 04 — Keycloak  
  
Provar:  
  
- OIDC;  
- MFA;  
- organização;  
- SAML;  
- LDAP;  
- dedicated;  
- SaaS;  
- logout;  
- token;  
- support access.  
  
## Spike 05 — Google Workspace  
  
Provar:  
  
- OAuth;  
- watch;  
- Pub/Sub;  
- renovação;  
- history;  
- reconciliação;  
- deduplicação;  
- thread;  
- calendar;  
- privacidade.  
  
## Spike 06 — Microsoft 365  
  
Provar:  
  
- OAuth;  
- admin consent;  
- subscriptions;  
- renewal;  
- delta;  
- shared mailbox;  
- calendar;  
- throttling.  
  
## Spike 07 — WhatsApp Cloud API  
  
Provar:  
  
- Embedded Signup;  
- webhook;  
- status;  
- mídia;  
- templates;  
- número comercial;  
- handoff;  
- política;  
- retry.  
  
## Spike 08 — AI runtime  
  
Provar:  
  
- OpenAI;  
- Anthropic;  
- Google;  
- BYO;  
- CloudMountain;  
- structured output;  
- native tools;  
- approval;  
- run trace;  
- cost;  
- budget;  
- fallback;  
- model capabilities.  
  
## Spike 09 — MCP  
  
Provar:  
  
- SDK estável;  
- auth;  
- Streamable HTTP;  
- external agent;  
- tool discovery;  
- isolation;  
- audit;  
- versioning.  
  
## Spike 10 — Documentos e reunião  
  
Provar:  
  
- upload;  
- storage;  
- scan;  
- PDF;  
- áudio;  
- transcrição;  
- chunking;  
- embeddings;  
- citação;  
- custo.  
  
## Spike 11 — OpenAPI client  
  
Provar:  
  
- geração;  
- errors;  
- union;  
- pagination;  
- upload;  
- SSE;  
- compatibilidade.  
  
## Spike 12 — Topologia dedicada  
  
Provar em VM limpa:  
  
- setup;  
- atualização;  
- rollback;  
- backup;  
- restore;  
- diagnóstico;  
- CMSaaS;  
- modo sem internet controlado.  
  
---  
  
# 23. ADRs obrigatórios  
  
1. Monólito modular.  
2. Frontend SPA.  
3. NestJS/Fastify.  
4. Kysely.  
5. Multi-tenancy/RLS.  
6. Workflow engine.  
7. Auth/Keycloak.  
8. Tabela.  
9. AI runtime.  
10. Tools/MCP.  
11. Storage.  
12. Google sync.  
13. Microsoft sync.  
14. WhatsApp.  
15. SaaS/dedicada.  
16. Observabilidade.  
17. Design system.  
18. Campos customizados.  
19. Busca.  
20. Licenciamento.  
  
---  
  
# 24. Baseline de versões  
  
As versões abaixo são referências de investigação, não pins definitivos:  
  
- Node.js 24 LTS;  
- React 19.2;  
- Vite 8.1;  
- TypeScript 7 ou 6.0;  
- NestJS 11;  
- Fastify 5;  
- PostgreSQL 18;  
- pgvector 0.8.x;  
- AI SDK 6;  
- Valkey 9.1;  
- Playwright atual estável;  
- Keycloak atual estável;  
- Temporal atual estável.  
  
No início da implementação:  
  
1. verificar releases;  
2. verificar LTS;  
3. verificar CVEs;  
4. executar matriz;  
5. gerar lockfile;  
6. registrar ADR.  
  
---  
  
# 25. Sequência tecnológica recomendada  
  
1. protótipo navegável;  
2. design system;  
3. spikes;  
4. ADRs;  
5. monorepo;  
6. CI;  
7. banco/RLS;  
8. autenticação;  
9. App Shell;  
10. empresas/pessoas;  
11. oportunidades/pipeline;  
12. atividades/tarefas;  
13. primeiro conector;  
14. Meu Dia sem IA;  
15. IA assistiva;  
16. reunião;  
17. comunicação;  
18. WhatsApp supervisionado;  
19. demais conectores;  
20. operação dedicada.  
  
A sequência final será definida pelo PRD; esta lista não autoriza desenvolvimento.  
  
---  
  
# 26. Riscos principais  
  
| Risco | Mitigação |  
|---|---|  
| Stack excessiva | spikes e modularidade |  
| Temporal pesado em dedicada | porta e fallback |  
| UX genérica | protótipo e design system antes do código |  
| Tabela improvisada | spike dedicado |  
| IA sem controle | tools, aprovação, versões e budgets |  
| Duplicação de mensagens | idempotência e ledger |  
| Sync incompleto | webhooks + reconciliação |  
| Cross-tenant | RLS e testes negativos |  
| Custos de IA | limites, telemetria e BYO |  
| Política WhatsApp | API oficial e revisão contínua |  
| Copiar Twenty | revisão de licença |  
| Reuso cego de Deskcomm | revisão técnica e adaptação |  
| Fork SaaS/dedicada | mesmas imagens e código |  
| Admin complexo | arquitetura de informação e progressive disclosure |  
  
---  
  
# 27. Decisão atual  
  
A baseline recomendada é adequada para iniciar os spikes, não para iniciar o produto em produção.  
  
A decisão final será tomada somente após:  
  
- protótipo aprovado;  
- spikes;  
- ADRs;  
- orçamento operacional;  
- validação de instalação dedicada;  
- análise de licenças;  
- plano de desenvolvimento.  
  
---  
  
# 28. Referências investigadas  
  
Fontes oficiais e primárias devem ser usadas para confirmar:  
  
- Node.js release schedule;  
- React releases;  
- Vite releases;  
- TypeScript releases;  
- TanStack Router e Query;  
- NestJS;  
- Fastify;  
- Kysely;  
- PostgreSQL;  
- pgvector;  
- Temporal;  
- Keycloak;  
- Vercel AI SDK;  
- Model Context Protocol;  
- Google Gmail e Calendar APIs;  
- Microsoft Graph;  
- WhatsApp Cloud API;  
- OpenTelemetry;  
- Playwright;  
- AG Grid Community;  
- Valkey.  
  
As versões e políticas devem ser reconfirmadas antes de implementar.  
  
---  
  
# 29. Registro  
  
| Versão | Data | Alteração |  
|---|---|---|  
| 1.0 | 28/07/2026 | Investigação inicial e baseline candidata |  
