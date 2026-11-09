import { BadRequestException, Inject, Injectable, NotFoundException } from "@nestjs/common";
import type { Kysely, Transaction } from "kysely";
import { withTenant, type Database, type TenantContext } from "db";
import { isEmail } from "class-validator";
import { encryptSecret } from "integrations-security";
import { KYSELY_DB } from "../../db/db.module.js";
import {
  AUTOMATION_ACTION_TYPES,
  AUTOMATION_ENTITY_TYPES,
  AUTOMATION_TRIGGER_TYPES,
  isStageTriggerAllowed,
  type AutomationActionType,
  type AutomationEntityType,
  type AutomationTriggerType,
} from "./automations.constants.js";
import {
  collectCustomFieldConditionIds,
  type AutomationCondition,
} from "./automation-condition.js";
import type { CreateAutomationRuleDto } from "./dto/create-automation-rule.dto.js";
import type { UpdateAutomationRuleDto } from "./dto/update-automation-rule.dto.js";

export interface AutomationRuleDto {
  id: string;
  name: string;
  entityType: AutomationEntityType;
  triggerType: AutomationTriggerType;
  triggerField: string | null;
  condition: AutomationCondition | null;
  actionType: AutomationActionType;
  actionPayload: Record<string, unknown>;
  enabled: boolean;
}

export interface AutomationRunDto {
  id: string;
  entityType: string;
  entityId: string;
  triggerEvent: string;
  status: string;
  result: Record<string, unknown> | null;
  error: string | null;
  attempts: number;
  createdAt: string;
  startedAt: string | null;
  finishedAt: string | null;
}

const ISO_DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

/**
 * U-CRMB-22 onda 2 (CMCRM-050, D-AUTOMACOES, dono 09/11/2026). Dono de `automation_rules` —
 * CRUD só Administrador da Organização (`OrgAdminGuard`, mesmo guard de
 * `CustomFieldDefinitionsController`). A validação de `condition`/`actionPayload` contra as
 * DEFINIÇÕES REAIS da organização (nunca o identificador que o admin digitou) acontece aqui,
 * não no avaliador puro (`automation-condition.ts`) nem no executor do Temporal — é aqui que
 * há banco e tenant.
 */
@Injectable()
export class AutomationRulesService {
  constructor(@Inject(KYSELY_DB) private readonly db: Kysely<Database>) {}

  private toDto(row: {
    id: string;
    name: string;
    entity_type: string;
    trigger_type: string;
    trigger_field: string | null;
    condition: unknown;
    action_type: string;
    action_payload: unknown;
    enabled: boolean;
  }): AutomationRuleDto {
    const actionType = row.action_type as AutomationActionType;
    let actionPayload = (row.action_payload as Record<string, unknown>) ?? {};
    // D-AUTOMACOES (dono 09/11/2026): "a tela mostra 'definido'" — o segredo HMAC do webhook
    // (cifrado ou não) NUNCA sai desta API, nem no GET de quem já é Administrador da própria
    // organização. `secretConfigured` é tudo que o frontend recebe para decidir o rótulo.
    if (actionType === "chamar_webhook") {
      const { secretEncrypted: _secretEncrypted, ...rest } = actionPayload as {
        secretEncrypted?: string;
        [key: string]: unknown;
      };
      actionPayload = { ...rest, secretConfigured: Boolean(_secretEncrypted) };
    }
    return {
      id: row.id,
      name: row.name,
      entityType: row.entity_type as AutomationEntityType,
      triggerType: row.trigger_type as AutomationTriggerType,
      triggerField: row.trigger_field,
      condition: (row.condition as AutomationCondition | null) ?? null,
      actionType,
      actionPayload,
      enabled: row.enabled,
    };
  }

  private async assertCustomFieldIdsBelong(
    trx: Transaction<Database>,
    organizationId: string,
    entityType: AutomationEntityType,
    fieldDefinitionIds: string[],
  ): Promise<void> {
    if (fieldDefinitionIds.length === 0) return;
    const unique = [...new Set(fieldDefinitionIds)];
    const rows = await trx
      .selectFrom("custom_field_definitions")
      .select(["id"])
      .where("organization_id", "=", organizationId)
      .where("entity_type", "=", entityType)
      .where("deleted_at", "is", null)
      .where("id", "in", unique)
      .execute();
    const found = new Set(rows.map((row) => row.id));
    const missing = unique.filter((id) => !found.has(id));
    if (missing.length > 0) {
      throw new BadRequestException(
        `campo(s) personalizado(s) inexistente(s) para esta organização/entidade: ${missing.join(", ")}`,
      );
    }
  }

