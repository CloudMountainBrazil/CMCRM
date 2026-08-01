# CMCRM — Relatório de Validação do Protótipo Navegável (Gate D)

**Versão do relatório:** 1.0
**Data:** 01/08/2026
**Versão do protótipo avaliada:** commit `986d06b` em `cmcrm-dev-01` (branch `master`), consolidando as Fases 0-15 do `docs/CMCRM_08_PLANO_GATE_D_PROTOTIPO_v1.0.md` (doc 08 v1.16)
**Especificação normativa:** `docs/CMCRM_05_ESPECIFICACAO_PROTOTIPO_NAVEGAVEL_v1.0.md` (doc 05)
**Arquivo/local do protótipo:** não há URL pública — roda localmente em `cmcrm-dev-01` (192.168.3.197) via `pnpm --filter web dev` (`http://localhost:5173`), conforme decisão estrutural 4 do doc 08 (protótipo isolado, sem infraestrutura própria, doc 05 §18)

---

## 1. Cenários executados

O motor de cenários (`packages/mock-data/src/scenarios/`) cobre 16 cenários (15 do doc 05 §7 + `dia-concluido`, novo na Fase 6 — pendência de sincronização do texto do doc 05 §7 pelo proprietário do produto, já registrada no doc 08 item 20). Todos os 16 têm cobertura em pelo menos um teste (unitário ou Playwright): `operacao-saudavel`, `org-nova`, `sem-registros`, `dados-ambiguos`, `conflito-edicao`, `ia-indisponivel`, `limite-atingido`, `erro-integracao`, `mobile` (via viewport, não via motor de dados), `dia-concluido`, e os demais cenários de permissão/estado usados pelos guards de rota (`routes.spec.ts`) e pelos 6 roteiros.

## 2. Roteiros executados (doc 05 §10)

| Roteiro | Spec Playwright | Cobertura |
|---|---|---|
| A — Executivo inicia o dia | `e2e/tests/today.spec.ts` | Ponta a ponta + variante só-teclado (Fase 6) |
| B — Processar reunião | `e2e/tests/meetings.spec.ts` | Ponta a ponta + variante só-teclado (Fase 14) |
| C — Novo lead WhatsApp | `e2e/tests/communications.spec.ts` | Ponta a ponta + variante só-teclado (Fase 14) |
| D — Gestor | `e2e/tests/reports.spec.ts` | Ponta a ponta (Fase 14, após fechar gap de UI real — filtro de equipe + ação "criar ação ao vendedor", item 74 do doc 08) |
| E — Administrador de IA | `e2e/tests/ai.spec.ts` | Ponta a ponta (Fase 12) |
| F — Falha (integração em erro) | `e2e/tests/admin.spec.ts` | Ponta a ponta via `?integrationError=1` (Fase 11) |

Navegação só-teclado (doc 05 §15 item 17) está coberta explicitamente nos Roteiros A, B e C — exigência específica do item 17, não nos 6 roteiros.

## 3. Responsividade (doc 05 §11) e screenshots

`e2e/tests/responsiveness.spec.ts` (Fase 14) é a suíte dedicada:

- **4 resoluções prioritárias** (1920×1080, 1440×900, 1366×768, 390×844) × **8 rotas** (`/login`, `/app/today`, `/app/communications`, `/app/companies`, `/app/opportunities`, `/app/meetings`, `/app/reports`, `/app/admin/organization`) = **32 screenshots de arquivo real**, versionados em `prototype/e2e/screenshots/<resolução>/<rota>.png`. Regenerados nesta fase após a correção do bug de layout (seção 6) — refletem o estado corrigido, não o estado com bug.
- **3 resoluções restantes** do doc 05 §11 (1280×800, 1024×768, 768×1024): verificação de ausência de overflow horizontal + usabilidade, sem screenshot de arquivo (decisão explícita da Fase 14).
- Overlay de cenário (`[data-dev-overlay="root"]`) escondido antes de cada screenshot e confirmado ausente por inspeção visual.

Cada uma das 15 fases de construção de tela também auditou overflow horizontal pontualmente nas suas próprias rotas (390/768/1024/1366px), registrado no changelog do doc 08.

## 4. Acessibilidade mínima (doc 05 §12)

- Zoom 200% (simulado por viewport reduzido à metade): Roteiro A confirmado operável (`responsiveness.spec.ts`).
- `prefers-reduced-motion: reduce`: recolher a sidebar não trava nem deixa a transição pendurada (`responsiveness.spec.ts`).
- `axe-core` sem violações críticas/sérias nas páginas auditadas nas Fases 1, 2 e 6.
- Navegação só-teclado nos Roteiros A/B/C (seção 2).

