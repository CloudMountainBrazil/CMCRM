import type { ColumnType, Generated } from "kysely";

/** Coluna numeric/decimal do Postgres: Kysely devolve string na leitura, aceita string ou number na escrita. */
type ColumnNumeric = string | number;

/** Item real de `cnaes_secundarios` (BrasilAPI) — mesmo shape em `organizations.cnae_secondary`/`companies.cnae_secondary` (migration 0022, doc 12 Fase 15). */
/** Valor numérico aceito na escrita (o driver devolve `string`); `null` quando a coluna admite. */
type NumericOuNulo = string | number | null;

export interface CnaeSecondaryEntry {
  code: string;
  description: string;
}

/**
 * Fase 4 do doc 19 (migration 0064) — sócio do quadro societário, como a Receita publica.
 * `document` é a **raiz de 8 dígitos** quando o sócio é pessoa jurídica (nacional OU do
 * exterior: o formato é o mesmo, achado A04) e o CPF **mascarado** quando é pessoa física.
 */
export interface CnpjPartnerEntry {
  name: string;
  document: string | null;
  qualification: string | null;
  country: string | null;
  kind: "pessoa-fisica" | "pessoa-juridica-nacional" | "pessoa-juridica-exterior";
}

/**
 * Fase 3 (doc 14 §2, migration 0041) — horário comercial de `organizations.business_hours`.
 * Chave = dia da semana ISO em string ("1" = segunda … "7" = domingo); **dia ausente = não é
 * dia útil**. Horas em `HH:MM` no fuso da própria organização (`organizations.timezone`).
 */
export interface BusinessHoursDay {
  start: string;
  end: string;
}
export type BusinessHours = Record<string, BusinessHoursDay>;

/** Endereço real devolvido pela fonte de enriquecimento (BrasilAPI) — mesmo shape em `organizations.address`/`companies.address` (migration 0022, doc 12 Fase 15). */
export interface EnrichedAddress {
  street: string | null;
  number: string | null;
  complement: string | null;
  neighborhood: string | null;
  city: string | null;
  state: string | null;
  zipCode: string | null;
}

export interface OrganizationsTable {
  id: Generated<string>;
  name: string;
  slug: string;
  legal_name: string | null;
  tax_id: string | null;
  country: ColumnType<string, string | undefined, string>;
  timezone: ColumnType<string, string | undefined, string>;
  currency: ColumnType<string, string | undefined, string>;
  /**
   * Fase 3 (doc 14 §2, migration 0041) — idioma da organização. `timezone`/`currency` já
   * existiam desde a migration 0003 e nunca tiveram tela nem endpoint; os três passam a ser
   * editáveis em Administração > Organização.
   */
  locale: ColumnType<string, string | undefined, string>;
  /**
   * Fase 3 (doc 14 §2, migration 0041) — SLA POR ORGANIZAÇÃO. Antes disto,
   * `infra/temporal/src/activities.ts:44-45` lia `SLA_REASSIGN_THRESHOLD_DAYS`/
   * `SLA_ALERT_THRESHOLD_DAYS` do processo e aplicava o mesmo número a todas as organizações
   * do laço de varredura — um único SLA para a instalação inteira.
   */
  sla_reassign_threshold_days: ColumnType<number, number | undefined, number>;
  sla_alert_threshold_days: ColumnType<number, number | undefined, number>;
  /**
   * Fase 3 (migration 0041) — horário comercial por dia da semana ISO (1=segunda … 7=domingo);
   * dia ausente = não é dia útil. Só tem efeito no SLA quando `business_days_only` é true
   * (nasce false para não alterar em silêncio o vencimento de SLA já em curso).
   */
  business_hours: ColumnType<BusinessHours, string | undefined, string>;
  business_days_only: ColumnType<boolean, boolean | undefined, boolean>;
  /**
   * Fase 3 (migration 0041) — limite de upload de NEGÓCIO, em bytes (default 25MB, decisão do
   * dono do produto em 12/08/2026). O limite de borda continua no registro do
   * `@fastify/multipart` (um valor por processo, aplicado antes de o tenant ser conhecido);
   * este é verificado depois de resolver a organização e nunca pode passar de
   * `platform_settings.upload_max_bytes_ceiling`.
   */
  upload_max_bytes: ColumnType<number, number | undefined, number>;
  /** Fase 10 (doc 10 §3/§6): configuração real de IA por organização (doc 01 §5.3/§11.3) — produto funciona com `ai_enabled=false` (doc 00 §5 regra 9). Budget default US$ 20,00/mês, decisão sem número pronto em doc/ADR (ver migration 0012). */
  ai_enabled: ColumnType<boolean, boolean | undefined, boolean>;
  ai_monthly_budget_usd: ColumnType<string, ColumnNumeric | undefined, ColumnNumeric>;
  ai_monthly_budget_brl: ColumnType<
    string | null,
    ColumnNumeric | null | undefined,
    ColumnNumeric | null
  >;
  /** Migration 0160 (CRM-Q3 b) — teto de análises automáticas de IA por usuário em 24h (padrão 20; 0 desliga). */
  ai_auto_analysis_per_user_daily: ColumnType<number, number | undefined, number>;
  ai_current_month_usage_usd: ColumnType<string, ColumnNumeric | undefined, ColumnNumeric>;
  ai_current_month_key: ColumnType<string, string | undefined, string>;
  /** Fase 2 (doc 14 §2, migration 0039) — seleção de modelo por tipo de tarefa: `{"raciocinio": {"provider": "anthropic", "model": "claude-opus-5"}}`. `null` = catálogo padrão (`model-catalog.ts`). */
  ai_model_overrides: ColumnType<unknown, string | undefined | null, string | null>;
  /** doc 12 Fase 15 (migration 0022) — enriquecimento real por CNPJ (BrasilAPI), populado no bootstrap. Null até uma chamada real bem-sucedida (nunca dado inventado). */
  cnae_code: string | null;
  cnae_description: string | null;
  cnae_secondary: ColumnType<CnaeSecondaryEntry[], string | undefined, string>;
  registration_status: string | null;
  legal_nature: string | null;
  company_size: string | null;
  address: ColumnType<EnrichedAddress | null, string | undefined | null, string | null>;
  /** 'brasilapi' | null. */
  enrichment_source: string | null;
  enriched_at: ColumnType<Date | null, string | undefined | null, string | null>;
  /**
   * Fase 4 do doc 14 (migration 0050, decisão D07) — **cota de enriquecimento**. A Econodata
   * cobra em tokens por campo/item entregue, então o teto é de gasto, não de número de
   * chamadas. `null` no teto = sem limite, escolha explícita do admin; o default é finito.
   *
   * A virada de mês é resolvida na LEITURA (`enrichment_usage_month` de um mês anterior ⇒
   * acumulado zero), não por um job de meia-noite que poderia falhar em silêncio no dia 1º.
   */
  enrichment_monthly_token_cap: number | null;
  enrichment_current_month_tokens: ColumnType<number, number | undefined, number>;
  enrichment_usage_month: ColumnType<Date | null, string | undefined | null, string | null>;
  /** Re-enriquecimento agendado, em dias. `0` = desligado (o default — D07 proíbe automático). */
  enrichment_refresh_days: ColumnType<number, number | undefined, number>;
  /** Migration 0167 — importar pessoas (decisores) da Econodata. Desligado por padrão. */
  enrichment_decision_makers_enabled: ColumnType<boolean, boolean | undefined, boolean>;
  created_at: ColumnType<Date, string | undefined, never>;
  /** Migration 0034 — modelo de assinatura de e-mail padrão (HTML sanitizado), placeholders `{{nome}}`/`{{cargo}}`/`{{telefone}}`/`{{email}}`/`{{empresa}}` substituídos no frontend. */
  email_signature_template: string | null;
  /**
   * Fase 8 do doc 14 (migration 0063, D30) — interruptor de "aprovação de desconto acima do
   * teto é permitida". Desligado, `ApprovalTiersService.assertCanDecideDiscount` bloqueia toda
   * decisão "aprovado" (mesmo de `org_admin`) — a fila volta a só permitir rejeitar, o
   * comportamento anterior à Fase 3 (§4.3 item 5). Default `true`: preserva o comportamento das
   * organizações já seedadas pela migration 0042.
   */
  discount_escalation_enabled: ColumnType<boolean, boolean | undefined, boolean>;
  /**
   * U-CRMB-14 (QA F2, 08/11/2026, CMCRM-033, migration 0096) — D-AUTOAPROVACAO (dono,
   * 08/11/2026): o solicitante de uma aprovação de desconto não pode decidir a própria, A NÃO
   * SER que a organização ligue esta exceção. Default `false`: a regra começa PROIBINDO —
   * ligar é um ato explícito do Administrador da Organização, nunca o comportamento de
   * fábrica de uma organização nova.
   */
  discount_self_decision_allowed: ColumnType<boolean, boolean | undefined, boolean>;
}

export interface UsersTable {
  id: Generated<string>;
  organization_id: string;
  email: string;
  name: string;
  /** Papel estrutural (doc 01 §13.2 vs §13.3-13.6): 'org_admin' | 'member'. */
  role: string;
  team_id: string | null;
  permission_profile_id: string | null;
  /**
   * 'ativo' | 'convite-pendente' | 'inativo' | 'removido' (migration 0037). `inativo` é
   * reversível; `removido` é terminal e vem com os dados pessoais da linha já substituídos
   * por marcadores (a linha sobrevive porque `users.id` é FK de todo o histórico).
   */
  status: ColumnType<string, string | undefined, string>;
  created_at: ColumnType<Date, string | undefined, never>;
  /** Migration 0034 — preenchido pelo próprio usuário em "Minha conta", usado na assinatura de e-mail. */
  phone: string | null;
  job_title: string | null;
  /** Migration 0037 — ciclo de vida real (desativar/reativar/remover). */
  deactivated_at: ColumnType<Date, string | null | undefined, string | null> | null;
  deactivated_by_user_id: string | null;
  deactivation_reason: string | null;
  removed_at: ColumnType<Date, string | null | undefined, string | null> | null;
  removed_by_user_id: string | null;
  /**
  /**
   * Migration 0064 (Fase 9, D32) — e-mail mestre da organização: quem é responsável por
   * gerenciar aquela instalação. Só `true` junto com `role='org_admin'` (CHECK), no máximo um
   * por organização (índice único parcial).
   *
   * O tipo é `ColumnType` e não `boolean` puro de propósito: a coluna é `NOT NULL DEFAULT
   * false`, então um `insertInto("users")` PODE omiti-la — e a branch de integração ganhou
   * inserts novos enquanto esta fase esperava para ser integrada. Exigir o campo em todos eles
   * quebraria o typecheck sem ganhar nada.
   */
  is_master_email: ColumnType<boolean, boolean | undefined, boolean>;
  /**
   * F4 do doc 17 (migration 0084) — a credencial local, `scrypt$salt$derivada`. NULO é o estado
   * real de "conta sem senha neste produto" (toda conta que nasceu no Keycloak), e não "senha em
   * branco": `comparePasswords` recusa os dois, e o login responde a MESMA coisa nos dois casos
   * de propósito — distinguir contaria a um estranho quais e-mails ainda não têm credencial.
   *
   * NENHUMA rota devolve esta coluna. Todo `select` de `users` neste sistema é nominal (nunca
   * `selectAll()` numa resposta), e é isso que a mantém dentro do servidor.
   */
  password_hash: string | null;
  /**
   * Quando esta senha passou a valer. É o que a VALIDADE da política mede (`senhaExpirada`).
   * Nulo conta como VENCIDA quando há validade configurada — o contrário daria vida eterna
   * justamente às contas mais antigas, que são as que a validade existe para alcançar.
   */
  password_changed_at: ColumnType<Date, string | null | undefined, string | null> | null;
  /**
   * Troca obrigatória definida por um administrador (convite, redefinição). É METADE do gate:
   * a outra é a senha vencida pela validade, e as duas são a MESMA pergunta —
   * `AuthService.precisaTrocarSenha()`. Dois caminhos que barram por motivos diferentes é como
   * um deles ser esquecido numa rota.
   */
  must_change_password: ColumnType<boolean, boolean | undefined, boolean>;
  /** Quando a senha provisória abriu a sessão dela (uso único); `null` em senha nova. */
  provisional_used_at: ColumnType<Date, string | null | undefined, string | null> | null;
}

export interface TeamsTable {
  id: Generated<string>;
  organization_id: string;
  name: string;
  description: string | null;
  manager_user_id: string | null;
  created_at: ColumnType<Date, string | undefined, never>;
  /** Migration 0037 — desativar não esconde histórico, só tira a equipe de novas atribuições. */
  is_active: ColumnType<boolean, boolean | undefined, boolean>;
  updated_at: ColumnType<Date, string | undefined, string>;
}

/** @deprecated Texto descritivo do catálogo antigo (migration 0003), removido pela 0036. */
export interface PermissionProfileRow {
  category: string;
  level: string;
  restricted?: boolean;
}

/**
 * Migration 0036: deixou de ser catálogo global e virou dado da organização, com as
 * permissões em formato de DADOS (`capabilities` — as chaves que os 4 guards leem), não mais
 * o texto descritivo `permissions` que nenhum guard consultava.
 */
export interface PermissionProfilesTable {
  id: Generated<string>;
  organization_id: string;
  slug: string;
  name: string;
  job_role: string | null;
  capabilities: ColumnType<string[], string, string>;
  /** Os 5 perfis de sistema criados junto com a organização: editáveis, nunca excluíveis. */
  is_system: ColumnType<boolean, boolean | undefined, boolean>;
  /**
   * Migration 0122 — quais linhas o perfil enxerga: `legacy` (organização inteira, como antes) ou
   * `own` (só os próprios). Default do banco: `own`; os perfis de sistema gravam `legacy`.
   */
  data_scope: ColumnType<ProfileDataScope, ProfileDataScope | undefined, ProfileDataScope>;
  created_at: ColumnType<Date, string | undefined, never>;
  updated_at: ColumnType<Date, string | undefined, string>;
}

export type ProfileDataScope = "legacy" | "own";

/** Migration 0038 — política de retenção por tipo de dado e por organização (LGPD). */
export interface DataRetentionPoliciesTable {
  id: Generated<string>;
  organization_id: string;
  data_type: string;
  retention_days: number;
  enabled: ColumnType<boolean, boolean | undefined, boolean>;
  updated_by_user_id: string | null;
  created_at: ColumnType<Date, string | undefined, never>;
  updated_at: ColumnType<Date, string | undefined, string>;
}

/**
 * Migration 0083 (F3 do doc 17) — a política de senha da organização. UMA LINHA por organização;
 * ausência significa padrão de fábrica (12, número, especial, histórico 5, sem validade), e não
 * "não configurado com erro".
 *
 * `historico_de_reuso` e `validade_em_dias` já existem aqui embora o CMCRM ainda não os APLIQUE:
 * a autenticação deste produto é do Keycloak até a F4. Guardá-los agora é o que faz a decisão do
 * administrador sobreviver àquela fase sem ele reconfigurar tudo.
 */
export interface PasswordPoliciesTable {
  id: Generated<string>;
  organization_id: string;
  comprimento_minimo: ColumnType<number, number | undefined, number>;
  exigir_maiuscula: ColumnType<boolean, boolean | undefined, boolean>;
  exigir_minuscula: ColumnType<boolean, boolean | undefined, boolean>;
  exigir_numero: ColumnType<boolean, boolean | undefined, boolean>;
  exigir_especial: ColumnType<boolean, boolean | undefined, boolean>;
  historico_de_reuso: ColumnType<number, number | undefined, number>;
  validade_em_dias: ColumnType<number, number | undefined, number>;
  updated_by_user_id: string | null;
  created_at: ColumnType<Date, string | undefined, never>;
  updated_at: ColumnType<Date, string | undefined, string>;
}

/**
 * Migration 0084 (F4) — uma linha por senha que JÁ VALEU, para a verificação de reuso.
 *
 * Duas regras que o schema não impõe sozinho e o código impõe (`AuthService`):
 *   1. guarda a senha NOVA — "as últimas 5" incluem a que acabou de valer; guardar a antiga em
 *      vez dela faria uma política de 5 barrar 6 senhas na prática;
 *   2. a tabela é PODADA a cada gravação para exatamente `historico_de_reuso` entradas. Um hash
 *      antigo continua sendo material de senha, e material que não será consultado é risco sem
 *      uso. Desligar o histórico (0) apaga o que havia.
 *
 * NENHUMA rota devolve `password_hash`: ele só é lido dentro de `senhaJaFoiUsada`.
 */
export interface PasswordHistoryTable {
  id: Generated<string>;
  organization_id: string;
  user_id: string;
  password_hash: string;
  created_at: ColumnType<Date, string | undefined, never>;
}

/**
 * Migration 0084 (F4) — a sessão de refresh. `refresh_token_hash` é SHA-256 do segredo, nunca o
 * segredo: quem lesse esta tabela teria a sessão de todo mundo.
 *
 * **Sem RLS, e isso é decisão.** É a linha da sessão que ESTABELECE o tenant do refresh — uma
 * policy por `current_org_id()` devolveria zero linhas em toda renovação, e fazer o cliente
 * informar a organização junto do token deixaria o chamador escolher o próprio recorte. O que
 * substitui a policy: a consulta é sempre pelo hash do token (que só quem o tem produz), e
 * `organization_id`/`user_id` da linha são a FONTE do contexto daí em diante, nunca um parâmetro
 * da requisição. A migration 0084 explica isso por extenso.
 *
 * A linha não é apagada no logout: fica com `revoked_at` e `revoked_reason`, para "esta sessão
 * foi encerrada" ser distinguível de "esta sessão nunca existiu".
 */
export interface UserSessionsTable {
  id: Generated<string>;
  organization_id: string;
  user_id: string;
  refresh_token_hash: string;
  created_at: ColumnType<Date, string | undefined, never>;
  expires_at: ColumnType<Date, string, string>;
  last_used_at: ColumnType<Date, string | null | undefined, string | null> | null;
  revoked_at: ColumnType<Date, string | null | undefined, string | null> | null;
  /** 'logout' | 'rotacao' | 'troca-de-senha' | 'desativacao' | 'reuso-detectado' | 'logout-central'. */
  revoked_reason: string | null;
  user_agent: string | null;
  ip: string | null;
  /** Migration 0124: `sid` da sessão central do CMIaM; nulo no login local. Nunca vai para o JWT. */
  cmiam_sid: string | null;
  /** Migration 0129: `cmiam_contingency` na sessão aberta pelo verificador de contingência; nulo no login de sempre. */
  auth_method: string | null;
  /** Migration 0129: o evento de login de contingência que originou a sessão. */
  contingency_event_id: string | null;
}

/**
 * Migration 0123 (CMIaM, F3) — o interruptor da integração, por organização. AUSÊNCIA de linha vale
 * `local`. Só `cmcrm_iam_admin` (comando `cmiam-integration`) escreve; `cmcrm_app` só lê.
 */
export interface IamIntegrationTable {
  organization_id: string;
  /** 'local' | 'preparing' | 'managed' | 'frozen'. */
  integration_mode: ColumnType<string, string | undefined, string>;
  frozen_at: ColumnType<Date, string | null | undefined, string | null> | null;
  emergency_window_until: ColumnType<Date, string | null | undefined, string | null> | null;
  issuer: string | null;
  contract_version: string | null;
  changed_at: ColumnType<Date, string | undefined, string>;
  /** 'os_operator' | 'local_admin'. */
  changed_by_kind: ColumnType<string, string | undefined, string>;
}

/** `bigint` do Postgres: lê como string; aceita número ou string na escrita. */
type Int8Input = string | number;

/** Migration 0123 — réplica local do vínculo `external_id` ↔ `users.id`. Tabela lateral: `users` não muda. */
export interface IamAccountLinkTable {
  organization_id: string;
  account_link_id: string;
  local_user_id: string;
  external_id: string;
  /** 'active' | 'frozen'. */
  status: ColumnType<string, string | undefined, string>;
  last_known_epoch: ColumnType<string, Int8Input | null | undefined, Int8Input | null> | null;
  linked_at: ColumnType<Date, string | undefined, never>;
  frozen_at: ColumnType<Date, string | null | undefined, string | null> | null;
  /** Migration 0170 — último login a este produto (qualquer porta; renovação de sessão não conta). */
  last_login_at: ColumnType<Date, string | null | undefined, string | null> | null;
  /** O que o CMIaM informa (R02/R03 `identity`) e o `auth_source` do login. */
  identity_status: ColumnType<string, string | null | undefined, string | null> | null;
  identity_mfa_enrolled: ColumnType<boolean, boolean | null | undefined, boolean | null> | null;
  identity_origin: ColumnType<string, string | null | undefined, string | null> | null;
  auth_source: ColumnType<string, string | null | undefined, string | null> | null;
  /** Migration 0173 — conta mestre desligada por R06 e mantida: senha só na janela de emergência. */
  master_offboarded_at: ColumnType<Date, string | null | undefined, string | null> | null;
}

/**
 * Migration 0129 (C-2a) — o material do verificador de contingência (R17). Só o HMAC com o pepper
 * (arquivo, fora do banco); o `h` do scrypt nunca é gravado. Uma linha por conta.
 */
export interface IamContingencyCredentialTable {
  organization_id: string;
  local_user_id: string;
  alg: string;
  salt: Buffer;
  verifier_mac: Buffer;
  pepper_id: string;
  identity_epoch: ColumnType<string, Int8Input, Int8Input>;
  mfa_required: ColumnType<boolean, boolean | undefined, boolean>;
  issued_at: ColumnType<Date, string, string>;
  expires_at: ColumnType<Date, string, string>;
  last_used_at: ColumnType<Date, string | null | undefined, string | null> | null;
  updated_at: ColumnType<Date, string | undefined, string>;
}

/** Migration 0130 — evento de contingência que a reconciliação P06 envia (um por login pelo verificador). Só ids, códigos e época. */
export interface IamContingencyEventTable {
  organization_id: string;
  /** `item_ref` de P06 e `user_sessions.contingency_event_id`. */
  contingency_event_id: string;
  local_user_id: string;
  /** login_success (F3); os demais tipos do doc 02 §12 chegam na F4. */
  kind: ColumnType<string, string | undefined, never>;
  /** Época com que o produto autorizou o login (a do verificador usado). */
  identity_epoch: ColumnType<string, Int8Input, never>;
  evidence_id: ColumnType<string | null, string | null | undefined, never>;
  occurred_at: ColumnType<Date, string, never>;
  /** Resultado registrado localmente (`success`). */
  outcome: ColumnType<string, string | undefined, never>;
  /** Respostas `retry` do CMIaM; entra na `idempotency_key` do lote. */
  retry_count: ColumnType<number, number | undefined, number>;
  /** accepted | revoke_session | code_consumed | deactivation_applied | rejected; nulo = pendente. */
  reconcile_outcome: ColumnType<string | null, never, string | null>;
  reconciled_at: ColumnType<Date | null, never, string | null>;
  /** Carimbo do alerta de pendência acima de 24 h. */
  alerted_at: ColumnType<Date | null, never, string | null>;
  /** Migration 0135: o `code_id` do código consumido (`contingency_code_used`); P06 sempre o envia. */
  code_id: ColumnType<string | null, string | null | undefined, never>;
  created_at: ColumnType<Date, string | undefined, never>;
}

/** Migration 0135 — códigos de contingência CRM-... (uso único): só o HMAC do `h`, nunca o código. */
export interface IamContingencyCodeTable {
  organization_id: string;
  code_id: string;
  local_user_id: string;
  code_mac: Buffer;
  pepper_id: string;
  identity_epoch: ColumnType<string, Int8Input, never>;
  used_at: ColumnType<Date | null, string | null | undefined, string | null>;
  created_at: ColumnType<Date, string | undefined, never>;
}

