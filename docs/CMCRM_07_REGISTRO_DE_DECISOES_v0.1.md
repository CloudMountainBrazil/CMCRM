# CMCRM — Registro de Decisões (Gate B) v0.1

**Status:** em construção — sessão de planejamento em andamento
**Data de início:** 28 de julho de 2026
**Objetivo:** rastrear o fechamento das decisões abertas listadas no documento 01 §21 e a validação formal do Gate B (arquitetura de informação e jornadas), conforme exigido pelo documento 00.

---

## 1. Decisões do doc 01 §21

| # | Decisão | Status | Registro |
|---|---|---|---|
| 1 | Nome definitivo | **Fechada (provisória)** | Manter "CMCRM" como nome de trabalho; nome comercial definitivo será decidido mais perto do lançamento. Não bloqueia planejamento técnico/funcional. |
| 2 | Suporte inicial de idiomas | **Fechada** | Somente pt-BR na Release 1. |
| 3 | Estratégia de licenciamento de componentes | **Fechada** | Política padrão: permissivas apenas (MIT/Apache-2.0/BSD). Qualquer copyleft (GPL/AGPL) exige aprovação explícita caso a caso. |
| 4 | Fornecedores de transcrição | **Recomendação registrada — pendente de validação no Spike 10** | Default cloud: Deepgram (Nova-3), por custo/latência/diarização nativa. Instalação dedicada com exigência de residência de dados: Whisper self-hosted (whisper.cpp/faster-whisper). Abstração `TranscriptionProvider` (doc 06 §11.2) mantém a escolha substituível. Diarização é requisito prático (jornada 14 depende de atribuir decisões/tarefas por pessoa), o que elimina Whisper API puro como baseline único. |
| 5 | Provedor de cobrança | **Fechada** | Stripe. |
| 6 | Política de retenção padrão | **Fechada** | Retenção enquanto o contrato estiver ativo; exclusão/anonimização conforme LGPD após encerramento, com prazo configurável por organização. |
| 7 | Modelo de suporte dedicado | **Fechada** | CloudMountain opera e mantém instalações dedicadas através do CMSaaS (consistente com Jornada 25 — acesso temporário auditado). |
| 8 | Planos e preços | **Fechada** | CMCRM não terá administração própria de planos/preços. O CMCRM é um sistema gerenciado pelo CMSaaS; os planos são cadastrados e geridos no CMSaaS, seguindo o mesmo modelo já usado para o PreSales. |
| 9 | Limites por plano | **Fechada** | Consequência de #8: limites de uso (usuários, armazenamento, consumo de IA, etc.) são configurados e aplicados via CMSaaS, não em uma tela de "planos" dentro do próprio CMCRM. |
| 10 | Profundidade de produto e proposta na Release 1 | **Fechada** | Propostas terá integração bidirecional obrigatória com o PreSales Compliance Platform (ver §1.2.1). Assinatura eletrônica **fora da Release 1** (ver §1.2.2); documento + status + evidência manual é suficiente por ora. Assinatura eletrônica entra como item do roadmap do CMCRM dentro do CMSaaS (ver §1.4). |
| 11 | Estratégia de pesquisa externa de empresas | **Fechada** | Receita Federal como fonte base (dado público, baixo custo/risco) + arquitetura de integrações configuráveis no painel administrativo para adicionar provedores comerciais de enriquecimento depois. Ver §1.3 para o levantamento de provedores. |
| 12 | Regras finais da Meta para agentes comerciais (WhatsApp) — abordagem de provedor | **Fechada** | Acesso direto à Cloud API da Meta (Embedded Signup), sem BSP intermediário. Confirma a recomendação já existente no doc 06 §13.3. A CloudMountain assume a responsabilidade de conformidade e suporte técnico do canal. As regras de política de mensageria da Meta em si (templates, opt-out, janela de 24h) continuam pendentes de validação no Spike 07, pois mudam com o tempo. |
| 13 | SLA e RPO/RTO por plano | **Fechada** | Reaproveitar o mesmo framework de SLA/backup/recuperação já validado no CMSaaS para o PreSales. Consistente com a decisão #7/#8/#9 de que o CMSaaS é quem gerencia planos e operação para o CMCRM. |

### 1.2.1 Integração bidirecional Propostas ↔ PreSales Compliance Platform (novo requisito, fechado)

