import { createHash } from "node:crypto";
import { abrirCampo, COLUNAS_CIFRADAS, lerTexto } from "./message-crypto.js";
import { sql, type Transaction } from "kysely";
import type { Database } from "./types.js";
/**
 * Contrato do arquivo de exportação de dados do tenant (Fase 1 do doc 14 §2 item 5 — até
 * aqui só existia IMPORT de CSV, nenhuma saída).
 *
 * A ordem de `EXPORTED_TABLES` é a ordem de CRIAÇÃO das tabelas nas migrations, que é
 * topologicamente válida para as chaves estrangeiras — reimportar seguindo esta lista de cima
 * para baixo nunca esbarra numa FK cujo destino ainda não existe. A única circularidade real
 * (`users.team_id`/`users.permission_profile_id` apontam para tabelas criadas DEPOIS de
 * `users`) é resolvida pelo importador em duas fases, não mexendo nesta ordem.
 */
export const EXPORTED_TABLES = [
  "organizations",
  "users",
  "teams",
  "permission_profiles",
  "companies",
  "people",
  "company_people",
  "pipelines",
  "stages",
  // 0174: o catálogo entra antes de `opportunities`, que o referencia.
  "verticals",
  "subverticals",
  "opportunities",
  "opportunity_stage_history",
  "opportunity_win_dates",
  "leads",
  "sla_events",
  "activities",
  "tasks",
  "communications",
  "communication_messages",
  "communication_message_attachments",
  "documents",
  // Texto lido dos arquivos (o índice da IA fica de fora, em EXCLUDED_COLUMNS).
  "document_chunks",
  "meetings",
  "products",
  "proposals",
  "proposal_items",
  "approvals",
  "approval_items",
  "ai_agent_settings",
  "ai_runs",
  "ai_knowledge_entries",
  "ai_memory_entries",
  "audit_log",
  "economic_groups",
  "economic_group_key_people",
  // 0218: foto de pessoa, empresa e grupo (todos acima).
  "record_photos",
  "calendar_events",
  "sales_targets",
  "report_definitions",
  "ai_saved_analyses",
  "copilot_conversations",
  "copilot_messages",
  "notifications",
  "data_retention_policies",
  "data_subject_requests",
  /**
   * Fase 3 do doc 14 — configuração de tenant criada nesta fase. **Precisa** sair no export: um
   * tenant restaurado sem `approval_tiers` cai exatamente no estado que a Fase 3 corrigiu (teto de
   * auto-aprovação 0, nenhuma alçada decidível), e sem `taxonomy_terms` as listas de escolha da
   * interface nascem vazias.
   *
   * A ordem aqui é a de CRIAÇÃO nas migrations (é a ordem em que o importador insere, respeitando
   * as FKs): `approval_tiers` e `taxonomy_terms` vêm de 0042/0043, e `organization_holidays` de
   * 0041 — todas dependem só de `organizations`, que é a primeira da lista.
   */
  "organization_holidays",
  "approval_tiers",
  "taxonomy_terms",
  "notification_templates",
  /**
   * Fase 4 do doc 14 — enriquecimento. Os dois **precisam** sair no export, e por motivos
   * diferentes:
   *
   * - `company_enrichment_fields` é a proveniência por campo E a marca de edição manual
   *   (`is_manual`). Um tenant restaurado sem ela perderia justamente o que a fase construiu:
   *   o primeiro re-enriquecimento sobrescreveria todo trabalho manual do cliente, porque nada
   *   mais diria que aqueles campos foram digitados por gente.
   * - `enrichment_runs` é o histórico de consumo pago. É a prova de quanto foi gasto e quando —
   *   dado do cliente, não telemetria da instalação.
   *
   * Ordem de criação (migration 0050): `enrichment_runs` primeiro, porque
   * `company_enrichment_fields.enrichment_run_id` referencia ela.
   */
  "enrichment_runs",
  "company_enrichment_fields",
  /**
   * Doc 14 Fase 5 (escopo 5). **Exportada, não excluída como "derivada"** — e a distinção
   * importa: um agregado derivado só pode ser descartado quando é RECALCULÁVEL, como
   * `document_chunks`, que se refaz a partir dos documentos. Este não é: ninguém consegue
   * saber, depois do fato, quantas oportunidades estavam sem próxima ação no dia 10. Excluir
   * apagaria permanentemente a série histórica do cliente no primeiro restore.
   *
   * Não carrega credencial (só contadores) nem dado pessoal (nenhum id de pessoa, só números).
   *
   * ⚠ A lista do importador (`packages/db/scripts/import-tenant-export.ts`) é uma cópia
   * deliberada desta, e o checksum é serializado na ORDEM dela: tabela nova só aqui faz o
   * importador recusar o arquivo como "corrompido em trânsito".
   */
  "pipeline_health_snapshots",
  /**
   * Fase 6 do doc 14. As oito tabelas novas são **dado do cliente**, e nenhuma carrega
   * credencial:
   *
   * - `account_intelligence_snapshots` é análise de IA **paga** pelo cliente. Regenerar custa
   *   dinheiro de verdade — excluir como "derivada" faria o restore chegar com a aba
   *   Inteligência vazia e uma fatura nova pela frente.
   * - `account_health_snapshots` segue a mesma regra já escrita para
   *   `pipeline_health_snapshots`: agregado **não recalculável**. Ninguém consegue saber depois
   *   do fato quantos contatos aquela conta tinha no dia 10.
   * - `account_visits` é o marco de "o que mudou desde sua última visita". Sem ele, todo usuário
   *   volta do restore com o digest zerado.
   * - `user_ui_preferences` e `daily_briefings` são, respectivamente, a tela que o usuário
   *   montou e o briefing pago do dia.
   * - `ai_analysis_threads`/`ai_analysis_turns`/`ai_analysis_schedules` são o trabalho analítico
   *   do cliente: conversas, resultados e o que ele deixou agendado.
   *
   * ⚠ Ordem importa por causa das FKs: `ai_runs`, `users` e `companies` já vieram acima;
   * `ai_analysis_turns` depende de `ai_analysis_threads`, que vem logo antes dela.
   *
   * ⚠ A lista do importador (`packages/db/scripts/import-tenant-export.ts`) é uma cópia
   * deliberada desta, e o checksum é serializado na ORDEM dela — tabela nova só aqui faz o
   * importador recusar o arquivo como "corrompido em trânsito".
   */
  "account_intelligence_snapshots",
  "account_health_snapshots",
  "account_visits",
  "user_ui_preferences",
  "daily_briefings",
  "today_digest_preferences",
  "ai_analysis_threads",
  "ai_analysis_turns",
  "ai_analysis_schedules",
  /**
   * Fase 7 do doc 14 (migration 0057). `account_objections` é dado de NEGÓCIO real (a mesma
   * classe de `communications`/`meetings` — percepção real do cliente, capturada por IA ou à
   * mão) e entra na exportação; `ai_action_undo_log` é trilha OPERACIONAL da própria automação
   * (mesma classe de `job_runs`, mas com `organization_id` — por isso vai para
   * `EXCLUDED_TABLES_REASON` abaixo em vez de simplesmente não ter FK de organização) e fica de
   * fora — um tenant restaurado sem ela só perde a capacidade de desfazer ações de IA já
   * antigas, nunca dado do negócio.
   *
   * ⚠ A lista do importador (`packages/db/scripts/import-tenant-export.ts`) é uma cópia
   * deliberada desta, e o checksum é serializado na ORDEM dela: tabela nova só aqui faz o
   * importador recusar o arquivo como "corrompido em trânsito".
   */
  "account_objections",
  /**
   * Doc 14 Fase 7 (migration 0058) — integração Read.ai. Dado de NEGÓCIO real (resumo,
   * transcrição, participantes de reunião recebida via webhook), mesma classe de `meetings`/
   * `account_objections` — entra na exportação. Vem DEPOIS de `meetings`/`companies`/
   * `opportunities`/`users` (todas já mais acima nesta lista) e depois de `account_objections`
   * por ser a tabela nova mais recente, respeitando a ordem de criação das migrations.
   *
   * ⚠ A lista do importador (`packages/db/scripts/import-tenant-export.ts`) é uma cópia
   * deliberada desta, e o checksum é serializado na ORDEM dela: tabela nova só aqui faz o
   * importador recusar o arquivo como "corrompido em trânsito".
   */
  "readai_meetings",
  /**
   * Doc 14 Fase 7 (migration 0061) — deduplicação assistida. Diferente de `ai_action_undo_log`
   * (excluída abaixo, trilha puramente operacional), `entity_merges.loser_snapshot` é a linha
   * INTEIRA de um registro de negócio real (empresa ou pessoa) apagado pelo merge — é a única
   * cópia que existe depois do `delete`. Excluir esta tabela da exportação quebraria o princípio
   * inegociável desta fase ("nunca apague um registro sem conseguir recriá-lo depois") no
   * primeiro ciclo de export→reimport: o tenant reimportado perderia para sempre a capacidade de
   * desfazer merges antigos, mesmo que `POST /entity-merges/:id/undo` continue existindo. Entra
   * na exportação como dado de negócio, por último (tabela mais recente) — `winner_id`/
   * `loser_id` são `uuid` sem FK declarada (o perdedor não existe mais), então não há ordem de
   * dependência a respeitar além de vir depois de `companies`/`people`/`users` (já acima).
   *
   * ⚠ A lista do importador (`packages/db/scripts/import-tenant-export.ts`) é uma cópia
   * deliberada desta, e o checksum é serializado na ORDEM dela: tabela nova só aqui faz o
   * importador recusar o arquivo como "corrompido em trânsito".
   */
  "entity_merges",
  /**
   * Fase 0 do doc 20 (migration 0068) — a trilha das decisões de promoção de autonomia. Entra
   * na exportação pelo mesmo critério de `ai_agent_settings` (que já está nesta lista): é
   * CONFIGURAÇÃO de governança do tenant, decidida por uma pessoa da organização, e um tenant
   * restaurado sem ela perderia o registro de por que a IA age sozinha em determinado tipo de
   * ação — junto da evidência numérica que sustentou cada aval. Vem por último, respeitando a
   * ordem de criação das migrations.
   *
   * ⚠ A lista do importador (`packages/db/scripts/import-tenant-export.ts`) é uma cópia
   * deliberada desta, e o checksum é serializado na ORDEM dela: tabela nova só aqui faz o
   * importador recusar o arquivo como "corrompido em trânsito".
   */
  "ai_autonomy_promotions",
  /**
   * F2 do doc 16 (migration 0074) — a Demanda de pré-vendas e os documentos que ela declarou.
   *
   * Dado de NEGÓCIO do tenant, e não trilha operacional: a demanda é o pedido que o vendedor fez,
   * com a ficha que ele confirmou e o retrato comercial que viajou. Um tenant restaurado sem ela
   * perderia o histórico de tudo o que já foi enviado ao pré-vendas — inclusive o `demand_ref`,
   * que é o endereço pelo qual o outro produto conhece cada pedido. Vem depois de `opportunities`
   * e `companies` (ambas mais acima) porque referencia as duas, e por último entre si:
   * `presales_demand_documents` tem FK para `presales_demands`.
   *
   * `platform_presales_pair` NÃO entra, e está em `EXCLUDED_TABLES_REASON`: é a chave do par,
   * cifrada, da INSTALAÇÃO inteira — a mesma classe de `integration_connections`.
   *
   * ⚠ A lista do importador (`packages/db/scripts/import-tenant-export.ts`) é uma cópia
   * deliberada desta, e o checksum é serializado na ORDEM dela: tabela nova só aqui faz o
   * importador recusar o arquivo como "corrompido em trânsito".
   */
  "presales_demands",
  "presales_demand_documents",
  /**
   * F3 do doc 16 (migration 0075) — o RETORNO: a timeline da demanda e o retrato do projeto
   * vinculado do lado do PreSales.
   *
   * Dado de NEGÓCIO do tenant, pela mesma razão da demanda logo acima: são os marcos, os riscos
   * técnicos, o escopo e a POC que sustentam a leitura do vendedor sobre o que o pré-vendas fez —
   * um tenant restaurado sem eles teria o pedido e nenhuma história dele. Vêm depois de
   * `presales_demands`, das quais as duas dependem por FK.
   *
   * `presales_inbound_idempotency` NÃO entra, e está em `EXCLUDED_TABLES_REASON`: é a memória de
   * quais mensagens já foram processadas, útil enquanto o par está de pé e sem sentido nenhum num
   * tenant restaurado — restaurá-la faria o CRM recusar, como "repetida", uma mensagem que o
   * outro lado ainda vai mandar.
   */
  "presales_demand_events",
  "presales_demand_project_state",
  /**
   * F4 do doc 16 (migration 0076) — a proveniência da proposta e a TRILHA DE VALOR.
   *
   * As duas são dado de negócio, e a trilha é o caso mais forte da lista: a D21 decidiu que o
   * valor vindo do Pre-Sales SOBRESCREVE o da oportunidade justamente porque haveria um rastro. Um
   * tenant restaurado com os valores atuais e sem a trilha teria os números e nenhuma explicação
   * para eles — e perderia, de vez, o histórico de que sai o KPI de estimativa contra realidade.
   *
   * Depois de `proposals`, `opportunities` e `presales_demands`, das quais dependem por FK.
   */
  "presales_proposal_provenance",
  "opportunity_value_trail",
  /**
   * F7 do doc 16 (migration 0078) — o pedido de cancelamento de uma demanda, com quem pediu, quem
   * era o LÍDER DIRETO na época e o veredito dele (D18). Entra no fim porque a ordem desta lista é
   * a de CRIAÇÃO das tabelas, e porque ela referencia `presales_demands`, `opportunities` e
   * `users` — todas acima.
   *
   * ⚠ A lista do importador (`packages/db/scripts/import-tenant-export.ts`) é uma cópia
   * deliberada desta, e o checksum é serializado na ORDEM dela: tabela nova só aqui faz o
   * importador recusar o arquivo como "corrompido em trânsito".
   */
  "presales_demand_cancellations",
  /**
   * F2 do programa CMCRM (migration 0079) — vínculo pessoa↔oportunidade da aba Stakeholders.
   * Dado de NEGÓCIO real do tenant (quem é decisor/influenciador/patrocinador NESTE negócio,
   * com quem confirmou e quando) — mesma classe de `company_people`/`opportunity_stage_history`,
   * já exportadas. Um tenant restaurado sem ela perderia o mapeamento de stakeholders de toda
   * oportunidade aberta, sem possibilidade de recalcular (confirmação é ação humana, não
   * derivada). Por último: é a migration mais recente e referencia `opportunities`/`people`/
   * `users` — todas já acima nesta lista.
   *
   * ⚠ A lista do importador (`packages/db/scripts/import-tenant-export.ts`) é uma cópia
   * deliberada desta, e o checksum é serializado na ORDEM dela: tabela nova só aqui faz o
   * importador recusar o arquivo como "corrompido em trânsito".
   */
  "opportunity_stakeholders",
  /**
   * F3 do programa CMCRM (migration 0080) — vínculo produto↔oportunidade da aba Produtos,
   * rascunho/pré-proposta informal. Dado de NEGÓCIO real do tenant (quantidade, preço estimado,
   * observações e, quando promovido, qual Proposta real nasceu dali) — mesma classe de
   * `opportunity_stakeholders`, já exportada. Por último entre as duas: referencia
   * `opportunities`/`products`/`proposals`/`users`, todos já acima nesta lista.
   *
   * ⚠ A lista do importador (`packages/db/scripts/import-tenant-export.ts`) é uma cópia
   * deliberada desta, e o checksum é serializado na ORDEM dela: tabela nova só aqui faz o
   * importador recusar o arquivo como "corrompido em trânsito".
   */
  "opportunity_products",
  /**
   * F3 do programa CMCRM (migration 0080) — vínculo produto↔empresa da aba Produtos da Empresa
   * 360, puro registro/histórico de relacionamento (nunca promove a Proposta). Mesmo racional de
   * `opportunity_products` acima; entra por último por ser a mais recente das duas.
   */
  "company_products",
  /**
   * F5 (mensageria interna Comercial↔PreSales, migration 0081) — a thread por Oportunidade, as
   * mensagens e os anexos. Dado de NEGÓCIO real do tenant (conteúdo trocado com o Pré-vendas
   * sobre a oportunidade), mesma classe de `communications`/`communication_messages`/
   * `communication_message_attachments` acima — um tenant restaurado sem eles perderia a
   * conversa inteira. `opportunity_message_attachments` entra igual a `documents` (metadata +
   * `storage_key`, não derivado): não é reprocessável a partir de outra tabela, diferente de
   * `document_chunks` (excluído abaixo). Ordem de criação: threads → messages → attachments.
   *
   * ⚠ A lista do importador (`packages/db/scripts/import-tenant-export.ts`) é uma cópia
   * deliberada desta, e o checksum é serializado na ORDEM dela: tabela nova só aqui faz o
   * importador recusar o arquivo como "corrompido em trânsito".
   */
  "opportunity_message_threads",
  "opportunity_messages",
  "opportunity_message_attachments",
  /**
   * F3 do doc 17 (migration 0083) — a política de senha da organização. ENTRA na exportação, e a
   * razão é o que aconteceria se não entrasse: um tenant restaurado sem esta linha volta ao padrão
   * de fábrica (12, número, especial), e uma organização que tinha escolhido 20 caracteres com
   * maiúscula obrigatória seria AFROUXADA em silêncio — ninguém recebe aviso de que a regra
   * mudou, e a primeira senha fraca aceita é a prova.
   *
   * É CONFIGURAÇÃO decidida por uma pessoa da organização, mesma classe de `ai_agent_settings` e
   * `ai_autonomy_promotions`, já nesta lista — e não carrega credencial nenhuma: são sete
   * booleanos e inteiros. O histórico de senhas antigas, esse sim material de senha, não existe
   * neste produto e, quando existir (F4), fica de FORA por escrito.
   *
   * Por último, respeitando a ordem de criação; referencia `organizations` e `users`, ambas acima.
   *
   * ⚠ A lista do importador (`packages/db/scripts/import-tenant-export.ts`) é uma cópia
   * deliberada desta, e o checksum é serializado na ORDEM dela: tabela nova só aqui faz o
   * importador recusar o arquivo como "corrompido em trânsito".
   */
  "password_policies",
  /**
   * Ordem do dono, 23/09/2026 (migration 0086) — a sugestão de enriquecimento da OPORTUNIDADE por IA (ou,
   * desde a 0087, por fato público da Receita via BrasilAPI). Dado de NEGÓCIO do tenant, não
   * trilha operacional: `field`/`value` são o conteúdo extraído de um documento real do
   * cliente, e `status` é a decisão humana de aceitar ou rejeitar aquela sugestão — perder isso
   * num restore apagaria tanto o que a IA leu do edital quanto o que o vendedor já decidiu
   * sobre aquilo. Por último, respeitando a ordem de criação; referencia `organizations`,
   * `opportunities`, `documents` e `users`, todas já acima nesta lista.
   *
   * ⚠ A lista do importador (`packages/db/scripts/import-tenant-export.ts`) é uma cópia
   * deliberada desta, e o checksum é serializado na ORDEM dela: tabela nova só aqui faz o
   * importador recusar o arquivo como "corrompido em trânsito".
   */
  "opportunity_enrichment_suggestions",
  /**
   * U-CRMB-22 onda 1 (CMCRM-050, migrations 0110-0112) — campo personalizado configurado pelo
   * cliente. Dado de NEGÓCIO real do tenant (a definição é a configuração que ele fez, o valor
   * é o que ele preencheu em cada registro): um tenant restaurado sem elas perderia tanto a
   * estrutura dos campos que criou quanto todo valor já preenchido, sem possibilidade de
   * recalcular (não é derivado de nada). Por último, respeitando a ordem de criação; definições
   * antes de opções (`custom_field_options.field_definition_id` referencia a definição) antes
   * de valores (`custom_field_values` referencia as duas).
   *
   * ⚠ A lista do importador (`packages/db/scripts/import-tenant-export.ts`) é uma cópia
   * deliberada desta, e o checksum é serializado na ORDEM dela: tabela nova só aqui faz o
   * importador recusar o arquivo como "corrompido em trânsito".
   */
  "custom_field_definitions",
  "custom_field_options",
  "custom_field_values",
  /**
   * CMCRM-050, D-AUTOMACOES (dono 09/11/2026, migrations 0113/0114) — o motor de automações
   * (gatilho + condição + ação, e o outbox que a executa).
   *
   * `automation_rules` é CONFIGURAÇÃO decidida por uma pessoa da organização, mesma classe de
   * `ai_agent_settings`/`password_policies`/`ai_autonomy_promotions`, já nesta lista: um tenant
   * restaurado sem ela perde toda regra de automação configurada, sem possibilidade de
   * recriar.
   *
   * `automation_runs` NÃO é trilha puramente operacional como `ai_action_undo_log` (excluída
   * abaixo): das 5 ações, só 3 (`criar_tarefa`/`notificar`/`preencher_campo`) deixam rastro em
   * outra tabela já exportada (`tasks`/`notifications`/`custom_field_values`) — as 2 EXTERNAS
   * da onda 3 (`enviar_email`/`chamar_webhook`) não gravam em NENHUMA tabela de negócio
   * (`infra/temporal/src/automations/actions.ts`: comentário explícito de que não tocam
   * `communication_messages`). `result` é a ÚNICA cópia de para qual endereço um e-mail foi
   * enviado (`to`, dado pessoal de contato) e de se um webhook disparou — perder isso no
   * restore apaga, sem possibilidade de recalcular, a prova de uma notificação externa já
   * saída do sistema.
   *
   * Por último, respeitando a ordem de criação; `automation_runs` referencia `automation_rules`,
   * que vem antes dela nesta lista.
   *
   * ⚠ A lista do importador (`packages/db/scripts/import-tenant-export.ts`) é uma cópia
   * deliberada desta, e o checksum é serializado na ORDEM dela — tabela nova só aqui faz o
   * importador recusar o arquivo como "corrompido em trânsito".
   */
  "automation_rules",
  "automation_runs",
  /**
   * CRM-FINAL3 (migration 0153) — o histórico do documento da proposta do Pre-Sales: cada
   * documento substituído na mesma versão, com nome, tipo, tamanho, sha256 e `storage_key` do
   * arquivo anterior. É dado do cliente (prova de qual arquivo foi entregue antes), mesma classe de
   * `presales_proposal_provenance`, de que depende por FK. Só metadados: o arquivo fica no disco,
   * como em `documents` e `opportunity_message_attachments`.
   *
   * Por último, e com a mesma cópia na lista do importador (checksum serializado na ordem).
   */
  "presales_proposal_document_history",
  /**
   * CMPEX F7 (migrations 0162/0163) — dado do cliente: o vínculo oportunidade ganha -> projetos do
   * CMPEX e o LIVRO append-only dos aditivos (delta assinado, por evento). Perder o livro num restore
   * apagaria a receita líquida de aditivos sem como recalcular. Por último, e com a mesma cópia na
   * lista do importador (checksum serializado na ordem); ambos dependem de `opportunities`.
   */
  "opportunity_cmpex_projects",
  "opportunity_addendum_ledger",
  // Porte L1 (0188 a 0192), no fim e na mesma ordem do importador: o certame antes de quem o usa.
  "bids",
  "bid_origins",
  "bid_lots",
  "bid_leads",
  "bid_doubts",
  "radar_profiles",
  "radar_tracks",
  "radar_pending",
  "radar_entries",
  "radar_versions",
  "radar_pdf_imports",
  "supplier_inbox",
  "supplier_events",
  // L9 (0270): dependem do certame, do lead e da oportunidade.
  "bid_merges",
  "bid_reminders",
  "bid_lot_values",
  "bid_forecasts",
  "supplier_isolated",
] as const;

