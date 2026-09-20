# 06 — Lições

Fonte: `docs/CMCRM_21_FEEDBACK_DONO.md` e `docs/engineering-control/00-matriz-de-achados.md`, ambos deste repositório. Datas conforme registradas nos documentos originais.

## Vulnerabilidades corrigidas (Fase 3 da auditoria de qualidade, ~11/08/2026)

Fonte: `docs/engineering-control/00-matriz-de-achados.md`.

### IDOR crítico em eventos de calendário — CMCRM-P3-001

- **O que quebrou**: qualquer usuário autenticado podia ler, editar ou apagar um evento de calendário de **outra** organização, informando o ID diretamente.
- **Sintoma visível**: nenhum, a não ser por auditoria deliberada — não há erro de aplicação, o endpoint respondia 200 normalmente para um recurso alheio.
- **Causa raiz**: a rota de `calendar-events` resolvia o registro por ID sem checar `organization_id` contra o tenant da requisição antes de operar.
- **Severidade**: Crítica. **Status**: corrigido, commit `64f2fb1`.
- **Teste que hoje pega**: `apps/api/test/integration/calendar-events-idor.spec.ts` (nome do arquivo confirmado no inventário de código, `01-ARQUITETURA.md` §8) — não lido linha a linha nesta varredura, mas presente e nomeado pelo próprio achado.

### Endpoint público de enriquecimento por CNPJ consumindo OpenAI sem limite — CMCRM-P3-002

- **O que quebrou**: `POST /cnpj-enrichment/extract` era acessível sem autenticação, consumindo a chave `OPENAI_API_KEY` sem limite de uso por chamador.
- **Sintoma visível**: custo de IA crescendo sem correlação com uso legítimo — não haveria erro funcional, só custo.
- **Causa raiz**: rota criada sem guard de autenticação.
- **Severidade**: Alta. **Status**: corrigido, mas com **duas regressões na mesma fase** — precisou de três commits (`c3f0969`, `5fdf553`, `339208a`) até fechar de fato. Isso por si é uma lição: a primeira correção não bastou.
- **Teste que hoje pega**: não identificado por nome nesta varredura — `[não verificado]`.

### Path traversal em upload de documento — CMCRM-P3-003

- **O que quebrou**: upload de documento permitia sobrescrever o arquivo de **outro** registro, manipulando o caminho do nome de arquivo.
- **Sintoma visível**: nenhum erro — o arquivo de outro registro simplesmente mudava de conteúdo.
- **Causa raiz**: caminho de destino do upload não sanitizado contra o ID esperado.
- **Severidade**: Alta. **Status**: corrigido, commit `5852d0c`.
- **Teste que hoje pega**: `apps/api/test/integration/documents-path-traversal.spec.ts` (nome confirmado no inventário de código).

## Gap estrutural: isolamento de tenant nunca testado — CMCRM-P2-002

- **O que quebrou (potencial, não um incidente já ocorrido)**: até a Fase 2 da auditoria de qualidade, o isolamento de tenant via RLS **nunca havia sido coberto por teste automatizado**, apesar de já existirem 23 specs e2e no repositório.
- **Como se detecta**: ausência confirmada por leitura da matriz de achados, não por reprodução.
- **Severidade**: Alta. **Status**: mitigado — novo spec de integração, `apps/api/test/integration/tenant-isolation.spec.ts` (nome confirmado no inventário de código), commit `b7a2cf5`.
- **O que nunca mais se faz**: escrever uma política de RLS sem um teste de integração real (não mock) que tente ler/escrever um registro de outra organização e espere falha.

## Feedback do dono (coleta 21/08/2026)

Fonte: `docs/CMCRM_21_FEEDBACK_DONO.md`. Estes quatro itens são de interface, não de segurança — nenhum tinha teste automatizado no momento do registro; **não verificado** se ganharam teste depois (não foi possível confirmar nesta varredura).

| item | sintoma | causa raiz apontada |
|---|---|---|
| F01 — gráfico de pipeline (Meu Dia) | corta informação, mostra só metade | `overflow-x-auto` cortando rótulo fora da caixa SVG |
| F02 — gráfico de previsão de fechamento | desproporcional em tela pequena | `aspect-[2/1]` sem teto de altura, piora com 1 barra só |
| F03 — botão "Enriquecer empresa" | invisível na lista, cinza na ficha | só habilita com CNPJ preenchido; tenants de teste do dono não tinham CNPJ |
| F04 — filtros do calendário | espaço vazio excessivo | layout original não compacta |

## O que ainda não tem teste, mesmo depois da auditoria

Fonte: `docs/engineering-control/00-matriz-de-achados.md`, achados classificados como **Aberto** (não corrigidos, não testados) na data da matriz:

- **CMCRM-P1-013** — 52 ternários aninhados em 24 arquivos (qualidade, não corrigido).
- **CMCRM-P1-014** — 23 funções com complexidade cognitiva acima de 15, pior caso 88 em `EmailQueueView.tsx` (qualidade, não corrigido).
- **CMCRM-P1-015** — 31 ocorrências de `react-hooks/set-state-in-effect` em 26 arquivos (qualidade, não corrigido).
- **CMCRM-P2-001** — `ApprovalsService.list()` com N+1 real, 150-400× mais lento sob carga (performance, não corrigido nesta matriz — `[não verificado]` se foi corrigido depois desta varredura).

Estes quatro são débito técnico conhecido e documentado — a ausência de correção **é** a informação, não uma omissão deste documento.