/** Migration 0135 — liberação temporária (doc 02 §9). `code_mac` nulo até a aprovação do alvo administrador. */
export interface IamTemporaryAccessTable {
  id: ColumnType<string, string | undefined, never>;
  organization_id: string;
  local_user_id: string;
  grant_type: string;
  /** Nulo na liberação local do servidor (migration 0136): então `granted_by_os_operator` é o autor. */
  granted_by_local_user_id: ColumnType<string | null, string | null | undefined, never>;
  granted_by_os_operator: ColumnType<string | null, string | null | undefined, never>;
  second_approver_local_user_id: ColumnType<
    string | null,
    string | null | undefined,
    string | null
  >;
  target_is_admin: boolean;
  code_mac: ColumnType<Buffer | null, Buffer | null | undefined, Buffer | null>;
  pepper_id: ColumnType<string | null, string | null | undefined, string | null>;
  reason: string;
  expires_at: ColumnType<Date, string, never>;
  approved_at: ColumnType<Date | null, string | null | undefined, string | null>;
  used_at: ColumnType<Date | null, string | null | undefined, string | null>;
  revoked_at: ColumnType<Date | null, string | null | undefined, string | null>;
  created_at: ColumnType<Date, string | undefined, never>;
}

/** Migration 0132 — por que um tipo de item de repasse ficou com a conta desligada por R06 (R09 lê os itens ao vivo). */
export interface IamHandoverParkedTable {
  organization_id: string;
  local_user_id: string;
  /** company_owner | ... | crm_owner | ai_schedule_owner (CHECK da migration). */
  item_type: string;
  /** no_target | target_invalid | item_not_transferable | transfer_error. */
  parked_reason: ColumnType<string, string, string>;
  updated_at: ColumnType<Date, string | undefined, string>;
}

/** Migration 0129 — contadores do login de contingência no Postgres (janela fixa). Sem RLS: só hash, IP e contagem. */
export interface IamContingencyLimitTable {
  /** ip | identifier (legado) | identifier_ip | global | start_ip. */
  scope: string;
  key: string;
  window_start: ColumnType<Date, string | undefined, string>;
  count: number;
  /** Espera do par (identificador, IP) até este instante (migration 0131). */
  blocked_until: ColumnType<Date | null, string | null | undefined, string | null>;
}

/** Migration 0123 — chave pública de máquina do CMIaM, por classe. Escrita só fora de banda. */
export interface IamMachineKeyTable {
  organization_id: string;
  kid: string;
  /** 'read' | 'write' | 'admin' | 'contingency'. */
  key_class: string;
  /** Coordenada `x` da JWK Ed25519, base64url. Nunca a privada. */
  public_key: string;
  not_before: ColumnType<Date, string, string>;
  not_after: ColumnType<Date, string, string>;
  revoked_at: ColumnType<Date, string | null | undefined, string | null> | null;
  added_by: string;
  created_at: ColumnType<Date, string | undefined, never>;
}

/** Migration 0123 — `jti` já visto, para recusar replay da API de máquina. */
export interface IamMachineJtiTable {
  organization_id: string;
  jti: string;
  expires_at: ColumnType<Date, string, string>;
}

/** Migration 0126 — `sid` centrais já encerrados (saída global). Lida pelo `callback` (corrida, V15). */
export interface IamEndedSidTable {
  organization_id: string;
  sid: string;
  ended_at: ColumnType<Date, string | undefined, never>;
  retain_until: ColumnType<Date, string | undefined, string>;
}

/** Migration 0126 — aviso pendente ao `end-session` do CMIaM, repetido por até 24 h. */
export interface IamLogoutOutboxTable {
  id: Generated<string>;
  organization_id: string;
  cmiam_sid: string;
  /** 'pending' | 'done' | 'expired'. */
  status: ColumnType<string, string | undefined, string>;
  attempts: ColumnType<number, number | undefined, number>;
  next_attempt_at: ColumnType<Date, string | undefined, string>;
  expires_at: ColumnType<Date, string | undefined, never>;
  last_error: ColumnType<string | null, string | null | undefined, string | null>;
  created_at: ColumnType<Date, string | undefined, never>;
  completed_at: ColumnType<Date | null, string | null | undefined, string | null>;
}

/** Migration 0134 (CMIaM F4, C5) — eventos do produto para o CMIaM (P07): `local_deactivation`, `local_erasure`, `catalog_changed`. */
export interface IamEventOutboxTable {
  id: Generated<string>;
  organization_id: string;
  event_id: ColumnType<string, string | undefined, never>;
  event_type: string;
  local_user_id: string | null;
  actor_local_user_id: ColumnType<string | null, string | null | undefined, never>;
  occurred_at: ColumnType<Date, string | undefined, never>;
  /** Só ids e códigos (doc 04 §7). */
  payload: ColumnType<Record<string, unknown>, string | undefined, never>;
  attempts: ColumnType<number, number | undefined, number>;
  next_attempt_at: ColumnType<Date, string | undefined, string>;
  sent_at: ColumnType<Date | null, string | null | undefined, string | null>;
  last_error: ColumnType<string | null, string | null | undefined, string | null>;
  /** Fim da vida de um `local_deactivation` como origem do desligamento (reativação da conta). */
  cleared_at: ColumnType<Date | null, string | null | undefined, string | null>;
  created_at: ColumnType<Date, string | undefined, never>;
}

/** Migration 0128 (CMIaM F3, C-1) — estado da ligação com o CMIaM (doc 02 §3.3): o `LinkSnapshot` do SDK em colunas. */
export interface IamLinkStateTable {
  organization_id: string;
  /** NORMAL | DEGRADING | CONTINGENCY | RECOVERING | ANOMALY | DECLARED | SERVICE_REFUSED. */
  state: ColumnType<string, string | undefined, string>;
  since: ColumnType<Date, string | undefined, string>;
  consecutive_failures: ColumnType<number, number | undefined, number>;
  first_failure_at: ColumnType<Date | null, string | null | undefined, string | null>;
  available_streak: ColumnType<number, number | undefined, number>;
  refused_streak: ColumnType<number, number | undefined, number>;
  ever_available: ColumnType<boolean, boolean | undefined, boolean>;
  pending_items: ColumnType<number, number | undefined, number>;
  reconciliation_confirmed: ColumnType<boolean, boolean | undefined, boolean>;
  declared_since: ColumnType<Date | null, string | null | undefined, string | null>;
  declared_until: ColumnType<Date | null, string | null | undefined, string | null>;
  declared_used_ms: ColumnType<string, Int8Input | undefined, Int8Input>;
  last_available_at: ColumnType<Date | null, string | null | undefined, string | null>;
  last_probe_at: ColumnType<Date | null, string | null | undefined, string | null>;
  last_probe_class: ColumnType<string | null, string | null | undefined, string | null>;
  last_probe_reason: ColumnType<string | null, string | null | undefined, string | null>;
  /** Maior `seq` de P05 já aplicado, em texto decimal. */
  security_cursor: ColumnType<string, string | undefined, string>;
  last_feed_at: ColumnType<Date | null, string | null | undefined, string | null>;
  updated_at: ColumnType<Date, string | undefined, string>;
}

/** Migration 0128 — uma linha por mudança de estado da ligação (doc 02 §3.5). Sem corpo de resposta. */
export interface IamAvailabilityEvidenceTable {
  evidence_id: Generated<string>;
  organization_id: string;
  observed_at: ColumnType<Date, string | undefined, never>;
  /** available | unavailable | anomaly | service_refused; nula em declaração e reconciliação. */
  class: string | null;
  reason: string;
  duration_ms: number | null;
  kid: string | null;
  nonce_hash: string | null;
  state_from: string;
  state_to: string;
  failure_count: ColumnType<number, number | undefined, number>;
}

/** Migration 0128 — recusas duráveis de pessoa vindas do feed P05 (doc 02 §5). Só código e ids. */
export interface IamRefusalLedgerTable {
  id: Generated<string>;
  organization_id: string;
  local_user_id: string;
  external_id: string;
  /** person_suspended | person_disabled | product_access_revoked | link_revoked | credential_compromised. */
  refusal_code: string;
  identity_epoch: Int8Input;
  event_id: string;
  set_at: ColumnType<Date, string | undefined, never>;
  cleared_at: ColumnType<Date | null, string | null | undefined, string | null>;
}

/** Migration 0123 — idempotência da API de máquina (lease e fencing). Sem nome nem e-mail. */
export interface IamAppliedOperationTable {
  organization_id: string;
  idempotency_key: string;
  request_sha256: string;
  /** 'in_progress' | 'completed' | 'rejected'. */
  status: ColumnType<string, string | undefined, string>;
  lease_expires_at: ColumnType<Date, string, string>;
  fencing_token: ColumnType<string, Int8Input | undefined, Int8Input>;
  item_result: ColumnType<unknown, string | null | undefined, string | null> | null;
  applied_at: ColumnType<Date, string | null | undefined, string | null> | null;
  created_at: ColumnType<Date, string | undefined, never>;
}

/**
 * Migration 0084 (F4) — quem pode agir sobre o Sistema de Atualização de Produção: o papel que
 * era `realm_access.roles` no token do Keycloak (`cmcrm-platform-operator`) e que continua sendo
 * exatamente isso no token, depois desta fase. O que mudou é de onde ele vem.
 *
 * GLOBAL de propósito, e por isso fora de `users`: `users` é por organização (RLS), e um direito
 * que vale para a instalação inteira morando numa tabela recortada por tenant é mentira de
 * escopo — haveria uma linha por organização dizendo a mesma coisa, livres para divergir. É a
 * mesma propriedade que o `PlatformOperatorGuard` já exigia: "a única credencial deste sistema
 * que não pertence a organização nenhuma".
 */
export interface PlatformOperatorsTable {
  email: string;
  created_at: ColumnType<Date, string | undefined, never>;
  note: string | null;
}

/** Migration 0038 — pedido formal do titular (art. 18 LGPD) e o que foi executado. */
export interface DataSubjectRequestsTable {
  id: Generated<string>;
  organization_id: string;
  /** 'acesso' | 'esquecimento' | 'portabilidade'. */
  kind: string;
  /** 'pessoa' | 'lead' | 'usuario'. */
  subject_type: string;
  subject_id: string | null;
  subject_label: string;
  /** 'pendente' | 'concluido' | 'rejeitado'. */
  status: ColumnType<string, string | undefined, string>;
  requested_by_user_id: string | null;
  executed_by_user_id: string | null;
  responsible_user_id: ColumnType<string | null, string | null | undefined, string | null>;
  executed_at: ColumnType<Date, string | null | undefined, string | null> | null;
  notes: string | null;
  result: ColumnType<unknown, string | null | undefined, string | null> | null;
  created_at: ColumnType<Date, string | undefined, never>;
}

/** Dono: módulo `companies` (doc 10 §2 item 3) — nenhum outro módulo consulta esta tabela direto. */
export interface CompaniesTable {
  id: Generated<string>;
  organization_id: string;
  name: string;
  legal_name: string | null;
  tax_id: string | null;
  domain: string | null;
  sector: ColumnType<string, string | undefined, string>;
  segment: string | null;
  /** 'prospect' | 'cliente' | 'parceiro' | 'distribuidor' | 'integrador' | 'fornecedor' | 'concorrente' | 'orgao-publico' | 'inativa'. */
  type: ColumnType<string, string | undefined, string>;
  owner_user_id: string | null;
  relationship_status: ColumnType<string, string | undefined, string>;
  /** 'alto' | 'medio' | 'baixo', opcional. */
  potential: string | null;
  last_interaction_at: ColumnType<Date, string | undefined | null, string | null>;
  last_interaction_summary: string | null;
  next_action: string | null;
  origin: string | null;
  tags: ColumnType<string[], string[] | undefined, string[]>;
  /** Mantido por trigger (`companies_search_vector_update`) — nunca escrito pela aplicação. */
  search_vector: ColumnType<unknown, never, never>;
  /** doc 12 Fase 1 (migration 0016) — grupo econômico ao qual a empresa pertence, opcional. Escrito só por `CompaniesService` (dono da tabela). */
  economic_group_id: string | null;
  /**
   * Fase 4 do doc 19 (migration 0064) — **nome fantasia**, que é o APELIDO da empresa e nunca
   * o nome: pelo fantasia, a matriz da Petrobras se chamaria "PETROBRAS - EDISE", o nome do
   * edifício-sede. Quem nomeia é a razão social (`legal_name`).
   */
  trade_name: string | null;
  /**
   * Fase 4 do doc 19 (migration 0064) — raiz de 8 dígitos, que identifica a EMPRESA (o CNPJ
   * inteiro identifica o estabelecimento). É por ela que dois cadastros são reconhecidos como
   * filiais da mesma empresa em vez de virarem um grupo econômico.
   */
  cnpj_root: string | null;
  /**
   * Fase 4 do doc 19 (migration 0064) — quadro de sócios publicado pela Receita. O documento
   * de pessoa física vem MASCARADO da fonte (`***981437**`): serve para comparar duas
   * empresas entre si, nunca para identificar alguém.
   */
  partners: ColumnType<CnpjPartnerEntry[], string | undefined, string>;
  /** doc 12 Fase 15 (migration 0022) — enriquecimento real por CNPJ (BrasilAPI), populado na criação. Null até uma chamada real bem-sucedida (nunca dado inventado). */
  cnae_code: string | null;
  cnae_description: string | null;
  cnae_secondary: ColumnType<CnaeSecondaryEntry[], string | undefined, string>;
  registration_status: string | null;
  legal_nature: string | null;
  company_size: string | null;
  address: ColumnType<EnrichedAddress | null, string | undefined | null, string | null>;
  /**
   * A ÚLTIMA fonte que escreveu algum campo desta empresa ('brasilapi' | 'econodata' | null).
   * Preservado com o significado antigo para não quebrar quem já lê; desde a Fase 4 do doc 14
   * a lista completa está em `enrichment_sources`, e a proveniência real é por campo, em
   * `company_enrichment_fields`.
   */
  enrichment_source: string | null;
  enriched_at: ColumnType<Date | null, string | undefined | null, string | null>;
  /** doc 12 Fase 16 (migration 0023) — gatilho real do enriquecimento automático de inteligência de conta (`CompaniesService`, transição false→true). */
  is_strategic: ColumnType<boolean, boolean | undefined, boolean>;
  /**
   * Fase 4 do doc 14 (migration 0050) — colunas escalares de enriquecimento. Existem **só**
   * para a LISTA filtrar/ordenar com índice; a fonte da proveniência é
   * `company_enrichment_fields`. Faturamento e headcount guardam valor e faixa porque a
   * Econodata trabalha em faixa a nível de CNPJ (`valor` é o ponto médio) — mostrar só o
   * ponto médio daria uma falsa precisão.
   */
  annual_revenue: ColumnNumeric | null;
  annual_revenue_min: ColumnNumeric | null;
  annual_revenue_max: ColumnNumeric | null;
  headcount: number | null;
  headcount_min: number | null;
  headcount_max: number | null;
  /** `perfilNegocio.porte` da Econodata — NÃO é `company_size` (enquadramento da Receita). */
  business_size: string | null;
  enrichment_sources: ColumnType<string[], string[] | undefined, string[]>;
  last_enrichment_run_id: string | null;
  created_at: ColumnType<Date, string | undefined, never>;
  updated_at: ColumnType<Date, string | undefined, never>;
  /** D-ARQUIVAR (migration 0115) — arquivamento lógico, nunca `DELETE` físico; nulo é o estado normal. */
  archived_at: ColumnType<Date, string | undefined | null, string | null>;
}

/** Dono: módulo `economic-groups` (doc 12 Fase 1, migration 0016) — objeto de primeira classe do doc 01 §7.4. */
export interface EconomicGroupsTable {
  id: Generated<string>;
  organization_id: string;
  name: string;
  controlling_company_id: string | null;
  sector: ColumnType<string, string | undefined, string>;
  regions: ColumnType<string[], string[] | undefined, string[]>;
  estimated_revenue: string | null;
  /** 'alto' | 'medio' | 'baixo', opcional. */
  potential: string | null;
  classification: string | null;
  responsible_user_id: string | null;
  summary: string | null;
  risks: ColumnType<string[], string[] | undefined, string[]>;
  notes: string | null;
  tags: ColumnType<string[], string[] | undefined, string[]>;
  last_reviewed_at: ColumnType<Date, string | undefined | null, string | null>;
  /** Mantido por trigger (`economic_groups_search_vector_update`) — nunca escrito pela aplicação. */
  search_vector: ColumnType<unknown, never, never>;
  created_at: ColumnType<Date, string | undefined, never>;
  updated_at: ColumnType<Date, string | undefined, never>;
  /** D-ARQUIVAR (migration 0115) — arquivamento lógico, nunca `DELETE` físico; nulo é o estado normal. */
  archived_at: ColumnType<Date, string | undefined | null, string | null>;
}

/** Dono: módulo `economic-groups` — curadoria explícita de pessoas estratégicas por grupo (doc 01 §7.4). */
export interface EconomicGroupKeyPeopleTable {
  id: Generated<string>;
  organization_id: string;
  economic_group_id: string;
  person_id: string;
  note: string | null;
  created_at: ColumnType<Date, string | undefined, never>;
}

/** Dono: módulo `people` (doc 10 §2 item 3). */
export interface PeopleTable {
  id: Generated<string>;
  organization_id: string;
  name: string;
  title: string | null;
  department: string | null;
  emails: ColumnType<string[], string[] | undefined, string[]>;
  phones: ColumnType<string[], string[] | undefined, string[]>;
  /** 'alta' | 'media' | 'baixa', opcional. */
  influence: string | null;
  decision_role: string | null;
  /** 'forte' | 'media' | 'fraca', opcional. */
  relationship_strength: string | null;
  owner_user_id: string | null;
  last_interaction_at: ColumnType<Date, string | undefined | null, string | null>;
  /** 'ativo' | 'inativo'. */
  status: ColumnType<string, string | undefined, string>;
  search_vector: ColumnType<unknown, never, never>;
  /** doc 12 Fase 16 (migration 0023) — proveniência real de contato trazido por enriquecimento externo. 'econodata' | null. */
  enrichment_source: string | null;
  enriched_at: ColumnType<Date | null, string | undefined | null, string | null>;
  /** Migration 0038 (LGPD) — preenchido pelo direito ao esquecimento; a linha sobrevive sem dado pessoal. */
  anonymized_at: ColumnType<Date | null, string | undefined | null, string | null>;
  /**
   * Fase 4 do doc 14 (migration 0050) — campos que a API de enriquecimento já devolvia e a
   * tela descartava, mais os campos novos de D11/D13.
   *
   * ⚠ `birth_date` é dado pessoal sensível: entra na anonimização de `PrivacyService` e no
   * catálogo de retenção da Fase 1.
   */
  birth_date: ColumnType<Date | null, string | undefined | null, string | null>;
  joined_company_at: ColumnType<Date | null, string | undefined | null, string | null>;
  linkedin_url: string | null;
  photo_url: string | null;
  /** 0219: nascimento sem ano; com ano, `birth_date` também é gravado. */
  birth_day: ColumnType<number | null, number | null | undefined, number | null>;
  birth_month: ColumnType<number | null, number | null | undefined, number | null>;
  birthday_reminder: ColumnType<boolean, boolean | undefined, boolean>;
  social_links: ColumnType<string[], string[] | undefined, string[]>;
  language: string | null;
  timezone: string | null;
  /** 'email' | 'telefone' | 'whatsapp' | 'linkedin' | 'presencial'. */
  preferred_channel: string | null;
  notes: string | null;
  assistant_name: string | null;
  assistant_phone: string | null;
  assistant_email: string | null;
  /** Postura (D11) — taxonomia `contact_stance`. NÃO confundir com `decision_role`. */
  stance: string | null;
  /** `nivelDecisao` cru da Econodata (C-LEVEL, DIREÇÃO, …) — insumo da sugestão de hierarquia. */
  decision_level: string | null;
  /**
   * "Reporta a" (escopo 7). ⚠ A FK não compõe `organization_id` e o check de integridade roda
   * sem RLS: a guarda de mesmo tenant é de aplicação (`PeopleService`), assim como a de ciclo.
   */
  reports_to_person_id: string | null;
  /** `dataDado` — quando a FONTE observou os dados desta pessoa. */
  enrichment_observed_at: ColumnType<Date | null, string | undefined | null, string | null>;
  created_at: ColumnType<Date, string | undefined, never>;
  updated_at: ColumnType<Date, string | undefined, never>;
  /** D-ARQUIVAR (migration 0115) — arquivamento lógico, nunca `DELETE` físico; nulo é o estado normal. */
  archived_at: ColumnType<Date, string | undefined | null, string | null>;
  /** 0211: quando uma pessoa escreveu ou apagou o cargo; a consulta automática não o refaz. */
  title_reviewed_at: ColumnType<Date | null, string | null | undefined, string | null>;
}

/** Vínculo N:N Empresa↔Pessoa (`PersonCompanyLink` do protótipo) — dono: módulo `people`. */
export interface CompanyPeopleTable {
  organization_id: string;
  company_id: string;
  person_id: string;
  title: string | null;
  department: string | null;
  is_current: ColumnType<boolean, boolean | undefined, boolean>;
  /** 'funcionario' | 'consultor' | 'terceiro'. */
  link_type: ColumnType<string, string | undefined, string>;
  /** 0211: qualificação do quadro societário, com fonte e data; nunca é o cargo. */
  partner_qualification: ColumnType<string | null, string | null | undefined, string | null>;
  partner_qualification_source: ColumnType<string | null, string | null | undefined, string | null>;
  partner_qualification_at: ColumnType<Date | null, string | null | undefined, string | null>;
  created_at: ColumnType<Date, string | undefined, never>;
}

/**
 * Vínculo N:N Oportunidade↔Pessoa (F2 do programa CMCRM, migration 0079) — distinto de
 * `CompanyPeopleTable`: aqui `influence`/`role`/`stance`/`interest` são ESPECÍFICOS desta
 * oportunidade, nunca copiados de volta para `people`. Dono: módulo `stakeholders`.
 */
export interface OpportunityStakeholdersTable {
  id: Generated<string>;
  organization_id: string;
  opportunity_id: string;
  person_id: string;
  /** `PERSON_DECISION_ROLES` (enum fixo, mesmo de `people.decision_role`). */
  role: string | null;
  /** Taxonomia `contact_influence` (mesma de `people.influence`), validada em `StakeholdersService`. */
  influence: string | null;
  /** Enum fixo `alto` | `medio` | `baixo` — conceito novo, sem equivalente em `people`. */
  interest: string | null;
  /** Taxonomia `contact_stance` (mesma de `people.stance`), validada em `StakeholdersService`. */
  stance: string | null;
  /** Self-referência a `people.id` (não a outra linha desta tabela) — mesma nota de `people.reports_to_person_id`. */
  reports_to_person_id: string | null;
  confirmed_by_user_id: string | null;
  created_at: ColumnType<Date, string | undefined, never>;
  updated_at: ColumnType<Date, string | undefined, never>;
}

/**
 * Vínculo direto produto↔oportunidade, FORA de uma proposta (F3 do programa CMCRM, migration
 * 0080) — rascunho/pré-proposta informal. `promoted_proposal_id`/`promoted_at`: quando promovido
 * (`OpportunityProductsService.promote`), a linha vira histórico read-only — preço real passa a
 * morar só na Proposta (`proposal_items`), nunca mais aqui. Dono: módulo `opportunity-products`.
 */
export interface OpportunityProductsTable {
  id: Generated<string>;
  organization_id: string;
  opportunity_id: string;
  product_id: string | null;
  quantity: ColumnType<string, ColumnNumeric | undefined, ColumnNumeric>;
  estimated_price: ColumnType<string, ColumnNumeric, ColumnNumeric>;
  notes: string | null;
  promoted_proposal_id: string | null;
  promoted_at: ColumnType<Date | null, string | undefined | null, string | null>;
  created_by_user_id: string | null;
  created_at: ColumnType<Date, string | undefined, never>;
  updated_at: ColumnType<Date, string | undefined, never>;
}

