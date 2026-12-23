/**
 * U-CRMB-22 onda 2 (CMCRM-050, D-AUTOMACOES, dono 09/11/2026). Reaproveita as 4 entidades e a
 * tabela real de cada uma já fechadas em `custom-fields.constants.ts` (onda 1) — mesma regra
 * de recorte, nenhuma automação sobre tarefa/proposta/atividade na v1.
 */
export { CUSTOM_FIELD_ENTITY_TABLE as AUTOMATION_ENTITY_TABLE } from "../custom-fields/custom-fields.constants.js";
export type { CustomFieldEntityType as AutomationEntityType } from "../custom-fields/custom-fields.constants.js";
import { CUSTOM_FIELD_ENTITY_TYPES } from "../custom-fields/custom-fields.constants.js";
export const AUTOMATION_ENTITY_TYPES = CUSTOM_FIELD_ENTITY_TYPES;

export const AUTOMATION_TRIGGER_TYPES = [
  "registro_criado",
  "mudanca_etapa",
  "mudanca_campo",
  "chegar_data",
] as const;
export type AutomationTriggerType = (typeof AUTOMATION_TRIGGER_TYPES)[number];

/**
 * Onda 3 (CMCRM-050, D-AUTOMACOES, dono 09/11/2026) abriu o `check` fechado da migration 0113
 * (ver migration 0115) com as 2 ações EXTERNAS: `enviar_email` (duplica deliberadamente o
 * ramo de envio SMTP de `CommunicationsService.sendMessage` dentro do executor do Temporal,
 * mesmo motivo/mesmo padrão já usado por `sendDigestEmail`/`digest-email.ts` — dois processos
 * independentemente deployáveis, sem pacote de workspace compartilhado para lógica de
 * negócio) e `chamar_webhook` (host-guard `resolvePublicHost`, conexão no IP resolvido,
 * redirect nunca seguido, corpo assinado HMAC-SHA256 com segredo cifrado por
 * `encryptSecret`/`decryptSecret`, ver `infra/temporal/src/automations/webhook-client.ts`).
 */
export const AUTOMATION_ACTION_TYPES = [
  "criar_tarefa",
  "notificar",
  "preencher_campo",
  "enviar_email",
  "chamar_webhook",
] as const;
export type AutomationActionType = (typeof AUTOMATION_ACTION_TYPES)[number];

/**
 * `mudanca_etapa` só existe para `opportunity` — é a única das 4 entidades com `stage_id`/
 * pipeline (migration 0005). Não é um `CHECK` de banco (cruzaria 2 colunas de lista fechada
 * cada) — verificado aqui e aplicado em `AutomationRulesService`.
 */
export function isStageTriggerAllowed(entityType: string): boolean {
  return entityType === "opportunity";
}

export const AUTOMATION_RUN_STATUSES = ["pendente", "executando", "concluido", "falhou"] as const;
export type AutomationRunStatus = (typeof AUTOMATION_RUN_STATUSES)[number];

/**
 * Onda 3 — teto de execuções EFETIVAS por organização por minuto (decisão do agent-master
 * pela recomendação deste desenho, D-AUTOMACOES 09/11/2026), ressalva da revisão de segurança
 * (U-CRMB-22-RESSALVAS-WEBHOOK, dono 09/11/2026): o MESMO teto vale para as 2 ações EXTERNAS,
 * `chamar_webhook` E `enviar_email`, contado SEPARADAMENTE por `action_type` — protege o
 * destino de terceiros/o provedor de e-mail contra uma regra mal configurada (ex. condição
 * que casa toda hora) e dá um piso de defesa contra abuso de egress. O teto é por
 * ORGANIZAÇÃO (soma das regras daquele `action_type` naquela organização), não por regra —
 * contado contra o ledger real de `automation_runs` por EXECUÇÃO EFETIVA (`started_at`,
 * nunca `created_at` do enfileiramento), nunca em memória: o sweep do Temporal pode rodar em
 * mais de uma réplica, e em memória por processo divide o teto silenciosamente, mesma
 * ressalva já documentada em `RateLimitBucketStore`. Implementação real em
 * `infra/temporal/src/automations/sweep.ts` (`ACTION_RUNS_PER_ORG_PER_MINUTE`, processo
 * separado sem pacote de workspace compartilhado — este valor é só documentação espelhada).
 */
export const ACTION_RUNS_PER_ORG_PER_MINUTE = 30;
