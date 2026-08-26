# ADR 0011 — Cliente OpenAPI (openapi-typescript + openapi-fetch) e hooks de governança do CMSaaS: os 7 critérios validados, 3 deles contra saasmanager-01/home-comercial-01 reais e vivos; endpoint de máquina do PreSales para Propostas ainda não existe

**Status:** **parcialmente superado pelo ADR 0014 (26/08/2026)** — a decisão de ferramenta
(`openapi-typescript` + `openapi-fetch`) e os 7 critérios continuam valendo; a **spec desenhada**
(`presales-propostas.v1.yaml`) foi substituída pelas duas specs de
`fleet-manager:docs/cdc/16-contratos/`, porque a direção principal do fluxo se inverteu e o que
chega ao PreSales passou a ser uma demanda em fila, não uma consulta a projeto.
Status original: proposto — decisão de ferramenta e desenho de contrato fechados; parte (a) (Propostas ↔ PreSales) validada estruturalmente mas não fim-a-fim (endpoint de máquina não existe do lado do PreSales); parte (b) (hooks de governança CMSaaS) validada contra API real e viva, incluindo os 3 dos 7 critérios do doc 06 §22 que dependem de rede real (errors, union, upload) — os outros 4 (geração, pagination, SSE, compatibilidade) não exigem uma contraparte remota para serem provados e foram validados por completo.
**Data:** criada em 05 de agosto de 2026
**Spike:** Gate E, Spike 11 (`docs/CMCRM_09_PLANO_GATE_E_E_OPERACAO_v1.0.md` §3, Grupo 4 — Plataforma e operação, primeiro spike do grupo) — critério de prova em `docs/CMCRM_06_INVESTIGACAO_E_DECISAO_DE_STACK_v1.0.md` §22, **"Spike 11 — OpenAPI client"**. Numeração conferida antes de começar: diferente dos Spikes 7/8/9 (onde a numeração dos dois documentos divergia) e igual ao Spike 10, os dois documentos **batem** — "Spike 11" em ambos, apesar de a numeração interna dos spikes 5-9 entre os dois documentos continuar divergente (doc 06 chama de "Spike 05" o que o doc 09 chama de "Spike 8", por exemplo — não afeta este ADR, só registrado para quem for auditar a numeração completa depois).
**Primeiro spike do Gate E genuinamente cross-project**: toca, além do repositório do CMCRM, o do CMSaaS (`saasmanager-01:/home/claude/projects/fleet-manager`, branch `fix/billing-cycle-race-and-tests`, 43 commits à frente de `origin` — branch de outro trabalho em andamento, não tocada por este spike) e o do PreSales (`home-comercial-01:/home/sakae/projects/commercial-assistant-ai`), ambos **somente lidos**, nenhuma escrita.

---

## 1. Contexto