/**
 * Vínculo direto produto↔empresa (F3 do programa CMCRM, migration 0080) — puro registro/
 * histórico de relacionamento, nunca promove a Proposta diretamente (proposta sempre nasce de
 * uma oportunidade). Dono: módulo `company-products`.
 */
export interface CompanyProductsTable {
  id: Generated<string>;
  organization_id: string;
  company_id: string;
  product_id: string | null;
  quantity: ColumnType<string, ColumnNumeric | undefined, ColumnNumeric>;
  estimated_price: ColumnType<string, ColumnNumeric, ColumnNumeric>;
  notes: string | null;
  created_by_user_id: string | null;
  created_at: ColumnType<Date, string | undefined, never>;
  updated_at: ColumnType<Date, string | undefined, never>;
}

/** Dono: módulo `pipelines` (doc 10 §2 item 3). Fase 3: 1 pipeline fixo seedado por organização. */
export interface PipelinesTable {
  id: Generated<string>;
  organization_id: string;
  name: string;
  is_default: ColumnType<boolean, boolean | undefined, boolean>;
  /**
   * Tipo de negócio que este pipeline atende (migration 0052, doc 14 Fase 5 escopo 2). Único
   * por organização quando não nulo — é o que torna o roteamento determinístico. `null` = o
   * pipeline existe e é usável, mas não é destino automático de nenhuma oportunidade nova.
   */
  deal_type: ColumnType<DealType | null, DealType | null | undefined, DealType | null>;
  created_at: ColumnType<Date, string | undefined, never>;
}

/** doc 14 Fase 5 escopo 2 (D19). Enum de código, deliberadamente fora de `taxonomy_terms` — ver o cabeçalho da migration 0052. */
export type DealType = "nova_venda" | "renovacao" | "expansao";

/** Dono: módulo `pipelines`. `key` é o slug estável (ex. 'negociacao') usado pela regra de campo obrigatório. */
export interface StagesTable {
  id: Generated<string>;
  organization_id: string;
  pipeline_id: string;
  key: string;
  name: string;
  stage_order: number;
  /** 'aberta' | 'ganha' | 'perdida'. */
  type: string;
  tone: string | null;
  description: string | null;
  entry_criteria: string | null;
  exit_trigger: string | null;
  suggested_probability: number | null;
  /** item 43 do doc08: exigência real de backend por etapa, não fixture de frontend. */
  requires_next_action: ColumnType<boolean, boolean | undefined, boolean>;
  requires_expected_close_date: ColumnType<boolean, boolean | undefined, boolean>;
  /** Fase 22 (doc 12): desativar não apaga nem esconde etapa, só bloqueia como destino de oportunidade nova/movida (migration 0033). */
  is_active: ColumnType<boolean, boolean | undefined, boolean>;
  created_at: ColumnType<Date, string | undefined, never>;
}

/** Dono: módulo `opportunities` (doc 10 §2 item 3). `last_contact_at` alimenta a regra de SLA/reatribuição via Temporal. */
/** 0174 — catálogo de vertical/subvertical da organização. */
export interface VerticalsTable {
  id: Generated<string>;
  organization_id: string;
  name: string;
  name_key: string;
  /** `bigint`: o driver devolve texto. */
  sort_order: ColumnType<string, number | undefined, number>;
  is_active: ColumnType<boolean, boolean | undefined, boolean>;
  first_used_at: ColumnType<Date | null, string | undefined, string>;
  created_at: ColumnType<Date, string | undefined, never>;
  updated_at: ColumnType<Date, string | undefined, string>;
}

export interface SubverticalsTable extends VerticalsTable {
  vertical_id: string;
}

export interface VerticalCatalogStateTable {
  organization_id: string;
  /** bigint: o driver devolve texto. */
  version: ColumnType<string, number | undefined, number>;
  synced_version: ColumnType<string | null, number | null | undefined, number | null>;
  peer_supports: ColumnType<boolean, boolean | undefined, boolean>;
  synced_at: ColumnType<Date | null, string | null | undefined, string | null>;
  last_error: ColumnType<string | null, string | null | undefined, string | null>;
}

export interface OpportunitiesTable {
  id: Generated<string>;
  organization_id: string;
  name: string;
  company_id: string;
  pipeline_id: string;
  stage_id: string;
  /**
   * Tipo de negócio (migration 0052, doc 14 Fase 5 escopo 2) — é ele que escolhe o pipeline
   * de destino na criação. Toda oportunidade anterior à migration é `nova_venda` e **não foi
   * movida de pipeline**; ver a regra de migração no cabeçalho da 0052.
   */
  deal_type: ColumnType<DealType, DealType | undefined, DealType>;
  owner_user_id: string | null;
  /** Pré-vendas vinculado (doc 01 §13.5, escopo "oportunidades vinculadas"). */
  presales_user_id: string | null;
  origin: string | null;
  /** 'aberta' | 'ganha' | 'perdida'. */
  status: ColumnType<string, string | undefined, string>;
  value: ColumnType<string, ColumnNumeric | undefined, ColumnNumeric>;
  currency: ColumnType<string, string | undefined, string>;
  expected_close_date: ColumnType<Date, string | undefined | null, string | null>;
  probability: number | null;
  next_action: string | null;
  next_action_date: ColumnType<Date, string | undefined | null, string | null>;
  outcome_reason: string | null;
  latest_proposal_summary: string | null;
  risks: ColumnType<string[], string[] | undefined, string[]>;
  /**
   * Migration 0092 (Fase 2, tarefa C2, decisão do dono C2-1) — valor aprovado de uma sugestão
   * de `opportunity_enrichment_suggestions` (mesmos nomes de `ProjectSheet`,
   * `apps/api/.../presales-sheet.ts`). `deadline` é o prazo de ENTREGA da proposta do edital,
   * nunca `expected_close_date` (quando o vendedor espera FECHAR a venda) — semânticas
   * diferentes, mesma classe de bug já registrada antes neste produto.
   */
  vertical_id: ColumnType<string | null, string | null | undefined, string | null>;
  subvertical_id: ColumnType<string | null, string | null | undefined, string | null>;
  vertical: string | null;
  description: string | null;
  deadline: ColumnType<Date, string | undefined | null, string | null>;
  procurement_modality: string | null;
  procurement_subtype: string | null;
  last_contact_at: ColumnType<Date, string | undefined, string>;
  search_vector: ColumnType<unknown, never, never>;
  created_at: ColumnType<Date, string | undefined, never>;
  updated_at: ColumnType<Date, string | undefined, never>;
  /** Exclusão lógica (D-EXCLUIR-OPORTUNIDADE, migration 0105) — nulo é o estado normal; nunca DELETE físico. */
  deleted_at: ColumnType<Date, string | undefined | null, string | null>;
  /** CMPEX F7 (0163): 'standard' (padrão) ou 'addendum' — oportunidade de aditivo, ganha e ligada à venda de origem. */
  kind: ColumnType<
    "standard" | "addendum",
    "standard" | "addendum" | undefined,
    "standard" | "addendum"
  >;
  /** CMPEX F7 (0163): a venda original de um aditivo; nulo nas oportunidades comuns. */
  origin_opportunity_id: string | null;
}

/** Trilha real de movimentação de etapa (doc 10 §3, critério "tudo persistido") — base de dado para SLA/auditoria futura. */
/** CMPEX F7 (0161): revisão contígua por oportunidade; escrita só pelo gatilho `cmpex_emit`. */
export interface CmpexOpportunityRevisionsTable {
  organization_id: string;
  opportunity_id: string;
  /** `bigint`: o driver entrega texto. */
  last_revision: ColumnType<string, never, never>;
  updated_at: ColumnType<Date, string | undefined, string>;
}

/** CMPEX F7 (0161): outbox de eventos de venda. `payload_bytes` são os bytes exatos e imutáveis. */
export interface CmpexOutboxTable {
  id: Generated<string>;
  seq: ColumnType<string, never, never>;
  organization_id: string;
  event_id: string;
  opportunity_id: string;
  revision: ColumnType<string, number, number>;
  event_type: string;
  payload_bytes: ColumnType<Buffer, never, never>;
  payload_sha256: string;
  dedupe_key: string | null;
  state: ColumnType<
    "pending" | "sent" | "rejected" | "paused",
    never,
    "pending" | "sent" | "rejected" | "paused"
  >;
  attempts: ColumnType<string, never, number>;
  next_attempt_at: ColumnType<Date, never, string>;
  last_error_code: ColumnType<string | null, never, string | null>;
  delivered_at: ColumnType<Date | null, never, string | null>;
  receipt: ColumnType<unknown, never, string | null>;
  occurred_at: Date;
  created_at: Date;
}

/** CMPEX F7 (0162): vínculo 1:N oportunidade ganha -> projetos do CMPEX, por desdobramento. */
export interface OpportunityCmpexProjectsTable {
  id: Generated<string>;
  organization_id: string;
  opportunity_id: string;
  desdobramento: string;
  cmpex_project_ref: string;
  pair_id: string | null;
  linked_at: ColumnType<Date, string | undefined, never>;
}

/** CMPEX F7 (0163): livro append-only dos aditivos (delta assinado; correção = novo aditivo de supressão, delta negativo). */
export interface OpportunityAddendumLedgerTable {
  id: Generated<string>;
  organization_id: string;
  event_id: string;
  event_type: "addendum.client_accepted";
  addendum_ref: string;
  revision: ColumnType<string, number, never>;
  origin_opportunity_id: string;
  addendum_opportunity_id: string | null;
  signed_amount_delta: ColumnType<string, ColumnNumeric, never>;
  currency: string;
  contract_ref: string | null;
  payload_sha256: string;
  occurred_at: ColumnType<Date, string, never>;
  created_at: ColumnType<Date, string | undefined, never>;
}

export interface OpportunityStageHistoryTable {
  id: Generated<string>;
  organization_id: string;
  opportunity_id: string;
  from_stage_id: string | null;
  to_stage_id: string;
  changed_by_user_id: string | null;
  changed_at: ColumnType<Date, string | undefined, never>;
  /** CRM-G3b (0148): desfecho desfeito numa reabertura; nulo em movimentação comum. */
  reopened_from_status: "ganha" | "perdida" | null;
  reopened_from_outcome_reason: string | null;
}

/** Foto de cadastro (0218), recodificada; dono: módulo `record-photos`. */
export interface RecordPhotosTable {
  id: Generated<string>;
  organization_id: string;
  person_id: ColumnType<string | null, string | undefined, string | null>;
  company_id: ColumnType<string | null, string | undefined, string | null>;
  economic_group_id: ColumnType<string | null, string | undefined, string | null>;
  image: string;
  thumb: string;
  sha256: string;
  size_bytes: number;
  updated_by_user_id: string | null;
  updated_at: ColumnType<Date, string | undefined, string>;
}

/** Data efetiva confirmada da venda (0210), só acréscimo; dono: módulo `opportunities`. */
export interface OpportunityWinDatesTable {
  id: Generated<string>;
  organization_id: string;
  opportunity_id: string;
  history_id: string;
  effective_date: ColumnType<Date, string, never>;
  previous_date: ColumnType<Date | null, string | null, never>;
  justification: string | null;
  recorded_by_user_id: string | null;
  recorded_at: ColumnType<Date, string | undefined, never>;
}

/** Dono: módulo `leads` (doc 10 §2 item 3). */
export interface LeadsTable {
  id: Generated<string>;
  organization_id: string;
  contact_name: string | null;
  /** 'whatsapp'|'formulario'|'email'|'evento'|'indicacao'|'importacao'|'api'|'integracao'|'manual'. */
  origin: ColumnType<string, string | undefined, string>;
  /** 'novo'|'em-qualificacao'|'qualificado'|'descartado'|'convertido'. */
  status: ColumnType<string, string | undefined, string>;
  /** Por que foi qualificado ou descartado (migration 0180). */
  status_reason: ColumnType<string | null, string | undefined | null, string | null>;
  channel_handle: ColumnType<string, string | undefined, string>;
  message: string | null;
  owner_user_id: string | null;
  converted_company_id: string | null;
  converted_opportunity_id: string | null;
  ambiguous_matches: ColumnType<unknown, string | undefined, string>;
  /** Fase 10 (doc 10 §3): flag neutra própria de `leads` (doc 10 prompt desta fase) — setada/limpa por `LeadsService`, nunca escrita direta por `ai-agents`. */
  ai_suggestion_pending: ColumnType<boolean, boolean | undefined, boolean>;
  /** Migration 0038 (LGPD) — mesmo mecanismo de `people.anonymized_at`. */
  anonymized_at: ColumnType<Date | null, string | undefined | null, string | null>;
  created_at: ColumnType<Date, string | undefined, never>;
  updated_at: ColumnType<Date, string | undefined, never>;
  /** D-ARQUIVAR (migration 0115) — arquivamento lógico, nunca `DELETE` físico; nulo é o estado normal. */
  archived_at: ColumnType<Date, string | undefined | null, string | null>;
}

/**
 * Prova persistida da regra determinística de SLA/reatribuição (doc 07 §2.19, ADR 0003) —
 * gravada pela activity do Temporal, nunca pelo frontend (doc 10 §3, critério backend-first).
 */
export interface SlaEventsTable {
  id: Generated<string>;
  organization_id: string;
  opportunity_id: string;
  /** 'reatribuicao' | 'alerta_sla' | 'fechamento_atrasado' (Fase 21). */
  kind: string;
  days_since_last_contact: number | null;
  /** Fase 21 — só preenchida para `kind: 'fechamento_atrasado'` (migration 0030). */
  days_overdue: number | null;
  previous_owner_user_id: string | null;
  new_owner_user_id: string | null;
  detail: string | null;
  created_at: ColumnType<Date, string | undefined, never>;
}

/** Fase 21 (doc 12 §3, Tema 8, Parte B) — dona: módulo `notifications` (migration 0031). */
export interface NotificationsTable {
  id: Generated<string>;
  organization_id: string;
  user_id: string;
  /** 'aprovacao_pendente' | 'sla' | 'comunicacao_inbound' | 'integracao_sync'. */
  kind: string;
  title: string;
  body: string | null;
  route: string;
  source_table: string | null;
  source_id: string | null;
  read_at: ColumnType<Date, string | undefined | null, string | null> | null;
  created_at: ColumnType<Date, string | undefined, never>;
}

/** Fase 3 (doc 14 §2, migration 0041) — feriados por organização, usados pelo SLA em dias úteis. */
export interface OrganizationHolidaysTable {
  id: Generated<string>;
  organization_id: string;
  holiday_date: ColumnType<Date, string, string>;
  name: string;
  /** Feriado fixo (mesmo dia/mês todo ano): o ano de `holiday_date` é ignorado na comparação. */
  recurring_yearly: ColumnType<boolean, boolean | undefined, boolean>;
  created_at: ColumnType<Date, string | undefined, never>;
}

/**
 * Fase 3 (doc 14 §2, migration 0041) — configuração da INSTALAÇÃO, linha única (`id = true`),
 * sem `organization_id` e sem RLS (mesma classe de `job_runs`, migration 0032). O rate limit
 * global vive aqui de propósito: um tenant não deve poder afrouxar a própria cota.
 */
export interface PlatformSettingsTable {
  id: ColumnType<boolean, boolean | undefined, never>;
  rate_limit_enabled: ColumnType<boolean, boolean | undefined, boolean>;
  rate_limit_window_seconds: ColumnType<number, number | undefined, number>;
  rate_limit_max_requests: ColumnType<number, number | undefined, number>;
  /** Teto separado e apertado para rotas caras (ex. a exportação síncrona do §4.3 item 7). */
  rate_limit_heavy_max_requests: ColumnType<number, number | undefined, number>;
  rate_limit_heavy_window_seconds: ColumnType<number, number | undefined, number>;
  /** Teto de instalação para `organizations.upload_max_bytes`. */
  upload_max_bytes_ceiling: ColumnType<number, number | undefined, number>;
  updated_at: ColumnType<Date, string | undefined, never>;
}

/**
 * Fase 3 (doc 14 §2, migration 0042) — **alçadas de aprovação em faixas**. Substitui
 * `organizations.discount_approval_threshold_percent` (um único percentual global) e corrige a
 * pendência §4.3 item 5: antes disto, a fila de desconto **não tinha aprovação possível**,
 * porque o único teto existente era simultaneamente o que colocava o item na fila e o que
 * impedia aprová-lo.
 *
 * A faixa automática (`auto_approve`) é o teto de auto-aprovação — o que a coluna antiga era.
 * As faixas manuais dizem QUEM decide (`required_capability`, aplicada por guard real) e em
 * quanto tempo (`deadline_hours`), com escalonamento para a faixa seguinte quando o prazo
 * estoura. Desconto acima da última faixa é bloqueado: nenhuma alçada o cobre.
 */
export interface ApprovalTiersTable {
  id: Generated<string>;
  organization_id: string;
  /** 1-based e contíguo — a ordem das faixas É o nível de alçada. */
  level: number;
  min_percent: ColumnType<string, ColumnNumeric, ColumnNumeric>;
  max_percent: ColumnType<string, ColumnNumeric, ColumnNumeric>;
  auto_approve: ColumnType<boolean, boolean | undefined, boolean>;
  /** Chave do `CAPABILITY_CATALOG`. Null só com `auto_approve = true` (garantido por check). */
  required_capability: string | null;
  deadline_hours: number | null;
  created_at: ColumnType<Date, string | undefined, never>;
  updated_at: ColumnType<Date, string | undefined, never>;
}

/**
 * Fase 3 (doc 14 §2, migration 0043) — taxonomias com CRUD. Substitui cinco listas que só
 * existiam como `as const` em DTOs (`LEAD_ORIGINS`, `COMPANY_TYPES`, `TASK_PRIORITIES`,
 * `PROPOSAL_STATUSES`) e, no pior caso, **motivos de perda**, que não eram lista nenhuma:
 * `opportunities.outcome_reason` é texto livre e `analytics.service.ts` agregava por string
 * crua, então "preço" e "Preço alto" viravam duas linhas no relatório de perda.
 */
export interface TaxonomyTermsTable {
  id: Generated<string>;
  organization_id: string;
  /** 'lead_origin' | 'company_type' | 'task_priority' | 'proposal_status' | 'loss_reason'. */
  kind: string;
  /** Valor persistido nas colunas de negócio — imutável quando `is_system`. */
  slug: string;
  label: string;
  sort_order: ColumnType<number, number | undefined, number>;
  /** Desativar preserva o histórico e tira o termo das listas de escolha. */
  is_active: ColumnType<boolean, boolean | undefined, boolean>;
  /** Semeado a partir do enum antigo: slug imutável, não excluível. */
  is_system: ColumnType<boolean, boolean | undefined, boolean>;
  created_at: ColumnType<Date, string | undefined, never>;
  updated_at: ColumnType<Date, string | undefined, never>;
}

/**
 * Fase 3 (doc 14 §2, migration 0043) — templates de notificação. Os títulos/corpos eram strings
 * em português cravadas no worker (`activities.ts:315`, `324`, `378`, `393`, `402`, `1697`).
 * **Ausência de linha = texto padrão do código** (fallback deliberado: instalação nova funciona
 * sem INSERT nenhum, e template novo do worker não fica sem texto em organização existente).
 * Placeholders `{{...}}`, a mesma convenção de `organizations.email_signature_template`.
 */
export interface NotificationTemplatesTable {
  id: Generated<string>;
  organization_id: string;
  /** 'sla_alerta' | 'sla_reatribuicao' | 'fechamento_atrasado' | 'aprovacao_pendente' | … */
  template_key: string;
  /** 'in_app' hoje; 'email' pronto para quando o disparo por e-mail existir. */
  channel: ColumnType<string, string | undefined, string>;
  subject: string;
  body: string | null;
  /** Desligar volta ao texto padrão do código sem apagar o texto customizado. */
  is_active: ColumnType<boolean, boolean | undefined, boolean>;
  created_at: ColumnType<Date, string | undefined, never>;
  updated_at: ColumnType<Date, string | undefined, never>;
}

/**
 * Fase 3 (doc 14 §2, migration 0044, decisão D04) — armazenamento genérico do catálogo
 * extensível de integrações. O **registry é código** (`integrations/integration-catalog.ts`);
 * esta tabela é a opção de armazenamento para integrações de configuração simples sem tabela
 * dedicada (hoje o gate do Pre-Sales; amanhã Read.ai, credencial Econodata por organização).
 *
 * Não absorve `integration_connections`/`integration_custom_email_connections`/
 * `integration_calendar_connections` — dados de fato incompatíveis, já com tipagem e índice.
 * A integração WhatsApp Cloud API (que motivou a estratégia `organization_columns`, vivendo em
 * colunas de `organizations` em vez desta tabela — o webhook resolvia o tenant a partir do
 * payload ANTES de haver contexto de organização, e toda tabela desta fase tem RLS `force`
 * filtrando por `current_org_id()`) foi descontinuada e removida (migration 0082). Nenhuma
 * entrada ativa do catálogo usa `organization_columns` hoje.
 */
export interface IntegrationSettingsTable {
  id: Generated<string>;
  organization_id: string;
  /** Chave do catálogo em código (ex. 'presales'). */
  integration_key: string;
  /** Ligada/desligada — separado de "configurada". */
  enabled: ColumnType<boolean, boolean | undefined, boolean>;
  /** Campos NÃO sensíveis declarados pelo catálogo. */
  config: ColumnType<Record<string, unknown>, string | undefined, string>;
  /** Campos sensíveis, cifrados juntos num único blob JSON. Write-only, igual ao D03. */
  secret_ciphertext: string | null;
  configured_at: ColumnType<Date, string | undefined | null, string | null> | null;
  configured_by_user_id: string | null;
  last_test_at: ColumnType<Date, string | undefined | null, string | null> | null;
  last_test_ok: boolean | null;
  /** Já sanitizada — nunca o corpo cru do fornecedor. */
  last_test_error: string | null;
  created_at: ColumnType<Date, string | undefined, never>;
  updated_at: ColumnType<Date, string | undefined, never>;
}

/**
 * Fase 4 do doc 14 (migration 0050) — **histórico** de enriquecimento. Uma linha por execução:
 * o que foi pedido, o que custou de verdade e o que saiu. É o que sustenta "versionar cada
 * enriquecimento" e "sinalizar dado velho" (escopo 3).
 */
export interface EnrichmentRunsTable {
  id: Generated<string>;
  organization_id: string;
  company_id: string;
  /**
   * 'em_execucao' | 'concluido' | 'parcial' | 'falha' | 'bloqueado_cota'.
   * `parcial` é real e frequente (uma fonte responde, a outra não) — registrar isso como
   * sucesso esconderia meia falha; como falha, esconderia meio dado.
   */
  status: ColumnType<string, string | undefined, string>;
  /** 'manual' | 'agendado' | 'criacao'. */
  trigger_type: string;
  sources: ColumnType<string[], string[] | undefined, string[]>;
  /** Buckets Econodata pedidos nesta execução — "sob demanda", cada um custa. */
  buckets: ColumnType<string[], string[] | undefined, string[]>;
  /** Obtido com `X-Estimate-Only: true` ANTES da chamada paga (não debita, não entrega dado). */
  estimated_tokens: number | null;
  /** Consumo REAL, do header `X-Tokens-Charged` — nunca a estimativa. */
  tokens_charged: ColumnType<number, number | undefined, number>;
  fields_written: ColumnType<number, number | undefined, number>;
  /** Campos que a fonte trouxe e NÃO foram gravados por já terem edição manual. */
  fields_skipped_manual: ColumnType<number, number | undefined, number>;
  error_message: string | null;
  requested_by_user_id: string | null;
  started_at: ColumnType<Date, string | undefined, never>;
  finished_at: ColumnType<Date | null, string | undefined | null, string | null>;
}