export type ExportedTable = (typeof EXPORTED_TABLES)[number];

/**
 * O que fica DE FORA, e por quê — a exportação é do dado do cliente, não de um backup físico
 * do banco:
 *
 * - `integration_connections`, `integration_watches`, `integration_custom_email_connections`,
 *   `integration_calendar_connections`: guardam credencial OAuth/IMAP cifrada. Um arquivo de
 *   exportação sai do perímetro do sistema por definição (o cliente baixa e leva embora);
 *   colocar segredo de acesso a caixa de e-mail dentro dele transformaria o recurso de
 *   portabilidade num vazamento de credencial. Reconectar integração é passo manual do
 *   restore, e está documentado no manifesto.
 * - `job_runs`, `platform_installation_status`: dados da INSTALAÇÃO, não do tenant (nem têm
 *   `organization_id`).
 */
export const EXCLUDED_TABLES_REASON: Record<string, string> = {
  ai_budget_reservations:
    "reservas de saldo de IA (migration 0193): o saldo e a cobrança são da instalação de origem e não continuam num restore",
  ai_execution_calls:
    "contador de chamadas de IA por execução do Temporal (migration 0185): a execução pertence à instalação de origem e não continua num restore",
  tenant_exports:
    "controle dos pedidos de exportação desta instalação (migration 0181); aponta para arquivo temporário que não viaja",
  vertical_catalog_state:
    "controle do envio da lista de verticais ao CMPCP (migration 0174): versão e último envio pertencem à instalação; a importação do catálogo recria a versão",
  cmpex_outbox:
    "fila de entrega de eventos de venda ao CMPEX (CMPEX F7, migration 0161): estado de entrega da instalação de origem, com bytes já enviados; num restore o CMPEX relê o retrato pela rota de snapshot, e reenviar eventos antigos criaria revisões fora de ordem",
  chaves_de_criacao:
    "controle de um dia contra a criação repetida (0309): só identificadores; não tem uso num restore",
  presales_envio_falhas:
    "aviso do que está falhando agora nos envios desta instalação (quais processos viram, e até quando vale); o worker recria sozinho, e restaurado mostraria falha que já passou",
  presales_update_sends:
    "fila de envio de atualizações ao CMPCP desta instalação (0302): restaurá-la reenviaria retrato velho",
  retention_file_queue:
    "arquivos que a retenção ainda vai apagar do armazenamento desta instalação (migration 0295)",
  document_reviews:
    "rascunho de revisão privado do autor (0189), sem decisão comercial; fica no banco da instalação",
  team_letters:
    "correspondência privada da equipe (0192), cifrada com a chave da instalação; só os participantes leem (R11-06)",
  pair_erasure_notices:
    "avisos de esquecimento trocados com o CMPCP desta instalação (0290): fila e decisões ficam no banco dela",
  team_groups:
    "grupos de conversa privada da equipe (0240): acompanham a correspondência, que não viaja",
  team_group_members:
    "quem está em cada grupo da equipe (0240): acompanha a correspondência, que não viaja",
  cmpex_opportunity_revisions:
    "contador de revisão do outbox do CMPEX (CMPEX F7, migration 0161): par do outbox excluído acima; restaurar só o contador faria a revisão seguinte divergir do que o CMPEX já recebeu",
  audit_chain_head:
    "cabeça da cadeia de hashes da trilha (CRM-CADEIA, migration 0158): pertence à instalação; a importação reencadeia as linhas no destino",
  audit_chain_tombstone:
    "lápides de eliminação por retenção/titular da cadeia da trilha (CRM-CADEIA, migration 0158): rastro da instalação de origem, sem dado do cliente",
  owner_backfill_log:
    "registro da correção única de donos (CRM-B3, migration 0146): ids para desfazer, sem dado do cliente; não se restaura",
  erasure_mask_terms:
    "o que a ocultação da trilha procura enquanto há troca aberta (0297); identificadores que se está apagando",
  erasure_text_jobs:
    "estado do esquecimento em andamento; guarda por pouco tempo os identificadores que se está apagando",
  erasure_demand_envelopes:
    "derivada do esquecimento: cópia já limpa do envelope, aplicada na entrega da demanda",
  erasure_value_trail_scrub:
    "fila transitória da eliminação do titular (AUD14): texto já trocado à espera do worker; esvazia sozinha",
  integration_connections: "contém credencial cifrada de integração",
  integration_watches: "contém estado de credencial de integração",
  integration_custom_email_connections: "contém credencial cifrada de e-mail",
  integration_calendar_connections: "contém credencial cifrada de calendário",
  /**
   * `ai_credentials` foi REMOVIDA na Fase 4 do doc 14 (D11/D17, migration 0072) — não existe
   * mais como tabela, então não aparece mais aqui. A entrada existiu desde a Fase 3, pelo mesmo
   * motivo das outras (ciphertext cifrado com a chave GLOBAL da instalação, fora do perímetro).
   */
  integration_settings: "contém segredo cifrado de integração",
  job_runs: "dado da instalação, não do tenant",
  platform_installation_status: "dado da instalação, não do tenant",
  /**
   * Fase 7 do doc 14 (migration 0057) — trilha operacional de execução de IA (o que permite
   * desfazer uma ação já aprovada), não dado de negócio do tenant. Diferente das linhas acima,
   * ESTA tabela tem `organization_id` (não é dado da instalação) — a exclusão é por natureza do
   * dado (operacional/derivável da própria trilha de `ai_runs`/`approvals`, já exportados), não
   * por falta de escopo de tenant.
   */
  ai_action_undo_log: "trilha operacional de execução de IA, não dado de negócio do tenant",
  /**
   * F2 do doc 16 (migration 0074): a chave do par com o PreSales, cifrada, e o retrato da porta
   * do outro lado. É da INSTALAÇÃO, não do tenant (nem tem `organization_id`) — e é material de
   * credencial, o mesmo motivo que mantém `integration_connections` fora.
   */
  platform_cmpex_pair: "contém a chave do par com o CMPEX, cifrada; é da instalação, não do tenant",
  platform_presales_pair:
    "contém a chave do par com o CMPCP, cifrada; é da instalação, não do tenant",
  /**
   * IAcache (D17, migration 0144): a privada X25519 da instalação e a chave do provedor recebida
   * no envelope offline, ambas cifradas. Material de credencial, da INSTALAÇÃO (sem
   * `organization_id`) — o mesmo motivo de `platform_presales_pair`.
   */
  platform_iacache:
    "contém a privada X25519 e a chave do provedor do modo offline, cifradas; é da instalação, não do tenant",
  /**
   * IAcache (D17, migration 0144): outbox de uso offline a declarar ao CMSaaS. Dado da INSTALAÇÃO
   * (sem `organization_id`), transitório (apagado quando o CMSaaS aceita) e com `actor_ref`
   * (nome legível) que não pode circular num arquivo de tenant.
   */
  ai_offline_outbox:
    "fila transitória de prestação de contas ao CMSaaS, da instalação, não do tenant",
  /**
   * F3 do doc 16 (migration 0075): a memória de quais mensagens da porta já foram processadas.
   * Tem `organization_id` — a exclusão é pela NATUREZA do dado, não por falta de escopo: uma
   * chave de idempotência restaurada faria o CRM recusar como "repetida" uma mensagem que o
   * outro lado ainda não mandou naquele tenant novo.
   */
  presales_inbound_idempotency:
    "memória de idempotência da porta de entrada, sem sentido fora do par em que foi gravada",
  /**
   * F4 do doc 17 (migration 0084) — o histórico de reuso de senha. Tem `organization_id`, então a
   * exclusão é pela NATUREZA do dado: cada linha é o hash de uma senha que já valeu, ou seja,
   * material de credencial — a mesma classe que mantém `integration_connections` fora, e a mesma
   * regra que o próprio `AuthService` aplica ao nunca devolver esses hashes por rota nenhuma.
   *
   * O que se perde ao restaurar um tenant sem ele: a verificação de reuso começa do zero, e alguém
   * pode repetir uma senha antiga uma vez. É um preço pequeno perto de espalhar hash de senha de
   * toda a organização num arquivo que circula.
   */
  installation_outbound_mail: "indicador da instalação, refeito pelo gatilho ao importar",
  account_access_links: "cada linha é o hash de um link de acesso — material de credencial",
  password_history: "cada linha é o hash de uma senha que já valeu — material de credencial",
  /**
   * F4 do doc 17 (migration 0084) — as sessões abertas. Tem `organization_id`, e a exclusão é
   * dupla: carrega o hash do refresh token (credencial) e é estado EFÊMERO de autenticação.
   * Restaurar sessões de outro momento ressuscitaria acessos que já tinham acabado — pior do que
   * inútil, é o contrário do que o logout prometeu.
   */
  user_sessions: "hash de refresh token e estado efêmero de sessão, não dado do tenant",
  /**
   * F3 do CMIaM (migration 0123, 19/11/2026) — as cinco tabelas `iam_*` da base de integração.
   * Todas têm `organization_id`, e a decisão é tabela a tabela (CMIaM `docs/04` §13). Nenhuma
   * viaja: o que elas guardam é estado de ESTA instalação com ESTE CMIaM, e restaurá-lo num tenant
   * novo ressuscitaria acesso ou abriria uma porta.
   *
   * O que se perde ao restaurar, e o que fazer: o tenant volta em `integration_mode = 'local'` (a
   * ausência de linha vale `local`), sem chave de máquina e sem vínculo. Para voltar ao CMIaM é
   * preciso parear de novo (`cmiam-admin client register` + `cmiam-integration keys add` +
   * `bootstrap-link`). É o comportamento certo: restore nunca religa a integração sozinho.
   */
  iam_integration:
    "interruptor da integração: modo e janela de emergência são do servidor, não do tenant; restore volta em 'local'",
  iam_account_link:
    "liga contas a um CMIaM possivelmente diferente do de origem; restaurar vínculo ressuscitaria acesso gerido — exige novo pareamento",
  iam_machine_key:
    "chave pública de máquina presa a um escopo e cadastrada fora de banda; restaurar abriria a API de máquina com chave que o operador não cadastrou neste servidor",
  iam_machine_jti:
    "memória de replay de token de máquina (até exp + 90 s); estado efêmero, sem sentido fora do processo em que foi gravado",
  iam_applied_operation:
    "memória de idempotência da API de máquina (lease e fencing, 90 dias); restaurada, faria o produto recusar como repetido um pedido que o CMIaM ainda não mandou",
  /** Migration 0125 (M3-1): o login único. Estado efêmero e cópia de chave pública de um CMIaM específico. */
  iam_login_tx:
    "transação de login em voo (state, nonce e verificador PKCE, 10 min); efêmera e só vale no servidor e no navegador que a abriram",
  iam_jwks_cache:
    "cópia do JWKS de um CMIaM específico; restaurada num servidor com outro CMIaM, faria o produto confiar em chave que o pareamento não cadastrou",
  /** Migration 0126 (M3-2): a saída global. Estado desta instalação com este CMIaM, nunca dado do tenant. */
  iam_ended_sid:
    "lista de sid centrais encerrados (retenção curta) deste CMIaM; restaurada, derrubaria ou deixaria passar sessões de outro login central",
  iam_logout_outbox:
    "fila de aviso de saída ao end-session deste CMIaM (24 h); restaurada, reenviaria avisos antigos a um CMIaM possivelmente diferente",
  /** Migration 0129 (C-2a): o verificador de contingência. Credencial derivada, presa ao pepper DESTE servidor. */
  iam_contingency_credential:
    "verificador de senha (HMAC com o pepper deste servidor, arquivo fora do banco); restaurado noutro servidor não confere com nada, e restaurado neste ressuscitaria uma senha que o CMIaM já pode ter trocado",
  /** Migration 0130 (C-3): a fila de reconciliação P06 deste CMIaM. */
  iam_contingency_event:
    "eventos de login de contingência ainda por reconciliar com ESTE CMIaM (id, época, confirmação); restaurados noutro servidor reenviariam itens que o novo CMIaM nunca viu e reviveriam sessões que já caíram",
  /** Migration 0135 (F4, C6): códigos CRM-... e liberações. Derivados do pepper e do CMIaM DESTE servidor. */
  iam_contingency_code:
    "códigos de contingência CRM-... (HMAC do `h` com o pepper deste servidor, uso único); restaurados noutro servidor não conferem com nada, e restaurados neste ressuscitariam códigos já gastos ou regenerados pelo CMIaM",
  iam_temporary_access:
    "liberações temporárias da contingência (HMAC do `grant_code`, validade de minutos, motivo em texto livre); restauradas, ressuscitariam um acesso concedido numa queda que já acabou",
  iam_contingency_limit:
    "contadores de tentativa do login de contingência (hash do identificador, IP e contagem, janela de 15 min); estado efêmero, sem sentido fora do instante em que foi gravado",
  /** Migration 0128 (C-1): a contingência. Estado desta instalação com este CMIaM, nunca dado do tenant. */
  iam_link_state:
    "estado da ligação (sonda, declaração, cursor do feed) com este CMIaM; restaurado, reabriria ou fecharia a contingência com base em observações de outro servidor",
  iam_availability_evidence:
    "evidência de disponibilidade deste CMIaM neste servidor; não descreve nada do tenant restaurado",
  iam_refusal_ledger:
    "recusas duráveis de pessoa deste CMIaM, presas a um cursor e a uma época de identidade; restauradas, bloqueariam ou liberariam contas com base em época que o novo servidor não conhece",
  /** Migration 0134 (F4, C5): os eventos P07 do produto para este CMIaM. */
  iam_event_outbox:
    "fila de eventos P07 (`local_deactivation`, `local_erasure`) para ESTE CMIaM, só ids e códigos; restaurada, reenviaria ao CMIaM (possivelmente outro) desligamentos e eliminações que já foram avisados, e reabriria a origem de um desligamento local de uma conta que o restore já trouxe com o estado dela",
  /** Migration 0132 (F4, C2): o motivo do item parado no repasse de R06. */
  iam_handover_parked:
    "motivo do item parado no repasse de R06 deste CMIaM (só ids e códigos); os itens vivem nas colunas de dono, que já viajam, e restaurar o motivo sem o desligamento que o gerou descreveria uma situação que não existe mais",
};

