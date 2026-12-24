# CMCRM.v2 — eventos de venda do CMCRM para o CMPEX

Contrato de saída do par CMCRM ↔ CMPEX. Arquivos: `CMCRM.v2.schema.json` (JSON Schema 2020-12) e `CMCRM.v2.exemplo.json`, ao lado deste texto.

O `CMCRM.schema.json` v1 (cópia congelada em `docs/contratos/integrado/` do CMPEX) **não foi tocado**. O v2 é um arquivo novo, escrito pela decisão L1 da LEAD_CMPEX (17/12/2026). O que o v2 acrescenta ao v1 está na seção "Diferenças".

> Estado: implementado na branch `cmpex-f7`, sem deploy. O par `cmpex` ainda não existe no CMSaaS; os testes usam um simulador local, que não é homologação.

## Envelope

| Campo | Tipo | Conteúdo |
|---|---|---|
| `evento` | texto | UUID do evento (`cmpex_outbox.event_id`). É também a `Idempotency-Key` da entrega. |
| `revisao` | texto, inteiro ≥ 1 | Revisão da oportunidade. Contígua: 1, 2, 3… sem buraco. Repetida em `dados.revisao`. |
| `correlacao` | UUID | Um por transação: os efeitos do mesmo clique compartilham o valor. |
| `ocorrido_em` | data-hora UTC | `now()` da transação do fato, o mesmo `changed_at` de `opportunity_stage_history` quando há troca de etapa. |
| `origem` | `"CMCRM"` | Constante. |
| `organizacao` | texto | `organizations.slug`. |
| `versao_esquema` | `"2.0"` | Constante (o v1 era `"1.0"`). |
| `tipo` | enum | Ver abaixo. |
| `dados` | objeto | Fechado (`additionalProperties: false`). |

## Tipos e o que cada um exige em `dados`

| `tipo` | `situacao` | Quando sai | Exige, além do mínimo |
|---|---|---|---|
| `opportunity.won` | `ganha` | A oportunidade passa a ganha (ou nasce ganha). | `etapa`, `etapa_nome`, `etapa_tipo` |
| `opportunity.lost` | `perdida` | Passa a perdida. | `etapa`, `etapa_nome`, `etapa_tipo` |
| `opportunity.reopened` | `reaberta` | Ganha ou perdida volta a aberta. | `etapa`, `etapa_nome`, `etapa_tipo` |
| `opportunity.archived` | `arquivada` | Exclusão lógica (`deleted_at`). | — |
| `opportunity.value_changed` | `alterada` | `value` ou `currency` mudou. | — |
| `opportunity.stage_changed` | `alterada` | A etapa mudou sem mudar o status. | `etapa`, `etapa_nome`, `etapa_tipo` |
| `opportunity.owner_changed` | `alterada` | `owner_user_id` mudou, por qualquer caminho (inclusive transferência em massa). | `dono` |
| `proposal.accepted` | `proposta_aceita` | Uma proposta do PreSales passa a `aceita`. | `proposta`, `revisao_proposta`, `demanda` |
| `opportunity.cancelled` | `cancelada` | **O CMCRM nunca emite** (decisão L2). Fica no schema porque o v1 o tem; vai ao SPEC_CONFLICT do CMPEX. | — |

Vários efeitos na mesma transação saem em revisões consecutivas, em ordem fixa: status/etapa, valor, dono. `won`, `lost` e `reopened` já levam a etapa, então não vem `stage_changed` junto, nem `value_changed` no mesmo ato. Oportunidade arquivada não emite mais nada.

## `dados`

Sempre presentes: `oportunidade` (UUID), `revisao`, `cliente`, `moeda`, `valor`, `situacao`.