/**
 * Fase 4 do doc 14 (migration 0050) — **proveniência por campo** (escopo 2). Uma linha por
 * (empresa, campo), com o valor corrente, de onde veio, quando a FONTE observou e se foi
 * editado à mão.
 *
 * `is_manual = true` é a regra dura do escopo 2 materializada no schema: enriquecimento nenhum
 * sobrescreve. O que a fonte trouxe vai para `suggested_value`, para a tela mostrar a
 * divergência sem decidir pelo usuário.
 */
export interface CompanyEnrichmentFieldsTable {
  id: Generated<string>;
  organization_id: string;
  company_id: string;
  /** Chave estável no vocabulário do CRM (`enrichment-fields.ts`), nunca o path da fonte. */
  field_key: string;
  value: ColumnType<unknown, string | null | undefined, string | null>;
  /** 'brasilapi' | 'econodata' | 'manual'. */
  source: string | null;
  /** O `origem` que a Econodata devolve por dado: "Linkedin", "Rankings setoriais", "Presumido". */
  source_detail: string | null;
  /** 'alta' | 'media' | 'baixa'. */
  confidence: string | null;
  /** Quando a FONTE observou (`dataDado`) — diferente de `updated_at`, que é quando consultamos. */
  observed_at: ColumnType<Date | null, string | undefined | null, string | null>;
  enrichment_run_id: string | null;
  is_manual: ColumnType<boolean, boolean | undefined, boolean>;
  suggested_value: ColumnType<unknown, string | null | undefined, string | null>;
  suggested_source: string | null;
  suggested_at: ColumnType<Date | null, string | undefined | null, string | null>;
  updated_at: ColumnType<Date, string | undefined, never>;
}

/** Fase 21 (doc 12 §3, Tema 8, Parte C) — dado da instalação, sem `organization_id` (migration 0032). */
export interface JobRunsTable {
  id: Generated<string>;
  /** 'sla_sweep' | 'imap_poll' | 'calendar_poll'. */
  kind: string;
  /** 'em_execucao' | 'concluido' | 'falhou'. */
  status: ColumnType<string, string | undefined, string>;
  total_steps: ColumnType<number, number | undefined, number>;
  completed_steps: ColumnType<number, number | undefined, number>;
  detail: string | null;
  started_at: ColumnType<Date, string | undefined, never>;
  finished_at: ColumnType<Date, string | undefined | null, string | null> | null;
}

/**
 * Dono: módulo `activities` (doc 10 §2 item 3). Log manual de interação (ligação/e-mail/
 * reunião/nota) — não existia fixture equivalente no protótipo (a aba "Atividades" da
 * Oportunidade/Empresa 360 era uma timeline derivada de communications+meetings, ainda não
 * reais); desenhada do zero na Fase 4.
 */
export interface ActivitiesTable {
  id: Generated<string>;
  organization_id: string;
  /** 'ligacao' | 'email' | 'reuniao' | 'nota'. */
  kind: string;
  subject: string;
  notes: string | null;
  occurred_at: ColumnType<Date, string | undefined, string>;
  company_id: string | null;
  opportunity_id: string | null;
  person_id: string | null;
  created_by_user_id: string | null;
  created_at: ColumnType<Date, string | undefined, never>;
  updated_at: ColumnType<Date, string | undefined, never>;
  /** D-ARQUIVAR (migration 0115) — arquivamento lógico, nunca `DELETE` físico; nulo é o estado normal. */
  archived_at: ColumnType<Date, string | undefined | null, string | null>;
}

type InstanteGravado = string | Date | null;

/**
 * Dono: módulo `tasks` (doc 10 §2 item 3). Evolui
 * `o pacote de dados mockados do Gate E/src/fixtures/tasks.ts`; `person_id` é campo novo sem
 * precedente no fixture (doc 10 §3 Fase 4 pede vínculo também a pessoas).
 */
export interface TasksTable {
  /** 0260: reunião de onde a tarefa saiu e a chave que impede criá-la duas vezes. */
  meeting_id: ColumnType<string | null, string | null | undefined, string | null>;
  meeting_action_key: ColumnType<string | null, string | null | undefined, string | null>;
  id: Generated<string>;
  organization_id: string;
  title: string;
  description: string | null;
  assignee_user_id: string | null;
  /** 'alta' | 'media' | 'baixa'. */
  priority: ColumnType<string, string | undefined, string>;
  due_at: ColumnType<Date, string | undefined | null, string | null>;
  /** 'aberta' | 'em-andamento' | 'aguardando' | 'concluida' | 'cancelada'. */
  status: ColumnType<string, string | undefined, string>;
  company_id: string | null;
  opportunity_id: string | null;
  person_id: string | null;
  /** 'manual' | 'ia' | 'reuniao'. */
  origin: ColumnType<string, string | undefined, string>;
  created_by_user_id: string | null;
  completed_at: ColumnType<Date, string | undefined | null, string | null>;
  created_at: ColumnType<Date, string | undefined, never>;
  updated_at: ColumnType<Date, string | undefined, never>;
  /** D-ARQUIVAR (migration 0115) — arquivamento lógico, nunca `DELETE` físico; nulo é o estado normal. */
  archived_at: ColumnType<Date, string | undefined | null, string | null>;
  /** CRM-L5 (migration 0156) — chave de idempotência do `POST /tasks`; nula para quem não a manda. */
  client_request_id: ColumnType<string | null, string | undefined | null, never>;
  /** 0189: mantida por gatilho. */
  assignment_started_at: ColumnType<Date | null, never, never>;
  /** 0189: resposta confirmada ao cliente; mudança interna de status não conta (L12). */
  first_response_at: ColumnType<Date | null, never, InstanteGravado>;
}

/**
 * Dono: módulo `communications` (doc 10 §2 item 3). Fila real de conversas (thread por
 * contato/canal) — substitui `Communication` de fixture do protótipo. `status`:
 * 'aguardando_humano' | 'em_atendimento' | 'resolvida'. Roteamento automático por IA fica
 * para quando `ai-agents` (Fase 10) existir de verdade — mensagem inbound entra direto em
 * 'aguardando_humano' nesta fase (decisão registrada, doc 10 §6 v1.7).
 */
export interface CommunicationsTable {
  id: Generated<string>;
  organization_id: string;
  /** 'whatsapp' | 'email' (canal 'email' real desde a Fase 7, alimentado por `integrations`). */
  channel: ColumnType<string, string | undefined, string>;
  /** Nullable desde a Fase 7 (migration 0009) — só obrigatório para `channel: 'whatsapp'`. */
  contact_phone: string | null;
  contact_name: string | null;
  /** E-mail do contato — só preenchido para `channel: 'email'` (Fase 7). */
  contact_email: string | null;
  /** `threadId` do Gmail / `conversationId` do Graph — agrupa mensagens do mesmo thread real de e-mail (Fase 7). Null para 'whatsapp' (agrupado por `contact_phone`, não por thread do provedor). Reaproveitado pela conexão IMAP/SMTP custom (Fase 12 ampliada) como o Message-ID RFC 5322 raiz da thread (primeira entrada da cadeia `References`, ou `In-Reply-To`, ou o próprio `Message-ID` quando a mensagem não referencia nenhuma outra). */
  external_thread_id: string | null;
  /** Assunto real do e-mail (Fase 12 ampliada, 09/08/2026) — fixado na criação da thread, nunca sobrescrito por respostas seguintes. Null para 'whatsapp' e para threads de e-mail criadas antes desta coluna existir. */
  subject: string | null;
  status: ColumnType<string, string | undefined, string>;
  company_id: string | null;
  opportunity_id: string | null;
  person_id: string | null;
  assignee_user_id: string | null;
  created_by_user_id: string | null;
  last_message_at: ColumnType<Date, string | undefined, string>;
  last_message_preview: string | null;
  created_at: ColumnType<Date, string | undefined, never>;
  updated_at: ColumnType<Date, string | undefined, never>;
}

/** Endereço de e-mail como ele aparece no cabeçalho RFC 5322 — doc 19 Fase 3. `name` é null quando o cabeçalho traz só o endereço. */
export interface EmailAddressEntry {
  address: string;
  name: string | null;
}

/** Dono: módulo `communications`. `wa_message_id` é a chave real de idempotência contra reentrega do webhook da Meta (ADR 0007 §4.4); `external_message_id` cumpre o mesmo papel para 'email' (Fase 7, `Message-Id`/`internetMessageId`). */
export interface CommunicationMessagesTable {
  id: Generated<string>;
  organization_id: string;
  communication_id: string;
  /** 'inbound' | 'outbound'. */
  direction: string;
  /** 'text' | 'template' | 'media' | 'note'. */
  kind: ColumnType<string, string | undefined, string>;
  body: string | null;
  /** HTML já sanitizado no servidor (Fase 12, "interface de leitura" — nunca o HTML bruto do provedor). Null quando a mensagem só tinha texto puro. */
  body_html: string | null;
  wa_message_id: string | null;
  /** Chave de idempotência real para mensagens de e-mail (Fase 7) — nunca reaproveitar `wa_message_id` para isso. */
  external_message_id: string | null;
  /** Remetente REAL desta mensagem (doc 19 Fase 3, migration 0067) — não confundir com `communications.contact_email`, que é o contato da thread inteira. Null em mensagem anterior à migration (D08: nada de backfill, a tela diz que não sabe). */
  from_address: string | null;
  /** Nome exibido do remetente, quando o cabeçalho traz um. */
  from_name: string | null;
  /** Destinatários desta mensagem, na ordem do cabeçalho. **`null` é "não sabemos"; `[]` é "sabemos, e não havia ninguém"** — a distinção é o que permite a tela dizer a verdade sobre mensagem antiga (doc 19 Fase 3). */
  to_addresses: ColumnType<EmailAddressEntry[] | null, string | null | undefined, string | null>;
  /** Cópia desta mensagem. Mesma regra de `null` vs `[]` de `to_addresses`. */
  cc_addresses: ColumnType<EmailAddressEntry[] | null, string | null | undefined, string | null>;
  /** Cópia oculta — só existe no que ESTE sistema enviou (um e-mail recebido nunca revela o Cco de quem o mandou). Mesma regra de `null` vs `[]`. */
  bcc_addresses: ColumnType<EmailAddressEntry[] | null, string | null | undefined, string | null>;
  /** Assunto desta mensagem — pode divergir do da thread (`Re:`, `Fwd:`, assunto trocado no meio da conversa), que é fixado na criação e nunca sobrescrito. */
  subject: string | null;
  /** 'pending' | 'sent' | 'delivered' | 'read' | 'failed' | null. */
  delivery_status: string | null;
  author_user_id: string | null;
  sent_at: ColumnType<Date, string | undefined, string>;
  created_at: ColumnType<Date, string | undefined, never>;
}

/** Dono: módulo `communications`. Anexo real de mensagem (Fase 12) — conteúdo de origem externa não confiável, mesmo raciocínio de scan real já aplicado a `documents` (Fase 6 do Gate F). */
export interface CommunicationMessageAttachmentsTable {
  id: Generated<string>;
  organization_id: string;
  communication_message_id: string;
  file_name: string;
  content_type: string;
  size_bytes: ColumnType<string, ColumnNumeric, never>;
  storage_key: string;
  checksum_sha256: string | null;
  /** 'pendente' | 'limpo' | 'infectado' | 'erro'. */
  scan_status: ColumnType<string, string | undefined, string>;
  scan_error: string | null;
  /** `Content-ID` do anexo (sem `<>`), quando o e-mail o referencia via `cid:` no HTML — Fase 12. */
  content_id: string | null;
  created_at: ColumnType<Date, string | undefined, never>;
}

/**
 * Dono: módulo `documents` (doc 10 §2 item 3, Fase 6). `status`: 'enviado' | 'processando' |
 * 'infectado' | 'processado' | 'falha'. `scan_verdict` fica null até a activity real do
 * Temporal rodar o ClamAV (`clamavDockerScan`, `infra/temporal/src/documents-activities.ts`).
 */
export interface DocumentsTable {
  /** 0260: arquivo anexado à reunião; segue o acesso dela e não vai para a IA ao subir. */
  meeting_id: ColumnType<string | null, string | null | undefined, string | null>;
  id: Generated<string>;
  organization_id: string;
  lead_id: ColumnType<string | null, string | null | undefined, string | null>;
  /** 0187: rascunho de oportunidade por arquivo (L7). */
  draft_state: ColumnType<string | null, string | null | undefined, string | null>;
  draft_fields: ColumnType<unknown, string | null | undefined, string | null>;
  draft_receipt: ColumnType<string | null, string | null | undefined, string | null>;
  /** 0187: retomada do envio ao leitor (L6). */
  dispatch_due_at: ColumnType<Date | null, string | Date | null | undefined, string | Date | null>;
  company_id: string | null;
  opportunity_id: string | null;
  file_name: string;
  storage_key: string;
  declared_mime_type: string;
  detected_mime_type: string | null;
  size_bytes: ColumnType<string, ColumnNumeric, never>;
  checksum_sha256: string | null;
  status: ColumnType<string, string | undefined, string>;
  scan_verdict: string | null;
  num_pages: number | null;
  num_chunks: number | null;
  embedded_chunks: number | null;
  total_embedding_cost_usd: ColumnType<
    string | null,
    ColumnNumeric | null | undefined,
    ColumnNumeric | null
  >;
  error_message: string | null;
  uploaded_by_user_id: string | null;
  created_at: ColumnType<Date, string | undefined, never>;
  updated_at: ColumnType<Date, string | undefined, never>;
  /** D-ARQUIVAR (migration 0115) — arquivamento lógico, nunca `DELETE` físico; nulo é o estado normal. */
  archived_at: ColumnType<Date, string | undefined | null, string | null>;
}

/** Dono: módulo `documents`. Extração real (pdfjs-dist) + embeddings reais (OpenAI text-embedding-3-small, 1536 dims). */
export interface DocumentChunksTable {
  id: Generated<string>;
  organization_id: string;
  document_id: string;
  chunk_index: number;
  page: number;
  start_offset: number;
  end_offset: number;
  text: string;
  /** Nulos até a indexação pela IA (0226): o texto existe sem eles. */
  embedding_model: ColumnType<string | null, string | null | undefined, string | null>;
  embedding: ColumnType<string | null, string | null | undefined, string | null>;
  created_at: ColumnType<Date, string | undefined, never>;
}

/**
 * Dono: módulo `meetings` (doc 10 §2 item 3, Fase 6). `transcript_provider` registra o
 * TranscriptionProvider REAL efetivamente usado (ex. 'openai:whisper-1') — nunca o provider
 * default decidido (Deepgram Nova-3, ADR 0010 §5), que segue sem credencial. `status`:
 * 'agendada' | 'processando' | 'processada' | 'falha'.
 */
export interface MeetingsTable {
  id: Generated<string>;
  organization_id: string;
  title: string;
  kind: ColumnType<string, string | undefined, string>;
  company_id: string | null;
  opportunity_id: string | null;
  scheduled_at: ColumnType<Date, string, string>;
  attendee_names: ColumnType<string[], string[] | undefined, string[]>;
  status: ColumnType<string, string | undefined, string>;
  recording_storage_key: string | null;
  recording_declared_mime_type: string | null;
  transcript_text: string | null;
  transcript_provider: string | null;
  briefing_summary: string | null;
  briefing_action_items: ColumnType<string[] | null, string[] | null | undefined, string[] | null>;
  processing_error: string | null;
  created_by_user_id: string | null;
  created_at: ColumnType<Date, string | undefined, never>;
  updated_at: ColumnType<Date, string | undefined, never>;
  /** Fase 7 do doc 14 (migration 0057) — 'reuniao' | 'nota_voz'. Ortogonal a `kind` (interna/externa). */
  record_kind: ColumnType<string, string | undefined, string>;
  /** D-ARQUIVAR (migration 0115) — arquivamento lógico, nunca `DELETE` físico; nulo é o estado normal. */
  archived_at: ColumnType<Date, string | undefined | null, string | null>;
  /** 0260: 'agendada' | 'realizada' | 'nao_realizada' | 'cancelada'. */
  situation: ColumnType<string, string | undefined, string>;
  outcome: ColumnType<string | null, string | null | undefined, string | null>;
  notes_text: ColumnType<string | null, string | null | undefined, string | null>;
  suggestions: ColumnType<unknown, string | null | undefined, string | null>;
}

/**
 * Dono: módulo `integrations` (doc 10 §2 item 3, Fase 7). Uma linha por (organization_id,
 * provider) — BYO por tenant, mesmo modelo do WhatsApp (Fase 5). Tokens sempre cifrados em
 * repouso (AES-256-GCM, `shared/token-crypto.ts`) — nunca texto plano, mesmo raciocínio do
 * motor de retenção/criptografia de e-mail já fechado no ADR 0008 §6.
 */
export interface IntegrationConnectionsTable {
  id: Generated<string>;
  organization_id: string;
  /** 'google' | 'microsoft'. */
  provider: string;
  /** 'desconectado' | 'conectando' | 'conectado' | 'erro'. */
  status: ColumnType<string, string | undefined, string>;
  account_email: string | null;
  ms_tenant_id: string | null;
  access_token_encrypted: string | null;
  refresh_token_encrypted: string | null;
  token_expires_at: ColumnType<Date | null, string | null | undefined, string | null>;
  /** Token opaco de uso único, correlaciona o callback OAuth (rota pública) com a organização que iniciou o fluxo. Limpo após o callback consumir. */
  oauth_state: string | null;
  error_message: string | null;
  connected_by_user_id: string | null;
  /** Fase 11.1 (doc 12) — `nextSyncToken` (Google, `events.list`) ou `@odata.deltaLink` (Microsoft Graph, `/me/events/delta`), sincronização incremental real. Null até o primeiro poll bem-sucedido. */
  calendar_sync_cursor: string | null;
  calendar_last_synced_at: ColumnType<Date | null, string | null | undefined, string | null>;
  /** Migration 0021 — erro específico do poll de calendário, separado de `error_message` (OAuth/e-mail) para não marcar a conexão inteira como quebrada por uma falha só do lado do calendário. */
  calendar_sync_error_message: string | null;
  created_at: ColumnType<Date, string | undefined, never>;
  updated_at: ColumnType<Date, string | undefined, never>;
}

/**
 * Dono: módulo `calendar-events` (doc 12 Fase 11.1). Terceiro provider de calendário — "Google
 * Calendar" standalone (empresa sem Google Workspace/Microsoft 365) — reaproveita o MESMO OAuth
 * client/scopes de `integration_connections` (provider `google`), mas escopado só a
 * `calendar.events` e com granularidade que `integration_connections` não tem: `user_id` null =
 * conexão compartilhada da organização, preenchido = conexão pessoal deste usuário (mesmo padrão
 * dual de `IntegrationCustomEmailConnectionsTable`, migration 0017).
 */
export interface IntegrationCalendarConnectionsTable {
  id: Generated<string>;
  organization_id: string;
  user_id: string | null;
  account_email: string | null;
  access_token_encrypted: string | null;
  refresh_token_encrypted: string | null;
  token_expires_at: ColumnType<Date | null, string | null | undefined, string | null>;
  oauth_state: string | null;
  connected_by_user_id: string | null;
  /** 'desconectado' | 'conectando' | 'conectado' | 'erro'. */
  status: ColumnType<string, string | undefined, string>;
  error_message: string | null;
  sync_cursor: string | null;
  last_synced_at: ColumnType<Date | null, string | null | undefined, string | null>;
  created_at: ColumnType<Date, string | undefined, never>;
  updated_at: ColumnType<Date, string | undefined, never>;
}

/**
 * Dono: módulo `calendar-events` (doc 12 Fase 11.1, doc 10 §2 item 3). Separada de `meetings`
 * (decisão do proprietário do produto, doc 12 §1.3 item 13) — permite importar qualquer coisa da
 * agenda externa, não só reunião de negócio real. `source = 'manual'` nunca tem
 * `integration_connection_id`/`calendar_connection_id` (evento local puro, sem push); `'google'`/
 * `'microsoft'` sempre tem EXATAMENTE uma das duas FKs (constraints reais na migration 0020).
 */
export interface CalendarEventsTable {
  id: Generated<string>;
  organization_id: string;
  owner_user_id: string;
  /** 'manual' | 'google' | 'microsoft'. */
  source: string;
  integration_connection_id: string | null;
  calendar_connection_id: string | null;
  external_id: string | null;
  external_updated_at: ColumnType<Date | null, string | null | undefined, string | null>;
  title: string;
  description: string | null;
  location: string | null;
  starts_at: ColumnType<Date, string, string>;
  ends_at: ColumnType<Date, string, string>;
  all_day: ColumnType<boolean, boolean | undefined, boolean>;
  timezone: string;
  /** 'confirmado' | 'cancelado'. */
  status: ColumnType<string, string | undefined, string>;
  /**
   * Migration 0065 (Fase 10, D34) — vínculo EXPLÍCITO com o CRM, definido pelo usuário e nunca
   * inferido do conteúdo do evento (`calendar_events` segue sendo o espelho puro da agenda
   * externa, migration 0020). Sempre em par: nunca `opportunity_id` sem `company_id` (CHECK).
   */
  company_id: string | null;
  opportunity_id: string | null;
  /** Migration 0147 (CRM-V) — participantes; veem o evento junto com `owner_user_id`. */
  attendee_user_ids: ColumnType<string[], string[] | undefined, string[]>;
  created_at: ColumnType<Date, string | undefined, never>;
  updated_at: ColumnType<Date, string | undefined, never>;
}

/**
 * Dono: módulo `integrations`. Fase 12 (doc 12) — terceiro provider de e-mail (IMAP/SMTP
 * manual), tabela própria (não uma linha em `integration_connections`, colunas incompatíveis
 * com o modelo OAuth). `user_id` null = conexão compartilhada da organização; preenchido =
 * conexão pessoal deste usuário — os dois escopos coexistem (índices únicos parciais na
 * migration 0017 garantem no máximo 1 linha de cada tipo).
 */
export interface IntegrationCustomEmailConnectionsTable {
  id: Generated<string>;
  organization_id: string;
  user_id: string | null;
  /** Nulos na linha da organização: ela é só o servidor de envio (0194). */
  imap_host: string | null;
  imap_port: number | null;
  imap_use_tls: ColumnType<boolean, boolean | undefined, boolean>;
  smtp_host: string;
  smtp_port: number;
  smtp_use_tls: ColumnType<boolean, boolean | undefined, boolean>;
  username: string;
  password_encrypted: string;
  /** 'desconectado' | 'conectando' | 'conectado' | 'erro'. */
  status: ColumnType<string, string | undefined, string>;
  error_message: string | null;
  last_synced_at: ColumnType<Date | null, string | null | undefined, string | null>;
  created_at: ColumnType<Date, string | undefined, never>;
  updated_at: ColumnType<Date, string | undefined, never>;
}

/**
 * Dono: módulo `integrations`. Uma linha por (connection_id, resource) — Gmail/Calendar do
 * Google e Graph da Microsoft usam mecanismos de notificação estruturalmente diferentes (ADR
 * 0008 §7, ADR 0009 §7), por isso `resource` é uma dimensão própria: 'gmail' |
 * 'google_calendar' | 'graph_mail' | 'graph_calendar'.
 */
export interface IntegrationWatchesTable {
  id: Generated<string>;
  organization_id: string;
  connection_id: string;
  resource: string;
  /** Null para 'gmail' (não devolve id de recurso, só `historyId`/`expiration`). */
  external_resource_id: string | null;
  /** Segredo compartilhado (channelToken/clientState), cifrado em repouso. Null para 'gmail' (autenticado por JWT OIDC assinado pelo Google, ADR 0008 §7). */
  client_state_encrypted: string | null;
  watch_expires_at: ColumnType<Date | null, string | null | undefined, string | null>;
  last_renewed_at: ColumnType<Date | null, string | null | undefined, string | null>;
  last_renewal_error: string | null;
  created_at: ColumnType<Date, string | undefined, never>;
  updated_at: ColumnType<Date, string | undefined, never>;
}

