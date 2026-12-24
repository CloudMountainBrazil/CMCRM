/**
 * Fase 3 do plano de produção (doc 14 §2, escopo 2 / decisão D04) — **catálogo genérico
 * extensível de integrações**: "nova integração é uma entrada, não uma tela".
 *
 * O registry é CÓDIGO, não tabela. Cada entrada declara aba, rótulo, campos e — o ponto de
 * projeto — **onde o estado dela mora** (`storage`). Isso é o que permite um catálogo uniforme
 * sem fundir dados que não são fundíveis: as três tabelas de conexão que já existem
 * (`integration_connections` OAuth, `integration_custom_email_connections` IMAP/SMTP,
 * `integration_calendar_connections`) têm forma própria porque os dados são de fato
 * incompatíveis. O registry delega em vez de absorver.
 *
 * ### As três estratégias de armazenamento
 *
 * - `connection_table` — a integração já tem tabela dedicada e serviço próprio
 *   (Google/Microsoft OAuth, e-mail IMAP). O catálogo só descreve e aponta; quem configura
 *   continua sendo o fluxo existente (OAuth redirect, formulário de IMAP).
 * - `organization_columns` — o estado vive em colunas de `organizations`, para uma integração
 *   cujo webhook de entrada precisa resolver o tenant **antes de existir contexto de
 *   organização** (RLS `force` filtrando por `current_org_id()` não serve para essa consulta —
 *   é um impasse circular; a coluna indexada é o índice de resolução). Nenhuma entrada ativa usa
 *   esta estratégia hoje (a integração WhatsApp Cloud API, que a motivou, foi descontinuada e
 *   removida do catálogo) — mantida como opção válida para uma futura integração com o mesmo
 *   formato de webhook.
 * - `generic` — `integration_settings` (migration 0044): jsonb de configuração + blob cifrado de
 *   segredos. É a estratégia para integrações de configuração simples sem tabela dedicada. Hoje
 *   o gate do Pre-Sales; amanhã Read.ai (§4.3 item 4) ou a credencial Econodata por organização
 *   (D05, Fase 4) — sem migration nova para cada uma.
 *
 * ### Como adicionar uma integração
 * Uma entrada aqui. Se ela usa `generic`, não há mais nada: a tela renderiza os campos, o serviço
 * grava, o segredo é cifrado, o `audit_log` recebe a operação com o segredo removido, e o gate de
 * menu/rota funciona a partir de `configured`. Nenhum arquivo novo, nenhuma migration.
 */

export type IntegrationTab = "email" | "calendario" | "outras";

export type IntegrationStorage = "connection_table" | "organization_columns" | "generic";

export interface IntegrationFieldDef {
  key: string;
  label: string;
  /** `secret: true` nunca volta ao front e é gravado no blob cifrado, nunca em `config`. */
  secret?: boolean;
  required?: boolean;
  placeholder?: string;
  help?: string;
  /** `sim_nao`: caixa de marcar; grava "true" ou vazio. `escolha`: lista com `options`. */
  type?: "sim_nao" | "escolha";
  options?: { value: string; label: string }[];
}

export interface IntegrationDef {
  key: string;
  name: string;
  tab: IntegrationTab;
  description: string;
  storage: IntegrationStorage;
  /** Campos do formulário — só para `generic` e `organization_columns`. */
  fields?: IntegrationFieldDef[];
  /**
   * Recurso do produto que esta integração destrava. É o que liga o catálogo ao gate de menu e de
   * rota do FRONTEND: `presalesConfigured` libera Propostas e (mensageria PreSales) também
   * Mensagens — a integração WhatsApp Cloud API, que antes destravava Mensagens via
   * `unlocks: "messages"`, foi descontinuada e não existe mais nenhuma entrada com esse valor.
   * Null = a integração não destrava navegação (só enriquece dado).
   *
   * F4 do doc 16 (D37): **Produtos saiu**. O gate existia porque o catálogo de produtos viria do
   * Pre-Sales; quando se decidiu que catálogo NÃO é sincronizado (D23), esconder o catálogo do CRM
   * atrás de uma integração que não o alimenta passou a ser uma promessa quebrada com cara de
   * recurso. Propostas fica, e agora com motivo verdadeiro: é do Pre-Sales que a proposta vem.
   *
   * ⚠ **É gate comercial de interface, não fronteira de dado** (precisão pedida pela revisão de
   * segurança desta fase). Nenhum endpoint de products/proposals/messages verifica `unlocked` — um
   * membro autenticado chama a API direto com o gate desligado. Isso não afeta isolamento de tenant
   * (as rotas seguem com RLS e seus guards de permissão); afeta apenas o empacotamento comercial.
   * Se algum dia o gate precisar valer no servidor, é um guard novo nos módulos, não este campo.
   */
  unlocks?: "messages" | "proposals";
  /**
   * Quando a integração não está pronta para uso real, isto é dito na tela em vez de oferecer um
   * formulário que grava configuração para um caminho que não existe (doc 14 §1.2 princípio 5).
   */
  unavailableReason?: string;
}

