# ADR 0015 — Enriquecimento da Oportunidade a partir da análise do edital

**Status:** implementado por completo, incluindo a revisão humana (ver §9, Fase 2 tarefa C2,
29/10/2026) — migration aplicada no dev, tela de revisão construída e provada com dado real.
Histórico de implementação parcial em §7/§8 mantido como registro, não como estado atual.
**Data:** 23 de setembro de 2026.
**Origem:** ordem do dono, 23/09/2026, textual: *"com a analise do edital ele deve enriquecer a
oportunidade com as informacoes, incluindo as que vao ser enviadas ao pre-sales!"*.
**Medido em:** `production/`, host `cmcrm-dev-01`, branch `master`, commit `63a317f`.

---

## 1. O que existia, medido — e o que o dono pediu

`documentProcessingWorkflow` (`infra/temporal/src/workflows.ts:279-325`) termina em
`persistDocumentResultActivity`, que escreve só em `documents`/`document_chunks`. Nenhuma
activity devolvia nada para `opportunities`.

Isso não significa que o CMCRM nunca lê edital por IA. **Já existe** um recorte real:
`PresalesService.rascunharFicha` (`apps/api/src/modules/presales/presales.service.ts:150-215`,
D09/D36) lê o texto já extraído em `document_chunks`, chama `gpt-4o-mini` hardcoded via
`gerarTextoViaGateway`, e devolve um `ProjectSheet` parcial
(`apps/api/src/modules/presales/presales-sheet.ts:23-34`). O gap não é "a IA nunca lê o edital" —
é que essa leitura:

1. só roda **sob demanda**, quando o vendedor abre a tela de enviar ao PreSales;
2. nunca é **persistida** fora daquela tela — se o vendedor fecha sem enviar, o resultado se
   perde e a próxima abertura paga a chamada de novo;
3. nunca alimenta a **Oportunidade em si** — só a ficha efêmera de uma demanda específica; e
4. usa `gpt-4o-mini` fixo, fora do catálogo `provider→tarefa→modelo` de
   `ai/model-catalog.ts` que already rege as demais tarefas do CRM.

## 2. O recorte de campos — comparado ao CMPCP

O CMPCP resolve o mesmo problema do outro lado: `server/routes/projectIntake.ts` extrai do edital
**título, cliente, código da oportunidade, vertical, descrição do escopo, prazo, modalidade e
subtipo de contratação**, em JSON estrito.

O CMCRM **já tinha** metade desse recorte pronto e testado em produção, com nome de campo
diferente: `ProjectSheet.vertical/description/deadline/procurement_modality/
procurement_subtype` são exatamente vertical/escopo/prazo/modalidade/subtipo do CMPCP.
`título`/`cliente`/`código` do CMPCP **não** precisam ser extraídos aqui: já existem como
`opportunities.name` e `opportunities.company_id` — a oportunidade, por definição, já sabe quem é
o cliente antes de qualquer edital chegar.

**Proposta:** o enriquecimento da Oportunidade usa o subconjunto de `ProjectSheet` que descreve a
oportunidade — `vertical`, `description`, `deadline`, `procurement_modality`,
`procurement_subtype` — e **não** os outros quatro campos de `ProjectSheet`
(`proposal_validity_date`, `output_language`, `proposal_language`, `ai_orientation_mode`,
`ai_orientation_text`), que são preferência do vendedor sobre a *proposta a escrever*, não fato
que o edital declara. Nomes de campo idênticos aos de `ProjectSheet`, de propósito (§4).

Grau de confiança: a extração devolve `null`/campo ausente em vez de palpite quando o texto não
sustenta um valor (mesma disciplina de `normalizarFichaDaIa`) — não há hoje um score de confiança
numérico por campo; a coluna `confidence` já existe na tabela nova (§5) para quando houver.

## 3. Onde entra no fluxo, e por quê