/**
 * Colunas geradas pelo Postgres, que não podem ser inseridas de volta (`tsvector` calculado).
 * Ficam fora do arquivo para o importador não precisar conhecer exceção nenhuma.
 */
export const EXCLUDED_COLUMNS: Record<string, readonly string[]> = {
  document_chunks: ["embedding"],
  people: ["search_vector"],
  /**
   * CRM-CADEIA (migration 0158) — a cadeia de hashes da trilha (`chain_seq`, `prev_hash`, `row_hash`,
   * `chain_amended`) pertence à instalação de origem: ao importar, o gatilho do `audit_log` encadeia
   * as linhas de novo, na ordem de gravação do destino. Viajar no arquivo só levaria `bytea` que o
   * JSON não representa e hashes que não valem no destino.
   */
  audit_log: ["chain_seq", "prev_hash", "row_hash", "chain_amended"],
  /**
   * F4 do doc 17 (migration 0084) — a coluna de segredo VOLTOU a existir, e é aqui que ela entra,
   * exatamente como o aviso no fim desta lista previa.
   *
   * `users` é exportada com `select *` e passou a carregar `password_hash` (scrypt com salt) de
   * TODA a organização. Um teste de completude que olha tabelas não pega isso: a tabela está
   * legitimamente na exportação, é a coluna que não pode estar. Excluir aqui é a mesma decisão
   * que mantém `password_history` inteira fora — material de senha não viaja num arquivo que
   * circula.
   *
   * O que se perde: um tenant reimportado tem os usuários, e nenhum deles entra até um
   * administrador redefinir a senha (`POST /users/:id/redefinir-senha`) ou o script do master
   * rodar. É o comportamento certo — restaurar um tenant não deve ressuscitar credencial.
   *
   * `password_changed_at` e `must_change_password` FICAM: não são segredo, e sem eles a validade
   * da política trataria toda conta restaurada como vencida (`senhaExpirada` lê nulo como
   * vencida) — o que, aliás, é o comportamento correto para quem volta sem senha.
   */
  users: ["password_hash"],
  // Porte L1: colunas geradas (o banco recalcula na importação) e estado de coleta da instalação.
  bids: ["agency_name_key", "agency_tax_key", "process_key", "number_key"],
  bid_lots: ["lot_key"],
  radar_profiles: ["token", "lease_until", "last_error"],
  radar_tracks: ["token", "lease_until", "last_error"],
  // L10: a chave do conector não viaja; quem reimporta gera outra.
  supplier_inbox: ["connector_key_encrypted", "connector_key_at"],
  /**
   * Achado da revisão de segurança da Fase 1: `organizations` é exportada com `select *` e
   * carregava a chave de API do provedor de LLM do cliente (`ai_byo_api_key_ciphertext`), cifrada
   * com a chave GLOBAL da instalação. Um ciphertext fora do perímetro, com chave mestra reutilizada
   * por toda a instalação, é o risco que motivou excluir `integration_connections`.
   *
   * **Fase 3 do doc 14**: aquela coluna foi REMOVIDA (migration 0040) — as credenciais viraram uma
   * linha por provedor em `ai_credentials`. **Fase 4 (D11/D17, migration 0072)**: `ai_credentials`
   * também foi removida — não sobrou credencial de LLM do cliente em tabela nenhuma deste banco.
   * A entrada aqui deixou de ter alvo e sai, para ninguém ler esta lista e concluir que a proteção
   * continua sendo por coluna: ela não é nem por coluna nem por tabela — o dado não existe mais.
   *
   * ⚠ Se um dia uma coluna de segredo voltar a `organizations`, é aqui que ela entra.
   */
};

