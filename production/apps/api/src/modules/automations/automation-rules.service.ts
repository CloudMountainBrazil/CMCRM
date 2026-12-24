import { BadRequestException, Inject, Injectable, NotFoundException } from "@nestjs/common";
import type { Kysely, Transaction } from "kysely";
import {
  CAMPOS_DE_DATA_NATIVOS,
  contarQuePegariaHoje,
  lerPecasDaTarefa,
  montarTextoDaTarefa,
  resolveTaskAssignee,
  textoDeTarefaValido,
  withTenant,
  type Database,
  type TenantContext,
} from "db";
import { isEmail } from "class-validator";
import { encryptSecret, rejectLiteralUnsafeHost } from "integrations-security";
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
  avaliarPorNo,
  collectCustomFieldConditionIds,
  condicaoBemFormada,
  diaNoFuso,
  type AutomationCondition,
  type ResultadoDaCondicao,
} from "./automation-condition.js";
import { buildAutomationSnapshot, readNativeFields } from "./automation-snapshot.js";
import type { SimulateAutomationRuleDto } from "./dto/simulate-automation-rule.dto.js";
import type { CreateAutomationRuleDto } from "./dto/create-automation-rule.dto.js";
import type { UpdateAutomationRuleDto } from "./dto/update-automation-rule.dto.js";
import { coerceCustomFieldValue } from "../custom-fields/custom-field-write.js";

export interface AutomationRuleDto {
  id: string;
  name: string;
  entityType: AutomationEntityType;
  triggerType: AutomationTriggerType;
  triggerField: string | null;
  triggerDays: number | null;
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
    trigger_days: string | null;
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
      triggerDays: row.trigger_days === null ? null : Number(row.trigger_days),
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

  private assertCondicao(condition: AutomationCondition | null): void {
    if (condition !== null && !condicaoBemFormada(condition)) {
      throw new BadRequestException("A condição tem um bloco incompleto.");
    }
  }

  /**
   * "Testar com um registro": monta o retrato e avalia a condição, sem enfileirar nem gravar.
   * A transação é do tenant (RLS): registro de outra organização é "não encontrado".
   */
  async simulate(
    tenantContext: TenantContext,
    dto: SimulateAutomationRuleDto,
  ): Promise<{
    passou: boolean;
    condicao: ResultadoDaCondicao | null;
    /** Só em 'chegar_data': quantos registros vencem hoje e passam no SE. */
    pegariaHoje?: number;
    tarefa?: { titulo: string; descricao: string; responsavel: string | null };
  }> {
    const condition = dto.condition ?? null;
    this.assertCondicao(condition);
    return withTenant(this.db, tenantContext, async (trx) => {
      await this.assertCustomFieldIdsBelong(
        trx,
        tenantContext.organizationId,
        dto.entityType,
        collectCustomFieldConditionIds(condition),
      );
      const org = await trx
        .selectFrom("organizations")
        .select("timezone")
        .where("id", "=", tenantContext.organizationId)
        .executeTakeFirstOrThrow();
      let pegariaHoje: number | undefined;
      if (dto.triggerType === "chegar_data") {
        await this.assertCampoDeData(trx, dto.entityType, dto.triggerField);
        pegariaHoje = await contarQuePegariaHoje(
          trx,
          {
            entityType: dto.entityType,
            field: dto.triggerField!,
            offsetDays: dto.triggerDays!,
            condition,
          },
          org.timezone,
        );
        if (!dto.entityId) return { passou: true, condicao: null, pegariaHoje };
      }
      const nativos = await readNativeFields(trx, dto.entityType, dto.entityId!);
      if (!nativos) throw new NotFoundException("registro não encontrado");
      if (
        dto.entityType === "opportunity" &&
        (dto.triggerType === "mudanca_etapa" || dto.triggerType === "chegar_data")
      ) {
        const etapa = await trx
          .selectFrom("opportunities")
          .select(["stage_id", "status"])
          .where("id", "=", dto.entityId!)
          .executeTakeFirstOrThrow();
        Object.assign(nativos, etapa);
      }
      const snapshot = await buildAutomationSnapshot(trx, dto.entityType, dto.entityId!, nativos);
      const resultado = condition
        ? avaliarPorNo(condition, snapshot, diaNoFuso(new Date(), org.timezone))
        : null;
      return {
        passou: resultado?.passou ?? true,
        condicao: resultado,
        ...(pegariaHoje === undefined ? {} : { pegariaHoje }),
        ...(dto.taskTitle === undefined
          ? {}
          : { tarefa: await this.previaDaTarefa(trx, tenantContext.organizationId, dto) }),
      };
    });
  }

