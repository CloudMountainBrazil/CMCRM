import { BadRequestException, Inject, Injectable, NotFoundException } from "@nestjs/common";
import type { Kysely, Transaction } from "kysely";
import { withTenant, type Database, type TenantContext } from "db";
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
    return {
      id: row.id,
      name: row.name,
      entityType: row.entity_type as AutomationEntityType,
      triggerType: row.trigger_type as AutomationTriggerType,
      triggerField: row.trigger_field,
      condition: (row.condition as AutomationCondition | null) ?? null,
      actionType: row.action_type as AutomationActionType,
      actionPayload: (row.action_payload as Record<string, unknown>) ?? {},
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
   * Devolve o `actionPayload` já pronto para o executor do Temporal gravar sem reabrir
   * decisão nenhuma — e sem reler o payload cru do admin. `criar_tarefa`/`notificar` só
   * conferem que `assigneeUserId`/`userId` fixo (quando houver) existe NESTA organização;
   * `preencher_campo` coage o valor pelo `field_type` real.
   */
  private async validateAndNormalizeActionPayload(
    trx: Transaction<Database>,
    organizationId: string,
    entityType: AutomationEntityType,
    actionType: AutomationActionType,
    payload: Record<string, unknown>,
  ): Promise<Record<string, unknown>> {
    switch (actionType) {
      case "criar_tarefa": {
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
      case "notificar": {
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
            throw new BadRequestException(
              "actionPayload.userId é obrigatório quando target = 'fixed'",
            );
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
      case "preencher_campo": {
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
        .select(["id", "entity_type", "trigger_type", "action_type"])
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
}

export { AUTOMATION_ACTION_TYPES, AUTOMATION_TRIGGER_TYPES };