**Decisão: activity nova ao fim de `documentProcessingWorkflow`, melhor esforço, não parte do
envio ao PreSales.**

Alternativas descartadas:
- **Botão "analisar este edital" na tela.** Replicaria a limitação que já existe em
  `rascunharFicha` — só roda quando alguém lembra de clicar, e o texto já foi extraído e pago no
  processamento do documento; rodar de novo sob demanda é gastar a mesma leitura duas vezes.
- **Parte do envio ao PreSales.** É tarde demais: o dono quer a Oportunidade enriquecida, não só
  a ficha que viaja num envio específico. E o vendedor ficaria esperando uma chamada de IA na
  hora de enviar, o que `rascunharFicha` já faz e o dono não pediu para piorar.

A activity (`proposeOpportunityEnrichmentActivity`,
`infra/temporal/src/activities.ts:1131-1226`) roda **depois** de `persistDocumentResultActivity`
marcar o documento `processado`, dentro de um `try/catch` que nunca falha o documento — IA
desligada, orçamento excedido, ou o texto não tocar edital nenhum (upload sem `opportunity_id`)
resulta em silêncio, não em erro (`infra/temporal/src/workflows.ts:314-330`).

**Reaproveitamento de `rascunharFicha`:** os nomes de campo são os mesmos por desenho — o passo
que falta, e fica registrado como pendência (§7), é `rascunharFicha` **ler**
`opportunity_enrichment_suggestions` antes de chamar a IA de novo, transformando a segunda chamada
(hoje sempre paga) num cache já resolvido pelo enriquecimento automático. Isso também resolveria,
de graça, o desvio do item 4 do §1: quando `rascunharFicha` parar de chamar `gpt-4o-mini` direto e
passar a consumir a sugestão já roteada pelo catálogo, o desvio de modelo desaparece sem precisar
tocar o código dela para trocar de modelo.

## 4. Proveniência: IA nunca escreve direto em `opportunities`

`opportunity_value_trail.source in ('vendedor','ia','pricing','proposal')` (migration 0076) já
resolveu esse problema para valor — uma trilha de eventos, nunca um `UPDATE` que apaga quem
escreveu o quê. `opportunity_enrichment_suggestions` (migration 0086,
`packages/db/migrations/0086_opportunity_enrichment_suggestions.ts`) segue a mesma forma: uma
linha por **campo** sugerido, `source: 'ia'`, `status: 'sugerido'|'aceito'|'rejeitado'`,
`document_id` (rastro até o edital de origem), `reviewed_by_user_id`/`reviewed_at` para quando
alguém decidir. Nenhuma coluna nova em `opportunities` nesta fase — visto e decidido: sugestão sem
revisão que vira campo real sozinha é exatamente o "dado que ninguém sabe de onde veio" que o
dono pediu para evitar.

## 5. Custo e roteamento de IA

`resolveModelSpec("anthropic", "raciocinio")` (`infra/temporal/src/documents/
opportunity-enrichment.ts:18-19`) — hoje `claude-opus-5`. Classificado como **raciocínio**, não
extração: cruza texto livre de um edital real com o contexto da oportunidade para decidir
vertical/modalidade/prazo, o mesmo eixo que já classifica `inteligencia-oportunidade` e
`analise-ia` como raciocínio em `AGENT_TASK_TYPE`. Decisão do dono, mesmo dia: qualidade da
resposta, não custo, para tarefa de inteligência.

`task_type: "sistema:enriquecimento-edital"`, declarado em
`infra/temporal/src/platform/catalogo-de-tarefas.ts` — sem essa linha, o CMSaaS substitui o
catálogo dele por esta lista e a chamada vira consumo sem nome no painel de quem paga (comentário
já existente no próprio arquivo, aplicado aqui, não inventado por este ADR).

## 6. O que fica de fora desta fase, deliberadamente