/**
 * Achado da migration 0090 (12/10/2026): `audit_log` guarda o segredo DENTRO de um jsonb
 * (`changes->'old'`/`changes->'new'`, uma fotografia da linha inteira da tabela auditada), não
 * numa coluna própria — por isso `EXCLUDED_COLUMNS` acima, que só sabe apagar coluna de topo,
 * não alcança este caso: `audit_log` nunca aparece nele, e não poderia (a chave teria que ser
 * "changes", apagando a trilha inteira, não o segredo).
 *
 * Mesma lista de colunas da 0088/0090 — `users.password_hash`,
 * `integration_connections.{access_token_encrypted,refresh_token_encrypted}`,
 * `integration_watches.client_state_encrypted` — porque é o mesmo trigger genérico
 * (`audit_log_capture()`, migration 0013) que copiava a linha inteira antes de cada uma ganhar
 * a função dedicada. Esta lista é defesa em PROFUNDIDADE: a 0090 já redigiu o histórico
 * gravado até ela; isto aqui cobre qualquer linha que escape por outro caminho (trigger futuro
 * reescrito sem a projeção, coluna sensível nova em tabela já auditada) — um export nunca deve
 * carregar o valor, redigido na origem ou não.
 */
export const AUDIT_LOG_SENSITIVE_KEYS = [
  "password_hash",
  "access_token_encrypted",
  "refresh_token_encrypted",
  "client_state_encrypted",
  // AUD5 (migration 0138): os triggers novos já tiram estas colunas na origem; aqui é a defesa em
  // profundidade do export.
  "password_encrypted",
  "connector_key_encrypted",
  "oauth_state",
] as const;