export const INTEGRATION_CATALOG: readonly IntegrationDef[] = [
  // --- aba E-mail --------------------------------------------------------------------------
  {
    key: "google_email",
    name: "Gmail / Google Workspace",
    tab: "email",
    description:
      "Sincroniza a caixa de entrada e permite responder pelo CRM. Conectado por OAuth — a autorização é feita na própria Google, o CRM nunca vê a senha.",
    storage: "connection_table",
  },
  {
    key: "microsoft_email",
    name: "Outlook / Microsoft 365",
    tab: "email",
    description:
      "Mesma sincronização de caixa de entrada e envio, via OAuth da Microsoft. Também alimenta a tela de E-mail no estilo Outlook.",
    storage: "connection_table",
  },
  {
    key: "custom_email",
    name: "E-mail próprio (IMAP/SMTP)",
    tab: "email",
    description:
      "Para provedores sem OAuth: servidor, porta, TLS e credencial. A senha é cifrada e nunca retorna à tela.",
    storage: "connection_table",
  },

  // --- aba Calendário ----------------------------------------------------------------------
  {
    key: "google_calendar",
    name: "Google Calendar",
    tab: "calendario",
    description:
      "Traz compromissos para o Calendário do CRM e cria eventos a partir dele. Escopo restrito a `calendar.events` — o CRM não lê nada além da agenda.",
    storage: "connection_table",
  },
  {
    key: "microsoft_calendar",
    name: "Calendário do Microsoft 365",
    tab: "calendario",
    description:
      "Mesma sincronização de agenda, pela Graph API. Renovação de assinatura de webhook automática. Na Microsoft o consentimento é o MESMO do e-mail: conectar Outlook já habilita o calendário, e desconectar remove os dois.",
    storage: "connection_table",
  },

  // --- aba Outras integrações --------------------------------------------------------------
  {
    /**
     * Fase 4 do plano de produção (doc 14 §2, escopo 1 / decisão **D05**) — a credencial da
     * Econodata **por organização, cifrada no banco**, saindo do `.env`.
     *
     * Prova de que "nova integração é uma entrada, não uma tela": esta entrada não exigiu
     * migration nem arquivo novo. O `storage: "generic"` já grava em `integration_settings`
     * (migration 0044), separa o campo `secret` do `config`, cifra com a mesma chave
     * AES-256-GCM e registra em `audit_log` sem o segredo.
     *
     * ⚠ **Sem fallback para variável de ambiente**, deliberadamente. A chave que existia em
     * `production/.env` seguiria funcionando para todo mundo se o serviço caísse nela quando a
     * organização não tivesse credencial — e aí uma organização sem contrato gastaria o saldo
     * da conta da plataforma, com o consumo debitado do teto da organização errada. Sem
     * credencial aqui, o enriquecimento roda só com a BrasilAPI e diz isso no relatório.
     *
     * ⚠ A chave `ek_live_…` que estava no `.env` **passou pelo histórico de chat e precisa ser
     * rotacionada antes de produção** (§4.3 item 2 do doc 14).
     */
    key: "econodata",
    name: "Econodata",
    tab: "outras",
    description:
      "Enriquece empresas com faturamento, número de funcionários, sócios, telefones e tecnologias. A importação de decisores vem desligada. Cobrança em tokens por dado entregue — o teto mensal de consumo é configurado por organização em Empresas › Enriquecimento.",
    storage: "generic",
    fields: [
      {
        key: "apiKey",
        label: "Chave de API",
        secret: true,
        required: true,
        placeholder: "ek_live_...",
        help: "Gerada em Chaves e Integrações no painel da Econodata. É gravada cifrada e nunca volta para esta tela.",
      },
    ],
  },
  {
    /**
     * O **gate** de Propostas. Nasceu na Fase 3 do doc 14 (D21) cobrindo também Produtos, e a F4
     * do doc 16 (D37) tirou Produtos daqui: o catálogo é do CRM e não é sincronizado (D23).
     *
     * Continua sem campo de URL nem de token, e agora por um motivo mais forte do que antes: a
     * ligação entre as duas instalações **não se configura aqui**. O par é declarado no CMSaaS
     * (D01) e a chave chega ao CRM dentro do envelope assinado da licença (D39) — oferecer aqui um
     * formulário de endereço e segredo criaria um segundo lugar para a mesma verdade, e o dia em
     * que os dois divergissem ninguém saberia qual vale.
     */
    key: "presales",
    name: "Pre-Sales Compliance Platform",
    tab: "outras",
    description:
      "As propostas montadas no Pre-Sales chegam prontas ao CRM, com itens, valor, condições e documento. Habilitar isto libera o item de menu Propostas.",
    storage: "generic",
    unlocks: "proposals",
    unavailableReason:
      "Este campo não liga a integração: o par entre esta instalação e a do Pre-Sales é declarado no CMSaaS, e a chave chega sozinha no envelope assinado da licença. Aqui você apenas libera a tela de Propostas. O catálogo de produtos é do CRM e não é sincronizado com o Pre-Sales — por isso Produtos deixou de depender desta integração.",
    fields: [],
  },
  {
    /**
     * Fase 7 do doc 14 — a integração que este comentário já previa desde a Fase 3 ("amanhã
     * Read.ai"). `storage: "generic"` de novo: nenhuma migration nova PARA A CONFIGURAÇÃO (o
     * segredo do webhook, a janela de comparação, a fonte preferida moram em
     * `integration_settings.config`/`secret_ciphertext`, como qualquer entrada `generic`). A
     * fundação de DADO (reunião recebida, matching, `has_dual_analysis`) é outra coisa — mora
     * na tabela dedicada `readai_meetings` (migration 0058), porque não é configuração, é
     * negócio real (mesmo raciocínio que já separa `integration_settings` de
     * `integration_connections`/`integration_custom_email_connections`).
     *
     * `webhookToken` (usado para montar a URL do webhook devolvida por
     * `IntegrationCatalogService.getCatalog`) é gerado pelo SERVIDOR na primeira configuração,
     * nunca um campo deste formulário — declará-lo aqui deixaria o admin sobrescrever, pelo
     * PUT genérico, o identificador que autentica de qual organização é cada notificação
     * recebida (a autenticação REAL é a assinatura HMAC, mas o token ainda é o que resolve o
     * tenant antes dela — mesmo papel do `phone_number_id` do WhatsApp).
     */
    key: "read_ai",
    name: "Read.ai",
    tab: "outras",
    description:
      "Recebe resumo, transcrição, capítulos e participantes de reuniões gravadas pelo Read.ai; tenta casar com a empresa/oportunidade certa e dispara o mesmo fluxo real de reunião do CRM.",
    storage: "generic",
    fields: [
      {
        key: "webhookSecret",
        label: "Segredo do webhook",
        secret: true,
        required: true,
        help: "O mesmo segredo cadastrado no painel do Read.ai. Sem ele, o que o Read.ai envia é recusado.",
      },
      {
        key: "dualAnalysisWindow",
        label: "Janela de comparação (reuniões)",
        required: false,
        placeholder: "20",
        help: "Quantas reuniões com as duas análises (interna + Read.ai) até decidir qual fonte manter. Vazio = 20.",
      },
      {
        key: "preferredAnalysisSource",
        label: "Fonte de análise preferida",
        required: false,
        type: "escolha",
        options: [
          { value: "cmcrm", label: "Análise do CMCRM" },
          { value: "read_ai", label: "Análise do Read.ai" },
        ],
        help: "Qual análise passa a valer sozinha depois da janela de comparação.",
      },
    ],
  },
  {
    /**
     * CMPEX F7, K1-CRM-B (17/12/2026) — o par CMCRM <-> CMPEX por organização. Sem migration
     * própria: `integration_settings` (0044) guarda o interruptor e a configuração; o outbox de
     * vendas (0161) só grava quando esta entrada está `enabled`.
     *
     * O endereço do CMPEX (`eventsUrl`) NÃO tem valor de fábrica: o CMPEX confirma a rota na
     * integração. A credencial de saída NÃO é campo desta tela: o CMSaaS a entrega
     * (`pair_key_cmpex`) na licença assinada e ela fica cifrada em `platform_cmpex_pair`. `wonRequiresAcceptedProposal` (C13) só liga com o par do PreSales ativo.
     */
    key: "cmpex",
    name: "CMPEX (gestão de execução de obras)",
    tab: "outras",
    description:
      "Envia ao CMPEX os eventos de venda (ganho, perda, reabertura, mudança de etapa, valor e responsável, proposta aceita) e recebe dele os aditivos de contrato aceitos pelo cliente. Só funciona com o par CMCRM-CMPEX declarado no CMSaaS.",
    storage: "generic",
    fields: [
      {
        key: "pairId",
        label: "Identificador do par (CMSaaS)",
        required: true,
        help: "O pair_id do par CMCRM-CMPEX, como o CMSaaS o declara. A porta do CMPEX neste CRM só atende a chave deste par.",
      },
      {
        key: "eventsUrl",
        label: "Endereço do CMPEX (par)",
        required: true,
        placeholder: "https://cmpex.exemplo.ts.net",
        help: "Nome completo (FQDN) do CMPEX em https, sem caminho e nunca um IP. Sem valor de fábrica. Os eventos vão para este endereço + /api/external/cmcrm/v1/eventos.",
      },
      {
        key: "wonRequiresAcceptedProposal",
        label: "Só marcar venda como ganha com proposta aceita",
        type: "sim_nao",
        required: false,
        help: "Vem desmarcada. Só pode ser marcada com o CMPCP (pré-vendas) ligado, porque é de lá que a proposta aceita chega.",
      },
    ],
  },
];

export function findIntegration(key: string): IntegrationDef | undefined {
  return INTEGRATION_CATALOG.find((entry) => entry.key === key);
}

/** Chaves que usam `integration_settings` — as únicas que este módulo grava genericamente. */
export const GENERIC_INTEGRATION_KEYS: readonly string[] = INTEGRATION_CATALOG.filter(
  (entry) => entry.storage === "generic",
).map((entry) => entry.key);
