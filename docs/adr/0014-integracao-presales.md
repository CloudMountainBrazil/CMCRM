# ADR 0014 — Integração com o PreSales Compliance Platform: a oportunidade vira demanda, a fila decide o dono, e o trabalho técnico volta ao funil; supersede o contrato desenhado no ADR 0011

**Status:** aceito — decisões fechadas com o dono em 26/08/2026. **Nenhuma fase executada**: este
ADR registra a decisão, e a implementação começa pela F0 do plano.
**Data:** 26 de agosto de 2026
**Origem:** sessão de intake da frente CMCRM ↔ PreSales, conduzida por perguntas de decisão até não
sobrar item solto. As 38 decisões foram tomadas pelo dono, uma a uma, em cima de medição real dos
três sistemas.
**Plano de execução:** vive no **outro repositório** —
`ASFKM/fleet-manager:docs/cdc/16-integracao-cmcrm-presales.md`, junto das duas specs. Este ADR
registra **decisão**; aquele documento registra **fases**. Mesma regra da frente 14: não há um
segundo plano de fases aqui, porque duas listas mantidas dos dois lados divergiriam.
**ADR irmã, do lado do PreSales:** `ASFKM/commercial-assistant-ai:docs/adr/0001-integracao-cmcrm.md`.
**Painel:** <https://claude.ai/code/artifact/423fe5e8-9b0d-49c5-bb8c-db82a59a70fb>

---

## 1. Contexto

O doc 07 §1.2.1 fechou em 28/07/2026 que Propostas teria integração bidirecional obrigatória com o
PreSales. O ADR 0011 foi atrás e mediu o que existia: **nada**. O PreSales não expõe spec OpenAPI,
e suas rotas de proposta e POC são autenticadas por sessão humana, sem nenhuma camada de chave de
máquina. O ADR registrou isso como pré-requisito externo e desenhou um contrato hipotético.

Um mês depois, o desenho da frente mudou de forma que aquele contrato não descreve mais:

- **A direção principal se inverteu.** O contrato do 0011 tratava o PreSales como fonte de dado a
  ser consultada pelo CRM. O fluxo decidido parte do CRM: o vendedor envia a oportunidade, com os
  arquivos e uma ficha pré-analisada, e o PreSales recebe.
- **O que chega não é um projeto.** É uma **Demanda**, que entra numa fila sem dono e só vira
  projeto quando alguém assume.
- **Cliente e oportunidade deixam de ser empurrados como cadastro.** Viajam por referência.
- **Catálogo de produtos sai de cena.** Não será sincronizado em direção nenhuma.

Medido no CMCRM em 26/08/2026, contra `master` (`90bcb91`):

- A entrada `presales` do catálogo de integrações é uma **porta fechada**: `unlocks:
  "products_proposals"`, `fields: []`, e um `unavailableReason` que diz ao usuário que a
  sincronização não existe.
- `opportunities.presales_user_id` existe desde a migration 0005 e não é alimentada por fluxo nenhum.
- `documents` já guarda texto extraído, chunks, embeddings e o custo de IA por documento — ou seja,
  o CRM já lê o edital hoje.
- `proposal_items.product_id` é **anulável**, e cada item guarda a própria descrição e o próprio
  preço unitário. Isso é o que permite receber proposta de fora sem resolver catálogo.
- Não existe **histórico de valor** da oportunidade. Existe `opportunity_stage_history`, que é
  movimentação de etapa, e nada equivalente para valor.
- `teams.manager_user_id` existe, e é o que dá sentido a "aprovação do líder direto".

## 2. Decisões que mudam o CMCRM

### 2.1 — O modo integrado é um estado do par, lido, não configurado aqui

O vínculo entre as duas instalações é declarado no CMSaaS, que emite e revoga a chave. O CMCRM
**lê** esse estado; não tem interruptor próprio. Um lado achando que está integrado enquanto o outro
não sabe receber é um estado que não pode existir, e é o que a configuração local produziria.