- `cliente`: UUID **opaco** da empresa no CMCRM (`companies.id`). O CMCRM não conhece o código de cliente do CMPEX; o vínculo empresa ↔ cliente fica do lado do CMPEX (`vinculo_externo`, decisão L3).
- `documento` e `pais` (L3), quando existem: `documento` é `companies.tax_id` como gravado; `pais` é ISO 3166-1 alfa-2. O CMCRM guarda o nome do país da organização (padrão "Brasil"); só sai o que mapeia com certeza (`Brasil`/`Brazil`/`BR` → `BR`). Sem mapa, `pais` some, e o CMPEX trata como lacuna.
- `moeda`/`valor`: da oportunidade; em `proposal.accepted`, da proposta. `valor` sai com 2 casas (`"150000.00"`), válido no schema (1 a 8 casas) e no OpenAPI R6 (2 a 6).
- `etapa` (UUID), `etapa_nome`, `etapa_tipo` (`aberta`/`ganha`/`perdida`): a etapa de destino (decisão L1).
- `dono`: UUID do novo responsável, ou `null` se a oportunidade ficou sem dono (decisão L1). É o `users.id` do CMCRM, opaco.
- `proposta`, `revisao_proposta`, `demanda`: a proveniência do PreSales (`presales_proposal_id`, `presales_version`, `demand_ref`). Num `won` com várias propostas aceitas vale a **mais recente** (L9). Sem proposta aceita, os três somem (ganho "livre").
- `desdobramento` e `contrato`: o CMCRM não os define e não os emite; o retorno do vínculo com projetos está na porta (abaixo).

## Diferenças em relação ao v1

1. `versao_esquema` `"2.0"`.
2. `dados` ganha `dono`, `etapa`, `etapa_nome`, `etapa_tipo`, `documento`, `pais`.
3. `owner_changed` passa a exigir `dono`; `won`, `lost`, `reopened` e `stage_changed` passam a exigir a etapa.
4. O resto (enums, padrões, `additionalProperties: false`) é o do v1.

## Entrega (CMCRM → CMPEX)

- **Rota (definida pelo CMPEX):** `POST {endereço do par}/api/external/cmcrm/v1/eventos`. O endereço do par é `eventsUrl` em Integrações › CMPEX: https, nome completo, **sem caminho** e sem valor de fábrica; o caminho é constante no CMCRM.
- **Recibo:** o CMPEX responde 2xx com `protocolo`. O CMCRM guarda só esse campo (até 128 caracteres visíveis) em `cmpex_outbox.receipt`; corpo ausente ou sem `protocolo` grava `null`, e o 2xx continua valendo como entrega.
- Corpo: os **bytes exatos** gravados no instante do fato (`cmpex_outbox.payload_bytes`), imutáveis por gatilho. Reenviar manda os mesmos bytes; o CMPEX decide "repetição neutra" ou "conteúdo divergente" comparando.
- Cabeçalhos: `Idempotency-Key` = `evento`, `X-Pair-Key` = o campo `pair_key_cmpex` da licença assinada do CMSaaS (só existe com par CMPEX ativo; cifrado em `platform_cmpex_pair`; a licença sem o campo apaga a chave e a fila espera), `X-Content-Sha256` = sha256 dos bytes.
- 2xx = entregue. 401, 403, 408, 429, 5xx, redirecionamento (não é seguido) e falha de rede = repete com espera crescente (30 s até 1 h). Outro 4xx = **rejeitado**: trava só aquela oportunidade (as revisões seguintes esperam, por contiguidade); a retomada é de um administrador e fica em `audit_log` (`cmpex.outbox.resumed`).
- A revisão N só sai quando todas as anteriores da mesma oportunidade estão entregues.
- **Desistência (24/12/2026):** um administrador pode desistir de um envio travado, com motivo (`cmpex.outbox.discarded` na trilha). O aviso não é enviado, sai da fila, as revisões seguintes seguem e o replay o mostra com `delivery_state = "discarded"`. O receptor verá a revisão pulada; se ele aceita a lacuna ainda não foi conferido com o CMPEX.

## Porta de máquina `external/cmpex/v1` (CMPEX → CMCRM)

Autenticada por `X-Pair-Key`, verificada no CMSaaS. O par precisa ter o lado `cmpex`: a chave de um par CMCRM-PreSales **não abre** esta porta (401 `pair_not_for_cmpex`). Par que cruza ambientes é recusado (403). A organização vem de `X-Crm-Organization-Id` (ou é a única que ligou o par); "não existe", "não ligou" e "é de outro par" respondem o mesmo 403.