- **Tela de revisão** das sugestões (aceitar/rejeitar campo por campo, e só aí escrever em
  `opportunities` ou no rascunho da ficha). Sem ela, a tabela nova acumula sugestões que ninguém
  vê — aceitável para esta fase (o pipeline de documento nunca tinha rodado ponta a ponta com
  documento real até hoje, 23/09; enriquecer antes de reprovar a leitura em si seria construir
  sobre areia), mas é o próximo passo real, não um adorno.
- **`rascunharFicha` consumindo a sugestão persistida** em vez de chamar a IA de novo (§3).
- Campo de confiança numérico por sugestão (coluna existe, ninguém a popula ainda).

## 7. O que foi implementado nesta fase, e o que não foi

**Implementado e com `tsc --noEmit` limpo** (`pnpm --filter db typecheck`,
`pnpm --filter infra-temporal typecheck`, ambos em `cmcrm-dev-01`):
- Migration `0086_opportunity_enrichment_suggestions.ts` (arquivo escrito, **não aplicada**).
- `OpportunityEnrichmentSuggestionsTable` em `packages/db/src/types.ts`.
- `infra/temporal/src/documents/opportunity-enrichment.ts` (extração via proxy do CMSaaS).
- `proposeOpportunityEnrichmentActivity` em `activities.ts`, incluindo `enriquecimento-edital`
  em `SystemAiTask` (governança de orçamento/`ai_runs` idêntica às demais tarefas de sistema).
- Wiring em `documentProcessingWorkflow` (`workflows.ts`).
- `sistema:enriquecimento-edital` em `catalogo-de-tarefas.ts`.

**Não implementado**, por estar fora do escopo de escrita deste agente ou fora do pedido desta
fase: aplicar a migration no banco de `cmcrm-dev-01` ("não pode migrar banco" — regra da casa
para este agente); reiniciar o worker para validar em execução real; tela de revisão (§6);
`rascunharFicha` consumindo a sugestão persistida (§3/§6). A validação disponível sem os dois
primeiros é estática: typecheck limpo nos dois pacotes tocados.

## 8. Validação real tentada — 28/10/2026 (obra-f1/c1), bloqueada por infraestrutura, não pela activity

A migration 0086/0087 foi aplicada em 10/10/2026 (`kysely_migration`, confirmado) — a frase do
§7 ("não aplicada") está desatualizada, mantida ali como registro histórico do estado em
23/09/2026, não como estado atual.