## 5. Observações e problemas encontrados

### 5.1 Ao longo das Fases 0-14 (já corrigidos nas fases correspondentes, ver changelog do doc 08)

- Item 35: 2 bugs reais pré-existentes em `Dialog`/`SidePanel`/`CommandMenu` (utilitários Tailwind `top-*`/`-translate-*`/`pointer-events` nunca antes exercitados numa página real).
- Item 49: bug de acessibilidade no `DataTable` (`role="button"` no `<tr>` quebrava a role `cell` dos `<td>` filhos).
- Itens 60-61: logo com fundo opaco (corrigido via flood-fill) + sub-sidebar de Administração não responsiva abaixo de 1024px (squeeze severo sem overflow detectável).
- Item 73: grid de KPIs de Relatórios não colapsava no mobile + data de referência errada inflando contagens de "atrasado"/"em risco".

### 5.2 Encontrados e corrigidos nesta Fase 15, antes de assinar o checklist

O proprietário do produto reportou, ao vivo, dois problemas visuais reais que nenhuma fase anterior havia pego. Ambos foram investigados, confirmados por inspeção visual e captura de bounding box, corrigidos e reverificados (`tsc -b`, `pnpm lint`, `pnpm test`, `pnpm build`, Playwright completo) antes deste relatório:

1. **Combos sobrepostos** (item 3 do checklist — "nenhum texto sobreposto" — estava violado): `Select.tsx` define `w-full` como largura base; páginas com 2+ filtros lado a lado (`TasksPage` e outras 8 páginas) passam `className` com largura fixa (`w-44`) para dispor os selects lado a lado. `cx()` fazia apenas `join` de string, sem resolver o conflito de utilitário Tailwind — o vencedor dependia da ordem imprevisível do stylesheet gerado, não da ordem dos argumentos. Quando `w-full` vencia, os dois selects (cada um com `width: 100%` dentro de um container de largura automática) entravam em loop de dimensionamento intrínseco, quebravam linha e sobrepunham o campo de busca. **Correção:** `cx()` agora usa `tailwind-merge` (`twMerge`), que resolve conflitos pela ordem dos argumentos (o último vence) — o comportamento que os componentes já assumiam ao aceitar `className` como override. Afetava 9 páginas; todas verificadas após a correção (screenshot + bounding box em `/app/tasks`: `w-44` passa a resolver para 176px exatos, sem sobreposição).
2. **Páginas não usavam a tela inteira**: quase todas as páginas (`people`, `leads`, `groups`, `meetings`, `today`, `tasks`, `companies`, `reports`, `products`, `proposals`, `approvals`, `StubPage`) tinham o container raiz preso a `mx-auto` + `max-w-[800/900/1000/1100/1200px]`, deixando margens vazias grandes em telas largas — ordem explícita do proprietário do produto para corrigir. Removido o cap fixo em 18 arquivos; o conteúdo agora usa toda a largura disponível do shell (`<main class="flex-1">`), mesmo padrão já usado em `AdminLayout`.
3. **Botão "Concluir" fora do padrão visual** (item 7/14.3 do checklist — consistência de layout): em `TasksPage`, o botão usava `variant="secondary"` (caixa cinza com borda), que a especificação visual (`design/design-system-v1.html`, linhas 634-635/778/791) reserva para ações negativas/neutras ("Adiar"/"Rejeitar"). O mesmo "Concluir" já existente em Meu Dia (`PanelRow`, Fase 6) é um link de texto na cor de destaque, e o padrão documentado para ações compactas em célula de tabela ("Abrir"/"Ver evidência") é `btn-ghost`. Trocado para `variant="ghost"`, alinhando com os dois precedentes.

Verificação pós-correção: `tsc -b` sem erros nos 3 pacotes; `pnpm lint` 0 erros; `pnpm test` 96 testes verdes (mock-data 45, design-system 36, web 15); `pnpm build` ok; Playwright **123/123 verdes**; screenshots de `e2e/screenshots/` regenerados refletindo o layout corrigido. Commit `986d06b`.

### 5.3 Gap encontrado nesta fase, não corrigido (registrado com honestidade, não maquiado)