/** Dono: módulo `products` (doc 10 §2 item 3) — nenhum outro módulo consulta esta tabela direto. */
export interface ProductsTable {
  id: Generated<string>;
  organization_id: string;
  code: string;
  name: string;
  description: string | null;
  category: string | null;
  unit: ColumnType<string, string | undefined, string>;
  reference_price: ColumnType<string, ColumnNumeric | undefined, ColumnNumeric>;
  currency: ColumnType<string, string | undefined, string>;
  /** 'ativo' | 'inativo'. */
  status: ColumnType<string, string | undefined, string>;
  tags: ColumnType<string[], string[] | undefined, string[]>;
  created_at: ColumnType<Date, string | undefined, never>;
  updated_at: ColumnType<Date, string | undefined, never>;
}

/** Dono: módulo `proposals` (doc 10 §2 item 3). `opportunity_id` é validado via `OpportunitiesService.findById`, nunca SELECT direto. */
/** 0309: a chave de cada criação pedida pela tela. */
export interface ChavesDeCriacaoTable {
  organization_id: string;
  user_id: string;
  chave: string;
  rota: string;
  corpo_hash: string;
  resposta: ColumnType<unknown, string | null | undefined, string | null>;
  concluida_em: ColumnType<Date | null, string | null | undefined, string | null>;
  created_at: ColumnType<Date, string | undefined, never>;
  /** 0310: processo que está com o pedido, último sinal e o que a criação inseriu. */
  dono: string | null;
  visto_em: ColumnType<Date, string | undefined, string>;
  gravada_em: ColumnType<Date | null, string | null | undefined, string | null>;
  criados: ColumnType<unknown, string | null | undefined, string | null>;
}
export interface ProposalsTable {
  id: Generated<string>;
  organization_id: string;
  opportunity_id: string;
  /**
   * F4 do doc 16 (migration 0076): sequencial POR OPORTUNIDADE, como `ProposalsService.create` a
   * calcula. NÃO é a versão do contrato do PreSales — aquela é por proposta de lá e mora em
   * `presales_proposal_provenance.presales_version`. Igualá-las quebraria uma das duas assim que
   * uma oportunidade tivesse duas demandas (D26).
   */
  version: ColumnType<number, number | undefined, number>;
  /** F4 do doc 16 (migration 0076): crm | presales. A alçada de desconto do CRM só vale para crm (D24). */
  origin: ColumnType<string, string | undefined, string>;
  /** 'rascunho' | 'enviada' | 'aceita' | 'recusada'. */
  status: ColumnType<string, string | undefined, string>;
  currency: ColumnType<string, string | undefined, string>;
  total_value: ColumnType<string, ColumnNumeric | undefined, ColumnNumeric>;
  net_total_value: ColumnType<
    string | null,
    ColumnNumeric | null | undefined,
    ColumnNumeric | null
  >;
  cbs_value: ColumnType<string | null, ColumnNumeric | null | undefined, ColumnNumeric | null>;
  ibs_value: ColumnType<string | null, ColumnNumeric | null | undefined, ColumnNumeric | null>;
  ibs_cbs: ColumnType<Record<string, unknown> | null, string | null | undefined, string | null>;
  valid_until: ColumnType<Date, string | undefined | null, string | null>;
  conditions: string | null;
  responsible_user_id: string | null;
  created_by_user_id: string | null;
  sent_at: ColumnType<Date, string | undefined | null, string | null>;
  created_at: ColumnType<Date, string | undefined, never>;
  updated_at: ColumnType<Date, string | undefined, never>;
  /** D-ARQUIVAR (migration 0115) — arquivamento lógico, nunca `DELETE` físico; nulo é o estado normal. */
  archived_at: ColumnType<Date, string | undefined | null, string | null>;
  /**
   * CRM-DISC (migration 0152): o PreSales descartou este rascunho (`proposal_discarded`). Nulo é o
   * estado normal. Nada é apagado; quem lê o "vigente" ignora a linha marcada.
   */
  presales_discarded_at: ColumnType<Date, string | undefined | null, string | null>;
}

/** Dono: módulo `proposals`. `product_id` usa `on delete set null` — cada item guarda sua própria cópia de `description`/`unit_price`. */
export interface ProposalItemsTable {
  id: Generated<string>;
  organization_id: string;
  proposal_id: string;
  product_id: string | null;
  description: string;
  quantity: ColumnType<string, ColumnNumeric | undefined, ColumnNumeric>;
  unit_price: ColumnType<string, ColumnNumeric | undefined, ColumnNumeric>;
  discount_percent: ColumnType<string, ColumnNumeric | undefined, ColumnNumeric>;
  line_total: ColumnType<string, ColumnNumeric | undefined, ColumnNumeric>;
  /** Fase 9 (doc 10 §3/§6): marca um item cujo desconto acima do limite da organização foi EXPLICITAMENTE aprovado (`approvals`) — distingue "acima do limite, aprovado" de "acima do limite, nunca decidido" sem `proposals` precisar conhecer o módulo `approvals`. Um item capado (rejeitado) volta a ter `discount_percent` dentro do limite e não precisa desta flag. */
  discount_approved: ColumnType<boolean, boolean | undefined, boolean>;
  /**
   * F4 do doc 16 (migration 0076, D23): o código pelo qual o item casou — ou TENTOU casar — com o
   * catálogo. Guardado casando ou não: descartar o código do item que não casou jogaria fora
   * exatamente o dado que faria o casamento acontecer quando o produto fosse cadastrado depois.
   * Null nas propostas nascidas no CRM, onde o item já aponta para o produto.
   */
  external_code: string | null;
  /**
   * CRM-ENT2 (migration 0151): campos OPCIONAIS do item que o CMPCP entrega. Todos nulos quando o
   * envelope não os traz (nunca zero). Margem, custo e markup não têm coluna: nunca vêm.
   */
  part_number: string | null;
  manufacturer: string | null;
  unit: string | null;
  category: string | null;
  specification: string | null;
  /** 0–1. Indicador interno do time comercial; a tela não o mostra ao cliente final. */
  confidence: ColumnType<string | null, ColumnNumeric | null | undefined, ColumnNumeric | null>;
  /** Imposto total em %, 2 casas. */
  tax_percent: ColumnType<string | null, ColumnNumeric | null | undefined, ColumnNumeric | null>;
  /** {icms, ipi, pis_cofins, iss, st} — % e o booleano da substituição tributária. */
  taxes: ColumnType<Record<string, unknown> | null, string | null | undefined, string | null>;
  ibs_cbs: ColumnType<Record<string, unknown> | null, string | null | undefined, string | null>;
  created_at: ColumnType<Date, string | undefined, never>;
}

/** Dono: módulo `approvals` (doc 10 §2 item 3, Fase 9). Só a categoria 'comerciais' (desconto de proposta) tem dado real nesta fase — 'dados'/'comunicacao'/'ia' aguardam `ai-agents` (Fase 10). */
export interface ApprovalsTable {
  id: Generated<string>;
  organization_id: string;
  category: ColumnType<string, string | undefined, string>;
  subject: string;
  requested_by_user_id: string | null;
  related_opportunity_id: string | null;
  related_proposal_id: string | null;
  /** Fase 10 (doc 10 §3): novo alvo real para a categoria 'ia' — sugestão de agente sobre um LEAD. */
  related_lead_id: string | null;
  /** doc 12 §3 Fase 13 (migration 0024) — novo alvo real para a categoria 'ia' — sugestão do agente Comunicação sobre uma EMPRESA (communications não liga a lead/oportunidade). */
  related_company_id: string | null;
  evidence: string | null;
  /** 'pendente' | 'aprovada' | 'rejeitada' | 'parcial'. */
  status: ColumnType<string, string | undefined, string>;
  /**
   * Fase 3 (doc 14 §2, migration 0042) — alçada em que a aprovação NASCEU, pelo percentual do
   * desconto. Não muda. Null nas aprovações criadas antes desta fase: elas nasceram sob o
   * regime de um único teto e não há como saber a faixa sem inventar dado (§1.2 princípio 5).
   */
  required_tier_level: number | null;
  /** Alçada que responde AGORA — sobe quando o prazo estoura. Ver `escalated_at`. */
  current_tier_level: number | null;
  /** Prazo para decidir, calculado na criação a partir do `deadline_hours` da faixa. */
  deadline_at: ColumnType<Date, string | undefined | null, string | null> | null;
  escalated_at: ColumnType<Date, string | undefined | null, string | null> | null;
  created_at: ColumnType<Date, string | undefined, never>;
  updated_at: ColumnType<Date, string | undefined, never>;
}

/** Dono: módulo `approvals`. `proposal_item_id` referencia o item real cujo desconto excedeu o limite. */
export interface ApprovalItemsTable {
  id: Generated<string>;
  organization_id: string;
  approval_id: string;
  proposal_item_id: string | null;
  label: string;
  /** 'pendente' | 'aprovado' | 'rejeitado'. */
  status: ColumnType<string, string | undefined, string>;
  decided_by_user_id: string | null;
  decided_at: ColumnType<Date, string | undefined | null, string | null>;
  /** Fase 10 (doc 10 §3): ação real proposta pelo agente para a categoria 'ia' (ex. `{"actionType":"create_task",...}`) — null para itens de `'comerciais'`. */
  payload: ColumnType<unknown, string | undefined | null, string | null>;
  created_at: ColumnType<Date, string | undefined, never>;
  /** U-CRMB-14 (QA F2, 08/11/2026, CMCRM-033, migration 0096) — D-AUTOAPROVACAO (dono, 08/11/2026): "toda decisão exige justificativa". Null só para item ainda 'pendente'. */
  decision_justification: string | null;
}

/** Dono: módulo `ai-agents` (doc 10 §3 Fase 10) — override real por organização do catálogo estático dos 7 agentes (doc 01 §10.2). Ausência de linha = baseline do doc 01 §11.2. */
export interface AiAgentSettingsTable {
  id: Generated<string>;
  organization_id: string;
  agent_key: string;
  enabled: ColumnType<boolean, boolean | undefined, boolean>;
  autonomy_level: string | null;
  /**
   * Fase 0 do doc 20 (migration 0068) — os `actionType` que o dono promoveu para execução
   * automática NESTA organização. Recorta por tipo de ação o que `autonomy_level` permitiria
   * em bloco: o mesmo agente propõe ações com reversibilidade diferente entre si, e só o que
   * passou pelo limiar entra aqui. Default `[]` — a promoção nunca é automática (D03).
   */
  auto_action_types: ColumnType<unknown, string | undefined, string>;
  updated_by_user_id: string | null;
  created_at: ColumnType<Date, string | undefined, never>;
  updated_at: ColumnType<Date, string | undefined, never>;
}

/**
 * Dono: módulo `ai-autonomy` (doc 20 Fase 0, migration 0068) — a trilha das decisões do dono
 * sobre promoção de autonomia. `evidence` congela a medição do momento da decisão: sem ela, a
 * pergunta "por que este tipo de ação virou automático?" só teria como resposta a taxa de hoje,
 * que já não é a que sustentou o aval.
 */
export interface AiAutonomyPromotionsTable {
  id: Generated<string>;
  organization_id: string;
  action_type: string;
  /** 'proposta' | 'aprovada' | 'recusada'. */
  state: string;
  note: string | null;
  evidence: ColumnType<unknown, string, string>;
  decided_by_user_id: string | null;
  decided_at: ColumnType<Date, string | undefined, string>;
  created_at: ColumnType<Date, string | undefined, never>;
}

/** Dono: módulo `ai-runs` (doc 10 §3 Fase 10) — trace real de cada execução de agente (doc 01 §10.6). */
export interface AiRunsTable {
  id: Generated<string>;
  organization_id: string;
  agent_key: string;
  trigger_type: ColumnType<string, string | undefined, string>;
  mode: ColumnType<string, string | undefined, string>;
  target_type: string | null;
  target_id: string | null;
  status: ColumnType<string, string | undefined, string>;
  input_snapshot: ColumnType<unknown, string | undefined | null, string | null>;
  output: ColumnType<unknown, string | undefined | null, string | null>;
  evidence: string | null;
  confidence: string | null;
  tokens_input: number | null;
  tokens_output: number | null;
  cost_usd: string | null;
  /** Fase 2 (doc 14 §2, migration 0039) — provedor/modelo que REALMENTE atendeu a execução (com fallback entre provedores, deixa de ser dedutível da configuração da organização). `null` em execuções anteriores à migration. */
  provider: string | null;
  model: string | null;
  /** Fase 2 — cache de prompt tem preço próprio; sem estas colunas o token cacheado seria cobrado ao preço cheio de entrada. */
  tokens_cached_input: ColumnType<number, number | undefined, number>;
  tokens_cache_write: ColumnType<number, number | undefined, number>;
  /** Fase 2 — 'catalog' (preço conferido para este modelo) | 'fallback' (estimativa a partir do modelo base do tipo de tarefa). */
  pricing_source: string | null;
  related_approval_id: string | null;
  error_message: string | null;
  created_by_user_id: string | null;
  /** Migration 0144 (IAcache, D17) — "proxy" (CMSaaS) ou "offline" (provedor direto, com a chave própria da instalação). */
  origin: ColumnType<string, string | undefined, string>;
  started_at: ColumnType<Date, string | undefined, never>;
  finished_at: ColumnType<Date, string | undefined | null, string | null>;
  created_at: ColumnType<Date, string | undefined, never>;
}

/** Dono: módulo `ai-knowledge` (doc 10 §3 Fase 10) — base de conhecimento corporativo curado (doc 01 §10.4). */
export interface AiKnowledgeEntriesTable {
  id: Generated<string>;
  organization_id: string;
  title: string;
  content: string;
  tags: ColumnType<string[], string[] | undefined, string[]>;
  source: string | null;
  created_by_user_id: string | null;
  archived_at: ColumnType<Date, string | undefined | null, string | null>;
  created_at: ColumnType<Date, string | undefined, never>;
  updated_at: ColumnType<Date, string | undefined, never>;
}

/** Dono: módulo `ai-memory` (doc 10 §3 Fase 10) — memória versionada com fonte/evidência/validade (doc 01 §8.7). */
export interface AiMemoryEntriesTable {
  id: Generated<string>;
  organization_id: string;
  /** 'corporativa' | 'empresa' | 'oportunidade' | 'lead' | 'pessoal' (doc 01 §8.7 + extensão desta fase, ver migration 0012). */
  scope_type: string;
  scope_id: string | null;
  content: string;
  source: string;
  evidence: string | null;
  confidence: string | null;
  valid_until: ColumnType<Date, string | undefined | null, string | null>;
  version: ColumnType<number, number | undefined, number>;
  superseded_by: string | null;
  archived_at: ColumnType<Date, string | undefined | null, string | null>;
  created_by_user_id: string | null;
  created_at: ColumnType<Date, string | undefined, never>;
}

/** Dono: módulo `audit` (doc 10 §3 Fase 11) — ledger imutável de auditoria geral (trigger de banco, migration 0013). Nunca escrito por código de aplicação (só `audit_log_capture()`/`audit_log_capture_company_people()`). */
export interface AuditLogTable {
  id: Generated<string>;
  organization_id: string;
  actor_user_id: string | null;
  action: string;
  entity_table: string;
  entity_id: string;
  changes: ColumnType<unknown, string, never>;
  created_at: ColumnType<Date, string | undefined, never>;
  /** Fase 6, item 4 (migration 0035) — correlação com log estruturado/tracing; `null` para escritas de job de sistema/scheduler ou com `OTEL_SDK_DISABLED=true`. */
  request_id: string | null;
  trace_id: string | null;
  /**
   * Migration 0123 (CMIaM, F3) — o SERVIÇO que agiu (`'cmiam'` na API de máquina; `'cmiam-cli'` no
   * comando local), lido da GUC `app.current_actor_service`. Nulo para ação de pessoa e de job.
   * Com `'cmiam'`, `audit_log_capture_users()` omite nome, e-mail, telefone e cargo de `changes`.
   */
  actor_service: ColumnType<string | null, string | null | undefined, never>;
}

/** F11 - uma amostra de hardware/servicos deste processo, uma linha por minuto, retida 7 dias
 * (server/rollup a agrega em hardware_samples_hourly e apaga a bruta). Sem organization_id/RLS,
 * mesmo motivo de PlatformInstallationStatusTable: dado da instalacao, nao de um tenant. */
export interface HardwareSamplesTable {
  id: string;
  measured_at: ColumnType<Date, string | undefined, never>;
  cpu_load_percent: number | null;
  memory_used_mb: number | null;
  total_memory_mb: number | null;
  disk_used_mb: number | null;
  disk_total_mb: number | null;
  services: ColumnType<unknown, string, string>;
}

/** F11 - agregado por hora de HardwareSamplesTable, criado pelo rollup quando uma amostra bruta
 * passa dos 7 dias. `services_summary` guarda o PIOR status de cada servico visto na hora
 * (categorico nao tira media). */
export interface HardwareSamplesHourlyTable {
  id: string;
  bucket_start: ColumnType<Date, string, never>;
  cpu_load_percent: number | null;
  memory_used_mb: number | null;
  total_memory_mb: number | null;
  disk_used_mb: number | null;
  disk_total_mb: number | null;
  services_summary: ColumnType<unknown, string, string>;
  sample_count: number;
}

/** Dono: módulo `platform-operations` (doc 10 §3 Fase 12) — snapshot cacheado do heartbeat real contra o CMSaaS (ADR 0011 §6), sempre 1 única linha (`id = 'singleton'`). Sem `organization_id`/RLS de propósito (migration 0014: dado da instalação, não de um tenant). */
export interface PlatformInstallationStatusTable {
  id: Generated<string>;
  installation_id: string | null;
  customer_name: string | null;
  customer_city: string | null;
  customer_state: string | null;
  customer_logo_base64: string | null;
  license_status: string | null;
  block_mode: string | null;
  /** LOTE14: bloqueio herdado já vencido, sem efeito até a primeira licença aceita. */
  block_awaiting_confirmation_since: ColumnType<
    Date | null,
    string | null | undefined,
    string | null
  >;
  /** LOTE14: quando o faturamento chegou sem assinatura e foi descartado. */
  ia_kb_billing_refused_at: ColumnType<Date | null, string | null | undefined, string | null>;
  /** LOTE15: `{item: {motivo, em}}` do que veio sem a assinatura exigida. */
  cmsaas_unsigned: ColumnType<unknown, string | null | undefined, string | null>;
  modules: ColumnType<unknown, string, string> | null;
  plan_name: string | null;
  contract_start_date: ColumnType<Date, string | undefined | null, string | null> | null;
  contract_end_date: ColumnType<Date, string | undefined | null, string | null> | null;
  license_issued_at: ColumnType<Date, string | undefined | null, string | null> | null;
  license_valid_until: ColumnType<Date, string | undefined | null, string | null> | null;
  license_verified: ColumnType<boolean, boolean | undefined, boolean>;
  license_verified_at: ColumnType<Date, string | undefined | null, string | null> | null;
  ia_kb_billing: ColumnType<unknown, string, string> | null;
  last_heartbeat_at: ColumnType<Date, string | undefined | null, string | null> | null;
  last_heartbeat_ok: boolean | null;
  /** Verificações seguidas sem sucesso (0179); nulo é zero. `bigint`: o `pg` devolve texto. */
  heartbeat_failures: ColumnType<string | null, number | null | undefined, number | null>;
  heartbeat_failing_since: ColumnType<Date | null, string | null | undefined, string | null>;
  last_heartbeat_error: string | null;
  /**
   * Fase 3 (migration 0071) — cursor da coleta de log: até onde o último heartbeat ACEITO já
   * levou. Gravado depois da confirmação, nunca antes: se o envio falhar, a janela seguinte
   * precisa cobrir os mesmos logs de novo.
   */
  last_log_sync_at: ColumnType<Date, string | undefined | null, string | null> | null;
  /** Fase 3 (migration 0071) — último laudo do `pnpm audit`, cacheado por 24h (ver a migration). */
  vuln_scan_json: ColumnType<unknown, string | null, string | null> | null;
  /** Quando o laudo acima foi produzido. Zerado por `force_vulnerability_scan` para invalidar o cache. */
  vuln_scan_at: ColumnType<Date, string | undefined | null, string | null> | null;
  /** D18 (migration 0143) — keyset de chaves de licença aplicado (só públicas), jsonb; null = nenhum. */
  license_keyset: ColumnType<unknown, string | null, string | null> | null;
  /** D18 — assinatura Ed25519 da RAIZ sobre `canonicalJsonDeep(license_keyset)`; reverificada ao subir. */
  license_keyset_signature: string | null;
  /** D18 — versão aplicada (0 = nenhum); vai no heartbeat como `applied_keyset_version`. */
  license_keyset_version: Generated<number>;
  license_keyset_applied_at: ColumnType<Date, string | undefined | null, string | null> | null;
  updated_at: ColumnType<Date, string | undefined, string>;
}

/**
 * Dono: módulo `platform-operations` (Fase 2 de `fleet-manager:docs/cdc/14`, ADR 0013 §2.2) —
 * mensagem recebida do CMSaaS pelo heartbeat, migration 0070. Sem `organization_id`/RLS pelo
 * mesmo motivo da 0014: é dado da instalação.
 *
 * `signature_ok = false` NÃO significa lixo a descartar — a entrega é única do lado do CMSaaS, e
 * uma mensagem não gravada some para sempre. Significa "não exibir a usuário final"; ela continua
 * no histórico da Subscrição, marcada, para o administrador.
 */
export interface PlatformMessagesTable {
  id: string;
  cmsaas_message_id: string;
  audience: string;
  body: string;
  remote_created_at: ColumnType<Date, string | undefined | null, string | null> | null;
  expires_at: ColumnType<Date, string | undefined | null, string | null> | null;
  signature_ok: ColumnType<boolean, boolean | undefined, boolean>;
  received_at: ColumnType<Date, string | undefined, string>;
}

/**
 * Dono: módulo `platform-operations` (migration 0070). Comando recebido do CMSaaS e o que o CMCRM
 * fez com ele — `outcome` existe para que "confirmado ao CMSaaS" nunca seja lido como "executado":
 * nesta fase nenhum comando é executado (Fase 5 / D5).
 */
export interface PlatformCommandsTable {
  id: string;
  cmsaas_command_id: string;
  type: string;
  payload: ColumnType<unknown, string | null, string | null> | null;
  received_at: ColumnType<Date, string | undefined, string>;
  outcome: string;
  outcome_detail: string | null;
  /** Migration 0089 — contrato 1/2 da idempotência de comando (ordem do dono, 10/10/2026). */
  started_at: ColumnType<Date, string | undefined | null, string | null> | null;
  acked_at: ColumnType<Date, string | undefined | null, string | null> | null;
  ack_ok: boolean | null;
  ack_error: string | null;
}

/**
 * Dono: módulo `presales` (migration 0074, F2 do doc 16, D39) — a chave do par que o CMSaaS
 * ENTREGA a esta instalação dentro do payload assinado da licença, e o último retrato do
 * `/pair/verify` do PreSales. Linha única, sem `organization_id` e sem RLS: a chave é do deploy
 * inteiro, como a credencial do CMSaaS logo abaixo.
 */
export interface PlatformPresalesPairTable {
  id: Generated<string>;
  pair_key_encrypted: string | null;
  pair_key_hint: string | null;
  key_received_at: ColumnType<Date, string | undefined | null, string | null> | null;
  key_removed_at: ColumnType<Date, string | undefined | null, string | null> | null;
  environment: string | null;
  presales_installation_id: string | null;
  presales_customer_id: string | null;
  presales_environment: string | null;
  queue_enabled: boolean | null;
  demand_clear_supported: Generated<boolean>;
  demand_messages_supported: Generated<boolean>;
  verified_at: ColumnType<Date, string | undefined | null, string | null> | null;
  verify_error: string | null;
  updated_at: ColumnType<Date, string | undefined, string>;
}

/**
 * Dono: módulo `cmpex` (migration 0164, CMPEX F7 K1-CRM-C) — a chave do par CMCRM <-> CMPEX que o
 * CMSaaS ENTREGA no campo `pair_key_cmpex` da licença assinada. Singleton da INSTALAÇÃO, sem RLS.
 */