> **Atualizado em 26/08/2026:** a decisão continua valendo por inteiro. O detalhamento — fluxo,
> contrato, dados que trafegam e quem é dono de quê — está no **ADR 0014** e no plano
> `fleet-manager:docs/cdc/16-integracao-cmcrm-presales.md`. Dois pontos deste texto foram
> superados na prática: o catálogo de produtos **não** será sincronizado (os itens da proposta
> casam por código), e o que o PreSales consome do CRM chega por envio explícito do vendedor, não
> por consulta livre.

O CMCRM precisa integrar com o PreSales Compliance Platform nos dois sentidos:

- **PreSales → consome do CRM:** clientes (empresas), projetos/oportunidades vinculados.
- **CRM → consome do PreSales:** escopo técnico, POCs e **propostas geradas**, vinculadas de volta ao perfil da empresa/oportunidade no CRM.

Isso é mais amplo do que o "Projeto externo de PreSales" já descrito no doc 01 §7.15 (hoje um vínculo unidirecional simples) e do que a arquitetura de integração do doc 06 §13.4 (API versionada, OAuth/service account, webhooks assinados, outbox/inbox, replay, mapeamento, divergências — já prevista, mas descrita sem deixar explícito o fluxo de propostas nos dois sentidos). Ao revisar os docs 01/06 formalmente:

- expandir o objeto "Projeto externo de PreSales" (doc 01 §7.15) para cobrir propostas originadas no PreSales, não só status/riscos/resumo;
- garantir que o objeto Proposta (doc 01 §7.14) trate origem "gerada no CMCRM" vs. "gerada no PreSales e vinculada" como um campo de proveniência;
- o doc 06 §13.4 já prevê "links em vez de duplicação" — reforçar que isso vale também para propostas (não duplicar o documento, referenciar).

**Pendente:** ainda não decidido se assinatura eletrônica entra na Release 1 — ver análise abaixo.

### 1.2.2 Assinatura eletrônica — análise para decisão

Segmento-alvo do CMCRM (doc 01 §3.1/3.2): B2B consultivo, ciclo médio/longo, múltiplos stakeholders, produtos/projetos complexos — tecnologia, engenharia, infraestrutura, integradores. Nesse perfil:

- é comum a aceitação formal passar por processos de compras/jurídico do cliente fora de qualquer CRM (contrato próprio, PO do ERP do cliente), então uma assinatura eletrônica *dentro* do CMCRM nem sempre seria o documento juridicamente vinculante final;
- por outro lado, ter evidência formal de aceite fortalece o princípio já fechado no doc 01 §2.10 ("evidência antes de afirmação") — hoje o status "aceita" de uma proposta pode ser marcado manualmente sem essa evidência;
- adicionar assinatura eletrônica é mais uma integração externa (Clicksign/DocuSign/Autentique) somada à já decidida integração com PreSales — acumular duas integrações novas na Release 1 vai contra a diretriz de manter a Release 1 enxuta (doc 01 §17.2: "sem CPQ completo", sem objetos ilimitados).

**Recomendação:** Release 1 com documento + status + evidência por upload manual (ex: anexar o PDF assinado fora do fluxo, ou registrar aceite por e-mail/WhatsApp já capturado na timeline como evidência), sem integração de assinatura eletrônica. Reavaliar assinatura eletrônica integrada em uma release posterior, quando o volume real de propostas justificar o investimento de integração.

### 1.3 Pesquisa externa de empresas — arquitetura e provedores

**Decisão arquitetural:** criar uma abstração `CompanyResearchProvider` (mesmo padrão já usado no doc 06 §11.2 para `ModelProvider`/`TranscriptionProvider`), com:

- Receita Federal como provedor base, sempre disponível, dado público, baixo custo/risco;
- tela nova em Administração → Integrações (doc 02 §2, hoje já tem Google/Microsoft/WhatsApp/PreSales/APIs) para habilitar e configurar provedores adicionais de enriquecimento comercial;
- cada provedor adicional exige credencial própria (cifrada, como já é regra geral no doc 01 §4.4) e é opcional/plugável, não obrigatório.

**Levantamento preliminar de provedores (a confirmar/atualizar antes da implementação — não use este levantamento como fonte definitiva sem reverificar):**