  private async validateTrigger(
    entityType: AutomationEntityType,
    triggerType: AutomationTriggerType,
    triggerField: string | undefined,
  ): Promise<void> {
    if (triggerType === "mudanca_etapa" && !isStageTriggerAllowed(entityType)) {
      throw new BadRequestException(
        `triggerType 'mudanca_etapa' só se aplica a entityType 'opportunity'`,
      );
    }
    if (triggerType === "mudanca_campo" && !triggerField) {
      throw new BadRequestException("triggerField é obrigatório para triggerType 'mudanca_campo'");
    }
  }

  /**
   * `value` chega cru (string/number/boolean do admin); devolve as colunas `value_*` já
   * coagidas, mesma disciplina de `CustomFieldValuesService.coerceValue` (onda 1) —
   * duplicado de propósito, não importado: o executor do Temporal (`infra/temporal`,
   * processo sem NestJS DI) grava o resultado JÁ coagido, nunca reabre esta decisão.
   */
  private async coercePreencherCampoValue(
    trx: Transaction<Database>,
    organizationId: string,
    fieldDefinitionId: string,
    entityType: AutomationEntityType,
    rawValue: unknown,
  ): Promise<{
    valueText: string | null;
    valueNumber: string | null;
    valueDate: string | null;
    valueBoolean: boolean | null;
    valueOptionId: string | null;
  }> {
    const definition = await trx
      .selectFrom("custom_field_definitions")
      .select(["id", "key", "field_type"])
      .where("organization_id", "=", organizationId)
      .where("entity_type", "=", entityType)
      .where("id", "=", fieldDefinitionId)
      .where("deleted_at", "is", null)
      .executeTakeFirst();
    if (!definition) {
      throw new BadRequestException(
        `campo personalizado inexistente para esta organização/entidade: ${fieldDefinitionId}`,
      );
    }
    const empty = {
      valueText: null,
      valueNumber: null,
      valueDate: null,
      valueBoolean: null,
      valueOptionId: null,
    };
    switch (definition.field_type) {
      case "text":
        return { ...empty, valueText: String(rawValue) };
      case "number": {
        const parsed = typeof rawValue === "number" ? rawValue : Number(String(rawValue).trim());
        if (!Number.isFinite(parsed))
          throw new BadRequestException(`valor numérico inválido: ${rawValue}`);
        return { ...empty, valueNumber: String(parsed) };
      }
      case "date": {
        const text = String(rawValue).trim();
        if (!ISO_DATE_PATTERN.test(text) || Number.isNaN(Date.parse(text))) {
          throw new BadRequestException(`data inválida (esperado YYYY-MM-DD): ${rawValue}`);
        }
        return { ...empty, valueDate: text };
      }
      case "boolean": {
        if (typeof rawValue === "boolean") return { ...empty, valueBoolean: rawValue };
        throw new BadRequestException(`valor booleano inválido: ${rawValue}`);
      }
      case "select": {
        const text = String(rawValue).trim();
        const option = await trx
          .selectFrom("custom_field_options")
          .select(["id"])
          .where("organization_id", "=", organizationId)
          .where("field_definition_id", "=", fieldDefinitionId)
          .where("deleted_at", "is", null)
          .where((eb) => eb(eb.fn("lower", ["label"]), "=", text.toLowerCase()))
          .executeTakeFirst();
        if (!option)
          throw new BadRequestException(`opção inválida para '${definition.key}': ${rawValue}`);
        return { ...empty, valueOptionId: option.id };
      }
      default:
        throw new BadRequestException(`fieldType desconhecido: ${definition.field_type}`);
    }
  }