Quando o par cruza ambientes (produção com homologação, permitido de propósito), o CMCRM **marca o
par visivelmente**. Dado de teste entrando no CRM de produção sem aviso é o acidente que essa marca
existe para evitar.

### 2.2 — Demanda de pré-vendas é objeto novo, e não substitui o §7.15

O doc 01 §7.15 descrevia um vínculo simples com o projeto externo. Passam a existir **dois**
objetos: a **Demanda** (o pedido, com `queued`, `assigned`, `in_analysis`, `returned`, `cancelled`,
`completed`, mais as medições de tempo) e o **Projeto vinculado** (o que o §7.15 já descrevia).

Separados porque uma oportunidade gera **várias** demandas ao longo da vida, e porque uma demanda
devolvida nunca teve projeto. Um objeto só misturaria pedido com trabalho.

### 2.3 — O CRM passa a ler o edital

A ficha que o PreSales exige para abrir um projeto (vertical, prazo de entrega, validade da
proposta, modalidade de compra, orientação de marca) não tem equivalente no CRM. A IA do CMCRM
passa a extrair esses campos dos documentos anexados e o vendedor confirma antes de enviar. **Ficha
incompleta não envia.**

Isso significa que a IA lê o edital dos dois lados, com propósitos diferentes: a leitura do CRM é
leve e produz a ficha; a análise técnica continua sendo do PreSales. O texto já extraído do PDF
viaja junto e **não** é extraído de novo.

### 2.4 — O valor da proposta sobrescreve, e nasce a trilha de valor

O valor vindo do PreSales sobrescreve o da oportunidade. Toda mudança de valor passa a gerar uma
linha de trilha com quem mudou, quando, de quanto para quanto, a origem (`vendedor`, `ia`,
`pricing`, `proposal`) e a etapa do funil naquele instante.

A trilha não é registro por registro: é a base do **KPI de estimativa contra realidade**, medível
por vendedor e por etapa. É por isso que a decisão foi sobrescrever em vez de manter duas colunas —
duas colunas dariam a foto, e não a curva.

### 2.5 — Proposta de fora entra com proveniência, versão e itens, e não reabre alçada

A proposta gerada no PreSales é registrada aqui **completa**: itens, valor, validade, condições,
documento e versão, cada versão como registro novo. O objeto Proposta do doc 01 §7.14 ganha
**proveniência** (`cmcrm` ou `presales`), documento e link.

Os itens **casam por código** com o catálogo quando houver correspondência e entram soltos quando
não houver. Nenhum catálogo é sincronizado em direção nenhuma.

A alçada de desconto do CRM **não reabre** o que o PreSales já aprovou: uma proposta, um fluxo de
aprovação. O teto continua valendo para as propostas que nascem aqui. Recusar no CRM o que o cliente
já recebeu seria pior do que não ter alçada.

### 2.6 — Produtos sai do gate de integração; Propostas fica

Como consequência direta da decisão anterior, a justificativa que prendia Produtos atrás da
integração deixou de existir: o catálogo é do CRM e nada o alimenta de fora. Produtos passa a estar
disponível também no modo standalone. Propostas continua atrás do gate enquanto a geração de
proposta for do PreSales.

O `unavailableReason` atual promete ao usuário que "catálogo de produtos e propostas vêm do
Pre-Sales". Isso passa a ser falso e é corrigido junto.

### 2.7 — O papel Pré-vendas passa a ver valor e margem

O doc 01 §13.5 condicionava valores, margens e descontos a permissão adicional. O envelope enviado
ao PreSales leva margem, por decisão do dono. Esconder no CRM o número que viaja para o outro
produto seria teatro: o papel passa a ver valor e margem **das oportunidades a que está vinculado**.

### 2.8 — Quem assume não precisa existir aqui