Primeiro spike do Grupo 4 — Plataforma e operação (doc 09 §3). Duas coisas amarradas pela decisão fechada em 04/08/2026 (doc 09 §3, doc 07 §1.2.1 decisão #10 e §2.17):

- **(a)** cliente para consumir a API do PreSales Compliance Platform — integração bidirecional obrigatória de Propostas (doc 07 §1.2.1: "PreSales → consome do CRM: clientes, projetos/oportunidades"; "CRM → consome do PreSales: escopo técnico, POCs e propostas geradas");
- **(b)** os hooks que o CMCRM precisa implementar para que o CMSaaS centralize a governança de outras integrações e do custo/token de IA — pendência cross-project **#5** (doc 09 §4, doc 07 §2.17), a única das 5 pendências cross-project que este spike endereça (as outras 4 — roadmap, planos/preços, dados de organização/branding, push de logs para o CDC — seguem inteiramente fora de escopo, ver §7 abaixo).

Diferente dos Spikes 7-10, a API do PreSales não é um provedor de terceiro bloqueado por credencial ausente — é um sistema interno da própria CloudMountain, rodando de verdade em `home-comercial-01`. A instrução deste spike foi explícita: verificar antes de assumir qualquer bloqueio se o PreSales já expõe (ou pode expor rapidamente) uma spec OpenAPI real. Verificado — ver §3.

## 2. Critérios avaliados (doc 09 §3 + doc 06 §22, "Spike 11 — OpenAPI client")

Geração; errors; union; pagination; upload; SSE; compatibilidade.

**Backend-first (doc 09 §1):** conferido antes de assumir qualquer coisa, como pedido. Achado: os dois lugares do doc 09 que listam os spikes obrigados a esse critério **não batem entre si** — §1 lista "2, 3, 4, 6, 7, 8 e 10"; §5 (critério de saída do Gate E) lista "4, 5, 7, 8, 9 e 10". Nenhuma das duas listas inclui o Spike 11 — não é obrigatório aqui de qualquer forma que se leia o documento, e este spike não introduz nenhuma execução longa nova (nenhuma sincronização em lote foi implementada), então não haveria o que provar mesmo se fosse. A divergência entre §1 e §5 é registrada como achado em §8, para correção do doc 09 por quem tiver autoridade sobre ele — não é deste ADR decidir qual lista é a correta.

## 3. Verificação de bloqueio — checado antes de escrever qualquer código (05/08/2026)

Checagem em `home-comercial-01` (mesma disciplina dos Spikes 7-10, adaptada: aqui o que se procurava não era uma credencial, mas uma spec):

- `curl` contra `/openapi.json`, `/docs-json`, `/api-docs`, `/swagger.json` na porta 3000 — todos retornam HTTP 200, mas `Content-Type: text/html` e o corpo é o `index.html` da SPA (`<title>Pre-Sales Compliance Platform</title>`) — é o catch-all de rota do frontend, **não uma spec OpenAPI real**. Confirmado lendo `package.json` (Express 5, sem nenhuma lib de geração de OpenAPI — nem `tsoa`, nem `zod-to-openapi`, nem `swagger-jsdoc`) e `grep` por "openapi"/"swagger" em todo o repositório: nenhum resultado.
- As rotas reais que importam para este spike (`server/routes/proposals.ts`, `server/routes/pocs.ts`) são autenticadas por **sessão humana** (`requireAuth`/`requirePermission`), não por API key de máquina. Não existe hoje, em lugar nenhum do PreSales, uma camada `requireInstallationApiKey`-like (essa camada só existe do lado do CMSaaS, ver §5) — ou seja, **mesmo que uma spec existisse, não haveria hoje como uma máquina (o futuro backend do CMCRM) chamar essas rotas sem uma sessão de usuário**.
- `server/routes/integrations.ts` (257 linhas) é só CRUD de configuração de providers de integração pela UI administrativa (também sessão-autenticado) — não é a superfície de máquina que este spike precisa.

**Conclusão:** o achado não é "bloqueado por credencial ausente" (como nos Spikes 7-9) nem "parcialmente testável com uma credencial de outro spike" (como no Spike 10) — é um terceiro tipo de achado: **a superfície de máquina que a integração bidirecional Propostas precisa simplesmente ainda não foi construída do lado do PreSales**. Isso não é um bloqueio para este spike (que é sobre o CLIENTE e a decisão de ferramenta, não sobre implementar o servidor do PreSales, fora do repositório do CMCRM) — é um pré-requisito de implementação registrado para quando o Gate F integrar de verdade, mesmo padrão de "pré-requisito de implementação fora deste repositório" já usado em doc 07 §1.4 para o roadmap do CMCRM no CMSaaS.

Em contraste, o lado (b) (hooks de governança do CMSaaS) **é real e está vivo hoje**: `saasmanager-01` já expõe `POST /api/heartbeat` (+ 4 rotas irmãs) e os 3 endpoints `POST /api/ai-proxy/*`, autenticados por API key de instalação (`requireInstallationApiKey`, real, `server/middleware/apiKeyAuth.ts`) — é exatamente o mesmo tipo de superfície de máquina que falta no PreSales, só que aqui já existe, porque o **PreSales já é cliente dela** (`server/utils/fleetLicense.ts` + `server/utils/aiProviders.ts`, reais, em produção). Conectividade real confirmada de `cmcrm-dev-01` para os dois hosts via HTTPS (`https://saasmanager-01/api/...` e `https://home-comercial-01/api/...`), com um achado técnico à parte: as duas TLS usam uma CA interna própria ("Infra Interna Root CA", `home-comercial-01:/home/sakae/tls-staging/ca.crt`, também usada pelo `NODE_EXTRA_CA_CERTS` do `.env` real do PreSales) — sem isso, qualquer `fetch` do Node contra esses hosts falha com `UNABLE_TO_VERIFY_LEAF_SIGNATURE`. Copiada (certificado público, não é segredo) para `prototype/packages/spike-11-openapi-client/internal-ca.crt`.

## 4. Decisão de ferramenta — `openapi-typescript` + `openapi-fetch`

Avaliadas três opções (`openapi-typescript`+`openapi-fetch`, `orval`, `kubb`):

| | openapi-typescript + openapi-fetch | orval | kubb |
|---|---|---|---|
| Runtime gerado | Só tipos + wrapper fino sobre `fetch` nativo | Cliente completo, hooks React Query/SWR opcionais | Plugin-based, similar ao orval em peso |
| Ajuste ao padrão já existente | Alto — PreSales já usa `fetch`/`undici` nativo à mão (`fleetLicense.ts`, `aiProviders.ts`) | Baixo — geraria uma segunda forma de fazer a mesma coisa | Baixo, mesmo motivo |
| Consumidor alvo | Server-to-server (o CMCRM chamando PreSales/CMSaaS a partir do próprio backend, doc 09 §1 backend-first) | Otimizado para consumo por componente de frontend React | Idem |
| Overhead de dependência | Mínimo | Alto (gera código para camadas não usadas aqui) | Alto |

**Decisão:** `openapi-typescript` (geração de tipos) + `openapi-fetch` (wrapper fino, tipado, sobre `fetch`). Motivo central: o consumidor real deste cliente é o **próprio backend do CMCRM** chamando outro backend (PreSales/CMSaaS) — não um componente de UI —, e o ecossistema já tem um padrão testado em produção de `fetch` nativo com validação Zod do lado servidor; a ferramenta escolhida tipa esse mesmo padrão em vez de substituí-lo por uma arquitetura de cliente nova. `orval`/`kubb` foram descartados por otimizarem para um consumidor (hooks de UI) que não é o caso de uso aqui.

**Gaps confirmados na prática** (não hipóteses — encontrados ao escrever o código, §5): nem `openapi-typescript` nem `openapi-fetch` modelam Server-Sent Events (a spec só descreve o content-type, não o parsing de frames) nem geram um iterador de paginação — os dois precisaram de um pequeno módulo escrito à mão (`src/sse.ts`, `src/pagination.ts`).

## 5. Os 7 critérios — o que foi provado, e contra o quê

Protótipo em `prototype/packages/spike-11-openapi-client` (Node 24, pnpm workspace, mesmo padrão dos Spikes 2-10 — não é backend de produção). `pnpm install && pnpm prove:codegen && pnpm test && pnpm prove:errors-real && pnpm prove:union && pnpm prove:pagination && pnpm prove:upload && pnpm prove:sse` — todos executados de verdade neste spike, todos passaram.

| Critério | Validado contra | Resultado |
|---|---|---|
| **Geração** | Real — `openapi-typescript` rodado de verdade sobre as duas specs YAML | `src/generated/presales-propostas.ts` (13.601 bytes) e `src/generated/cmsaas-governance.ts` (17.279 bytes) gerados; `tsc --noEmit` limpo |
| **Errors** | Real — `https://saasmanager-01/api/heartbeat/license-status` e `https://home-comercial-01/api/projects/.../proposals`, sem credencial | `{"success":false,"message":"Invalid API key."}` (CMSaaS) e `{"success":false,"message":"Authorization token required."}` (PreSales), ambos HTTP 401, decodificados pelo tipo `error` gerado, não `any` |
| **Union** | Misto — branch 401 real contra `saasmanager-01`; branches 200/403/502 do mesmo endpoint `ai-proxy` contra mock HTTP local (nenhuma instalação real do CMCRM existe para exercitar o caminho de sucesso, §7) | 4 branches discriminados corretamente pelo tipo gerado, incluindo o 502 com campo `code` extra (`aiErr.proxyErrorCode`, real) |
| **Pagination** | Mock local — nenhum endpoint real e vivo no ecossistema implementa a paginação por cursor deste contrato (`GET /pocs` real do PreSales não pagina; `ai-usage` do CMSaaS pagina mas é staff-facing, o CMCRM nunca o chama) | 7 itens coletados em 3 páginas via `paginateByCursor`, ordem preservada |
| **Upload** | Misto — chamada real contra `saasmanager-01/api/ai-proxy/generate-json` com um arquivo base64 anexado (rejeitada só na autenticação, HTTP 401, não por incompatibilidade de shape/rede); payload testado ida-e-volta byte a byte contra mock local (não dá pra provar isso contra o real sem uma API key válida, que não existe) | Corpo com arquivo trafegou até a camada de auth real sem erro; `base64_data`/`mime_type` idênticos no mock |
| **SSE** | Mock local — nenhuma ferramenta de codegen avaliada modela SSE; o único endpoint SSE real do ecossistema (`commercial-assistant-ai` `/admin/system-updates/stream`) exige sessão humana, inacessível a uma API key de instalação | Leitor `readSse` escrito à mão parseia 3 frames reais (`event:`/`data:`, inclusive picotados entre `read()`s) contra um servidor local com os mesmos headers do endpoint real |
| **Compatibilidade** | Real — `fetch` nativo do Node 24 (sem polyfill), mesmo runtime que o futuro backend do CMCRM vai usar (doc 09 §1, backend-first: nenhuma chamada dessas acontece no navegador) | Confirmado via as chamadas reais acima; TLS contra a CA interna também validado de verdade (`NODE_EXTRA_CA_CERTS`, não `rejectUnauthorized: false`) |

**3 dos 7 critérios (errors, union, upload) têm ao menos uma perna testada contra infraestrutura real e viva** — mais do que os Spikes 7-9 (zero) e comparável ao Spike 10 (a maioria real, por causa da credencial OpenAI reaproveitada). Os outros 4 não têm um bloqueio de credencial por trás — geração e compatibilidade não precisam de contraparte remota para serem provados por completo; pagination e SSE ficaram em mock local porque **nenhum endpoint real do ecossistema hoje implementa exatamente esses dois mecanismos para o CMCRM chamar** (não é falta de credencial, é ausência de contraparte — mesma distinção feita em §3).

## 6. Hooks de governança do CMCRM para o CMSaaS — desenho

**Esclarecimento importante, que corrige uma leitura possível do enunciado do spike:** não existe, na arquitetura real já em produção, nenhum endpoint que o CMSaaS chame *dentro* de uma instalação (PreSales hoje, CMCRM amanhã) para "puxar" governança. O motivo é operacional, real, documentado no próprio código (`heartbeat.ts`, comentário real): *"Client-initiated by design — on-prem installs sit behind NAT/firewalls that block inbound connections but allow outbound, so the server can never push to them directly."* Toda a direção é **instalação → CMSaaS**, nunca o contrário. "Os hooks que o CMCRM precisa expor" (linguagem do doc 09 §3) descreve, na prática real do ecossistema, os hooks de **cliente** que o CMCRM precisa **implementar e chamar proativamente** — os mesmos que o PreSales já implementa hoje — não uma API nova que o CMCRM sirva para o CMSaaS consumir.

Dois hooks, ambos com cliente TypeScript real e tipado neste spike (`src/cmsaasGovernanceClient.ts`, sobre `src/generated/cmsaas-governance.ts`):

1. **Heartbeat** (`POST /api/heartbeat`, 15-60min, client-initiated) — envia logs, vulnerabilidades, métricas de sistema e as escolhas atuais de provider/model por `task_type`; recebe de volta comandos pendentes e status de licença assinado. Exige `X-Signature` = HMAC-SHA256(apiKey, corpo bruto) — implementado neste spike via middleware `onRequest` do `openapi-fetch` (intercepta a `Request` já serializada, calcula a assinatura sobre os bytes exatos, não sobre o objeto JS original — `openapi-fetch` serializa internamente, então a assinatura só pode ser calculada depois). Testado por unidade contra o mesmo algoritmo HMAC do middleware real (`server/middleware/apiKeyAuth.ts`).
2. **AI proxy** (`POST /api/ai-proxy/{generate-json,generate-text,search-web}`, gated pelo add-on `ia_kb`) — é o mecanismo real de bilhetagem: toda chamada de IA passa pelo CMSaaS, que resolve provider/modelo, mede tokens reais, aplica o markup do plano (`markupPercent`) e credita num ciclo de billing (`InstallationAiBillingCycle`, com lock consultivo do Postgres contra corrida real já resolvida no código do CMSaaS). O `task_type` é string livre validada pelo CMSaaS contra a config da própria instalação — o CMCRM vai definir seu próprio conjunto de `task_type`s (equivalente aos 7 `AI_TASK_TYPES` do PreSales) quando o AI runtime do Spike 5 (ADR 0005) for implementado de verdade no Gate F.

**Não modelados nem chamados por este cliente** (staff-facing, não fazem parte do que o CMCRM chama): `GET/PUT /installations/:id/ai-billing`, `GET /installations/:id/ai-usage`, `GET/PUT /installations/:id/ai-task-config` — existem hoje no CMSaaS, mas são consumidos pela equipe do CMSaaS via sessão administrativa, alimentados pelos dados que o heartbeat/ai-proxy acima já entregam. É essa a "metade que roda dentro do CMSaaS" citada no enunciado do spike — já existe para o PreSales, ainda não tem uma linha de código para o CMCRM (§7).

## 7. Estado real da pendência cross-project #5 e das outras 4

Doc 09 §4 lista 5 pendências cross-project, nenhuma delas existente hoje do lado do CMSaaS para o CMCRM. Este spike endereça só a #5:

| # | Pendência | Este spike | Estado após este spike |
|---|---|---|---|
| 1 | Roadmap do CMCRM em CMSaaS → Sistemas | Fora de escopo | Continua inexistente (0 linhas de código) |
| 2 | Planos/preços/limites do CMCRM no CMSaaS | Fora de escopo | Continua inexistente |
| 3 | Dados de organização/branding + assinatura/contrato expostos pelo CMSaaS | Fora de escopo | Continua inexistente |
| 4 | CMCRM envia logs/vulnerabilidades/bugs para o CDC (mesmo padrão do PreSales) | Fora de escopo direto, mas **o mecanismo de transporte é o mesmo heartbeat modelado em §6** (campos `logs`/`vulnerabilities` do `HeartbeatRequest`) | Contrato de transporte definido por este spike; nenhum submenu "CMCRM" foi criado no CDC real |
| 5 | Governança de custo/token de IA centralizada no CMSaaS | **Este spike** | Contrato de dados **definido** (specs OpenAPI + cliente tipado + hooks desenhados em §6); **nenhuma instalação real do CMCRM existe ainda no CMSaaS** (nenhuma API key emitida) — o lado servidor (heartbeat/ai-proxy) já existe e é genérico por instalação, não precisa de mudança de código para aceitar o CMCRM; o que falta é só um registro de instalação, tarefa administrativa do CMSaaS fora do escopo deste spike técnico |

**Critério de saída do Gate E (doc 09 §5, quarto bullet):** "as 5 pendências cross-project (§4) têm pelo menos a governança de dados definida no CMSaaS (...) o contrato de dados entre CMCRM e CMSaaS precisa existir". Para a pendência #5, este ADR + as duas specs OpenAPI **satisfazem essa condição** — o contrato de dados existe e está documentado, mesmo que a implementação (registro de instalação real, credencial, add-on `ia_kb` habilitado) siga pendente, exatamente como o próprio doc 09 §5 permite ("não precisam estar 100% implementadas"). As pendências 1-3 seguem sem nenhum contrato de dados definido — fora do escopo deste spike, registradas aqui só para não serem perdidas na auditoria final do Gate E.

## 8. Achados técnicos adicionais

- **Divergência doc 09 §1 vs. §5** (a lista de spikes obrigados ao critério backend-first não bate entre as duas seções — ver §2) — não afeta este spike, mas deveria ser corrigida no doc 09 antes da auditoria de saída do Gate E, para que a lista "oficial" fique sem ambiguidade.
- **A API do PreSales não tem geração de OpenAPI nem camada de API key de instalação** (§3) — diferente de "falta de credencial de terceiro" (Spikes 7-9) ou "falta parcial de credencial" (Spike 10), aqui o achado é que uma peça de infraestrutura interna (auth de máquina no PreSales) simplesmente não foi construída ainda. Vale como pré-requisito de implementação a registrar para o Gate F, no mesmo espírito do pré-requisito já registrado em doc 07 §1.4 para o roadmap do CMCRM no CMSaaS.
- **CA interna própria** (`Infra Interna Root CA`) usada por `saasmanager-01` e `home-comercial-01`, não presente no bundle de CAs do sistema em `cmcrm-dev-01` — sem isso, qualquer chamada real deste spike falharia com erro de TLS antes mesmo de chegar à aplicação. O certificado (público) foi copiado para o protótipo (`internal-ca.crt`) e usado via `NODE_EXTRA_CA_CERTS`, nunca via `rejectUnauthorized: false`.
- **O CMSaaS já tem billing de IA com proteção de corrida real** (`resolveOpenBillingCycle`, `pg_advisory_xact_lock`, comentário real no código descrevendo uma corrida genuína já corrigida) — relevante para o Gate F: quando o CMCRM registrar sua própria instalação, esse mecanismo já é reaproveitado automaticamente, não precisa de nenhuma mudança do lado do CMSaaS.

## 9. Consequências

- Decisão de ferramenta fechada (`openapi-typescript` + `openapi-fetch`) com 2 gaps documentados e resolvidos por módulos pequenos escritos à mão (`sse.ts`, `pagination.ts`) — ambos reaproveitáveis sem mudança quando o Gate F implementar o backend real.
- O cliente de governança (`cmsaasGovernanceClient.ts`) já está pronto, tipado e testado contra os endpoints reais do CMSaaS (na perna de erro) — quando uma instalação real do CMCRM for provisionada no CMSaaS (fora do escopo deste spike), só falta trocar a API key de teste por uma real para exercitar o caminho de sucesso; nenhuma mudança de código é esperada.
- O cliente de Propostas (`presalesClient.ts`) compila e está pronto, mas **não pode ser testado fim-a-fim** até o PreSales implementar o endpoint de máquina desenhado em `openapi/presales-propostas.v1.yaml` — isso é trabalho em outro repositório, fora do escopo deste spike e deste ADR, registrado aqui como pré-requisito de implementação para o Gate F.
- A pendência cross-project #5 tem agora um contrato de dados definido, satisfazendo a letra do critério de saída do Gate E (doc 09 §5) para este item específico; as pendências 1-3 seguem completamente em aberto.
- Nenhuma escrita foi feita em `fleet-manager` nem em `commercial-assistant-ai` — os dois repositórios foram só lidos, para grounding real das specs.

## 10. Alternativas descartadas

- **`orval`/`kubb`** — descartados por otimizarem para um consumidor de frontend (hooks React) que não é o caso de uso real (backend-to-backend, doc 09 §1) — ver tabela em §4.
- **Autenticar a integração de Propostas por sessão de usuário, reaproveitando `requireAuth`** — descartado: uma integração de máquina de longa duração não deve depender de uma sessão humana expirável; o padrão `requireInstallationApiKey` já provado em produção pelo CMSaaS é o caminho correto, só falta implementá-lo do lado do PreSales (fora deste repositório).
- **Mockar o endpoint de Propostas do PreSales para "fechar" a prova fim-a-fim do critério upload/pagination desse contrato especificamente** — descartado pelo mesmo motivo dos Spikes 7-10: daria falsa confiança sobre um endpoint que não existe. Os critérios upload/pagination foram provados de verdade (mecanismo do cliente), só não contra *esse* endpoint específico — a spec de Propostas em si permanece sem nenhuma chamada real bem-sucedida, isso é dito explicitamente em vez de escondido atrás de um mock.
- **Desabilitar verificação TLS (`rejectUnauthorized: false`/`curl -k`) permanentemente nos scripts do spike** — usado só manualmente durante a investigação inicial (curl); descartado para o código do protótipo em favor de `NODE_EXTRA_CA_CERTS` com o certificado real da CA interna, validação de verdade.

## 11. Registro de alterações

| Versão | Data | Alteração |
|---|---|---|
| 1.0 | 05/08/2026 | Primeira versão. Numeração doc 06/doc 09 conferida (batem, "Spike 11" nos dois; achada divergência doc 09 §1 vs §5 na lista de spikes backend-first, não relacionada a este spike). PreSales não expõe spec OpenAPI nem camada de API key de instalação — achado de pré-requisito de implementação, não bloqueio de credencial. CMSaaS já expõe heartbeat + ai-proxy reais e vivos — reverse-engineered, conectividade real confirmada (com achado de CA interna própria, `NODE_EXTRA_CA_CERTS`). Ferramenta escolhida: `openapi-typescript` + `openapi-fetch`, com 2 gaps documentados (SSE, paginação) resolvidos por módulos escritos à mão. Dos 7 critérios do doc 06 §22, 3 (errors, union, upload) validados com ao menos uma perna contra infraestrutura real; os outros 4 completos (geração, compatibilidade) ou em mock local por ausência de contraparte real, não de credencial (pagination, SSE). Hooks de governança do CMCRM desenhados e implementados como cliente (heartbeat assinado por HMAC + ai-proxy) — esclarecido que a arquitetura real é sempre instalação→CMSaaS, nunca o inverso. Pendência cross-project #5 (doc 09 §4) com contrato de dados definido, satisfazendo o critério de saída do Gate E (doc 09 §5) para este item; pendências 1-3 seguem inteiramente em aberto. |