  /** O texto como sairia: quem receberia a tarefa decide o que aparece. */
  private async previaDaTarefa(
    trx: Transaction<Database>,
    organizationId: string,
    dto: SimulateAutomationRuleDto,
  ): Promise<{ titulo: string; descricao: string; responsavel: string | null }> {
    const id = dto.entityId!;
    const quem = await resolveTaskAssignee(trx, organizationId, dto.entityType, id);
    const pecas = await lerPecasDaTarefa(trx, dto.entityType, id, quem);
    const usuario = quem
      ? await trx.selectFrom("users").select("name").where("id", "=", quem).executeTakeFirst()
      : undefined;
    return {
      titulo: montarTextoDaTarefa(dto.taskTitle ?? "", pecas),
      descricao: montarTextoDaTarefa(dto.taskDescription ?? "", pecas),
      responsavel: usuario?.name ?? null,
    };
  }

  /** O "chegar a data" só aceita data: nativa do tipo ou campo personalizado de data vivo. */
  private async assertCampoDeData(
    trx: Transaction<Database>,
    entityType: AutomationEntityType,
    field: string | null | undefined,
  ): Promise<void> {
    if (field && CAMPOS_DE_DATA_NATIVOS[entityType].includes(field)) return;
    const id = /^custom:([0-9a-fA-F-]{36})$/.exec(field ?? "")?.[1];
    const campo = id
      ? await trx
          .selectFrom("custom_field_definitions")
          .select("id")
          .where("id", "=", id)
          .where("entity_type", "=", entityType)
          .where("field_type", "=", "date")
          .where("deleted_at", "is", null)
          .executeTakeFirst()
      : undefined;
    if (!campo) throw new BadRequestException("Escolha um campo de data para este registro.");
  }

  private async validateTrigger(
    entityType: AutomationEntityType,
    triggerType: AutomationTriggerType,
    triggerField: string | undefined,
  ): Promise<void> {
    if (triggerType === "mudanca_etapa" && !isStageTriggerAllowed(entityType)) {
      throw new BadRequestException("Mudança de etapa só se aplica a Oportunidade.");
    }
    if (triggerType === "mudanca_campo" && !triggerField) {
      throw new BadRequestException("Escolha o campo para o gatilho de Mudança de campo.");
    }
  }