export interface PlatformCmpexPairTable {
  id: Generated<string>;
  pair_key_encrypted: string | null;
  pair_key_hint: string | null;
  key_received_at: ColumnType<Date, string | undefined | null, string | null> | null;
  key_removed_at: ColumnType<Date, string | undefined | null, string | null> | null;
  updated_at: ColumnType<Date, string | undefined, string>;
}

/** 0184: só o que se lê por aqui; o resto do trabalho vive em `erasure-text-job.ts`. */
export interface ErasureTextJobsTable {
  id: Generated<string>;
  subject_kind: string;
  subject_id: string;
  status: Generated<string>;
}

/**
 * Dono: módulo `presales` (migration 0074, F2 do doc 16) — a Demanda enviada ao PreSales.
 *
 * `envelope` é o corpo EXATO que viajou, congelado: a retentativa reenvia os mesmos bytes, porque
 * o outro lado recusa (409) a mesma `Idempotency-Key` com corpo diferente — e remontar mudaria
 * `sent_at`, que é o instante do fato e não o do envio.
 */
export interface PresalesDemandsTable {
  id: Generated<string>;
  organization_id: string;
  opportunity_id: string;
  company_id: string | null;
  demand_ref: string;
  sequence: number;
  idempotency_key: string;
  envelope: ColumnType<unknown, string, string>;
  sheet: ColumnType<unknown, string, string>;
  objective: string | null;
  /** 0159 (CRM-Q3 a) — `pair_id` do CMSaaS do par que carregou a demanda; null = demanda antiga (leitura legada). */
  pair_id: string | null;
  /**
   * F6 (migration 0077) — 'crm' | 'presales'. Quem ORIGINOU a demanda. `crm` é toda demanda que um
   * vendedor enviou daqui; `presales` é a demanda ESPELHO que o caminho secundário cria para um
   * projeto que já existe do outro lado, e que serve só de endereço (`demand_ref`) para o retorno.
   */
  source: Generated<string>;
  /** 'pendente' | 'entregando' | 'entregue' | 'falhou' | 'espelho' (F6: nada a entregar). */
  delivery_status: Generated<string>;
  delivery_error: string | null;
  delivery_attempts: Generated<number>;
  /** Demanda que falhou e foi descartada no esquecimento (0184): não se reenvia. */
  discarded_at: ColumnType<Date | null, string | undefined | null, string | null>;
  delivered_at: ColumnType<Date, string | undefined | null, string | null> | null;
  remote_status: string | null;
  remote_assigned_to: string | null;
  remote_assigned_at: ColumnType<Date, string | undefined | null, string | null> | null;
  remote_project_id: string | null;
  remote_returned_reason: string | null;
  remote_due_at: ColumnType<Date, string | undefined | null, string | null> | null;
  remote_state_at: ColumnType<Date, string | undefined | null, string | null> | null;
  /**
   * F7 (migration 0078) — quantas atualizações pós-envio (D27) o PreSales ainda tem aguardando
   * decisão de quem assumiu. É o número que o `PATCH` do contrato devolve, guardado aqui para o
   * painel do vendedor poder dizer "eu mandei, e eles ainda não incorporaram" sem perguntar ao
   * outro lado a cada abertura de tela.
   */
  remote_pending_updates: Generated<number>;
  /** F7 — quando a última atualização pós-envio saiu daqui. */
  last_patch_at: ColumnType<Date, string | undefined | null, string | null> | null;
  sent_by_user_id: string | null;
  sent_at: ColumnType<Date, string, string>;
  created_at: ColumnType<Date, string | undefined, string>;
  updated_at: ColumnType<Date, string | undefined, string>;
  /** 0186: confirmação idempotente do envio (L5). Demandas antigas e espelhos ficam sem chave. */
  client_request_id: ColumnType<string | null, string | null | undefined, never>;
  confirmation_digest: ColumnType<string | null, string | null | undefined, never>;
  delivery_key_fingerprint: ColumnType<string | null, string | null | undefined, string>;
}

/**
 * Dono: módulo `presales` (migration 0074, F2 do doc 16, D11) — cada documento declarado na
 * demanda, com o hash que o PreSales confere e o desfecho do upload. `ja_existia` é um desfecho
 * de sucesso: o outro lado respondeu 200 sem regravar porque já tinha aquele conteúdo.
 */
/**
 * Dono: módulo `presales` (migration 0078, F7 do doc 16, D18) — o pedido de cancelamento de uma
 * demanda, feito pelo vendedor e decidido pelo LÍDER DIRETO.
 *
 * `approver_user_id` e `approver_kind` são resolvidos no momento do PEDIDO e guardados: o líder de
 * alguém muda, e resolver na hora de exibir faria um pedido antigo aparecer para quem não era o
 * líder na época — e sumir da caixa de quem precisava decidir.
 *
 * `outcome` é o que o PreSales respondeu: `cancelled` quando a demanda estava na fila e foi
 * cancelada na hora, `cancellation_requested` quando alguém já a tinha assumido. `acknowledged_at`
 * é quando o `cancellation_ack` voltou — e entre ele e `sent_at` pode haver dias.
 */
export interface PresalesDemandCancellationsTable {
  id: Generated<string>;
  organization_id: string;
  demand_id: string;
  opportunity_id: string;
  requested_by_user_id: string | null;
  justification: string;
  /** 'pendente' | 'aprovado' | 'recusado'. Um só pendente por demanda (índice único parcial). */
  status: Generated<string>;
  approver_user_id: string | null;
  /** 'team_manager' | 'org_admin' — de que régua da D18 este aprovador saiu. */
  approver_kind: string;
  decided_by_user_id: string | null;
  decided_at: ColumnType<Date, string | undefined | null, string | null> | null;
  decision_note: string | null;
  /** 'cancelled' | 'cancellation_requested', como o PreSales respondeu. */
  outcome: string | null;
  sent_at: ColumnType<Date, string | undefined | null, string | null> | null;
  send_error: string | null;
  acknowledged_at: ColumnType<Date, string | undefined | null, string | null> | null;
  created_at: ColumnType<Date, string | undefined, string>;
  updated_at: ColumnType<Date, string | undefined, string>;
}

export interface PresalesUpdateSendsTable {
  id: Generated<string>;
  organization_id: string;
  /** LOTE18 (0303): a fila única; nulo no que não pertence a uma demanda. */
  demand_id: string | null;
  idempotency_key: string;
  body: ColumnType<unknown, string | null | undefined, string | null>;
  send_error: string | null;
  kind: Generated<string>;
  ref_id: string | null;
  grupo: string | null;
  ordem: Generated<string>;
  opportunity_id: string | null;
  attempts: Generated<number>;
  next_attempt_at: ColumnType<Date, string | undefined, string>;
  locked_until: ColumnType<Date | null, string | null | undefined, string | null>;
  done_at: ColumnType<Date | null, string | null | undefined, string | null>;
  outcome: string | null;
  stopped_at: ColumnType<Date | null, string | null | undefined, string | null>;
  refused: Generated<boolean>;
  created_at: Generated<Date>;
  sent_at: ColumnType<Date | null, string | null | undefined, string | null>;
  /** LOTE20 (0305): leituras do arquivo que falharam com a pasta acessível. */
  falhas_de_leitura: Generated<number>;
  /** LOTE22 (0307): quem tem o item agora. */
  posse: ColumnType<string | null, string | null | undefined, string | null>;
  /** LOTE22 (0307): alguém mandou de novo depois desta posse. */
  pedido_novo: Generated<boolean>;
}

/** LOTE20 (0305): a rotina de envio que está falhando só nesta organização. */
export interface PresalesEnvioFalhasTable {
  organization_id: string;
  rotina: "envios" | "verticais" | "retencao";
  desde: Generated<Date>;
  /** LOTE22 (0307): por worker, até quando vale o que ele viu falhar. */
  vistas: Generated<unknown>;
}

export interface PresalesDemandDocumentsTable {
  /** LOTE17 (0302): expurgo ainda não confirmado pelo CMPCP. */
  purge_pending_id: ColumnType<string | null, string | null | undefined, string | null>;
  id: Generated<string>;
  organization_id: string;
  demand_id: string;
  document_id: string | null;
  document_ref: string;
  filename: string;
  mime_type: string;
  size_bytes: ColumnType<string, string | number, string | number>;
  sha256: string;
  extracted_chars: number | null;
  upload_status: Generated<string>;
  upload_error: string | null;
  upload_attempts: Generated<number>;
  uploaded_at: ColumnType<Date, string | undefined | null, string | null> | null;
  created_at: ColumnType<Date, string | undefined, string>;
  updated_at: ColumnType<Date, string | undefined, string>;
}

/**
 * Dono: módulo `presales-inbound` (migration 0075, F3 do doc 16, D30) — a timeline da demanda:
 * marcos e atividades empurrados pelo PreSales. `occurred_at` é o instante do FATO e `received_at`
 * o da chegada; a diferença entre os dois é a única evidência de que a entrega atrasou.
 */
export interface PresalesDemandEventsTable {
  id: Generated<string>;
  organization_id: string;
  demand_id: string;
  event: string;
  occurred_at: ColumnType<Date, string, string>;
  received_at: ColumnType<Date, string | undefined, string>;
  is_milestone: Generated<boolean>;
  actor_name: string | null;
  actor_presales_user_id: string | null;
  actor_crm_user_id: string | null;
  note: string | null;
  reason: string | null;
  elapsed_since_sent_seconds: number | null;
  elapsed_since_assigned_seconds: number | null;
  idempotency_key: string;
  /** Migration 0121 (obra 2): dados do fato, planos (`string | number | boolean`); nulo nos eventos sem details. */
  details: ColumnType<
    Record<string, string | number | boolean> | null,
    string | null | undefined,
    string | null
  >;
  created_at: ColumnType<Date, string | undefined, string>;
}

/**
 * Dono: módulo `presales-inbound` (migration 0075, F3 do doc 16, D25) — o retrato do projeto
 * vinculado, substituído por completo a cada `PUT`, como o contrato manda. Uma linha por demanda.
 */
export interface PresalesDemandProjectStateTable {
  /** 0293: instante do fato na origem. */
  changed_at: ColumnType<Date | null, string | null | undefined, string | null>;
  id: Generated<string>;
  organization_id: string;
  demand_id: string;
  presales_project_id: string;
  status: string;
  owner_name: string | null;
  owner_presales_user_id: string | null;
  owner_crm_user_id: string | null;
  scope_summary: string | null;
  technical_risks: ColumnType<unknown, string | undefined, string>;
  poc: ColumnType<unknown, string | null, string | null> | null;
  working_value: ColumnType<unknown, string | null, string | null> | null;
  link: string | null;
  applied_at: ColumnType<Date, string | undefined, string>;
  created_at: ColumnType<Date, string | undefined, string>;
  updated_at: ColumnType<Date, string | undefined, string>;
}

/**
 * Dono: módulo `presales-inbound` (migration 0076, F4 do doc 16, D22/D23/D24) — a ORIGEM de uma
 * proposta que veio do PreSales. A proposta em si está em `proposals`/`proposal_items`, porque ela
 * é uma proposta da oportunidade e o vendedor a lê na mesma lista das outras.
 */
/** CRM-FINAL3 (0153): documentos substituídos na mesma versão; só insert/select. */
export interface PresalesProposalDocumentHistoryTable {
  id: Generated<string>;
  organization_id: string;
  provenance_id: string;
  document_filename: string | null;
  document_mime_type: string | null;
  document_size_bytes: string | number | null;
  document_sha256: string | null;
  document_storage_key: string | null;
  replaced_by_sha256: string | null;
  replaced_at: Generated<string>;
}

export interface PresalesProposalProvenanceTable {
  /** 0293: instante do fato na origem e cadeia da proposta. */
  changed_at: ColumnType<Date | null, string | null | undefined, string | null>;
  chain_id: ColumnType<string | null, string | null | undefined, string | null>;
  id: Generated<string>;
  organization_id: string;
  proposal_id: string;
  demand_id: string;
  presales_proposal_id: string;
  /** A versão DO CONTRATO (a do PreSales) — é ela que endereça `PUT .../proposals/{version}/document`. */
  presales_version: number;
  /** O status como veio, nos oito valores do contrato; `proposals.status` tem quatro. */
  presales_status: string;
  proposal_type: string | null;
  payment_terms: string | null;
  delivery_terms: string | null;
  link: string | null;
  approved_by_name: string | null;
  approved_by_presales_user_id: string | null;
  approved_by_crm_user_id: string | null;
  approved_at: ColumnType<Date, string | undefined | null, string | null> | null;
  approval_max_discount_percent: ColumnType<
    string | null,
    ColumnNumeric | null | undefined,
    ColumnNumeric | null
  >;
  document_filename: string | null;
  document_mime_type: string | null;
  document_size_bytes: ColumnType<string | null, NumericOuNulo, NumericOuNulo>;
  document_sha256: string | null;
  /** Null com `document_sha256` preenchido = declarado e ainda não subiu. */
  document_storage_key: string | null;
  document_uploaded_at: ColumnType<Date, string | undefined | null, string | null> | null;
  /** CRM-ENT2 (migration 0151): opcionais do envelope; nulos quando ausentes. `true` = preços já incluem imposto. */
  tax_included: boolean | null;
  delivery_days: number | null;
  commercial_assumptions: string | null;
  exclusions: string | null;
  /** 'pricing_sheet' | 'manual_table'. */
  bom_source: string | null;
  items_matched: Generated<number>;
  items_unmatched: Generated<number>;
  received_at: ColumnType<Date, string | undefined, string>;
  created_at: ColumnType<Date, string | undefined, string>;
  updated_at: ColumnType<Date, string | undefined, string>;
}

/**
 * Dono: módulo `value-trail` (migration 0076, F4 do doc 16, D21) — toda mudança de valor de uma
 * oportunidade, com a etapa do funil NAQUELE momento. Append-only: a migration não cria policy de
 * update nem de delete, e a ausência é a decisão.
 */
export interface OpportunityValueTrailTable {
  id: Generated<string>;
  organization_id: string;
  opportunity_id: string;
  /** Null quando ainda não se sabia o valor. Zero e nulo contam diferente no KPI. */
  previous_value: ColumnType<string | null, ColumnNumeric | null | undefined, ColumnNumeric | null>;
  new_value: ColumnType<string, ColumnNumeric, ColumnNumeric>;
  currency: ColumnType<string, string | undefined, string>;
  /** vendedor | ia | pricing | proposal. */
  source: string;
  stage_id: string | null;
  stage_name: string | null;
  changed_by_user_id: string | null;
  changed_by_name: string | null;
  presales_demand_id: string | null;
  proposal_id: string | null;
  note: string | null;
  occurred_at: ColumnType<Date, string | undefined, string>;
  created_at: ColumnType<Date, string | undefined, never>;
}

/**
 * Dono: módulo `presales-inbound` (migration 0075, F3 do doc 16) — a memória das escritas da
 * porta. Guarda a RESPOSTA, e não só a chave: é o que permite devolver o mesmo corpo na
 * retentativa em vez de recalculá-lo, e o que distingue "já fiz isso" de "estou fazendo".
 */
export interface PresalesInboundIdempotencyTable {
  id: Generated<string>;
  organization_id: string;
  idempotency_key: string;
  scope: string;
  request_hash: string;
  state: Generated<string>;
  status_code: number | null;
  response: ColumnType<unknown, string | null, string | null> | null;
  created_at: ColumnType<Date, string | undefined, string>;
  completed_at: ColumnType<Date, string | undefined | null, string | null> | null;
}

/**
 * Dono: módulo `platform-operations` (migration 0070, ADR 0013 §2.4) — a API key da instalação
 * contra o CMSaaS, cifrada (AES-256-GCM, `integrations-security`). Fonte ÚNICA: antes era lida de
 * `process.env` por dois processos, cada um do seu `.env`.
 */
export interface PlatformCmsaasCredentialTable {
  id: Generated<string>;
  api_key_encrypted: string;
  masked_hint: string | null;
  updated_at: ColumnType<Date, string | undefined, string>;
  updated_by_user_id: string | null;
}

/**
 * Migration 0144 (IAcache, D17) — estado da instalação para o modo offline. Linha única, sem RLS.
 * `private_key_encrypted` e `config_encrypted` são SEMPRE `encryptSecret` (integrations-security).
 */
export interface PlatformIacacheTable {
  id: Generated<string>;
  public_key_spki: string | null;
  private_key_encrypted: string | null;
  key_created_at: ColumnType<Date | null, string | undefined | null, string | null>;
  config_version: ColumnType<number, number | undefined, number>;
  max_issued_at: ColumnType<Date | null, string | undefined | null, string | null>;
  config_status: ColumnType<string, string | undefined, string>;
  config_kid: string | null;
  config_issued_at: ColumnType<Date | null, string | undefined | null, string | null>;
  config_expires_at: ColumnType<Date | null, string | undefined | null, string | null>;
  config_encrypted: string | null;
  offline_usage_usd: ColumnType<string, string | number | undefined, string | number>;
  usage_batch_sequence: ColumnType<string, string | number | undefined, string | number>;
  last_refusal: string | null;
  last_refusal_at: ColumnType<Date | null, string | undefined | null, string | null>;
  updated_at: ColumnType<Date, string | undefined, string>;
}

/** Migration 0144 (IAcache, D17) — outbox de uso offline, esvaziado quando o CMSaaS aceita/duplica. */
export interface RateLimitCountersTable {
  scope: string;
  key: string;
  window_start: ColumnType<Date, string | undefined, string>;
  count: ColumnType<number, number | undefined, number>;
}

export interface AiOfflineOutboxTable {
  id: Generated<string>;
  item_id: string;
  occurred_at: ColumnType<Date, string, string>;
  offline_config_version: number;
  task_type: string;
  provider: string;
  model: string;
  input_tokens: ColumnType<number, number | undefined, number>;
  output_tokens: ColumnType<number, number | undefined, number>;
  cache_read_tokens: ColumnType<number, number | undefined, number>;
  cache_write_tokens: ColumnType<number, number | undefined, number>;
  duration_ms: ColumnType<number, number | undefined, number>;
  status: ColumnType<string, string | undefined, string>;
  actor_ref: string | null;
  agent_key: string | null;
  trigger_type: string | null;
  estimated_billed_usd: ColumnType<string, string | number, string | number>;
  state: ColumnType<string, string | undefined, string>;
  batch_id: string | null;
  batch_sequence: ColumnType<
    string | null,
    string | number | undefined | null,
    string | number | null
  >;
  attempts: ColumnType<number, number | undefined, number>;
  last_attempt_at: ColumnType<Date | null, string | undefined | null, string | null>;
  last_error: string | null;
  dead_reason: string | null;
  dead_at: ColumnType<Date | null, string | undefined | null, string | null>;
  created_at: ColumnType<Date, string | undefined, never>;
}

/**
 * Dono: módulo `platform-operations` (migration 0073, ADR 0013 §2.8, decisão D6) — o **presente**
 * do Sistema de Atualização: o que o CMSaaS oferece hoje e o que está agendado. Linha única
 * (`id = 'singleton'`), sem `organization_id` e sem RLS, pelo mesmo motivo da 0014: atualizar é
 * ato da instalação inteira, não de um tenant.
 */
export interface PlatformUpdateStateTable {
  id: Generated<string>;
  /** O que a instalação está rodando, como foi REPORTADO ao CMSaaS pelo worker (`getAppVersion`). */
  current_version: string | null;
  current_git_sha: string | null;
  current_version_at: ColumnType<Date, string | undefined | null, string | null> | null;
  latest_release_id: string | null;
  latest_release_version: string | null;
  latest_release_channel: string | null;
  latest_release_code_ref: string | null;
  latest_release_published_at: ColumnType<Date, string | undefined | null, string | null> | null;
  /** Quando esta cópia foi feita — a idade que a tela exibe em vez de fingir que o dado é de agora. */
  latest_release_seen_at: ColumnType<Date, string | undefined | null, string | null> | null;
  latest_release_notes_md: string | null;
  scheduled_release_id: string | null;
  scheduled_release_version: string | null;
  scheduled_code_ref: string | null;
  scheduled_for: ColumnType<Date, string | undefined | null, string | null> | null;
  scheduled_by_user_id: string | null;
  scheduled_by_name: string | null;
  scheduled_at: ColumnType<Date, string | undefined | null, string | null> | null;
  updated_at: ColumnType<Date, string | undefined, string>;
}

/**
 * Dono: módulo `platform-operations` (migration 0073) — o **passado**, append-only: toda
 * solicitação de atualização com o desfecho real dela. `cmcrm_app` tem `insert` e `select`, e
 * deliberadamente **não** tem `delete`: um histórico que o próprio papel de aplicação pode apagar
 * não prova o que rodou nesta instalação.
 */
export interface PlatformUpdateHistoryTable {
  id: string;
  /** `cmsaas_command` | `tela_local` | `agendamento`. */
  origin: string;
  release_id: string | null;
  release_version: string | null;
  code_ref: string | null;
  version_before: string | null;
  requested_by_user_id: string | null;
  requested_by_name: string | null;
  requested_at: ColumnType<Date, string | undefined, string>;
  finished_at: ColumnType<Date, string | undefined | null, string | null> | null;
  /**
   * `nao_aplicado` | `aplicado` | `falhou`. Enquanto D5 valer (não existe servidor de produção do
   * CMCRM), `nao_aplicado` é o desfecho CORRETO — não um erro. Chamá-lo de `falhou` faria a tela
   * mentir na direção oposta.
   */
  outcome: string;
  outcome_detail: string | null;
  /** O plano por peça (D7) derivado do diff git real, congelado no momento da solicitação. */
  plan_json: ColumnType<unknown, string | null, string | null> | null;
}

/** Dono: módulo `sales-targets` (doc 12 §3 Fase 18). */
export interface SalesTargetsTable {
  id: Generated<string>;
  organization_id: string;
  user_id: string | null;
  team_id: string | null;
  period_start: ColumnType<Date, string, string>;
  period_end: ColumnType<Date, string, string>;
  /** Migration 0052: era `amount`, exclusivamente monetária. Agora o valor-alvo da métrica, na `unit` dela. */
  target_value: ColumnType<string, ColumnNumeric, ColumnNumeric>;
  /** Chave do catálogo de métricas (`METRIC_CATALOG`, apps/api) — ex. `receita_ganha`, `ciclo_venda_dias`. */
  metric_key: ColumnType<string, string | undefined, string>;
  /** `BRL` | `count` | `percent` | `days` | `hours` | `ratio` — governa formatação e comparação. */
  unit: ColumnType<string, string | undefined, string>;
  /** `menor_melhor` existe por causa de ciclo de venda e tempo de resposta (doc 14 §2 Fase 5 escopo 4). */
  direction: ColumnType<TargetDirection, TargetDirection | undefined, TargetDirection>;
  /** `pessoal` = meta que o próprio usuário define, visível só para ele e fora do forecast oficial. */
  source: ColumnType<TargetSource, TargetSource | undefined, TargetSource>;
  /** Cascata organização → equipe → vendedor. */
  parent_target_id: string | null;
  label: string | null;
  currency: ColumnType<string, string | undefined, string>;
  created_by_user_id: string | null;
  created_at: ColumnType<Date, string | undefined, never>;
  updated_at: ColumnType<Date, string | undefined, never>;
}

export type TargetDirection = "maior_melhor" | "menor_melhor";
export type TargetSource = "lider" | "pessoal";

/**
 * Dono: módulo `analytics` (doc 14 Fase 5 escopo 5). Uma linha por organização por dia, com
 * **contadores brutos** — o veredito de severidade continua sendo calculado na leitura por
 * `opportunityRiskLevel()`, para não existirem duas cópias da regra (§4.3 item 29).
 */
export interface PipelineHealthSnapshotsTable {
  id: Generated<string>;
  organization_id: string;
  captured_on: ColumnType<Date, string, string>;
  metrics: ColumnType<PipelineHealthMetrics, string, string>;
  created_at: ColumnType<Date, string | undefined, never>;
  updated_at: ColumnType<Date, string | undefined, string>;
}