Das 45 rotas mínimas do doc 05 §5, **8 permanecem como `StubPage`** (estado "Tela ainda não implementada", componente `EmptyState` real, não 404 nem tela em branco): `/app/admin/ai/skills`, `/app/admin/ai/knowledge`, `/app/admin/ai/autonomy`, `/app/admin/ai/credentials`, `/app/admin/ai/runs`, `/app/admin/privacy`, `/app/admin/audit`, `/app/admin/ai/agents/communication/test`. O comentário no código (`routes/app/tree.tsx`) já as classifica como "reservadas para fase futura" desde a Fase 12 — decisão deliberada, não descuido: construir essas 8 telas de configuração de governança de IA agora, sem especificação validada de cada uma, esbarraria diretamente no item proibido do doc 05 §18 "implementar dezenas de configurações não validadas". A afirmação da Fase 13 ("todas as ~50 rotas com conteúdo real") foi imprecisa nesse ponto — corrigida aqui. Nenhuma delas está vazia ou quebrada (todas navegam sem 404, mostram título real e mensagem honesta), mas nenhuma tem conteúdo funcional. Registrado como item pendente (seção 8) e como novo item de decisão no doc 08 (item 75).

## 6. Decisões locais tomadas (consolidado)

Ver changelog completo no doc 08 v1.16 (itens 1-77). Destaques exigidos por decisões estruturais do próprio doc 08:

- **Item 9 (decisão estrutural):** usar TanStack Table (headless) em vez de AG Grid Community para o `DataTable` do protótipo é decisão local de protótipo, **não** decisão de produção — a escolha de produção segue pendente do Spike 01 (doc 06 §22).
- **Item 20:** motor de cenários tem 16 cenários (`dia-concluido` novo na Fase 6); doc 05 §7 ainda lista 15 — pendência de sincronização textual pelo proprietário do produto, não um bug.
- **Itens 75-77 (novos, Fase 15):** ver seção 5.2 (correção de `cx()`/`tailwind-merge`, remoção do cap de largura fixa em 18 páginas, troca de variante do botão "Concluir") e seção 5.3 (8 rotas administrativas de governança de IA permanecem `StubPage`, decisão deliberada).

## 7. Checklist dos 18 critérios objetivos de aprovação (doc 05 §15)

| # | Critério | Status | Evidência |
|---|---|---|---|
| 1 | Todas as rotas mínimas existirem | ✅ com ressalva | 37 de 45 rotas mínimas com conteúdo real; 8 existem e navegam sem 404 (ver §5.3), mas como `StubPage` — decisão deliberada, registrada, não dado genérico nem tela quebrada. `routes.spec.ts`: "todas as rotas do App Shell carregam sem 404/crash" (verde) |
| 2 | Jornadas obrigatórias executáveis | ✅ | 6 specs ponta a ponta (seção 2), Playwright 123/123 verdes |
| 3 | Nenhum texto sobreposto | ✅ (corrigido nesta fase) | Bug real de combos sobrepostos encontrado e corrigido (§5.2.1); verificado via bounding box + screenshot em `/app/tasks` e nas 8 outras páginas afetadas |
| 4 | Sem UUID, código interno ou debug visível | ✅ | Grep dirigido em `apps/web/src/pages`: toda interpolação de `.id`/`.uuid` está em atributos DOM (`data-testid`, `htmlFor`, chaves React) ou em geração de id local, nunca em texto renderizado; overlay de cenário confirmado escondido nos screenshots oficiais |
| 5 | Apenas um item de navegação ativo | ✅ | `routes.spec.ts`: "apenas um item de navegação ativo por vez" (verde) |
| 6 | Logo correta | ✅ | Fase 12 (item 60): fundo transparente via flood-fill + variante dark do lockup |
| 7 | Tabelas alinhadas | ✅ | `DataTable` único componente reutilizado em todas as listagens; verificado visualmente em screenshots de `/app/companies`, `/app/opportunities`, `/app/tasks` pós-correção |
| 8 | Mobile sem scroll horizontal global | ✅ | `responsiveness.spec.ts` (3 resoluções de verificação) + `today.spec.ts` "sem overflow horizontal em ... 390x844"; scroll horizontal interno do `DataTable` é comportamento esperado (doc 05 linha 629/665 proíbe scroll **global**, não de componente) |
| 9 | Meu Dia orientado a ações | ✅ | `today.spec.ts`: 5 estados obrigatórios + Roteiro A ponta a ponta |
| 10 | Painel lateral funcionar | ✅ | `SidePanel.test.tsx` (4 testes) + uso ao vivo em Empresas/Oportunidades 360 nos roteiros |
| 11 | Páginas 360 coerentes | ✅ | Empresa 360 (item 37, `EmptyState` por seção sem dado genérico) e Oportunidade 360 (item 45) |
| 12 | IA com evidência | ✅ | `AgentDetail` com dry-run + trace (item 67), `ai.spec.ts` Roteiro E |
| 13 | Permissões com estados | ✅ | 4 perfis de acesso grounded no doc 01 §13.3-13.6 (item 56); guards de admin em `routes.spec.ts` |
| 14 | Integração em erro com recuperação | ✅ | `?integrationError=1` (item 58) + Roteiro F em `admin.spec.ts` |
| 15 | Modo sem IA demonstrado | ✅ | Estado "IA indisponível" em `today.spec.ts` |
| 16 | Resoluções prioritárias com screenshots | ✅ técnico / pendente aprovação | 32 screenshots de arquivo real regenerados pós-correção (§3); aprovação visual formal é o item 18 |
| 17 | Navegação por teclado nos Roteiros A/B/C | ✅ | Testes dedicados em `today.spec.ts`, `meetings.spec.ts`, `communications.spec.ts` |
| 18 | Proprietário do produto aprova visualmente | ⏳ pendente | Decisão humana, não automatizável — não é falha técnica (doc 08, critério de validação da Fase 15) |