  /**
   * Onda 3 — `actionPayload.url` validado só na FORMA aqui (http/https bem formado): resolver
   * o host agora e persistir o IP seria o MESMO erro que `resolvePublicHost` existe para
   * evitar (DNS rebinding entre validar e conectar) — a resolução real acontece A CADA
   * execução, dentro do executor do Temporal (`webhook-client.ts`), nunca aqui.
   *
   * CMCRM-F4-009 (achado da F4): a frase acima continua valendo PARA NOME DE DOMÍNIO — mas
   * quando o próprio admin digita um literal de IP (`http://127.0.0.1:9`), não há DNS para
   * rebindar: `rejectLiteralUnsafeHost` recusa aqui, no cadastro, exatamente o caso que a
   * revisão mediu passando (201) para só falhar na execução.
   */
  private validateWebhookUrl(rawUrl: unknown): string {
    if (typeof rawUrl !== "string" || rawUrl.trim().length === 0) {
      throw new BadRequestException("URL é obrigatória para chamar um webhook.");
    }
    let parsed: URL;
    try {
      parsed = new URL(rawUrl);
    } catch {
      throw new BadRequestException("URL inválida.");
    }
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
      throw new BadRequestException("URL deve começar com http:// ou https://.");
    }
    try {
      rejectLiteralUnsafeHost(parsed.hostname);
    } catch (err) {
      throw new BadRequestException(
        err instanceof Error ? err.message : "A URL aponta para um host não permitido.",
      );
    }
    return rawUrl;
  }

  /** CRM-AU: sem `assigneeUserId`; a tarefa vai ao dono do registro que disparou (worker, `resolveTaskAssignee`). */
  private validateCriarTarefaPayload(
    entityType: AutomationEntityType,
    payload: Record<string, unknown>,
  ): Record<string, unknown> {
    const title = payload.title;
    if (typeof title !== "string" || title.trim().length === 0) {
      throw new BadRequestException("Título é obrigatório para criar uma tarefa.");
    }
    const priority = payload.priority;
    if (priority !== undefined && !["alta", "media", "baixa"].includes(String(priority))) {
      throw new BadRequestException("Prioridade inválida.");
    }
    const description = typeof payload.description === "string" ? payload.description : null;
    if ([title, description ?? ""].some((t) => !textoDeTarefaValido(t, entityType))) {
      throw new BadRequestException("Há um dado do registro que não existe para este tipo.");
    }
    return {
      title,
      description,
      priority: priority ?? "media",
    };
  }

  private async validateNotificarPayload(
    trx: Transaction<Database>,
    payload: Record<string, unknown>,
  ): Promise<Record<string, unknown>> {
    const target = payload.target;
    if (target !== "fixed" && target !== "org_admins") {
      throw new BadRequestException(
        "Para quem precisa ser 'Usuário fixo' ou 'Administradores da organização'.",
      );
    }
    const title = payload.title;
    const route = payload.route;
    if (typeof title !== "string" || title.trim().length === 0) {
      throw new BadRequestException("Título é obrigatório para notificar.");
    }
    if (typeof route !== "string" || route.trim().length === 0) {
      throw new BadRequestException("Rota ao clicar é obrigatória para notificar.");
    }
    let userId: string | null = null;
    if (target === "fixed") {
      userId = payload.userId ? String(payload.userId) : null;
      if (!userId)
        throw new BadRequestException("Id do usuário é obrigatório para avisar um usuário fixo.");
      const user = await trx
        .selectFrom("users")
        .select(["id"])
        .where("id", "=", userId)
        .executeTakeFirst();
      if (!user)
        throw new BadRequestException("O usuário escolhido não pertence a esta organização.");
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

  /**
   * U-CRMB-22-RESSALVA-NULL (QA F3 fix2, dono agent-master, 09/11/2026). Reaproveita a MESMA
   * `coerceCustomFieldValue` do formulário (`custom-field-write.ts`) — a implementação
   * própria que existia aqui (`coercePreencherCampoValue`) duplicava o switch sem o guard de
   * objeto/array e sem tratar `null`: objeto virava `"[object Object]"` e "limpar o campo"
   * gravava a STRING `"null"`. `null`/`undefined` é interceptado AQUI, antes de chamar
   * `coerceCustomFieldValue` — mesma disciplina de `setValue`/`setManyCustomFieldsOnCreate`
   * (nenhum chamador passa `null` adiante para dentro do switch): obrigatório → 400, não
   * obrigatório → payload "limpar" (todas as colunas `value*` null). O executor do Temporal
   * (`executePreencherCampo`, `infra/temporal/src/automations/actions.ts`) sempre faz
   * upsert das colunas do payload salvo — gravar todas como null já limpa o campo, sem
   * mudar o formato que ele lê (`valueText`/`valueNumber`/`valueDate`/`valueBoolean`/
   * `valueOptionId`, camelCase, mesmas chaves de antes).
   */
  private async validatePreencherCampoPayload(
    trx: Transaction<Database>,
    organizationId: string,
    entityType: AutomationEntityType,
    payload: Record<string, unknown>,
  ): Promise<Record<string, unknown>> {
    const fieldDefinitionId = payload.fieldDefinitionId;
    if (typeof fieldDefinitionId !== "string" || fieldDefinitionId.length === 0) {
      throw new BadRequestException("Escolha um campo personalizado.");
    }
    const definition = await trx
      .selectFrom("custom_field_definitions")
      .select(["id", "key", "label", "field_type", "required"])
      .where("organization_id", "=", organizationId)
      .where("entity_type", "=", entityType)
      .where("id", "=", fieldDefinitionId)
      .where("deleted_at", "is", null)
      .executeTakeFirst();
    if (!definition) {
      throw new BadRequestException("Esse campo personalizado não existe mais — escolha outro.");
    }
    const rawValue = payload.value;
    if (rawValue === null || rawValue === undefined) {
      if (definition.required) {
        throw new BadRequestException(`"${definition.label}" é um campo obrigatório.`);
      }
      return {
        fieldDefinitionId,
        valueText: null,
        valueNumber: null,
        valueDate: null,
        valueBoolean: null,
        valueOptionId: null,
      };
    }
    const coerced = await coerceCustomFieldValue(
      trx,
      organizationId,
      definition,
      rawValue as string | number | boolean,
    );
    if ("error" in coerced) throw new BadRequestException(coerced.error);
    return {
      fieldDefinitionId,
      valueText: coerced.value_text,
      valueNumber: coerced.value_number,
      valueDate: coerced.value_date,
      valueBoolean: coerced.value_boolean,
      valueOptionId: coerced.value_option_id,
    };
  }

  private validateEnviarEmailPayload(payload: Record<string, unknown>): Record<string, unknown> {
    const to = payload.to;
    if (typeof to !== "string" || !isEmail(to)) {
      throw new BadRequestException('"Para (e-mail)" precisa ser um e-mail válido.');
    }
    const subject = payload.subject;
    if (typeof subject !== "string" || subject.trim().length === 0) {
      throw new BadRequestException("Assunto é obrigatório para enviar um e-mail.");
    }
    const body = payload.body;
    if (typeof body !== "string" || body.trim().length === 0) {
      throw new BadRequestException("Corpo é obrigatório para enviar um e-mail.");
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
        "Segredo HMAC é obrigatório para chamar um webhook (confirma a origem da chamada).",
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
        return this.validateCriarTarefaPayload(entityType, payload);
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
          "trigger_days",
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
          "trigger_days",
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
      this.assertCondicao(condition);
      await this.assertCustomFieldIdsBelong(
        trx,
        tenantContext.organizationId,
        dto.entityType,
        collectCustomFieldConditionIds(condition),
      );
      const porData = dto.triggerType === "chegar_data";
      if (porData) await this.assertCampoDeData(trx, dto.entityType, dto.triggerField);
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
          trigger_days: porData ? dto.triggerDays! : null,
          trigger_activated_at: porData ? new Date() : null,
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
          "trigger_days",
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
        .select([
          "id",
          "entity_type",
          "trigger_type",
          "trigger_field",
          "trigger_days",
          "enabled",
          "action_type",
          "action_payload",
        ])
        .where("id", "=", id)
        .where("deleted_at", "is", null)
        .executeTakeFirst();
      if (!current) throw new NotFoundException("regra de automação não encontrada");

      const patch: Record<string, unknown> = {};
      if (dto.name !== undefined) patch.name = dto.name;
      if (dto.triggerField !== undefined) patch.trigger_field = dto.triggerField;
      if (dto.enabled !== undefined) patch.enabled = dto.enabled;
      if (dto.condition !== undefined) {
        this.assertCondicao(dto.condition);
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
          "O campo do gatilho de Mudança de campo não pode ficar vazio.",
        );
      }

      if (current.trigger_type === "chegar_data") {
        const campoMudou =
          dto.triggerField !== undefined && dto.triggerField !== current.trigger_field;
        const diasMudaram =
          dto.triggerDays !== undefined && dto.triggerDays !== Number(current.trigger_days);
        if (campoMudou) {
          await this.assertCampoDeData(
            trx,
            current.entity_type as AutomationEntityType,
            dto.triggerField,
          );
        }
        if (dto.triggerDays !== undefined) patch.trigger_days = dto.triggerDays;
        // religar, ou trocar data ou prazo, não alcança o que venceu antes de agora
        if (campoMudou || diasMudaram || (dto.enabled === true && !current.enabled)) {
          patch.trigger_activated_at = new Date();
        }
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
                "trigger_days",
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
                "trigger_days",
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