Tentativa de ponta a ponta com documento real (upload autenticado pela API, oportunidade real
`9da44d17-6722-488e-8ecd-71c32214ac2e`) encontrou DOIS bloqueios de infraestrutura no
`cmcrm-dev-01`, nenhum deles na lógica desta ADR — detalhados em `docs/08-PENDENCIAS.md`
("`TEMPORAL_ADDRESS` ausente em `api.env`" e "`saasmanager-01` não resolve por DNS dentro dos
containers"). O segundo explica, sozinho, por que `opportunity_enrichment_suggestions`/`ai_runs`
continuam vazias: nenhum documento real com `opportunity_id` jamais completou os passos
anteriores (embeddings) nos containers dedicados deste host, então `proposeOpportunityEnrichmentActivity`
nunca chegou a ser chamada por um upload real. A lógica da própria activity (campos, filtro de
`null`, inserção linha-a-linha, `recordSystemAiRun`) não pôde ser exercitada com dado real por
este motivo — fica sem validação de execução até os dois bloqueios de infraestrutura serem
corrigidos (exigem recriar `api`/`worker`, fora do mandato deste agente).

**Correção de 29/10/2026 (tarefa C2)**: esta frase ficou desatualizada no mesmo dia em que foi
escrita — outra tentativa, mais tarde em 28/10, conseguiu contornar os dois bloqueios (chamando
a activity direto, sem workflow) e gerou 5 sugestões reais (`opportunity_id
9ad0c41b-08b9-4135-909c-2d405f13200f`, `model: claude-opus-5`), confirmadas por `SELECT` direto
no Postgres em 29/10. A tabela NÃO está mais vazia desde então. Ver §9 para a prova completa e
um achado novo (o mesmo bloqueio de DNS também existe um nível abaixo, no HOST, não só nos
containers).

## 9. Fase 2, tarefa C2 — tela de revisão construída e provada com dado real (29/10/2026)

**O que esta fase implementou** (fecha o §6 desta ADR): migration `0092` (5 colunas de
`opportunities` — decisão do dono C2-1; `ai_run_id`/`previous_value`/status `'superada'` em
`opportunity_enrichment_suggestions` — decisões C2-3/C2-4/C2-5); supersede nos DOIS caminhos de
inserção (`proposeOpportunityEnrichmentActivity` e `EnrichmentService.
proposeIrregularRegistrationRisk`); `OpportunityEnrichmentSuggestionsService`/`.controller`
(decidir/desfazer, uma transação só, nunca via `OpportunitiesService.update()` — esse método
dispara `avisarMudancaDaOportunidade` ao PreSales, que o mapa funcional da Fase 1 já tinha
medido como gap fora de escopo nesta fase); aba "Enriquecimento" em `OpportunityDetailPage.tsx`.
Detalhe completo da regra de negócio em `/tmp/obra-f2/C2-analise.md` (fora do repositório) e
prova ponta a ponta em `docs/07-PROVA.md` ("C2 — tela de revisão...").

**`rascunharFicha` consumindo a sugestão aprovada (pendência do §6/§3)**: continua FORA desta
fase — não pedido pelas decisões do dono de 29/10, e tocar `presales.service.ts`/
`PresalesPanel.tsx` está fora da fronteira desta tarefa (dono: tarefa C10 da mesma obra).

## 10. `rascunharFicha` passa a consumir a sugestão persistida — 29/10/2026 (obra-f2/c10)

A pendência do §3/§6 ("`rascunharFicha` consumindo a sugestão persistida") e o item 4 do §1
("`gpt-4o-mini` fixo, fora do catálogo") foram medidos de novo nesta tarefa, em `512d6a7`
(branch `master`, depois de `63a317f`): o item 4 **já estava resolvido** por outra tarefa (a
migração do ai-proxy) — `rascunharFicha` já chamava `gerarTextoViaGateway` (`taskType:
"sistema:ficha-presales"`), sem nenhum nome de modelo literal; `grep` por `gpt-4o-mini`/`gpt-4o`
em `apps/api/src/modules/presales/` já devolvia vazio antes desta tarefa.

O que esta tarefa implementou: `rascunharFicha` (`presales.service.ts`) agora lê
`opportunity_enrichment_suggestions` (via `valoresSugeridosDaOportunidade`, isolada para a
integração acrescentar depois "valor aprovado na oportunidade > sugestão") ANTES de decidir se
chama a IA. Existindo ao menos uma sugestão nos 5 campos do edital para a oportunidade
(`vertical`, `description`, `deadline`, `procurement_modality`, `procurement_subtype` — qualquer
status, mesmo `rejeitado`, conta como "edital já processado"; uma sugestão de `risks`/`source:
'cnpj'` NÃO conta, porque não vem de edital), a ficha herda os valores já extraídos
(precedência: `aceito` mais recente > `sugerido` mais recente > vazio, em
`resolverValoresPorPrecedencia`, `presales-sheet.ts`, função pura) e **não paga IA de novo**.
Sem nenhuma sugestão, o comportamento de hoje continua (chama a IA sob demanda), e passa a gravar
um `ai_run` (`agent_key: "sistema:ficha-presales"`, `target_type: "opportunity"`) — mesmo padrão
de `LeadsService.getScoreExplanation` (Fase 4, K-E2) — para o ledger de custo não ficar cego a
esta chamada, como estava até aqui.

**Campos de `ProjectSheet` fora do recorte do edital** (`proposal_validity_date`,
`output_language`, `proposal_language`, `ai_orientation_mode`, `ai_orientation_text`): o §2 já
havia decidido que são preferência do vendedor sobre a proposta a escrever, não fato do edital —
não há lacuna aqui. Quando existe sugestão, estes campos ficam vazios na ficha (vendedor preenche
à mão), porque chamar a IA de novo só para eles ainda pagaria a cada abertura, o que é exatamente
o problema que esta tarefa resolve.

**Prova real, `cmcrm-dev-01`, organização `30c1dade-538f-4626-91b1-9abe9b51f5c9`:**
oportunidade `9ad0c41b-08b9-4135-909c-2d405f13200f` (5 sugestões `sugerido` já gravadas pelo
pipeline automático) — `POST /presales/opportunities/:id/sheet-draft` devolveu os 5 campos sem
nenhuma linha nova em `ai_runs` (contagem antes/depois: 0/0). Oportunidade
`e555453a-9795-4b27-a746-a6d5b98582f2` (documento real processado, sem nenhuma sugestão porque o
conteúdo não é edital) — a mesma rota chamou a IA de verdade pelo catálogo e gravou 1 `ai_run`
novo (contagem antes/depois: 0/1), com `provider`/`model`/`cost_usd` vazios na linha local (o
CMSaaS é quem resolve e fatura, mesma disciplina de `LeadsService`).

Teste de unidade da precedência: `apps/api/test/unit/presales-enrichment-precedence.spec.ts`.

## 11. Ligação C2 → C10 — coluna aprovada de `opportunities` entra na precedência (29/10/2026, integração CMI1)

Lacuna registrada pelas duas frentes (§9 fecha dizendo que `rascunharFicha` fica fora do
escopo da C2; §10 isola `valoresSugeridosDaOportunidade` "para a integração acrescentar depois"
a precedência com a coluna aprovada): a migration `0092` (C2) deu às 5 colunas de `opportunities`
um "para onde ir" quando um humano aprova uma sugestão, mas a coluna podia divergir da sugestão
`aceito` que a originou — `OpportunityEnrichmentSuggestionsService.desfazer()` já tratava a
coluna como o estado VIVO do campo (só desfaz se ela ainda estiver EXATAMENTE como a aprovação
deixou), mas `resolverValoresPorPrecedencia` (C10) nunca a lia, só as linhas de sugestão.

**Precedência corrigida**: valor da coluna de `opportunities` (quando não-nulo) > `aceito` mais
recente > `sugerido` mais recente (`superada`/`rejeitado`/status desconhecido não contam) >
vazio. `resolverValoresPorPrecedencia` (`presales-sheet.ts`) ganhou um segundo parâmetro
opcional (`valoresAprovados`, um valor por campo do edital) — função pura, retrocompatível
(chamada sem o segundo argumento continua funcionando, mesmo teste de antes). Quem lê o banco
(`valoresSugeridosDaOportunidade`, `presales.service.ts`) agora busca as 5 colunas de
`opportunities` na MESMA transação em que já buscava as sugestões (`deadline` volta como
`Date`, convertido para "AAAA-MM-DD" com a mesma função de
`opportunity-enrichment-suggestions.service.ts::dataParaTexto`).

**Segurança — os 5 campos são texto não confiável vindo de edital, lido por IA**: confirmado por
leitura dos dois consumidores web — `EnrichmentSuggestionsPanel.tsx` renderiza
`{suggestion.value}` em JSX puro (React escapa por padrão); `PresalesPanel.tsx` só usa esses
valores como `value=` de `<input>` controlado (atributo, nunca HTML). Nenhum dos dois usos de
`dangerouslySetInnerHTML` do repositório (`AdminOrganizationPage.tsx`,
`communications-shared.tsx`) toca os campos do edital. Nenhum consumidor interpola em HTML.

Teste de unidade: mesmo arquivo do §10, suite nova
"resolverValoresPorPrecedencia — ligação C2 → C10 (integração CMI1)".