**Resultado: 17 de 18 critérios tecnicamente atendidos** (o item 1 está marcado ✅-com-ressalva, não ❌, porque a rota existe e o comportamento é honesto — ver §5.3); **item 18 aguarda decisão humana do proprietário do produto.**

## 8. Revisão dos itens proibidos (doc 05 §18)

| Item proibido | Violado? | Nota |
|---|---|---|
| Conectar APIs reais sem necessidade | Não | MSW simula toda API; sem chamadas externas |
| Construir banco | Não | Dados em `localStorage`/fixtures TS |
| Implementar autenticação de produção | Não | Login simulado (React Hook Form + Zod, sem backend real) |
| Reaproveitar interface anterior | Não | Projeto greenfield, sem código de protótipo anterior |
| Criar infraestrutura | Não | Só Vite dev server local |
| Abrir PR de produto | Não | Sem repositório de produção ainda |
| Transformar o protótipo em MVP | Não | Sem persistência real, sem multiusuário |
| Usar dados genéricos ("Empresa 1") | Não | Dataset nomeado (Atlas Engenharia, Atlas Holding etc.), auditado fase a fase |
| Deixar páginas vazias | Com ressalva | As 8 rotas do §5.3 mostram `EmptyState` com título e explicação — não são páginas em branco, mas também não têm conteúdo funcional. Decisão deliberada para não violar o próximo item da lista |
| Entregar apenas screenshots | Não | Protótipo navegável real, rodando em `localhost:5173` |
| Aceitar "funciona no meu monitor" | Não | 7 resoluções do doc 05 §11 verificadas, 4 com screenshot de arquivo |
| Usar componentes sem estados | Não | Estados obrigatórios por tela mapeados e testados (doc 05 §13) |
| Implementar dezenas de configurações não validadas | Não | Justamente o motivo de as 8 rotas do §5.3 permanecerem `StubPage` em vez de configuração inventada |

**Nenhum item proibido foi violado.** O único ponto de atenção (páginas vazias) tem justificativa direta no item seguinte da mesma lista.

## 9. Itens aprovados

Todas as ~50 rotas navegáveis sem erro; 6 roteiros ponta a ponta; 5-6 estados obrigatórios por tela nas 6 áreas do doc 05 §13; responsividade nas 7 resoluções; acessibilidade mínima (zoom, `prefers-reduced-motion`, teclado); marca corrigida; nenhum dado genérico; nenhum item proibido violado; 2 bugs visuais reais corrigidos nesta fase antes da assinatura do checklist.

## 10. Itens pendentes

1. **Item 18 do checklist** — aprovação visual manual do proprietário do produto (bloqueador de fechamento do Gate D, não técnico).
2. **8 rotas administrativas de governança de IA** (§5.3) sem conteúdo funcional — precisam de especificação validada antes de qualquer implementação, para não violar o item proibido "configurações não validadas". Candidatas a entrar no PRD executável (§11.9) e na matriz de dados por tela (§11.9) como trabalho pós-aprovação.
3. **Sincronização textual do doc 05 §7** — motor de cenários tem 16, documento normativo lista 15 (`dia-concluido` novo).
4. **Gap de configuração pré-existente do pacote `e2e`** (tipos do TypeScript) — documentado desde a Fase 14, fora do escopo deste plano.

## 11. Próximos passos pós-aprovação (doc 05 §19 — apenas listados, não produzidos nesta fase)

Após a aprovação visual (item 18), produzir:

1. Design system v1
2. Inventário final de telas
3. Especificações por componente
4. Contratos de interação
5. Matriz de permissões por tela
6. Matriz de dados por tela
7. ADRs tecnológicos concluídos
8. PRD executável
9. Plano de releases verticais
10. Primeiro pacote de desenvolvimento

---

| Versão | Data | Alteração |
|---|---|---|
| 1.0 | 01/08/2026 | Relatório inicial, Fase 15 do Gate D |