export interface PipelineHealthMetrics {
  opportunitiesOpen: number;
  opportunitiesOpenValue: number;
  opportunitiesWithoutNextAction: number;
  opportunitiesWithoutNextActionValue: number;
  opportunitiesWithRisks1: number;
  opportunitiesWithRisks2Plus: number;
  opportunitiesWithoutCloseDate: number;
  opportunitiesStale14d: number;
  peopleTotal: number;
  peopleWithoutPhone: number;
  leadsAmbiguous: number;
  companiesTotal: number;
  companiesWithoutGroup: number;
  companiesIrregular: number;

  /**
   * --- Acrescentados pelo doc 21 Fase 2, e OPCIONAIS por isso ------------------------------
   *
   * São os campos que a faixa de indicadores de Empresas, Contatos e Pipeline mostra e que
   * ninguém guardava: sem eles não há "o valor de 7 dias atrás" para comparar, porque a
   * varredura não preserva o dado bruto e o passado não é reconstruível.
   *
   * `?` não é frouxidão de tipo — é o fato. As linhas gravadas ANTES desta versão existem e
   * não têm estes campos; `metrics` é `jsonb` lido com cast, então declará-los obrigatórios
   * faria o compilador prometer `number` onde o runtime entrega `undefined`, e a conta
   * seguinte viraria `NaN` exibido como número. Quem lê precisa tratar o ausente, e o tipo é
   * quem obriga.
   */
  companiesWithCnpj?: number;
  companiesWithOwner?: number;
  companiesEnriched?: number;
  peopleWithRole?: number;
  peopleWithStance?: number;
  peopleWithEmail?: number;
  opportunitiesWithoutProbability?: number;
  weightedForecastValue?: number;
}

/** Dono: módulo `report-definitions` (doc 12 §3 Fase 19, Parte A — motor de relatórios manual). `metric`/`dimension`/`chart_type` validados na aplicação, não no banco (ver migration 0026). */
export interface ReportDefinitionsTable {
  id: Generated<string>;
  organization_id: string;
  created_by_user_id: string | null;
  name: string;
  metric: string;
  dimension: string | null;
  chart_type: string;
  period_start: ColumnType<Date, string | undefined | null, string | null> | null;
  period_end: ColumnType<Date, string | undefined | null, string | null> | null;
  created_at: ColumnType<Date, string | undefined, never>;
  updated_at: ColumnType<Date, string | undefined, never>;
}

/** Dono: módulo `ai-analysis` (doc 12 §3 Fase 19, Parte B — "Inteligência - Análise de IA"). `blocks` guarda a saída rica já pronta (gráficos/tabelas), ver migration 0027. */
export interface AiSavedAnalysesTable {
  id: Generated<string>;
  organization_id: string;
  created_by_user_id: string | null;
  ai_run_id: string | null;
  name: string;
  prompt: string;
  summary: string;
  blocks: ColumnType<unknown, string, string>;
  evidence: string | null;
  confidence: string | null;
  created_at: ColumnType<Date, string | undefined, never>;
}

/** Dono: módulo `copilot` (Fase 20 — copiloto flutuante). Conversa multi-turno pessoal do usuário com o agente `copiloto`, ver migration 0028. */
export interface CopilotConversationsTable {
  id: Generated<string>;
  organization_id: string;
  user_id: string | null;
  title: string | null;
  created_at: ColumnType<Date, string | undefined, never>;
  updated_at: ColumnType<Date, string | undefined, never>;
}

/** Dono: módulo `copilot`. `organization_id` denormalizado (RLS própria, sem join contra `copilot_conversations`) — ver migration 0028. `role`: 'user' | 'assistant'. `tool_trace`: lista de tools reais chamadas neste turno (transparência/debug), só preenchida em mensagens do assistente. */
export interface CopilotMessagesTable {
  id: Generated<string>;
  conversation_id: string;
  organization_id: string;
  role: ColumnType<string, string, never>;
  content: string;
  tool_trace: ColumnType<unknown, string | undefined | null, string | null> | null;
  created_at: ColumnType<Date, string | undefined, never>;
}

/**
 * Dono: módulo `account-intelligence` (doc 14 Fase 6 escopo 1). Cache real da geração de IA da
 * aba Inteligência — UMA linha por empresa, sempre sobrescrita. `watermark_at` é o instante do
 * evento mais recente da conta conhecido NA GERAÇÃO; a leitura recalcula o mesmo relógio e
 * declara o cache velho quando o novo é maior (invalidação por evento sem trigger nenhuma).
 * As seções determinísticas (saúde, riscos, digest, whitespace, benchmark) NÃO entram aqui:
 * são calculadas no banco a cada leitura, custo zero, sempre frescas.
 */
export interface AccountIntelligenceSnapshotsTable {
  id: Generated<string>;
  organization_id: string;
  company_id: string;
  ai_run_id: string | null;
  sections: ColumnType<unknown, string, string>;
  evidence: string | null;
  confidence: string | null;
  model: string | null;
  cost_usd: ColumnType<string, ColumnNumeric | undefined, ColumnNumeric>;
  generated_at: ColumnType<Date, string | undefined, string>;
  watermark_at: ColumnType<Date | null, string | undefined | null, string | null>;
  generated_by_user_id: string | null;
  /**
   * Obra F2 C4 (migration 0093) — SOW materializado de `sections.sowEstimate.percent`, `null`
   * quando "sem estimativa" (sem linha, ou sentinela "sem base" do agente). Ver 0093 para a
   * regra completa.
   */
  sow_percent: string | null;
  /** Obra F2 C4 (migration 0093) — `sections.purchasingPower.level`, `null` só sem análise. */
  purchasing_power_level: string | null;
  created_at: ColumnType<Date, string | undefined, never>;
  updated_at: ColumnType<Date, string | undefined, string>;
}

/**
 * Dono: módulo `account-intelligence` (doc 14 Fase 6 escopo 1/2). Mesma disciplina de
 * `PipelineHealthSnapshotsTable`: **contadores brutos por conta por dia**, nunca o veredito —
 * o score 0-100 e a severidade saem de `assessAccountHealth()` na leitura, para os dois dias
 * comparados usarem sempre a MESMA regra.
 */
export interface AccountHealthSnapshotsTable {
  id: Generated<string>;
  organization_id: string;
  company_id: string;
  captured_on: ColumnType<Date, string, string>;
  metrics: ColumnType<AccountHealthMetrics, string, string>;
  created_at: ColumnType<Date, string | undefined, never>;
  updated_at: ColumnType<Date, string | undefined, string>;
}

/** Fatos brutos por conta — tudo contável no banco, nada interpretado (doc 14 Fase 6). */
export interface AccountHealthMetrics {
  openOpportunities: number;
  openOpportunitiesValue: number;
  openOpportunitiesWithoutNextAction: number;
  openOpportunitiesOverdueClose: number;
  openOpportunitiesStale21d: number;
  wonOpportunities12m: number;
  lostOpportunities12m: number;
  contactsTotal: number;
  contactsWithDecisionRole: number;
  contactsHostileWithoutPlan: number;
  daysSinceLastInteraction: number | null;
  registrationIrregular: boolean;
  hasOwner: boolean;
  openTasks: number;
  overdueTasks: number;
  meetings90d: number;
}

/**
 * Dono: módulo `account-intelligence` (doc 14 Fase 6 escopo 1). Marco de "última visita" por
 * (usuário, empresa) — é o que torna "o que mudou desde sua última visita" uma pergunta
 * determinística em vez de uma janela fixa arbitrária. `previous_viewed_at` guarda o marco
 * ANTERIOR, para a tela não perder o digest ao ser recarregada no mesmo instante da visita.
 */
export interface AccountVisitsTable {
  id: Generated<string>;
  organization_id: string;
  user_id: string;
  company_id: string;
  last_viewed_at: ColumnType<Date, string | undefined, string>;
  previous_viewed_at: ColumnType<Date | null, string | undefined | null, string | null>;
  created_at: ColumnType<Date, string | undefined, never>;
  updated_at: ColumnType<Date, string | undefined, string>;
}

/** Dono: módulo `today` (doc 14 Fase 6 escopo 2, D17). Uma linha por (usuário, escopo de tela); `value` validado no serviço, ver migration 0054. */
export interface UserUiPreferencesTable {
  id: Generated<string>;
  organization_id: string;
  user_id: string;
  scope: string;
  value: ColumnType<unknown, string, string>;
  created_at: ColumnType<Date, string | undefined, never>;
  updated_at: ColumnType<Date, string | undefined, string>;
}

/**
 * Dono: módulo `today` (doc 14 Fase 7 — digest proativo). Preferência dedicada (não um
 * `scope` novo em `user_ui_preferences`) porque o worker do Temporal precisa varrer
 * `digest_enabled = true` de todas as organizações a cada ciclo (mesmo raciocínio de
 * `ai_analysis_schedules.enabled`) — ver comentário completo na migration 0062.
 */
export interface TodayDigestPreferencesTable {
  id: Generated<string>;
  organization_id: string;
  user_id: string;
  digest_enabled: ColumnType<boolean, boolean | undefined, boolean>;
  /** 'email' | null (desligado ou canal ainda não escolhido) — 'whatsapp' foi descontinuado e migrado para 'email' (migration 0082). */
  digest_channel: string | null;
  last_digest_sent_at: ColumnType<Date | null, string | undefined | null, string | null>;
  created_at: ColumnType<Date, string | undefined, never>;
  updated_at: ColumnType<Date, string | undefined, string>;
}

/** Dono: módulo `today` (doc 14 Fase 6 escopo 2). Briefing do dia por IA — o unique (org, user, dia) é o que garante "1 chamada paga por dia" no BANCO. */
export interface DailyBriefingsTable {
  id: Generated<string>;
  organization_id: string;
  user_id: string;
  briefing_date: ColumnType<Date, string, string>;
  lines: ColumnType<unknown, string, string>;
  ai_run_id: string | null;
  status: ColumnType<string, string | undefined, string>;
  created_at: ColumnType<Date, string | undefined, never>;
  updated_at: ColumnType<Date, string | undefined, string>;
}

/** Dono: módulo `ai-analysis` (doc 14 Fase 6 escopo 3). Thread de refinamento conversacional — mesma forma de `copilot_conversations`, ver migration 0055. */
export interface AiAnalysisThreadsTable {
  id: Generated<string>;
  organization_id: string;
  created_by_user_id: string | null;
  title: string | null;
  /** Execução que esta conversa está esperando (migration 0056) — `null` entre turnos. */
  pending_ai_run_id: string | null;
  created_at: ColumnType<Date, string | undefined, never>;
  updated_at: ColumnType<Date, string | undefined, string>;
}

/** Dono: módulo `ai-analysis`. `ai_run_id` tem índice único parcial: a consolidação do turno do assistente é idempotente. `role`: user | assistant. */
export interface AiAnalysisTurnsTable {
  id: Generated<string>;
  organization_id: string;
  thread_id: string;
  role: ColumnType<string, string, never>;
  content: string;
  ai_run_id: string | null;
  output: ColumnType<unknown, string | undefined | null, string | null> | null;
  created_at: ColumnType<Date, string | undefined, never>;
}

/** Dono: módulo `ai-analysis` (doc 14 Fase 6 escopo 3). `last_run_status` inclui `pulado_orcamento` — a guarda de orçamento nunca é silenciosa. */
export interface AiAnalysisSchedulesTable {
  id: Generated<string>;
  organization_id: string;
  created_by_user_id: string | null;
  name: string;
  prompt: string;
  cadence: string;
  enabled: ColumnType<boolean, boolean | undefined, boolean>;
  next_run_at: ColumnType<Date, string, string>;
  last_run_at: ColumnType<Date | null, string | undefined | null, string | null>;
  last_run_status: string | null;
  last_ai_run_id: string | null;
  created_at: ColumnType<Date, string | undefined, never>;
  updated_at: ColumnType<Date, string | undefined, string>;
}

/** Dono: `account-objections` (doc 14 Fase 7, migration 0057) — objeção de conta como entidade real. */
export interface AccountObjectionsTable {
  id: Generated<string>;
  organization_id: string;
  company_id: string;
  opportunity_id: string | null;
  source_type: string;
  source_meeting_id: string | null;
  source_communication_id: string | null;
  text: string;
  status: ColumnType<string, string | undefined, string>;
  ai_run_id: string | null;
  created_by_user_id: string | null;
  created_at: ColumnType<Date, string | undefined, never>;
  updated_at: ColumnType<Date, string | undefined, string>;
}

/**
 * Dono: `ai-runs` (doc 14 Fase 7, migration 0057) — mecanismo genérico de "desfazer ação de
 * IA": uma linha por sub-ação real executada pelo listener de aprovação (ou pelo caminho
 * direto de `TasksService.create` com `origin='ia'`). `undone_at`/`undone_by_user_id` ficam
 * nulos até a UI de desfazer (outra frente desta fase) marcar como revertida.
 */
export interface AiActionUndoLogTable {
  id: Generated<string>;
  organization_id: string;
  ai_run_id: string | null;
  approval_id: string | null;
  action_type: string;
  entity_table: string;
  entity_id: string;
  undo_payload: ColumnType<unknown, string | undefined, string>;
  performed_by_user_id: string | null;
  undone_at: ColumnType<Date | null, string | undefined | null, string | null>;
  undone_by_user_id: string | null;
  created_at: ColumnType<Date, string | undefined, never>;
}

/**
 * Dono: `integrations/readai` (doc 14 Fase 7, migration 0058) — integração Read.ai. Uma linha
 * por reunião recebida via webhook, casada (ou não) com empresa/oportunidade real. Auditoria
 * DEDICADA (`audit_log_capture_readai_meetings()`) projeta `transcript` para fora do
 * `to_jsonb` — dado pessoal de terceiro, não deve duplicar no ledger a cada UPDATE.
 */
export interface ReadaiMeetingsTable {
  id: Generated<string>;
  organization_id: string;
  external_meeting_id: string;
  meeting_id: string | null;
  company_id: string | null;
  opportunity_id: string | null;
  status: ColumnType<string, string | undefined, string>;
  summary: string | null;
  transcript: string | null;
  chapters: ColumnType<unknown, string | undefined, string>;
  action_items: ColumnType<unknown, string | undefined, string>;
  participants: ColumnType<unknown, string | undefined, string>;
  topics: ColumnType<unknown, string | undefined, string>;
  has_dual_analysis: ColumnType<boolean, boolean | undefined, boolean>;
  matched_at: ColumnType<Date | null, string | undefined | null, string | null>;
  matched_by_user_id: string | null;
  /**
   * Migration 0065 ampliou o CHECK: 'automatico_evento_calendario' |
   * 'automatico_dominio_e_oportunidade_unica' | 'manual'.
   */
  match_method: string | null;
  /**
   * Migration 0065 (Fase 10, D34) — o `calendarEventId` do payload do Read.ai, mesmo espaço de
   * `calendar_events.external_id`. É ele que permite casar a reunião por evento de calendário
   * antes de cair no fallback por domínio de e-mail.
   */
  calendar_event_id: string | null;
  received_at: ColumnType<Date, string | undefined, string>;
  created_at: ColumnType<Date, string | undefined, never>;
  updated_at: ColumnType<Date, string | undefined, string>;
}

/**
 * Dono: `dedup` (doc 14 Fase 7, migration 0061) — uma linha por merge REAL de duplicata
 * (`companies` ou `people`) executado por `DedupService.merge()`. `loser_snapshot` é a linha
 * inteira do perdedor ANTES do delete (único jeito de recriar em `undo`); `reassigned_refs` é
 * a lista de toda FK reatribuída nesta transação. Auditoria DEDICADA
 * (`audit_log_capture_entity_merges()`) projeta os dois campos para fora do `to_jsonb` —
 * conteúdo pesado/pessoal mora só aqui, nunca duplicado no `audit_log` imutável.
 */
export interface EntityMergesTable {
  id: Generated<string>;
  organization_id: string;
  entity_table: string;
  winner_id: string;
  loser_id: string;
  loser_snapshot: ColumnType<unknown, string | undefined, string>;
  reassigned_refs: ColumnType<unknown, string | undefined, string>;
  performed_by_user_id: string | null;
  undone_at: ColumnType<Date | null, string | undefined | null, string | null>;
  undone_by_user_id: string | null;
  created_at: ColumnType<Date, string | undefined, never>;
}

/**
 * Dono: módulo `opportunity-messaging` (F5 mensageria interna Comercial↔PreSales). Uma linha
 * por oportunidade (`opportunity_id` UNIQUE) — sobrevive a várias demandas sucessivas da mesma
 * oportunidade. `awaiting_comercial_response` alimenta o item novo do Meu Dia.
 */
export interface OpportunityMessageThreadsTable {
  id: Generated<string>;
  organization_id: string;
  opportunity_id: string;
  last_message_at: ColumnType<Date | null, string | undefined | null, string | null>;
  last_message_preview: string | null;
  /** Versão da chave que cifrou a prévia; nula = gravada antes da cifra (0200). */
  cifra_chave: ColumnType<string | null, string | null | undefined, string | null>;
  awaiting_comercial_response: ColumnType<boolean, boolean | undefined, boolean>;
  created_at: ColumnType<Date, string | undefined, never>;
  updated_at: ColumnType<Date, string | undefined, never>;
}

/** Dono: módulo `opportunity-messaging`. `sender_side`: 'comercial' | 'presales'. */
export interface OpportunityMessagesTable {
  id: Generated<string>;
  organization_id: string;
  thread_id: string;
  opportunity_id: string;
  sender_side: string;
  sender_user_id: string | null;
  sender_display_name: string;
  body: string | null;
  cifra_chave: ColumnType<string | null, string | null | undefined, string | null>;
  created_at: ColumnType<Date, string | undefined, never>;
  /** R10 (0250): demanda escolhida pela pessoa. Nula no histórico anterior. */
  demand_id: ColumnType<string | null, string | null | undefined, string | null>;
  /** `pendente` | `entregue` | `falhou`. Nulo: recebida, ou histórico que nunca foi enviado. */
  delivery_status: ColumnType<string | null, string | null | undefined, string | null>;
  delivery_error: ColumnType<string | null, string | null | undefined, string | null>;
  delivered_at: ColumnType<Date | null, string | null | undefined, string | null>;
  /** Recebida: o `message_id` do CMPCP. Enviada: o `receipt_id` dele. */
  remote_message_id: ColumnType<string | null, string | null | undefined, string | null>;
  remote_author_id: ColumnType<string | null, string | null | undefined, string | null>;
  read_at: ColumnType<Date | null, string | null | undefined, string | null>;
  read_reported_at: ColumnType<Date | null, string | null | undefined, string | null>;
  /** R10, seção 13: nome ou texto mudados por decisão de privacidade (0290). */
  privacy_acted_at: ColumnType<Date | null, string | null | undefined, string | null>;
}

/**
 * Dono: módulo `opportunity-messaging`. `checksum_sha256` gravado uma vez no insert (via
 * `putObject`) e NUNCA reescrito depois — a activity de scan só atualiza
 * `status`/`scan_verdict`/`error_message`. `status`: 'processando' | 'limpo' | 'infectado' |
 * 'falha'. `scan_verdict`: 'clean' | 'infected' | 'error' | null.
 */
export interface OpportunityMessageAttachmentsTable {
  id: Generated<string>;
  organization_id: string;
  message_id: string;
  file_name: string;
  storage_key: string;
  declared_mime_type: string;
  detected_mime_type: string | null;
  size_bytes: ColumnType<string, ColumnNumeric, never>;
  checksum_sha256: string | null;
  status: ColumnType<string, string | undefined, string>;
  scan_verdict: string | null;
  error_message: string | null;
  created_at: ColumnType<Date, string | undefined, never>;
}

/**
 * Dono: `infra/temporal` (`proposeOpportunityEnrichmentActivity`). Uma linha por CAMPO sugerido
 * pela leitura do edital por IA — nunca um UPDATE em `opportunities` (migration 0086 explica o
 * porquê). `field`: mesmos nomes de `ProjectSheet` (`apps/api/.../presales-sheet.ts`) que
 * descrevem a oportunidade — hoje `vertical` | `description` | `deadline` |
 * `procurement_modality` | `procurement_subtype`. `status`: 'sugerido' | 'aceito' | 'rejeitado'
 * | 'superada' (migration 0092, Fase 2 tarefa C2, decisão do dono C2-4).
 */
export interface OpportunityEnrichmentSuggestionsTable {
  id: Generated<string>;
  organization_id: string;
  opportunity_id: string;
  document_id: string | null;
  field: string;
  value: string;
  source: ColumnType<string, string | undefined, string>;
  model: string | null;
  confidence: ColumnType<string | null, ColumnNumeric | null | undefined, ColumnNumeric | null>;
  status: ColumnType<string, string | undefined, string>;
  reviewed_by_user_id: string | null;
  reviewed_at: ColumnType<Date | null, string | undefined | null, string | null>;
  /**
   * Migration 0092 (decisão do dono C2-5) — correlação direta com o `ai_runs` que gerou esta
   * sugestão. NULL para `source = 'cnpj'` (`proposeIrregularRegistrationRisk` não chama IA).
   */
  ai_run_id: string | null;
  /**
   * Migration 0092 (decisão do dono C2-3) — valor da oportunidade imediatamente ANTES do
   * UPDATE de aprovação, para o desfazer. NULL para `field = 'risks'` (lá o "anterior" é o
   * array sem o item desta sugestão, não um escalar — ver `opportunity-enrichment-suggestions
   * .service.ts`).
   */
  previous_value: string | null;
  created_at: ColumnType<Date, string | undefined, never>;
}

/**
 * U-CRMB-22 onda 1 (CMCRM-050, D-CAMPOS-CRM, dono 09/11/2026, migration 0110). `entity_type`:
 * 'company' | 'person' | 'lead' | 'opportunity'. `field_type`: 'text' | 'number' | 'date' |
 * 'boolean' | 'select'. `key` é o identificador estável (import CSV, futura API) — o `label`
 * pode ser renomeado sem quebrar dado gravado. `deleted_at`: soft delete, preserva o valor
 * histórico em `custom_field_values`.
 */
export interface CustomFieldDefinitionsTable {
  id: Generated<string>;
  organization_id: string;
  entity_type: string;
  key: string;
  label: string;
  field_type: string;
  required: ColumnType<boolean, boolean | undefined, boolean>;
  show_in_form: ColumnType<boolean, boolean | undefined, boolean>;
  show_in_detail: ColumnType<boolean, boolean | undefined, boolean>;
  show_in_list: ColumnType<boolean, boolean | undefined, boolean>;
  show_in_filter: ColumnType<boolean, boolean | undefined, boolean>;
  sort_order: ColumnType<number, number | undefined, number>;
  created_at: ColumnType<Date, string | undefined, never>;
  updated_at: ColumnType<Date, string | undefined, string>;
  deleted_at: ColumnType<Date | null, string | undefined | null, string | null>;
}

/** Migration 0111 — opção de um `CustomFieldDefinitionsTable` com `field_type = 'select'`. Referenciada por `id`, nunca por `label` (mesmo motivo de `opportunity-origins.ts`). */
export interface CustomFieldOptionsTable {
  id: Generated<string>;
  organization_id: string;
  field_definition_id: string;
  label: string;
  sort_order: ColumnType<number, number | undefined, number>;
  created_at: ColumnType<Date, string | undefined, never>;
  deleted_at: ColumnType<Date | null, string | undefined | null, string | null>;
}

/**
 * Migration 0112 — valor de um campo personalizado para um registro real. Só uma das
 * colunas `value_*` é não-nula por linha, conforme o `field_type` da definição —
 * validado por `CustomFieldValuesService`, não por `CHECK` de banco.
 */