| Provedor | Tipo de dado | Observação |
|---|---|---|
| BrasilAPI | CNPJ, situação cadastral (agrega dados da Receita Federal) | Gratuito, open source, comunidade — bom candidato a provedor base/fallback |
| ReceitaWS | CNPJ, razão social, situação cadastral | Freemium, uso comum no mercado BR |
| CNPJ.ws / CNPJá | CNPJ + dados cadastrais, com SLA comercial | Pago, mais confiável para uso em produção com volume |
| Serpro (Receita Federal oficial) | Dados oficiais via convênio | Mais formal/caro, exige credenciamento; avaliar se compensa vs. agregadores |
| Econodata | Porte, faturamento estimado, contatos, tecnologia usada | Comercial, foco em prospecção B2B Brasil |
| Speedio | Prospecção + enriquecimento, integrações com CRMs | Comercial, foco B2B Brasil |
| Direct Data | Dados cadastrais + enriquecimento | Comercial, BR |

**Fora de escopo / não recomendado:** scraping automatizado de LinkedIn para enriquecimento — viola os termos de uso da plataforma; qualquer dado de LinkedIn no CRM (já previsto como campo manual em Pessoa, doc 01 §7.6) deve continuar sendo entrada manual do usuário, não coleta automatizada.

Este levantamento deve ser revalidado (preços, SLAs, cobertura atual) antes de qualquer spike de implementação — é um ponto de partida para a tela de configuração, não uma escolha final de fornecedor.

### 1.4 Roadmap do CMCRM dentro do CMSaaS (novo requisito de governança, fechado)