const AUDIT_LOG_EXPORT_REDACTED_MARKER = "[redigido na exportação]";

/**
 * Formato gravado pelos triggers (`audit_log_capture*()`, migrations 0013/0088): `changes` é
 * sempre `{ old, new }`, cada lado a fotografia da linha (ou `null`, em `insert`/`delete`).
 */
interface AuditLogChanges {
  old?: Record<string, unknown> | null;
  new?: Record<string, unknown> | null;
}

function redactAuditLogSide(
  side: Record<string, unknown> | null | undefined,
): Record<string, unknown> | null | undefined {
  if (!side) return side;
  let redacted: Record<string, unknown> | undefined;
  for (const key of AUDIT_LOG_SENSITIVE_KEYS) {
    if (side[key] !== undefined && side[key] !== null) {
      redacted ??= { ...side };
      redacted[key] = AUDIT_LOG_EXPORT_REDACTED_MARKER;
    }
  }
  return redacted ?? side;
}

/**
 * Aplicada só a `table === "audit_log"` em `DataExportService` — nunca às demais tabelas, que
 * seguem só por `EXCLUDED_COLUMNS`. Troca o VALOR do segredo, nunca remove a chave: o arquivo
 * exportado continua documentando que aquele campo mudou, igual ao padrão da migration 0090
 * para o dado já em repouso no banco.
 */