  /**
   * Onda 3 — `actionPayload.url` validado só na FORMA aqui (http/https bem formado): resolver
   * o host agora e persistir o IP seria o MESMO erro que `resolvePublicHost` existe para
   * evitar (DNS rebinding entre validar e conectar) — a resolução real acontece A CADA
   * execução, dentro do executor do Temporal (`webhook-client.ts`), nunca aqui.
   */
  private validateWebhookUrl(rawUrl: unknown): string {
    if (typeof rawUrl !== "string" || rawUrl.trim().length === 0) {
      throw new BadRequestException("actionPayload.url é obrigatório para 'chamar_webhook'");
    }
    let parsed: URL;
    try {
      parsed = new URL(rawUrl);
    } catch {
      throw new BadRequestException("actionPayload.url inválida");
    }
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
      throw new BadRequestException("actionPayload.url deve ser http ou https");
    }
    return rawUrl;
  }

  private async validateCriarTarefaPayload(
    trx: Transaction<Database>,
    payload: Record<string, unknown>,
  ): Promise<Record<string, unknown>> {
    const title = payload.title;
    if (typeof title !== "string" || title.trim().length === 0) {
      throw new BadRequestException("actionPayload.title é obrigatório para 'criar_tarefa'");
    }
    const priority = payload.priority;
    if (priority !== undefined && !["alta", "media", "baixa"].includes(String(priority))) {
      throw new BadRequestException("actionPayload.priority inválida");
    }
    const assigneeUserId = payload.assigneeUserId;
    if (assigneeUserId !== undefined && assigneeUserId !== null) {
      const user = await trx
        .selectFrom("users")
        .select(["id"])
        .where("id", "=", String(assigneeUserId))
        .executeTakeFirst();
      if (!user)
        throw new BadRequestException(
          "actionPayload.assigneeUserId não pertence a esta organização",
        );
    }
    return {
      title,
      description: typeof payload.description === "string" ? payload.description : null,
      priority: priority ?? "media",
      assigneeUserId: assigneeUserId ?? null,
    };
  }

  private async validateNotificarPayload(
    trx: Transaction<Database>,
    payload: Record<string, unknown>,
  ): Promise<Record<string, unknown>> {
    const target = payload.target;
    if (target !== "fixed" && target !== "org_admins") {
      throw new BadRequestException("actionPayload.target deve ser 'fixed' ou 'org_admins'");
    }
    const title = payload.title;
    const route = payload.route;
    if (typeof title !== "string" || title.trim().length === 0) {
      throw new BadRequestException("actionPayload.title é obrigatório para 'notificar'");
    }
    if (typeof route !== "string" || route.trim().length === 0) {
      throw new BadRequestException("actionPayload.route é obrigatório para 'notificar'");
    }
    let userId: string | null = null;
    if (target === "fixed") {
      userId = payload.userId ? String(payload.userId) : null;
      if (!userId)
        throw new BadRequestException("actionPayload.userId é obrigatório quando target = 'fixed'");
      const user = await trx
        .selectFrom("users")
        .select(["id"])
        .where("id", "=", userId)
        .executeTakeFirst();
      if (!user)
        throw new BadRequestException("actionPayload.userId não pertence a esta organização");
    }
    return {
      target,
      userId,
      kind: typeof payload.kind === "string" ? payload.kind : "automacao",
      title,
      body: typeof payload.body === "string" ? payload.body : null,
      route,
    };
  }

  private async validatePreencherCampoPayload(
    trx: Transaction<Database>,
    organizationId: string,
    entityType: AutomationEntityType,
    payload: Record<string, unknown>,
  ): Promise<Record<string, unknown>> {
    const fieldDefinitionId = payload.fieldDefinitionId;
    if (typeof fieldDefinitionId !== "string" || fieldDefinitionId.length === 0) {
      throw new BadRequestException(
        "actionPayload.fieldDefinitionId é obrigatório para 'preencher_campo'",
      );
    }
    const coerced = await this.coercePreencherCampoValue(
      trx,
      organizationId,
      fieldDefinitionId,
      entityType,
      payload.value,
    );
    return { fieldDefinitionId, ...coerced };
  }

  private validateEnviarEmailPayload(payload: Record<string, unknown>): Record<string, unknown> {
    const to = payload.to;
    if (typeof to !== "string" || !isEmail(to)) {
      throw new BadRequestException(
        "actionPayload.to deve ser um e-mail válido para 'enviar_email'",
      );
    }
    const subject = payload.subject;
    if (typeof subject !== "string" || subject.trim().length === 0) {
      throw new BadRequestException("actionPayload.subject é obrigatório para 'enviar_email'");
    }
    const body = payload.body;
    if (typeof body !== "string" || body.trim().length === 0) {
      throw new BadRequestException("actionPayload.body é obrigatório para 'enviar_email'");
    }
    return { to, subject, body };
  }

  private validateChamarWebhookPayload(
    payload: Record<string, unknown>,
    existingActionPayload?: Record<string, unknown>,
  ): Record<string, unknown> {
    const url = this.validateWebhookUrl(payload.url);
    const rawSecret = payload.secret;
    let secretEncrypted: string | undefined;
    if (typeof rawSecret === "string" && rawSecret.length > 0) {
      secretEncrypted = encryptSecret(rawSecret);
    } else {
      secretEncrypted = existingActionPayload?.secretEncrypted as string | undefined;
    }
    if (!secretEncrypted) {
      throw new BadRequestException(
        "actionPayload.secret é obrigatório para 'chamar_webhook' (assinatura HMAC do corpo)",
      );
    }
    return { url, secretEncrypted };
  }

  /**
   * Devolve o `actionPayload` já pronto para o executor do Temporal gravar sem reabrir
   * decisão nenhuma — e sem reler o payload cru do admin. Um `validate*Payload` por
   * `actionType`, delegado daqui — mantém a complexidade cognitiva deste ponto de decisão
   * dentro do limite do lint (`sonarjs/cognitive-complexity`), cada ramo audita só a própria
   * ação. `existingActionPayload` é o payload JÁ GRAVADO (passado pelo `update()`) — sem ele,
   * um PATCH de `chamar_webhook` que não toca em `secret` perderia a assinatura configurada.
   */
  private async validateAndNormalizeActionPayload(
    trx: Transaction<Database>,
    organizationId: string,
    entityType: AutomationEntityType,
    actionType: AutomationActionType,
    payload: Record<string, unknown>,
    existingActionPayload?: Record<string, unknown>,
  ): Promise<Record<string, unknown>> {
    switch (actionType) {
      case "criar_tarefa":
        return this.validateCriarTarefaPayload(trx, payload);
      case "notificar":
        return this.validateNotificarPayload(trx, payload);
      case "preencher_campo":
        return this.validatePreencherCampoPayload(trx, organizationId, entityType, payload);
      case "enviar_email":
        return this.validateEnviarEmailPayload(payload);
      case "chamar_webhook":
        return this.validateChamarWebhookPayload(payload, existingActionPayload);
    }
  }

  async list(tenantContext: TenantContext, entityType?: string): Promise<AutomationRuleDto[]> {
    if (entityType && !AUTOMATION_ENTITY_TYPES.includes(entityType as AutomationEntityType)) {
      throw new BadRequestException(`entityType inválido: ${entityType}`);
    }
    return withTenant(this.db, tenantContext, async (trx) => {
      let query = trx
        .selectFrom("automation_rules")
        .select([
          "id",
          "name",
          "entity_type",
          "trigger_type",
          "trigger_field",
          "condition",
          "action_type",
          "action_payload",
          "enabled",
        ])
        .where("deleted_at", "is", null);
      if (entityType) query = query.where("entity_type", "=", entityType);
      const rows = await query.orderBy("created_at", "asc").execute();
      return rows.map((row) => this.toDto(row));
    });
  }

  async findById(tenantContext: TenantContext, id: string): Promise<AutomationRuleDto> {
    return withTenant(this.db, tenantContext, async (trx) => {
      const row = await trx
        .selectFrom("automation_rules")
        .select([
          "id",
          "name",
          "entity_type",
          "trigger_type",
          "trigger_field",
          "condition",
          "action_type",
          "action_payload",
          "enabled",
        ])
        .where("id", "=", id)
        .where("deleted_at", "is", null)
        .executeTakeFirst();
      if (!row) throw new NotFoundException("regra de automação não encontrada");
      return this.toDto(row);
    });
  }

  async create(
    tenantContext: TenantContext,
    dto: CreateAutomationRuleDto,
  ): Promise<AutomationRuleDto> {
    await this.validateTrigger(dto.entityType, dto.triggerType, dto.triggerField);
    return withTenant(this.db, tenantContext, async (trx) => {
      const condition = dto.condition ?? null;
      await this.assertCustomFieldIdsBelong(
        trx,
        tenantContext.organizationId,
        dto.entityType,
        collectCustomFieldConditionIds(condition),
      );
      const actionPayload = await this.validateAndNormalizeActionPayload(
        trx,
        tenantContext.organizationId,
        dto.entityType,
        dto.actionType,
        dto.actionPayload,
      );

      const inserted = await trx
        .insertInto("automation_rules")
        .values({
          organization_id: tenantContext.organizationId,
          name: dto.name,
          entity_type: dto.entityType,
          trigger_type: dto.triggerType,
          trigger_field: dto.triggerField ?? null,
          condition: condition ? JSON.stringify(condition) : null,
          action_type: dto.actionType,
          action_payload: JSON.stringify(actionPayload),
          enabled: dto.enabled ?? true,
        })
        .returning([
          "id",
          "name",
          "entity_type",
          "trigger_type",
          "trigger_field",
          "condition",
          "action_type",
          "action_payload",
          "enabled",
        ])
        .executeTakeFirstOrThrow();
      return this.toDto(inserted);
    });
  }

  async update(
    tenantContext: TenantContext,
    id: string,
    dto: UpdateAutomationRuleDto,
  ): Promise<AutomationRuleDto> {
    return withTenant(this.db, tenantContext, async (trx) => {
      const current = await trx
        .selectFrom("automation_rules")
        .select(["id", "entity_type", "trigger_type", "action_type", "action_payload"])
        .where("id", "=", id)
        .where("deleted_at", "is", null)
        .executeTakeFirst();
      if (!current) throw new NotFoundException("regra de automação não encontrada");

      const patch: Record<string, unknown> = {};
      if (dto.name !== undefined) patch.name = dto.name;
      if (dto.triggerField !== undefined) patch.trigger_field = dto.triggerField;
      if (dto.enabled !== undefined) patch.enabled = dto.enabled;
      if (dto.condition !== undefined) {
        await this.assertCustomFieldIdsBelong(
          trx,
          tenantContext.organizationId,
          current.entity_type as AutomationEntityType,
          collectCustomFieldConditionIds(dto.condition),
        );
        patch.condition = dto.condition ? JSON.stringify(dto.condition) : null;
      }
      if (dto.actionPayload !== undefined) {
        const actionPayload = await this.validateAndNormalizeActionPayload(
          trx,
          tenantContext.organizationId,
          current.entity_type as AutomationEntityType,
          current.action_type as AutomationActionType,
          dto.actionPayload,
          (current.action_payload as Record<string, unknown>) ?? {},
        );
        patch.action_payload = JSON.stringify(actionPayload);
      }
      if (current.trigger_type === "mudanca_campo" && patch.trigger_field === null) {
        throw new BadRequestException(
          "triggerField não pode ficar vazio para triggerType 'mudanca_campo'",
        );
      }

      const updated =
        Object.keys(patch).length > 0
          ? await trx
              .updateTable("automation_rules")
              .set(patch)
              .where("id", "=", id)
              .returning([
                "id",
                "name",
                "entity_type",
                "trigger_type",
                "trigger_field",
                "condition",
                "action_type",
                "action_payload",
                "enabled",
              ])
              .executeTakeFirstOrThrow()
          : await trx
              .selectFrom("automation_rules")
              .select([
                "id",
                "name",
                "entity_type",
                "trigger_type",
                "trigger_field",
                "condition",
                "action_type",
                "action_payload",
                "enabled",
              ])
              .where("id", "=", id)
              .executeTakeFirstOrThrow();
      return this.toDto(updated);
    });
  }

  /** Soft delete — preserva `automation_runs` já gravado (auditoria), mesmo padrão de `CustomFieldDefinitionsService.remove`. */
  async remove(tenantContext: TenantContext, id: string): Promise<void> {
    await withTenant(this.db, tenantContext, async (trx) => {
      const result = await trx
        .updateTable("automation_rules")
        .set({ deleted_at: new Date().toISOString() })
        .where("id", "=", id)
        .where("deleted_at", "is", null)
        .executeTakeFirst();
      if (result.numUpdatedRows === BigInt(0)) {
        throw new NotFoundException("regra de automação não encontrada");
      }
    });
  }

  /**
   * Onda 3 — histórico de execução/erro por regra, para o painel admin (D-AUTOMACOES, dono
   * 09/11/2026). Só lê `automation_runs` (RLS já escopa por organização) — confere primeiro
   * que a regra é desta organização, para "não encontrado" cobrir tanto "não existe" quanto
   * "é de outra organização", mesmo cuidado de todo `findById` deste produto.
   */
  async listRuns(tenantContext: TenantContext, ruleId: string): Promise<AutomationRunDto[]> {
    return withTenant(this.db, tenantContext, async (trx) => {
      const rule = await trx
        .selectFrom("automation_rules")
        .select(["id"])
        .where("id", "=", ruleId)
        .executeTakeFirst();
      if (!rule) throw new NotFoundException("regra de automação não encontrada");

      const rows = await trx
        .selectFrom("automation_runs")
        .select([
          "id",
          "entity_type",
          "entity_id",
          "trigger_event",
          "status",
          "result",
          "error",
          "attempts",
          "created_at",
          "started_at",
          "finished_at",
        ])
        .where("rule_id", "=", ruleId)
        .orderBy("created_at", "desc")
        .limit(100)
        .execute();

      return rows.map((row) => ({
        id: row.id,
        entityType: row.entity_type,
        entityId: row.entity_id,
        triggerEvent: row.trigger_event,
        status: row.status,
        result: (row.result as Record<string, unknown> | null) ?? null,
        error: row.error,
        attempts: row.attempts,
        createdAt: row.created_at as unknown as string,
        startedAt: row.started_at as unknown as string | null,
        finishedAt: row.finished_at as unknown as string | null,
      }));
    });
  }
}

export { AUTOMATION_ACTION_TYPES, AUTOMATION_TRIGGER_TYPES };