Assim como o PreSales já possui um sistema de roadmap dentro de CMSaaS → Sistemas, o CMCRM deve ter o mesmo tipo de estrutura de roadmap assim que for cadastrado como sistema gerenciado pelo CMSaaS (consistente com a decisão #8/#9 — CMCRM é operado pelo CMSaaS, planos e agora roadmap seguem o mesmo modelo do PreSales).

Itens de escopo postergado neste planejamento (como a assinatura eletrônica de propostas, ver §1.2.2) devem ser registrados nesse roadmap assim que ele existir, em vez de ficarem soltos apenas neste documento.

**Pré-requisito de implementação:** isso depende de uma funcionalidade em CMSaaS (registrar CMCRM como sistema gerenciado com roadmap próprio, no mesmo padrão do PreSales) que ainda não existe e está fora do escopo desta sessão de planejamento do CMCRM — é trabalho a ser feito no repositório do CMSaaS, não nos documentos do CMCRM.

**Ação pendente:** decidir com o usuário se isso deve ser tratado em uma sessão separada (repositório do CMSaaS) antes ou depois de concluir o planejamento funcional do CMCRM.

### 1.1 Impacto arquitetural a revisar (decorrente de #8/#9)

O doc 01 (§5.1 Implantação SaaS) menciona "planos, limites e consumo" como parte da implantação SaaS operada pela CloudMountain, e o doc 02 (mapa de navegação) não lista uma seção própria de planos dentro da Administração do CMCRM — o que já é consistente com esta decisão. Ao revisar os docs 01/02/06 formalmente (fora desta sessão), confirmar que nenhuma tela de "Planos" apareça na Administração do CMCRM e que a integração com CMSaaS para leitura de plano/limites/consumo esteja explícita no doc 06 (§13.5 já prevê que o CMSaaS recebe dados operacionais, mas não descreve o CMCRM consultando limites de plano do CMSaaS — adicionar isso).

## 2. Gate B — validação formal (arquitetura de informação + jornadas)

### 2.1 Itens do doc 02 §24 ("decisões pendentes para validação visual") — reclassificados

Cruzando os docs 01/02/04 (que têm precedência sobre o 02 e/ou já continham a resposta), a maioria desses itens já estava decidida, só não tinha sido atualizada na lista:

| Item | Situação |
|---|---|
| "Comunicações" vs "Caixa de Trabalho" | **Já resolvido** — doc 01 §16 usa "Comunicações" (precedência normativa) |
| "Empresa" vs "Conta" | **Já resolvido** — doc 01 §6 fixa "Empresa" como termo oficial |
| Posição de Aprovações | **Já resolvido** — doc 02 §2 e o wireframe do App Shell (doc 04 §5) colocam Aprovações sob "Trabalho" |
| Abas ou blocos na página 360 | **Já resolvido** — doc 02 §8.4/§11.2 já descrevem "Abas" explicitamente |
| Largura da sidebar | **Já resolvido** — doc 04 §5 especifica 208–224px expandida / 64px recolhida |
| Densidade padrão de tabelas | **Resolvido em faixa** — doc 04 §2.1 define 40–44px por linha; valor exato fica para aprovação visual do Gate C |
| Presença de "Relatórios" no menu principal do vendedor | **Fechada nesta sessão** — ver §2.2 |
| Grupos de menu abertos por padrão | **Fechada nesta sessão** — abertos por padrão (ver §2.2) |
| Comportamento do painel lateral em 1366px | Continua pendente — depende do wireframe de alta fidelidade (Gate C/D), não bloqueia Gate B |
| Formato da página de Grupo Econômico | Continua pendente — nenhum wireframe foi desenhado para essa tela (doc 04 não cobre `/app/groups/:id`); entra no backlog do Gate C |

### 2.2 Decisões fechadas nesta sessão

**Visibilidade de "Relatórios" no menu:** não será uma regra fixa no documento — a visibilidade de qualquer item de menu (incluindo Relatórios) é controlada pelo gestor de perfis e usuários (permission sets), já previsto no doc 02 §17.3 ("papéis; permission sets; equipes; acesso") e no princípio geral do doc 02 §2 ("o menu será adaptado por papel. Itens sem permissão não aparecem."). **Ação de reforço:** ao revisar os docs 01/02 formalmente, deixar explícito que a visibilidade de cada item de navegação é resolvida dinamicamente a partir do permission set do usuário, não de uma tabela estática de "papel → páginas visíveis". Um permission set default sensato (ex: Relatórios visível para Gestor/Administrador, oculto para Executivo Comercial) pode vir pré-configurado, mas deve ser editável pelo administrador da organização.

**Grupos de menu na sidebar:** abertos por padrão (não recolhidos). Motivo: a lista de itens do CMCRM é curta o suficiente para caber sem rolagem excessiva, e reduz cliques na navegação do dia a dia.

### 2.3 Checklist estrutural do Gate B

| Dimensão | Cobertura encontrada | Avaliação |
|---|---|---|
| Mapa de navegação | doc 02 §2 (estrutura completa: Meu Dia, Comunicações, Trabalho, Relacionamentos, Vendas, Inteligência, Administração) | Adequado para sign-off |
| Taxonomia | doc 01 §6 (tabela de terminologia oficial: tenant→Organização, account→Empresa, etc.) | Adequado para sign-off |
| Jornadas principais | doc 03 (27 jornadas), com 14 marcadas como obrigatórias no protótipo (doc 03 §29) | Adequado para sign-off |
| Estados vazios | doc 02 §22 ("Estados globais": carregando, vazio, vazio por filtro, primeiro uso, etc.) | Adequado para sign-off |
| Falhas | Jornadas 23 (falha de integração) e 24 (IA indisponível) no doc 03 | Adequado para sign-off |
| Permissões | doc 01 §13 (8 papéis definidos) + doc 02 §14 (visibilidade por objeto) | Adequado para sign-off — matriz de permissões por tela detalhada fica para depois da aprovação do protótipo (doc 05 §19), o que é esperado pela própria governança |
| Recuperação | Padrão presente em quase todas as jornadas ("Exceções e recuperação"), especialmente jornadas 05, 06, 07, 08, 23, 24 | Adequado para sign-off |

**Nenhuma lacuna estrutural crítica encontrada.** O Gate B está pronto para aprovação formal do proprietário do produto, condicionado às duas decisões fechadas em §2.2 e ao registro dos dois itens ainda pendentes (painel lateral em 1366px, página de Grupo Econômico) como backlog do Gate C — não como bloqueio do Gate B.

### 2.4 Aprovação formal

**Gate B aprovado pelo proprietário do produto em 28/07/2026.** Painel lateral em 1366px e formato da página de Grupo Econômico ficam registrados como backlog do Gate C (wireframes de alta fidelidade / design visual).

### 2.5 Ajustes visuais do Gate C (Sistema de Design v0.1)

Ao revisar `design/design-system-v1.html` (primeira peça do Gate C), o proprietário do produto pediu tipografia geral menor e DataTable mais compacto do que o especificado inicialmente no doc 04. Como decisão explícita do proprietário do produto, isso tem precedência normativa (doc 00 §3, item 1) sobre o texto anterior do doc 04.

**Fechado:**
- Escala tipográfica movida para a extremidade inferior das faixas já documentadas no doc 04 §2.2 (ex: título de página 20px em vez de 21-22px, texto principal 13px, secundário 12px, label 11px, KPI 20px, botão 12px) — nenhuma mudança de faixa, só de valor escolhido dentro dela.
- Linha de tabela reduzida para 36–40px (doc 04 §2.1 atualizado) — isso está **abaixo** da faixa antes documentada (40–44px), uma mudança real de faixa, não só de escolha dentro dela.
- Cabeçalho de tabela reduzido para 30px de altura, texto de tabela em 12px (antes 13px).
- Controles de formulário (input/select) mantidos na faixa já aprovada de 32–36px (ajustado para 32px, ainda dentro da faixa).

### 2.6 Meu Dia — faixa de insights (reconciliação com doc 01 §2.3)

O proprietário do produto pediu gráficos e insights no Meu Dia, e apontou densidade baixa e espaço vazio em excesso no wireframe inicial. Isso tensiona com o doc 01 §2.3 ("Prioridades antes de dashboards... Gráficos e indicadores são secundários ao trabalho que precisa ser feito") e o doc 02 §6.1 ("Dashboards não são a home padrão do vendedor").

**Resolução:** a lista de ação (Agora, Recomendações, Aguardando resposta, Agenda, Revisões, Tarefas) continua sendo o corpo principal e ocupa a maior parte da tela — isso não muda. Foi adicionada uma **faixa compacta de 4 indicadores** (stat tiles com sparkline + 1 meter) no topo, abaixo do cabeçalho: Pipeline sob responsabilidade, Tempo médio de resposta, Aprovação das recomendações de IA, Cobertura de stakeholders. Esses são indicadores já previstos no doc 01 §19 ("Indicadores de produto"), não métricas genéricas inventadas. A faixa é uma camada de contexto rápido, não um dashboard substituindo a lista de ação — mantém a hierarquia "Agora" e "Recomendações" como itens de maior destaque visual na página.

Também fechado: densidade da tela aumentada (linhas mais compactas, painéis inferiores reorganizados de 2×2 para uma grade única de 4 colunas com avatar/ícone por linha, reduzindo o espaço vazio apontado) e alternador claro/escuro explícito adicionado ao topbar para facilitar a revisão dos dois temas.

### 2.7 Aprovação — App Shell + Meu Dia

**Aprovado pelo proprietário do produto em 28/07/2026** (`design/app-shell-meu-dia-v1.html`). Inclui sidebar completa, topbar (busca/command menu, criar, notificações, tema, ajuda), Meu Dia com faixa de insights e os 5 estados obrigatórios.

### 2.8 Aprovação — Comunicações

**Aprovado pelo proprietário do produto em 28/07/2026** (`design/comunicacoes-v1.html`). Três colunas (filas/conversas/thread) + painel de contexto recolhível + diálogo de associação ambígua + os 6 estados obrigatórios.

### 2.9 Aprovação — Comunicações; novo requisito — Análise de conta na Empresa 360

**Aprovado pelo proprietário do produto em 28/07/2026:** Lista de Empresas + Empresa 360 (`design/empresas-v1.html`) e Comunicações (item anterior).

**Novo requisito fechado, expandindo o modelo de dados (doc 01) e a Empresa 360 (doc 02 §8.4):** a Empresa 360 precisa incluir análise de conta com três elementos, dentro da aba Visão geral:

1. **Share of Wallet (SOW):** percentual do potencial de gasto do cliente na categoria que a CloudMountain hoje captura, com valor atual vs. potencial estimado. Novo campo em Empresa (doc 01 §7.5): `participação de carteira` (percentual) e `potencial estimado` (valor).
2. **Poder de compra:** classificação do potencial de investimento da conta (ex: Alto/Médio/Baixo) com orçamento anual estimado na categoria. Novo campo em Empresa (doc 01 §7.5): `poder de compra` (classificação + orçamento estimado).
3. **Hierarquia com mapa de influência:** visualização da estrutura hierárquica dos stakeholders (quem reporta a quem) combinada com o mapa de influência já previsto (posicionamento, influência). Novo campo em Stakeholder (doc 01 §7.11): `reporta a` (referência a outro stakeholder da mesma empresa, opcional).

Isso expande o "Painel de estratégia" já previsto no doc 02 §8.4 (stakeholders; concorrentes; cobertura; whitespace; plano de conta) — SOW e poder de comprase encaixam como aprofundamento de "whitespace"/"plano de conta"; a hierarquia com mapa de influência é um novo bloco visual dentro do painel de estratégia, não uma aba separada.

### 2.10 Aprovação — Empresas + Empresa 360; item de mercado/notícias declinado

**Aprovado pelo proprietário do produto em 28/07/2026** (`design/empresas-v1.html`), incluindo SOW, poder de compra e hierarquia/mapa de influência (§2.9).

**Proposta declinada:** card de insights de mercado com agente de IA buscando notícias sobre o cliente em múltiplas fontes (incluindo LinkedIn) — usuário optou por não seguir com isso agora ("sigamos como está"). Não é uma rejeição permanente, apenas não entra nesta rodada; se retomado no futuro, lembrar que LinkedIn automatizado continua fora de escopo (§1.3).

### 2.11 Funil padrão de vendas diretas (fechado)

O Kanban de Oportunidades usava 3 colunas genéricas herdadas do wireframe de baixa fidelidade (doc 04 §12). O proprietário do produto forneceu um funil completo de 7 etapas (6 nomeadas + Ganha/Perdida como colunas separadas), cada uma com critério de entrada e gatilho de saída explícitos — ver o funil completo registrado no doc 01 §7.9 ("Funil padrão de vendas diretas"). Isso substitui o exemplo anterior como pipeline de referência entregue por padrão.

**Extensão do dataset de demonstração (doc 05 §6):** para popular as 7 colunas sem duplicar oportunidades já usadas em outro estágio, foi adicionada uma nova empresa/oportunidade de exemplo: **Vale Norte Mineração** (segmento Mineração, R$ 390.000, perdida em 10/07/2026 para concorrente por preço) — usada apenas para demonstrar a coluna "Perdida". Registrar esta adição no doc 05 quando ele for formalmente revisado.

### 2.12 Correção — largura de tela não aproveitada (todos os wireframes)

O proprietário do produto identificou que o Kanban de Oportunidades tinha barra de rolagem horizontal desnecessária e não usava a largura total da tela. Causa raiz: os wireframes fixavam `max-width` no container de conteúdo (1080–1180px) e o Kanban usava colunas de largura fixa — isso contraria a própria regra já documentada no doc 04 §2.1 ("conteúdo principal aproveita largura disponível"). Corrigido em todos os 4 arquivos de wireframe: containers sem `max-width` artificial, e o Kanban de Oportunidades agora usa grid responsivo (colunas flexíveis, rolagem horizontal só quando a tela realmente não couber as 7 colunas no mínimo confortável).

### 2.13 Responsividade obrigatória — regra de governança nova

O proprietário do produto elevou a correção de largura (§2.12) a regra permanente: **responsividade é mandatória em toda tela, sem exceção**, registrada como regra 16 do doc 00 §5 (Regras de condução). Vale para wireframes do Gate C, protótipo do Gate D e produto final — nenhuma tela fica isenta.

### 2.14 Aprovação — Oportunidades + Oportunidade 360

**Aprovado pelo proprietário do produto em 28/07/2026** (`design/oportunidades-v1.html`), incluindo o funil de 7 etapas e a correção de responsividade.

### 2.15 Aprovação — Reuniões + Aprovações

**Aprovado pelo proprietário do produto em 28/07/2026** (`design/reunioes-aprovacoes-v1.html`): Lista/Antes/Depois da reunião com todos os estados, e Aprovações com filas e 3 cartões de exemplo.

### 2.16 Administração + Setup — última entrega do Gate C

`design/administracao-setup-v1.html`: Administração com sidebar contextual própria (Organização, Usuários, Pipelines, Integrações, IA/Agentes+editor completo com abas e teste/trace, Execuções, Privacidade, Auditoria) e assistente de Setup inicial (stepper de 12 etapas, com Administrador/IA/Revisão detalhados). **Com isso, as 11 telas exigidas pelo Gate C (doc 00 §4) têm wireframe de alta fidelidade construído.** Pendente apenas a aprovação final do proprietário do produto.

### 2.17 Revisão de Administração — múltiplas decisões

**Fechado — dados vindos do CMSaaS:** "Dados e branding" e "Assinatura/contrato" dentro de Organização passam a ser somente leitura na Administração do CMCRM, com os dados de fato vindos do CMSaaS (mesmo padrão do PreSales). **Nova pendência cross-project** (soma-se a §1.4 roadmap e §8/9 planos): CMSaaS precisa expor, para o sistema CMCRM, dados de organização/branding e informações de assinatura/contrato, consultáveis pela Administração do CMCRM.

**Fechado — diagnóstico/observabilidade (refinado):** o CMCRM **envia** logs, vulnerabilidades e bugs para o CMSaaS Diagnostics Center (CDC) — mesma lógica já usada pelo PreSales (ver doc 06 §18.1). O CMCRM não tem tela própria detalhada; a Administração mostra só um resumo com link para o CDC (já é assim no wireframe atual — nenhuma mudança de UI necessária). Em CMSaaS → Sistemas → CMCRM, o submenu de diagnóstico deve ser **idêntico** ao já existente para o PreSales, não uma estrutura nova. **Mesma pendência cross-project**: nada disso existe ainda no CMSaaS para o CMCRM.

**Fechado — modelo híbrido de WhatsApp:** ver doc 01 §12.1 ("Modelo híbrido de números") — número de equipe para novos contatos + número pessoal por vendedor para contas em carteira, ambos via Cloud API oficial, sem transferência automática entre os dois.

**Fechado — editor de perfis de acesso:** Usuários e equipes ganha uma tela de gestão de permission sets (perfis de acesso configuráveis), não só lista de usuários.

**Fechado — visibilidade de custo de IA:** IA → Visão geral ganha detalhamento de custo por execução/agente e uma projeção do gasto até o fim do mês, não só percentual da franquia.

**Gaps adicionais observados (não decididos, apenas sinalizados a pedido do usuário):**
- Não há hoje uma tela de faturas/histórico de faturamento na Administração — pode ficar inteiramente no CMSaaS (consistente com a decisão de planos/preços em §8/9) ou precisar de um espelho de leitura no CMCRM; não decidido.
- LGPD: exportação/anonimização de dados (doc 01 §15.3) ainda não tem uma tela de autoatendimento na Administração — hoje é só uma jornada (doc 03 Jornada 26, "Exportação e encerramento"); vale decidir se isso também aparece como ação direta em Privacidade e retenção.

### 2.18 Gate C aprovado

**Gate C aprovado pelo proprietário do produto em 28/07/2026.** As 11 telas exigidas pelo doc 00 §4 têm wireframe de alta fidelidade aprovado:

| Tela | Arquivo |
|---|---|
| Sistema de Design v0.1 | `design/design-system-v1.html` |
| App Shell + Meu Dia | `design/app-shell-meu-dia-v1.html` |
| Comunicações | `design/comunicacoes-v1.html` |
| Empresas + Empresa 360 | `design/empresas-v1.html` |
| Oportunidades + Oportunidade 360 | `design/oportunidades-v1.html` |
| Reuniões + Aprovações | `design/reunioes-aprovacoes-v1.html` |
| Administração + Setup | `design/administracao-setup-v1.html` |

Gaps sinalizados mas não decididos (backlog, não bloqueiam o Gate C): tela de faturas/histórico de faturamento; ação de autoatendimento para exportação/anonimização LGPD em Privacidade e retenção. Pendências cross-project acumuladas (fora do escopo do CMCRM, todas no repositório do CMSaaS): roadmap, planos/preços, dados de organização/assinatura, diagnóstico (push para o CDC) — ver §1.4, §2.9, §2.17.

**Próximo passo pela governança (doc 00):** Gate D — protótipo navegável (doc 05), seguido dos spikes técnicos obrigatórios (Gate E, doc 06 §22) antes do PRD executável.

### 2.19 Decisões de escopo pós-Gate D — gap analysis TwentyCRM (04/08/2026)

Com o Gate D tecnicamente completo, foi feito um gap analysis comparando o CMCRM (Release 1 especificado + protótipo construído) com o TwentyCRM (CRM open-source instalado em paralelo em `cmcrm-dev-01` para referência), com o objetivo de identificar o que falta para o CMCRM ficar operacional com paridade ampla de funcionalidades. Cinco decisões de escopo foram fechadas com o proprietário do produto:

**Fechado — automação leve fora dos 7 agentes de IA:** regras determinísticas leves cobrem casos críticos (ex.: reatribuição de lead sem contato há X dias, alerta de SLA), mantendo-os previsíveis e auditáveis; os 7 agentes de IA cobrem o restante (qualificação, priorização, recomendações). Afeta o desenho do spike de AI runtime (doc 06 §22).

**Fechado — profundidade de sync de e-mail/calendário:** inbox completo via IMAP/SMTP (não só agenda/reuniões), nos moldes do TwentyCRM. É o spike de integração mais pesado dos cinco; implica decisão de retenção/criptografia de e-mail a fechar durante o spike, reaproveitando o framework de SLA/RPO/RTO já definido para o PreSales (ver §1, decisão de SLA/RPO/RTO).

**Fechado — estratégia de API/integrações:** além da integração obrigatória com o PreSales Compliance Platform, o CMCRM pode ter outras integrações menores no futuro — mas toda a governança (ativação, limites, credenciais) fica centralizada no CMSaaS, mesmo padrão já usado para planos, CDC e roadmap do PreSales (ver §1.4, §2.17). **Nova pendência cross-project (5ª, soma-se às de §1.4/§2.9/§2.17):** o CMSaaS também deve centralizar a governança de custo/token de IA e a escolha do melhor modelo por tipo de tarefa para o CMCRM, mesmo modelo já usado para o PreSales — permite bilhetar uso de tokens. Nenhuma das 5 pendências cross-project existe ainda do lado do CMSaaS.

**Fechado por precedente (não é decisão nova) — auditoria/observabilidade:** logs/vulnerabilidades seguem via push para o CDC do CMSaaS, mesma lógica do PreSales (já registrado em §2.17). Trilha de auditoria de negócio (quem mudou o quê num registro) é tarefa padrão do spike de banco (Postgres + RLS), não uma decisão de arquitetura à parte.

**Fechado — busca global entre entidades:** busca full-text avançada (Postgres FTS + pg_trgm + unaccent, já baseline no doc 06) entra na Release 1 desde o início, não uma busca simples — sem custo incremental de stack, já que a busca full-text já era a escolha candidata do doc 06.

**Premissa operacional adicional (04/08/2026):** tudo que for possível deve rodar no backend, para que nenhuma tarefa se perca se o frontend for atualizado ou a sessão reiniciar. Reforça (não substitui) o princípio Backend-first workflows já registrado no doc 06 §3.3 — vale como critério explícito de aceite para os spikes de AI runtime, Temporal, e as integrações de e-mail/calendário/WhatsApp: nenhuma execução longa pode depender da aba do navegador permanecer aberta.

Relatório completo do gap analysis (matriz de paridade TwentyCRM x CMCRM, priorização dos gaps) mantido fora deste documento, como registro de sessão.

## 3. Registro de alterações

| Versão | Data | Alteração |
|---|---|---|
| 0.1 | 28/07/2026 | Início do registro; 7 de 13 decisões do doc 01 §21 fechadas ou com recomendação registrada |
| 0.2 | 28/07/2026 | Planos/preços/limites fechados (gestão via CMSaaS, modelo PreSales); pesquisa externa de empresas fechada (Receita Federal + integrações configuráveis); WhatsApp fechado (Cloud API direta); SLA/RPO/RTO fechado (reaproveita framework PreSales); Propostas: integração bidirecional com PreSales Compliance Platform fechada como novo requisito; assinatura eletrônica ainda em aberto (recomendação registrada: fora da Release 1) |
| 0.3 | 28/07/2026 | Assinatura eletrônica confirmada fora da Release 1. Novo requisito de governança: CMCRM precisa de sistema de roadmap dentro do CMSaaS, idêntico ao do PreSales (§1.4) — pré-requisito de implementação em CMSaaS, fora do escopo desta sessão. **As 13 decisões do doc 01 §21 estão todas fechadas.** |
| 0.4 | 28/07/2026 | Validação formal do Gate B realizada: itens do doc 02 §24 reclassificados (maioria já resolvida por precedência normativa), 2 decisões novas fechadas (visibilidade de menu via permission sets, grupos de menu abertos por padrão), checklist estrutural completo sem lacunas críticas. Gate B pronto para aprovação formal do proprietário do produto. |
| 0.5 | 28/07/2026 | Gate B aprovado formalmente. Iniciado Gate C: Sistema de Design v0.1 publicado (`design/design-system-v1.html`). Ajuste de densidade pedido pelo proprietário do produto: tipografia geral reduzida (dentro das faixas já documentadas) e linha de tabela reduzida para 36–40px (fora da faixa antes documentada — doc 04 §2.1 atualizado). |
| 0.6 | 28/07/2026 | As 11 telas do Gate C construídas e aprovadas: App Shell+Meu Dia, Comunicações, Empresas+Empresa 360 (com SOW/poder de compra/hierarquia), Oportunidades+Oportunidade 360 (funil de 7 etapas), Reuniões+Aprovações, Administração+Setup (dados do CMSaaS, perfis de acesso, custo de IA, WhatsApp híbrido, diagnóstico via CDC). Regra de responsividade obrigatória elevada a governança (doc 00 regra 16). **Gate C aprovado.** |
| 0.7 | 04/08/2026 | Gate D tecnicamente completo. Gap analysis CMCRM x TwentyCRM: 5 decisões de escopo fechadas (automação leve, sync de e-mail completo, governança de API/integrações e custo de IA no CMSaaS, auditoria via CDC, busca full-text). Nova pendência cross-project (5ª): governança de custo/token de IA no CMSaaS. Premissa operacional backend-first reforçada para os spikes do Gate E. |