export function redactAuditLogRow(row: Record<string, unknown>): Record<string, unknown> {
  const changes = row.changes as AuditLogChanges | null | undefined;
  if (!changes) return row;
  const old = redactAuditLogSide(changes.old);
  const next = redactAuditLogSide(changes.new);
  if (old === changes.old && next === changes.new) return row;
  return { ...row, changes: { ...changes, old, new: next } };
}

/**
 * Achado da continuação da Fase 4 (D-AUTOMACOES, 10/11/2026): com `automation_rules` EXPORTADA
 * (ver o comentário dela em `EXPORTED_TABLES`), a exportação do tenant passou a levar
 * `action_payload.secretEncrypted` — o segredo HMAC de `chamar_webhook`
 * (`ChamarWebhookPayload.secretEncrypted`, `infra/temporal/src/automations/actions.ts`), cifrado
 * com a chave GLOBAL da instalação (`INTEGRATIONS_TOKEN_ENCRYPTION_KEY`). Mesma classe já
 * corrigida para `organizations.ai_byo_api_key_ciphertext` (removida na Fase 4 do doc 14) e para
 * `audit_log.changes` acima: ciphertext fora do perímetro, com chave reutilizada por toda a
 * instalação. `EXCLUDED_COLUMNS` não alcança — o segredo não é uma coluna de topo, está dentro
 * do jsonb `action_payload`, igual ao caso de `audit_log`.
 *
 * As outras 4 ações (`criar_tarefa`/`notificar`/`preencher_campo`/`enviar_email`) não guardam
 * segredo em `actionPayload` — confirmado em `infra/temporal/src/automations/actions.ts`: só
 * `ChamarWebhookPayload` tem campo cifrado. `automation_runs.result` foi conferido pelo mesmo
 * arquivo e não precisa do mesmo tratamento: nenhuma das 5 ações devolve segredo ou ciphertext
 * no resultado (`executeChamarWebhook` devolve só `statusCode`/`durationMs`).
 */