O CRM guarda **nome e referência externa** de quem assumiu a demanda do outro lado. O campo
`presales_user_id` continua servindo, e só é preenchido quando a pessoa por acaso também é usuária
do CRM. Exigir conta espelhada custaria licença por pessoa para resolver um problema de exibição.

*Validação (F1-CRM-B, 18/11/2026):* na criação de oportunidade, `created_by.crm_user_id` só é gravado se for UUID de usuário existente na mesma organização (qualquer status). Caso contrário a coluna fica nula, a oportunidade nasce, a resposta é 201 e há um `warn` sem o valor.

### 2.9 — Cancelar exige o líder direto

O vendedor pode cancelar uma demanda enviada, sempre com justificativa e aprovação do **líder
direto** — o gerente da equipe (`teams.manager_user_id`) e, quando o vendedor não estiver em equipe
alguma, o administrador da organização. Sem esse recorte, o cancelamento ficaria sem aprovador
possível em parte dos casos.

### 2.10 — Oportunidade sem dono passa a ser um estado legítimo

No caminho secundário, quando o pré-vendas sobe um edital direto e a empresa criada não tem
responsável, a oportunidade nasce **sem dono** e entra numa fila para o gerente comercial atribuir.
Nascer com um dono arbitrário distorceria o relatório de quem vende.

## 3. Consequências nos documentos normativos

| Documento | O que muda |
|---|---|
| doc 01 §7.14 | Proposta ganha proveniência, documento, link e versões |
| doc 01 §7.15 | Passa a descrever dois objetos: Demanda e Projeto vinculado |
| doc 01 §13.5 | O papel Pré-vendas vê valor e margem das oportunidades vinculadas |
| doc 02 §2 e §11.2 | O menu de integração e a aba PreSales passam a descrever demanda, marcos, timeline e proposta vinculada |
| doc 03 Jornada 17 | Reescrita como a jornada do vendedor; nasce uma jornada nova para a fila do pré-vendas |
| doc 07 §1.2.1 | A decisão #10 continua válida e ganha ponteiro para este ADR |
| doc 14 §4.3 item 1 | Pendência fechada: as cinco perguntas em aberto foram respondidas |
| ADR 0011 | A ferramenta cliente continua valendo; a spec desenhada está superada pelas duas specs do doc 16 |

## 4. Alternativas descartadas

- **Rotear tudo pelo CMSaaS.** Já existe canal de comandos assinados nos dois sentidos, e a
  auditoria ficaria num lugar só. Descartada porque poria o CMSaaS no caminho crítico do trabalho
  comercial, faria arquivo grande trafegar duas vezes e obrigaria a mudar três produtos a cada campo
  novo.
- **Credencial cadastrada em cada lado.** Mais rápida de construir e sem governança: revogar,
  rotacionar e descobrir pares ativos viraria trabalho manual.
- **Sincronizar o catálogo de produtos.** O catálogo do PreSales é muito mais rico (markup, NCM,
  IPI, ISS, ST, histórico, alias) e o CRM não tem onde guardar quase nada disso. Casar por código
  entrega a parte útil sem inventar um sincronismo que divergiria.
- **Espelhar contas de usuário entre os dois produtos.** Custo de licença e de identidade para
  resolver exibição de nome.
- **Manter duas colunas de valor.** Daria a foto do desvio e não a curva; a trilha responde as duas
  perguntas.

## 5. O que não muda

- O CMCRM continua sendo um sistema gerenciado pelo CMSaaS: planos, limites, roadmap, diagnóstico e
  governança de IA seguem centralizados lá (ADR 0013 e decisões #7/#8/#9 do doc 07).
- A comunicação com o CMSaaS continua sendo sempre instalação → CMSaaS. Esta frente abre uma porta
  de máquina **para o PreSales**, com chave do par, e não altera aquela regra.
- Nada aqui depende de assinatura eletrônica, que continua fora da Release 1 (doc 07 §1.2.2).