| Rota | Função |
|---|---|
| `GET /pair/verify` | Instalação, ambiente e organizações que ligaram o par. |
| `GET /outbox?after=<seq>&limit=<1..200>` | Replay por cursor dos mesmos bytes: `payload_base64` (a fonte), `payload` (já lido), `payload_sha256`, `delivery_state`. |
| `GET /opportunities/{id}` | Retrato mínimo e `revisao` vigente. Lista branca: sem riscos, probabilidade, custo, margem, contatos nem conteúdo de auditoria. Id de outra organização = 404. |
| `PUT /opportunities/{id}/projects/{desdobramento}` | Corpo `{"cmpex_project_ref": "…"}`. Vincula a venda **ganha** a um projeto do CMPEX, 1:N por `desdobramento`. Repetir é neutro (200 `replayed`); outro projeto no mesmo desdobramento ou a mesma referência em outro desdobramento é 409. |
| `POST /addendum-events` | Receptor de aditivo (abaixo). `Idempotency-Key` = `event_id`. |
| qualquer outra | 404 com chave válida; 401 sem ela. |

### Aditivo (`cmpex-commercial-change.v1` → `cmcrm-addendum-link.v1`)

O CMPEX é a autoridade sobre o aditivo; o CMCRM guarda a visibilidade comercial.

- `addendum.client_accepted` (R5 l.56): o cliente aceitou. Delta **positivo** cria uma oportunidade **ganha**, `kind = 'addendum'`, ligada à venda de origem (`origin_opportunity_id`), no funil e no dono dela. Delta **zero ou negativo** não vira oportunidade: fica só no livro (`registered_as: "auxiliary_record"`).
- Não existe `addendum.adjusted`. O aditivo do CMPEX termina em `aplicado` (R6); corrigir um aditivo aplicado é um **novo aditivo de supressão**, com delta **negativo**, que chega como outro `addendum.client_accepted` (outro `addendum_ref`). Fica como registro auxiliar, e a receita líquida soma o negativo. O livro (`opportunity_addendum_ledger`) é append-only por gatilho e por privilégio: o fato anterior nunca é apagado nem reescrito.
- Idempotência: `event_id` e `(addendum_ref, revision)`. Repetição = 200 com `replayed: true` e o mesmo id; mesmo `event_id` com corpo diferente = 409 `event_content_conflict`; mesma revisão sob outro `event_id` = 409 `revision_content_conflict`.
- Segundo aceite do mesmo `addendum_ref` = 409 `already_accepted`; mesmo `addendum_ref` ligado a outra venda = 409 `origin_mismatch`. Origem inexistente ou de outra organização = 404 `origin_not_found`; origem que não está ganha = 409 `origin_not_won`.
- O gatilho de saída ignora `kind = 'addendum'`: o CMPEX não recebe de volta o aditivo que enviou.
- Precisão: o CMCRM guarda centavos. `signed_amount_delta` com mais de 2 casas só é aceito se o excedente for zero.

**Métricas (L7, A1).** O delta assinado entra **só** na receita líquida (`receita_ganha` das metas), com moeda e sinal. Fica fora de negócios ganhos, taxa de conversão e ticket médio: a oportunidade de aditivo não aparece em `list`, `listClosed` nem no funil (só na aba de Oportunidades da Empresa 360). Exemplo R5 §8: aditivos +80.000 e −20.000 dão receita líquida +60.000, com a contagem de ganhos inalterada. A única receita consolidada/líquida do CMCRM é a `receita_ganha` das metas; os demais painéis de valor ganho (painel geral, por origem, por etapa, ranking do Hoje, contas, grupos econômicos, saúde da conta, copiloto) são de **novas vendas** e não somam o livro.

## País (A2)

`organizations.country` guarda o **nome** do país e não é migrado nem reescrito. Na emissão (gatilho do outbox e retrato `GET /opportunities/{id}`), `cmpex_pais_iso2` converte para ISO 3166-1 alfa-2 com a tabela dos 249 códigos (nomes em pt-BR, inglês e espanhol, mais apelidos como "EUA"; sem acento e sem diferença de caixa); um valor já ISO-2 só passa se for um código oficial. Sem correspondência o campo `pais` **sai ausente** e o CMPEX trata como pendência de conciliação; o CMCRM nunca inventa valor.

## Configuração por organização

Administração › Integrações › CMPEX (`integration_settings`, chave `cmpex`): `pairId` (o `pair_id` do CMSaaS), `eventsUrl` (o endereço do par) e `wonRequiresAcceptedProposal`. O outbox só grava quando a integração está ligada.

**"Ganha exige proposta aceita"** (C13): padrão desligada. Com a opção ligada, `moveStage` recusa o ganho sem proposta `aceita`. Fica **bloqueada** (400) quando a instalação não tem par com o PreSales (L8): a proposta aceita só chega pelo PreSales, e não existe caminho humano para "aceite do cliente".