export const AUTOMATION_RULE_PAYLOAD_SENSITIVE_KEYS = ["secretEncrypted"] as const;

const AUTOMATION_RULE_EXPORT_REDACTED_MARKER = "[redigido na exportação]";

/**
 * Aplicada só a `table === "automation_rules"` em `DataExportService` — mesmo padrão de
 * `redactAuditLogRow`: troca o VALOR do segredo, nunca remove a chave, para o arquivo exportado
 * continuar documentando que a regra tem um webhook configurado.
 */
export function redactAutomationRuleRow(row: Record<string, unknown>): Record<string, unknown> {
  const payload = row.action_payload as Record<string, unknown> | null | undefined;
  if (!payload) return row;
  let redacted: Record<string, unknown> | undefined;
  for (const key of AUTOMATION_RULE_PAYLOAD_SENSITIVE_KEYS) {
    if (payload[key] !== undefined && payload[key] !== null) {
      redacted ??= { ...payload };
      redacted[key] = AUTOMATION_RULE_EXPORT_REDACTED_MARKER;
    }
  }
  if (!redacted) return row;
  return { ...row, action_payload: redacted };
}

export const TENANT_EXPORT_FORMAT = "cmcrm-tenant-export";
export const TENANT_EXPORT_VERSION = 1;