export interface CustomFieldValuesTable {
  id: Generated<string>;
  organization_id: string;
  field_definition_id: string;
  entity_type: string;
  entity_id: string;
  value_text: string | null;
  value_number: ColumnNumeric | null;
  value_date: ColumnType<Date | null, string | undefined | null, string | null>;
  value_boolean: boolean | null;
  value_option_id: string | null;
  created_at: ColumnType<Date, string | undefined, never>;
  updated_at: ColumnType<Date, string | undefined, string>;
}

/**
 * U-CRMB-22 onda 2 (CMCRM-050, D-AUTOMACOES, dono 09/11/2026, migration 0113). `entity_type`:
 * 'company' | 'person' | 'lead' | 'opportunity'. `trigger_type`: 'registro_criado' |
 * 'mudanca_etapa' (só `entity_type = 'opportunity'`) | 'mudanca_campo' (exige
 * `trigger_field`). `action_type` hoje só cobre as 3 ações internas desta onda —
 * 'criar_tarefa' | 'notificar' | 'preencher_campo'; `enviar_email`/`chamar_webhook` (onda 3)
 * abrem o `check` numa migration futura. `condition`: árvore `all`/`any`/cláusula
 * (`apps/api/.../automation-condition.ts`), `null` = sem condição.
 */
export interface AutomationRulesTable {
  id: Generated<string>;
  organization_id: string;
  name: string;
  entity_type: string;
  trigger_type: string;
  trigger_field: string | null;
  /** Migration 0176, só em 'chegar_data': dias em relação à data (negativo = antes). */
  trigger_days: ColumnType<string | null, number | null | undefined, number | null>; // bigint: o pg devolve texto
  /** Migration 0176: desde quando vale; nenhuma data que venceu antes disso dispara. */
  trigger_activated_at: ColumnType<
    Date | null,
    Date | string | null | undefined,
    Date | string | null
  >;
  condition: ColumnType<unknown, string | null | undefined, string | null>;
  action_type: string;
  action_payload: ColumnType<unknown, string | undefined, string>;
  enabled: ColumnType<boolean, boolean | undefined, boolean>;
  created_at: ColumnType<Date, string | undefined, never>;
  updated_at: ColumnType<Date, string | undefined, string>;
  deleted_at: ColumnType<Date | null, string | undefined | null, string | null>;
}

/**
 * Migration 0114 — outbox de execução de uma `AutomationRulesTable`. `idempotency_key` é
 * UNIQUE (pedido explícito do contrato) — `enqueueAutomationRuns` grava com
 * `ON CONFLICT DO NOTHING`, nunca um segundo run para o mesmo disparo. `status`: 'pendente' |
 * 'executando' | 'concluido' | 'falhou'; sem política de DELETE (auditoria). Migration 0116
 * acrescenta `defer_reason` — motivo de um run `'pendente'` ADIADO (teto de execução por
 * organização por minuto, `sweep.ts`), nunca confundido com `error` (falha real).
 */
export interface AutomationRunsTable {
  id: Generated<string>;
  organization_id: string;
  rule_id: string;
  entity_type: string;
  entity_id: string;
  trigger_event: string;
  idempotency_key: string;
  status: ColumnType<string, string | undefined, string>;
  result: ColumnType<unknown, string | null | undefined, string | null>;
  error: string | null;
  attempts: ColumnType<number, number | undefined, number>;
  created_at: ColumnType<Date, string | undefined, never>;
  started_at: ColumnType<Date | null, string | undefined | null, string | null>;
  finished_at: ColumnType<Date | null, string | undefined | null, string | null>;
  defer_reason: string | null;
}

/** Migration 0125 (M3-1) — a transação de login do `start` ao `callback`. Chaveada por SHA-256(state). */
export interface IamLoginTxTable {
  organization_id: string;
  state_sha256: string;
  nonce: string;
  code_verifier: string;
  browser_binding_sha256: string;
  return_to: ColumnType<string, string | undefined, string>;
  /** 'login' ou nulo. */
  prompt: string | null;
  created_at: ColumnType<Date, string | undefined, never>;
  expires_at: ColumnType<Date, string, string>;
}

/** Migration 0125 (M3-1) — o JWKS do CMIaM, uma linha por organização. Só chaves públicas. */
export interface IamJwksCacheTable {
  organization_id: string;
  jwks: ColumnType<unknown, string, string>;
  fetched_at: ColumnType<Date, string | undefined, string>;
}

/** Pedido de exportação da organização (migration 0181): o arquivo é gerado pelo worker. */
export interface TenantExportsTable {
  id: Generated<string>;
  organization_id: string;
  requested_by_user_id: string | null;
  status: ColumnType<
    "preparando" | "pronto" | "falhou" | "cancelado" | "expirado",
    "preparando" | undefined,
    "preparando" | "pronto" | "falhou" | "cancelado" | "expirado"
  >;
  storage_key: string | null;
  total_rows: ColumnType<string | null, number | undefined, number>;
  size_bytes: ColumnType<string | null, number | undefined, number>;
  created_at: ColumnType<Date, undefined, never>;
  finished_at: ColumnType<Date | null, string | undefined, string>;
  expires_at: ColumnType<Date | null, string | undefined, string>;
}

/** Links de recuperação de senha e de convite (0194). Só o hash do link é guardado. */
export interface AccountAccessLinksTable {
  id: Generated<string>;
  organization_id: string;
  user_id: string;
  purpose: "recuperacao" | "convite";
  token_hash: string;
  email_hash: string;
  expires_at: ColumnType<Date, string, string>;
  used_at: ColumnType<Date | null, string | null | undefined, string | null>;
  revoked_at: ColumnType<Date | null, string | null | undefined, string | null>;
  created_at: ColumnType<Date, string | undefined, string>;
}

/* Porte L1 (0188 a 0192): certame, Radar, caixa de fornecedores, revisão e mensagens da equipe. */
type Criado = ColumnType<Date, string | Date | undefined, never>;
type Gravado = ColumnType<Date, string | Date | undefined, string | Date>;
type Opcional<T> = ColumnType<T | null, T | null | undefined, T | null>;
type Momento = ColumnType<Date | null, string | Date | null | undefined, string | Date | null>;
type Gerada = ColumnType<string | null, never, never>;
type Json = ColumnType<unknown, string, string>;
type EstadoDaDuvida = "pendente" | "mesma" | "diferente";

export interface BidsTable {
  id: Generated<string>;
  organization_id: string;
  agency_name: string;
  agency_tax_id: Opcional<string>;
  process: Opcional<string>;
  number: Opcional<string>;
  year: number;
  title: Opcional<string>;
  agency_name_key: Gerada;
  agency_tax_key: Gerada;
  process_key: Gerada;
  number_key: Gerada;
  informed: ColumnType<unknown, string | null | undefined, string | null>;
  merged_into: Opcional<string>;
  created_at: Criado;
  updated_at: Gravado;
}

export interface BidOriginsTable {
  id: Generated<string>;
  organization_id: string;
  bid_id: string;
  source: string;
  external_ref: string;
  created_at: Criado;
}

export interface BidLotsTable {
  id: Generated<string>;
  organization_id: string;
  bid_id: string;
  lot: string;
  title: Opcional<string>;
  lot_key: Gerada;
  created_at: Criado;
}

export interface BidLeadsTable {
  id: Generated<string>;
  organization_id: string;
  bid_id: string;
  lot_id: Opcional<string>;
  lead_id: string;
  separation_reason: Opcional<string>;
  separated_by: Opcional<string>;
  created_at: Criado;
}

export interface BidDoubtsTable {
  id: Generated<string>;
  organization_id: string;
  bid_id: string;
  other_bid_id: string;
  state: ColumnType<EstadoDaDuvida, undefined, EstadoDaDuvida>;
  decided_by: Opcional<string>;
  decided_at: Momento;
  created_at: Criado;
}

export interface RadarProfilesTable {
  organization_id: string;
  profile: Json;
  revision: Generated<number>;
  enabled: Generated<boolean>;
  updated_by: string;
  next_run: Gravado;
  checkpoint: Momento;
  scan_end: Momento;
  page: Generated<number>;
  token: Opcional<string>;
  lease_until: Momento;
  last_success: Momento;
  failures: Generated<number>;
  last_error: Opcional<string>;
  updated_at: Gravado;
}

export interface RadarTracksTable {
  organization_id: string;
  source: Generated<string>;
  uf: string;
  modality: number;
  checkpoint: Momento;
  scan_end: Momento;
  page: Generated<number>;
  token: Opcional<string>;
  lease_until: Momento;
  last_success: Momento;
  failures: Generated<number>;
  last_error: Opcional<string>;
  next_run: Gravado;
}

export interface RadarPendingTable {
  id: Generated<string>;
  organization_id: string;
  source: string;
  reference: string;
  raw: Json;
  partial: Opcional<string>;
  attempts: Generated<number>;
  last_error: Opcional<string>;
  alerted_at: Momento;
  next_run: Gravado;
  created_at: Criado;
}

export interface RadarEntriesTable {
  id: Generated<string>;
  organization_id: string;
  bid_id: string;
  control: string;
  notice: Json;
  evidence: Json;
  fingerprint: string;
  classification: "lead" | "revisao" | "radar" | "arquivo";
  decision: Opcional<"aceitar" | "recusar">;
  decided_by: Opcional<string>;
  decided_at: Momento;
  owner_id: Opcional<string>;
  sequence: Generated<number>;
  profile_revision: number;
  checked_at: Gravado;
  changed_at: Gravado;
  acknowledged_sequence: Generated<number>;
  acknowledged_by: Opcional<string>;
  acknowledged_at: Momento;
}

export interface BidMergesTable {
  id: Generated<string>;
  organization_id: string;
  doubt_id: Opcional<string>;
  from_bid_id: Opcional<string>;
  into_bid_id: string;
  from_lead_id: Opcional<string>;
  into_lead_id: Opcional<string>;
  moved: Opcional<unknown>;
  merged_by: string;
  merged_at: Criado;
  undone_by: Opcional<string>;
  undone_at: Momento;
}

export interface BidRemindersTable {
  id: Generated<string>;
  organization_id: string;
  bid_id: string;
  kind: "proposta" | "abertura" | "sessao";
  due_at: ColumnType<Date, Date | string, Date | string>;
  manual: Generated<boolean>;
  state: Generated<"ativo" | "suspenso" | "cancelado">;
  notified_days: Opcional<number>;
  updated_by: Opcional<string>;
  updated_at: Gravado;
}

export interface RetentionFileQueueTable {
  organization_id: string;
  storage_key: string;
  created_at: Generated<Date>;
}

export interface BidLotValuesTable {
  id: Generated<string>;
  organization_id: string;
  bid_id: string;
  item: number;
  opportunity_id: string;
  value: ColumnType<string, string | number, string | number>;
  created_at: Criado;
}

export interface RadarVersionsTable {
  id: Generated<string>;
  organization_id: string;
  entry_id: string;
  sequence: number;
  notice: Json;
  evidence: Json;
  created_at: Criado;
}

export interface RadarPdfImportsTable {
  organization_id: string;
  entry_id: string;
  sequence: number;
  file_no: number;
  document_id: string;
  actor_id: Opcional<string>;
  checksum: string;
  created_at: Criado;
}

export interface BidForecastsTable {
  opportunity_id: string;
  organization_id: string;
  bid_id: string;
  derived: Opcional<string>;
  manual: Generated<boolean>;
  updated_at: Gravado;
}

export interface SupplierInboxTable {
  organization_id: string;
  address: string;
  domains: string[];
  enabled: Generated<boolean>;
  updated_by: string;
  updated_at: Gravado;
  connector_key_encrypted: Opcional<string>;
  connector_key_at: Momento;
}

export interface SupplierIsolatedTable {
  id: Generated<string>;
  organization_id: string;
  message_hash: string;
  reason: string;
  domain: Generated<string>;
  created_at: Criado;
}

export interface SupplierEventsTable {
  assigned_by: Opcional<string>;
  id: Generated<string>;
  organization_id: string;
  dedupe: string;
  fingerprint: string;
  owner_id: Opcional<string>;
  proposal: Json;
  state: ColumnType<string, string | undefined, string>;
  created_at: Criado;
  decided_at: Momento;
  decided_by: Opcional<string>;
  bid_id: Opcional<string>;
  lead_id: Opcional<string>;
  task_id: Opcional<string>;
  message_hash: Opcional<string>;
  opportunity_id: Opcional<string>;
}

export interface DocumentReviewsTable {
  document_id: string;
  id: Generated<string>;
  organization_id: string;
  author_id: string;
  checksum: string;
  version: number;
  edits: Json;
  saved_at: Gravado;
}

export interface TeamLettersTable {
  id: Generated<string>;
  seq: ColumnType<string, never, never>;
  organization_id: string;
  sender: string;
  /** Nulo na mensagem de grupo (0240). */
  recipient: ColumnType<string | null, string | null | undefined, never>;
  group_id: ColumnType<string | null, string | null | undefined, never>;
  request_id: string;
  envelope: string;
  cifra_chave: string;
  sent_at: Criado;
}

/** R10, seção 13 (migration 0290). `origin` diz quem eliminou a pessoa. */
export interface PairErasureNoticesTable {
  id: Generated<string>;
  organization_id: string;
  origin: "cmcrm" | "presales";
  user_id: string;
  erased_at: ColumnType<Date, string, never>;
  pair_id: ColumnType<string | null, string | null | undefined, never>;
  created_at: ColumnType<Date, string | undefined, never>;
  delivered_at: ColumnType<Date | null, string | null | undefined, string | null>;
  delivery_error: ColumnType<string | null, string | null | undefined, string | null>;
  decision: ColumnType<string | null, string | null | undefined, string | null>;
  decision_reason: ColumnType<string | null, string | null | undefined, string | null>;
  decided_by: ColumnType<string | null, string | null | undefined, string | null>;
  decided_at: ColumnType<Date | null, string | null | undefined, string | null>;
}

export interface TeamGroupsTable {
  id: Generated<string>;
  organization_id: string;
  name: string;
  owner_id: string;
  created_at: Criado;
}

export interface TeamGroupMembersTable {
  id: Generated<string>;
  organization_id: string;
  group_id: string;
  user_id: string;
  joined_at: Criado;
  left_at: ColumnType<Date | null, Date | null | undefined, Date | null>;
}

export interface Database {
  tenant_exports: TenantExportsTable;
  bids: BidsTable;
  bid_origins: BidOriginsTable;
  bid_lots: BidLotsTable;
  bid_leads: BidLeadsTable;
  bid_doubts: BidDoubtsTable;
  bid_merges: BidMergesTable;
  bid_reminders: BidRemindersTable;
  bid_lot_values: BidLotValuesTable;
  retention_file_queue: RetentionFileQueueTable;
  bid_forecasts: BidForecastsTable;
  radar_profiles: RadarProfilesTable;
  radar_tracks: RadarTracksTable;
  radar_pending: RadarPendingTable;
  radar_entries: RadarEntriesTable;
  radar_versions: RadarVersionsTable;
  radar_pdf_imports: RadarPdfImportsTable;
  supplier_inbox: SupplierInboxTable;
  supplier_events: SupplierEventsTable;
  supplier_isolated: SupplierIsolatedTable;
  document_reviews: DocumentReviewsTable;
  team_letters: TeamLettersTable;
  team_groups: TeamGroupsTable;
  team_group_members: TeamGroupMembersTable;
  organizations: OrganizationsTable;
  users: UsersTable;
  teams: TeamsTable;
  permission_profiles: PermissionProfilesTable;
  password_policies: PasswordPoliciesTable;
  password_history: PasswordHistoryTable;
  account_access_links: AccountAccessLinksTable;
  /** 0194: há envio de e-mail nesta instalação? Mantida por gatilho; sem dado de organização. */
  installation_outbound_mail: { connection_id: string };
  user_sessions: UserSessionsTable;
  iam_integration: IamIntegrationTable;
  iam_account_link: IamAccountLinkTable;
  iam_contingency_credential: IamContingencyCredentialTable;
  iam_contingency_limit: IamContingencyLimitTable;
  iam_contingency_event: IamContingencyEventTable;
  iam_contingency_code: IamContingencyCodeTable;
  iam_temporary_access: IamTemporaryAccessTable;
  iam_event_outbox: IamEventOutboxTable;
  iam_handover_parked: IamHandoverParkedTable;
  iam_machine_key: IamMachineKeyTable;
  iam_machine_jti: IamMachineJtiTable;
  iam_applied_operation: IamAppliedOperationTable;
  iam_ended_sid: IamEndedSidTable;
  iam_logout_outbox: IamLogoutOutboxTable;
  iam_link_state: IamLinkStateTable;
  iam_availability_evidence: IamAvailabilityEvidenceTable;
  iam_refusal_ledger: IamRefusalLedgerTable;

  iam_login_tx: IamLoginTxTable;
  iam_jwks_cache: IamJwksCacheTable;
  platform_operators: PlatformOperatorsTable;
  companies: CompaniesTable;
  people: PeopleTable;
  company_people: CompanyPeopleTable;
  opportunity_stakeholders: OpportunityStakeholdersTable;
  opportunity_products: OpportunityProductsTable;
  company_products: CompanyProductsTable;
  economic_groups: EconomicGroupsTable;
  economic_group_key_people: EconomicGroupKeyPeopleTable;
  pipelines: PipelinesTable;
  pipeline_health_snapshots: PipelineHealthSnapshotsTable;
  stages: StagesTable;
  opportunities: OpportunitiesTable;
  opportunity_stage_history: OpportunityStageHistoryTable;
  opportunity_win_dates: OpportunityWinDatesTable;
  record_photos: RecordPhotosTable;
  cmpex_opportunity_revisions: CmpexOpportunityRevisionsTable;
  cmpex_outbox: CmpexOutboxTable;
  opportunity_cmpex_projects: OpportunityCmpexProjectsTable;
  opportunity_addendum_ledger: OpportunityAddendumLedgerTable;
  leads: LeadsTable;
  sla_events: SlaEventsTable;
  activities: ActivitiesTable;
  tasks: TasksTable;
  communications: CommunicationsTable;
  communication_messages: CommunicationMessagesTable;
  communication_message_attachments: CommunicationMessageAttachmentsTable;
  documents: DocumentsTable;
  document_chunks: DocumentChunksTable;
  meetings: MeetingsTable;
  integration_connections: IntegrationConnectionsTable;
  integration_watches: IntegrationWatchesTable;
  integration_custom_email_connections: IntegrationCustomEmailConnectionsTable;
  integration_calendar_connections: IntegrationCalendarConnectionsTable;
  calendar_events: CalendarEventsTable;
  products: ProductsTable;
  proposals: ProposalsTable;
  proposal_items: ProposalItemsTable;
  approvals: ApprovalsTable;
  approval_items: ApprovalItemsTable;
  ai_agent_settings: AiAgentSettingsTable;
  ai_runs: AiRunsTable;
  ai_budget_reservations: AiBudgetReservationsTable;
  ai_knowledge_entries: AiKnowledgeEntriesTable;
  ai_memory_entries: AiMemoryEntriesTable;
  audit_log: AuditLogTable;
  platform_installation_status: PlatformInstallationStatusTable;
  hardware_samples: HardwareSamplesTable;
  hardware_samples_hourly: HardwareSamplesHourlyTable;
  platform_messages: PlatformMessagesTable;
  platform_commands: PlatformCommandsTable;
  platform_cmsaas_credential: PlatformCmsaasCredentialTable;
  platform_iacache: PlatformIacacheTable;
  ai_offline_outbox: AiOfflineOutboxTable;
  rate_limit_counters: RateLimitCountersTable;
  pair_erasure_notices: PairErasureNoticesTable;
  platform_presales_pair: PlatformPresalesPairTable;
  platform_cmpex_pair: PlatformCmpexPairTable;
  erasure_text_jobs: ErasureTextJobsTable;
  presales_demands: PresalesDemandsTable;
  presales_demand_cancellations: PresalesDemandCancellationsTable;
  presales_update_sends: PresalesUpdateSendsTable;
  presales_envio_falhas: PresalesEnvioFalhasTable;
  chaves_de_criacao: ChavesDeCriacaoTable;
  presales_demand_documents: PresalesDemandDocumentsTable;
  presales_demand_events: PresalesDemandEventsTable;
  presales_demand_project_state: PresalesDemandProjectStateTable;
  presales_inbound_idempotency: PresalesInboundIdempotencyTable;
  presales_proposal_provenance: PresalesProposalProvenanceTable;
  presales_proposal_document_history: PresalesProposalDocumentHistoryTable;
  opportunity_value_trail: OpportunityValueTrailTable;
  platform_update_state: PlatformUpdateStateTable;
  platform_update_history: PlatformUpdateHistoryTable;
  sales_targets: SalesTargetsTable;
  report_definitions: ReportDefinitionsTable;
  ai_saved_analyses: AiSavedAnalysesTable;
  copilot_conversations: CopilotConversationsTable;
  copilot_messages: CopilotMessagesTable;
  notifications: NotificationsTable;
  job_runs: JobRunsTable;
  data_retention_policies: DataRetentionPoliciesTable;
  data_subject_requests: DataSubjectRequestsTable;
  // ai_credentials REMOVIDA na Fase 4 do doc 14 (D11/D17, migration 0072) — a chave própria
  // da organização deixou de ter caminho de produção; quem quiser usar a própria chave a
  // cadastra em `InstallationAiProviderCredential`, no banco do CMSaaS.
  organization_holidays: OrganizationHolidaysTable;
  platform_settings: PlatformSettingsTable;
  approval_tiers: ApprovalTiersTable;
  enrichment_runs: EnrichmentRunsTable;
  company_enrichment_fields: CompanyEnrichmentFieldsTable;
  taxonomy_terms: TaxonomyTermsTable;
  notification_templates: NotificationTemplatesTable;
  integration_settings: IntegrationSettingsTable;
  account_intelligence_snapshots: AccountIntelligenceSnapshotsTable;
  account_health_snapshots: AccountHealthSnapshotsTable;
  account_visits: AccountVisitsTable;
  user_ui_preferences: UserUiPreferencesTable;
  today_digest_preferences: TodayDigestPreferencesTable;
  daily_briefings: DailyBriefingsTable;
  ai_analysis_threads: AiAnalysisThreadsTable;
  ai_analysis_turns: AiAnalysisTurnsTable;
  ai_analysis_schedules: AiAnalysisSchedulesTable;
  account_objections: AccountObjectionsTable;
  ai_action_undo_log: AiActionUndoLogTable;
  readai_meetings: ReadaiMeetingsTable;
  entity_merges: EntityMergesTable;
  ai_autonomy_promotions: AiAutonomyPromotionsTable;
  opportunity_message_threads: OpportunityMessageThreadsTable;
  opportunity_messages: OpportunityMessagesTable;
  opportunity_message_attachments: OpportunityMessageAttachmentsTable;
  opportunity_enrichment_suggestions: OpportunityEnrichmentSuggestionsTable;
  verticals: VerticalsTable;
  subverticals: SubverticalsTable;
  vertical_catalog_state: VerticalCatalogStateTable;
  custom_field_definitions: CustomFieldDefinitionsTable;
  custom_field_options: CustomFieldOptionsTable;
  custom_field_values: CustomFieldValuesTable;
  automation_rules: AutomationRulesTable;
  automation_runs: AutomationRunsTable;
}

/** Migration 0193 — reserva de saldo de IA (R2-13). */
export interface AiBudgetReservationsTable {
  id: Generated<string>;
  organization_id: string;
  operation_key: string;
  operation_ref: string | null;
  attempt: Generated<number>;
  task_type: string;
  period_key: string;
  reserved_usd: ColumnType<string, ColumnNumeric, ColumnNumeric>;
  charged_usd: ColumnType<string | null, ColumnNumeric | null | undefined, ColumnNumeric | null>;
  status: Generated<string>;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
  quote_id: ColumnType<string | null, string | null | undefined, string | null>;
  resend: ColumnType<boolean, boolean | undefined, boolean>;
  lost: ColumnType<boolean, boolean | undefined, boolean>;
}