export interface TenantExportManifest {
  format: typeof TENANT_EXPORT_FORMAT;
  version: number;
  generatedAt: string;
  organizationId: string;
  organizationName: string;
  rowCounts: Record<string, number>;
  totalRows: number;
  excludedTables: Record<string, string>;
  /**
   * SHA-256 do bloco `data` serializado de forma canônica (tabelas na ordem de
   * `EXPORTED_TABLES`). É o que torna "arquivo íntegro" uma afirmação verificável em vez de
   * uma promessa — o importador recusa o arquivo se o hash não bater.
   */
  checksumSha256: string;
  /** Registros que não abriram e saíram cifrados. Presente só quando houve algum. */
  ilegiveis?: Record<string, number>;
}

export interface TenantExportFile {
  manifest: TenantExportManifest;
  data: Record<string, Record<string, unknown>[]>;
}

/**
 * Serialização canônica usada tanto para calcular quanto para conferir o checksum: as tabelas
 * saem sempre na ordem de `EXPORTED_TABLES` e as chaves de cada linha em ordem alfabética,
 * para que o mesmo conteúdo produza sempre o mesmo hash, independentemente de como o driver
 * do Postgres devolveu as colunas.
 */
export function canonicalizeExportData(data: Record<string, Record<string, unknown>[]>): string {
  const ordered: Record<string, unknown[]> = {};
  for (const table of EXPORTED_TABLES) {
    const rows = data[table] ?? [];
    ordered[table] = rows.map((row) => {
      const sorted: Record<string, unknown> = {};
      for (const key of Object.keys(row).sort()) sorted[key] = row[key];
      return sorted;
    });
  }
  return JSON.stringify(ordered);
}

export function linhaExportavel(
  table: string,
  row: Record<string, unknown>,
  /** Conta, por tabela, o que não abriu: sai cifrado como está gravado, e o manifesto diz. */
  ilegiveis: Record<string, number> = {},
): Record<string, unknown> {
  let saida = row;
  const excluded = EXCLUDED_COLUMNS[table];
  if (excluded) {
    saida = { ...saida };
    for (const column of excluded) delete saida[column];
  }
  const cifrada = COLUNAS_CIFRADAS.find((c) => c.table === table);
  if (cifrada && typeof saida.cifra_chave === "string") {
    // O arquivo da organização sai legível e sem a versão da chave, que não vale em outra instalação.
    const lido = lerTexto(
      String(saida.organization_id),
      cifrada.coluna,
      String(saida.id),
      saida[cifrada.column] as string | null,
      saida.cifra_chave,
    );
    if (lido.ilegivel) {
      ilegiveis[table] = (ilegiveis[table] ?? 0) + 1;
      return saida;
    }
    return { ...saida, [cifrada.column]: lido.texto, cifra_chave: null };
  }
  if (table === "supplier_events" && saida.proposal && typeof saida.proposal === "object") {
    const aberto = abrirCampo(
      String(saida.organization_id),
      table,
      String(saida.id),
      saida.proposal as Record<string, unknown>,
    );
    if (aberto.ilegivel) {
      ilegiveis[table] = (ilegiveis[table] ?? 0) + 1;
      return saida;
    }
    return { ...saida, proposal: aberto.json };
  }
  if (table === "audit_log") return redactAuditLogRow(saida);
  if (table === "automation_rules") return redactAutomationRuleRow(saida);
  return saida;
}

const LOTE = 500;

/**
 * Escreve o arquivo em fluxo, `{"data":{...},"manifest":{...}}`, lendo cada tabela por cursor em
 * lotes: a memória não cresce com o tamanho da organização. O bloco `data` é gravado já na forma
 * canônica (`canonicalizeExportData`), então o hash sai do próprio texto escrito. Roda dentro da
 * transação `withTenant()` de quem chama: é a RLS que restringe à organização.
 *
 * `aoLote` é chamado a cada lote; lançar ali interrompe a exportação.
 */
export async function escreverExportacao(
  trx: Transaction<Database>,
  organizationId: string,
  escrever: (trecho: string) => Promise<void>,
  aoLote: (tabelasProntas: number) => Promise<void> = async () => undefined,
): Promise<TenantExportManifest> {
  const hash = createHash("sha256");
  const dado = async (trecho: string) => {
    hash.update(trecho);
    await escrever(trecho);
  };
  const rowCounts: Record<string, number> = {};
  let totalRows = 0;
  const ilegiveis: Record<string, number> = {};
  let organizationName = "organização";
  await escrever('{"data":');
  await dado("{");
  for (const [indice, table] of EXPORTED_TABLES.entries()) {
    await dado(`${indice ? "," : ""}${JSON.stringify(table)}:[`);
    // Identificador vem de `EXPORTED_TABLES`, constante do módulo, nunca de entrada de usuário.
    await sql`declare exportacao no scroll cursor for select * from ${sql.raw(table)}`.execute(trx);
    let quantas = 0;
    for (;;) {
      const lote = await sql<
        Record<string, unknown>
      >`fetch forward ${sql.raw(String(LOTE))} from exportacao`.execute(trx);
      if (lote.rows.length === 0) break;
      let trecho = "";
      for (const row of lote.rows) {
        const linha = linhaExportavel(table, row, ilegiveis);
        if (table === "organizations" && typeof linha.name === "string") {
          organizationName = linha.name;
        }
        const ordenada: Record<string, unknown> = {};
        for (const key of Object.keys(linha).sort()) ordenada[key] = linha[key];
        trecho += `${quantas ? "," : ""}${JSON.stringify(ordenada)}`;
        quantas += 1;
      }
      await dado(trecho);
      await aoLote(indice);
    }
    await sql`close exportacao`.execute(trx);
    await dado("]");
    rowCounts[table] = quantas;
    totalRows += quantas;
    await aoLote(indice + 1);
  }
  await dado("}");
  const manifest: TenantExportManifest = {
    format: TENANT_EXPORT_FORMAT,
    version: TENANT_EXPORT_VERSION,
    generatedAt: new Date().toISOString(),
    organizationId,
    organizationName,
    rowCounts,
    totalRows,
    excludedTables: EXCLUDED_TABLES_REASON,
    checksumSha256: hash.digest("hex"),
    ...(Object.keys(ilegiveis).length ? { ilegiveis } : {}),
  };
  await escrever(`,"manifest":${JSON.stringify(manifest)}}`);
  return manifest;
}
