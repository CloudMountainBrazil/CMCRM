import { BadRequestException, Inject, Injectable, NotFoundException } from "@nestjs/common";
import type { Kysely, Transaction } from "kysely";
import { withTenant, type Database, type TenantContext } from "db";
import { KYSELY_DB } from "../../db/db.module.js";
import { LeadsService } from "../leads/leads.service.js";
import { OpportunitiesService } from "../opportunities/opportunities.service.js";
import { enqueueFieldChangeRuns } from "../automations/automation-enqueue.js";
import {
  buildAutomationSnapshot,
  readNativeFields,
  isEntityArchivedForAutomation,
} from "../automations/automation-snapshot.js";
import {
  CUSTOM_FIELD_ENTITY_TABLE,
  CUSTOM_FIELD_ENTITY_TYPES,
  type CustomFieldEntityType,
  type CustomFieldScalarValue,
} from "./custom-fields.constants.js";
import {
  coerceCustomFieldValue,
  loadActiveCustomFieldDefinitions,
  upsertCustomFieldValueRow,
  type CustomFieldDefinitionRow,
  type CustomFieldValueColumns,
} from "./custom-field-write.js";

export interface CustomFieldValueDto {
  fieldDefinitionId: string;
  key: string;
  label: string;
  fieldType: string;
  value: CustomFieldScalarValue;
  definitionDeleted: boolean;
}

type DefinitionRow = CustomFieldDefinitionRow;
type ValueColumns = CustomFieldValueColumns;

/**
 * U-CRMB-22 onda 1. Dono de `custom_field_values` — nenhum outro módulo grava aqui direto,
 * nem mesmo `CompaniesService` (o import CSV chama `setManyFromImport`, que roda DENTRO da
 * MESMA transação do import, nunca abre a própria).
 *
 * U-CRMB-22-VISIBILIDADE (achado da revisão de segurança sobre ebb86fa1, 09/11/2026):
 * `listForEntity`/`setValue` só confirmavam que o registro existe NESTA organização
 * (`assertEntityExists`, RLS/tenant) — para `opportunity`/`lead`, que têm recorte de
 * visibilidade por dono/equipe (`gestor-comercial` só vê a própria equipe,
 * `pre-vendas` só o que é seu), isso deixava um `pre-vendas` ler/escrever o campo
 * personalizado de uma oportunidade/lead de OUTRA carteira — a oportunidade em si já era
 * invisível para ele em `GET /opportunities/:id` (404 por escopo, não por tenant), mas o
 * valor do campo personalizado dela não aplicava o mesmo corte. `company`/`person` NÃO têm
 * recorte de visibilidade nenhum hoje (`CompaniesService.findById`/`PeopleService.findById`
 * não recebem `viewerEmail`, RLS de tenant é o único filtro) — para essas duas o
 * comportamento continua o mesmo de antes, não há regra para reusar.
 */
@Injectable()
export class CustomFieldValuesService {
  constructor(
    @Inject(KYSELY_DB) private readonly db: Kysely<Database>,
    @Inject(OpportunitiesService) private readonly opportunities: OpportunitiesService,
    @Inject(LeadsService) private readonly leads: LeadsService,
  ) {}

  private assertEntityType(entityType: string): CustomFieldEntityType {
    if (!CUSTOM_FIELD_ENTITY_TYPES.includes(entityType as CustomFieldEntityType)) {
      throw new BadRequestException(`entityType inválido: ${entityType}`);
    }
    return entityType as CustomFieldEntityType;
  }

  /**
   * REUSA o mesmo `findById` que `OpportunitiesController`/`LeadsController` já chamam para
   * ler o registro — nunca duplica `resolveScopeCondition` aqui. `findById` lança
   * `NotFoundException` tanto para "não existe" quanto para "existe, mas fora do escopo do
   * viewer" (mesmo princípio de não vazar existência cross-escopo já documentado nos dois
   * serviços) — o efeito colateral é exatamente o que esta checagem precisa: a chamada
   * propaga o mesmo 404 sem este método precisar saber COMO o escopo é calculado.
   * `company`/`person` não têm `findById` escopado (ver docstring da classe) — nada a reusar.
   */
  private async assertVisibleToViewer(
    tenantContext: TenantContext,
    viewerEmail: string,
    entityType: CustomFieldEntityType,
    entityId: string,
  ): Promise<void> {
    if (entityType === "opportunity") {
      await this.opportunities.findById(tenantContext, viewerEmail, entityId);
    } else if (entityType === "lead") {
      await this.leads.findById(tenantContext, viewerEmail, entityId);
    }
  }

  /**
   * SELECT roda como `cmcrm_app` dentro de `withTenant`/`trx` — RLS já escopa por
   * `organization_id`, então "não encontrado" cobre tanto "não existe" quanto "é de outra
   * organização" (sem oráculo de existência cross-tenant, mesmo cuidado de
   * `CompaniesService.assertEconomicGroupInTenant`).
   */
  private async assertEntityExists(
    trx: Transaction<Database>,
    entityType: CustomFieldEntityType,
    entityId: string,
  ): Promise<void> {
    const table = CUSTOM_FIELD_ENTITY_TABLE[entityType];
    const row = await trx
      .selectFrom(table)
      .select(["id"])
      .where("id", "=", entityId)
      .executeTakeFirst();
    if (!row) throw new NotFoundException(`${entityType} não encontrado`);
  }

  private async loadDefinitions(
    trx: Transaction<Database>,
    entityType: CustomFieldEntityType,
  ): Promise<DefinitionRow[]> {
    return loadActiveCustomFieldDefinitions(trx, entityType);
  }

  /** Converte o valor cru (JSON ou célula de CSV) para a coluna certa, validando pelo `field_type`. */
  private async coerceValue(
    trx: Transaction<Database>,
    organizationId: string,
    definition: DefinitionRow,
    rawValue: string | number | boolean,
  ): Promise<ValueColumns | { error: string }> {
    return coerceCustomFieldValue(trx, organizationId, definition, rawValue);
  }

  private async upsertValue(
    trx: Transaction<Database>,
    organizationId: string,
    entityType: CustomFieldEntityType,
    entityId: string,
    definitionId: string,
    columns: ValueColumns,
  ): Promise<void> {
    await upsertCustomFieldValueRow(
      trx,
      organizationId,
      entityType,
      entityId,
      definitionId,
      columns,
    );
  }

  async listForEntity(
    tenantContext: TenantContext,
    viewerEmail: string,
    entityTypeRaw: string,
    entityId: string,
  ): Promise<CustomFieldValueDto[]> {
    const entityType = this.assertEntityType(entityTypeRaw);
    await this.assertVisibleToViewer(tenantContext, viewerEmail, entityType, entityId);
    return withTenant(this.db, tenantContext, async (trx) => {
      await this.assertEntityExists(trx, entityType, entityId);

      const rows = await trx
        .selectFrom("custom_field_definitions")
        .leftJoin("custom_field_values", (join) =>
          join
            .onRef("custom_field_values.field_definition_id", "=", "custom_field_definitions.id")
            .on("custom_field_values.entity_id", "=", entityId),
        )
        .select([
          "custom_field_definitions.id as fieldDefinitionId",
          "custom_field_definitions.key as key",
          "custom_field_definitions.label as label",
          "custom_field_definitions.field_type as fieldType",
          "custom_field_definitions.deleted_at as definitionDeletedAt",
          "custom_field_values.value_text as valueText",
          "custom_field_values.value_number as valueNumber",
          "custom_field_values.value_date as valueDate",
          "custom_field_values.value_boolean as valueBoolean",
          "custom_field_values.value_option_id as valueOptionId",
        ])
        .where("custom_field_definitions.entity_type", "=", entityType)
        .execute();

      const result: CustomFieldValueDto[] = [];
      for (const row of rows) {
        // Linha sem valor gravado E definição já soft-deleted: não há nada a mostrar nem
        // histórico a preservar — omitida da resposta.
        if (
          row.definitionDeletedAt &&
          row.valueText === null &&
          row.valueNumber === null &&
          row.valueDate === null &&
          row.valueBoolean === null &&
          row.valueOptionId === null
        ) {
          continue;
        }
        let value: CustomFieldScalarValue = null;
        if (row.fieldType === "text") value = row.valueText;
        else if (row.fieldType === "number")
          value = row.valueNumber !== null ? Number(row.valueNumber) : null;
        else if (row.fieldType === "date") {
          // pg devolve `date` como `Date` (meia-noite UTC) — recorta só a data, sem hora,
          // para o valor viajar como "YYYY-MM-DD" (mesmo formato que `setValue` aceita de volta).
          value = row.valueDate ? row.valueDate.toISOString().slice(0, 10) : null;
        } else if (row.fieldType === "boolean") value = row.valueBoolean;
        else if (row.fieldType === "select" && row.valueOptionId) {
          const option = await trx
            .selectFrom("custom_field_options")
            .select(["label"])
            .where("id", "=", row.valueOptionId)
            .executeTakeFirst();
          value = option?.label ?? null;
        }
        result.push({
          fieldDefinitionId: row.fieldDefinitionId,
          key: row.key,
          label: row.label,
          fieldType: row.fieldType,
          value,
          definitionDeleted: row.definitionDeletedAt !== null,
        });
      }
      return result;
    });
  }

  async setValue(
    tenantContext: TenantContext,
    viewerEmail: string,
    entityTypeRaw: string,
    entityId: string,
    fieldDefinitionId: string,
    rawValue: CustomFieldScalarValue,
  ): Promise<void> {
    const entityType = this.assertEntityType(entityTypeRaw);
    await this.assertVisibleToViewer(tenantContext, viewerEmail, entityType, entityId);
    await withTenant(this.db, tenantContext, async (trx) => {
      await this.assertEntityExists(trx, entityType, entityId);

      const definition = await trx
        .selectFrom("custom_field_definitions")
        .select(["id", "key", "label", "field_type", "required"])
        .where("id", "=", fieldDefinitionId)
        .where("entity_type", "=", entityType)
        .where("deleted_at", "is", null)
        .executeTakeFirst();
      if (!definition) throw new NotFoundException("campo personalizado não encontrado");

      if (rawValue === null || rawValue === "") {
        if (definition.required) {
          throw new BadRequestException(`campo obrigatório: ${definition.label}`);
        }
        await trx
          .deleteFrom("custom_field_values")
          .where("field_definition_id", "=", fieldDefinitionId)
          .where("entity_id", "=", entityId)
          .execute();
        await this.enqueueFieldChangeAutomation(
          trx,
          tenantContext.organizationId,
          entityType,
          entityId,
          definition.id,
        );
        return;
      }

      const coerced = await this.coerceValue(
        trx,
        tenantContext.organizationId,
        definition,
        rawValue,
      );
      if ("error" in coerced) throw new BadRequestException(coerced.error);

      await this.upsertValue(
        trx,
        tenantContext.organizationId,
        entityType,
        entityId,
        fieldDefinitionId,
        coerced,
      );

      await this.enqueueFieldChangeAutomation(
        trx,
        tenantContext.organizationId,
        entityType,
        entityId,
        definition.id,
      );
    });
  }

  /**
   * U-CRMB-22 onda 4 (GANCHO real, dono 09/11/2026). Dispara `mudanca_campo` com
   * `triggerField = 'custom:<id>'` — mesma convenção de `automation-condition.ts`. "Registro
   * arquivado não dispara regra" (D-AUTOMACOES): checado AQUI, depois do `upsertValue`
   * (dentro da mesma transação — nunca um estado separado), porque editar o VALOR de um
   * campo não passa pelos `update()` das 4 entidades (que já têm o próprio guard de
   * arquivamento) — este é o único ponto de entrada de escrita de `custom_field_values`.
   */
  private async enqueueFieldChangeAutomation(
    trx: Transaction<Database>,
    organizationId: string,
    entityType: CustomFieldEntityType,
    entityId: string,
    fieldDefinitionId: string,
  ): Promise<void> {
    if (await isEntityArchivedForAutomation(trx, entityType, entityId)) return;
    const nativeFields = (await readNativeFields(trx, entityType, entityId)) ?? {};
    const snapshot = await buildAutomationSnapshot(trx, entityType, entityId, nativeFields);
    await enqueueFieldChangeRuns(
      trx,
      organizationId,
      entityType,
      entityId,
      [`custom:${fieldDefinitionId}`],
      snapshot,
      `${entityId}:custom:${fieldDefinitionId}:${new Date().toISOString()}`,
    );
  }

  /**
   * Núcleo compartilhado do caminho de import CSV: valida/coage cada coluna `custom:<key>`
   * presente contra a definição ativa correspondente, sem gravar nada. Coluna sem definição
   * ativa — ignorada, não é erro de linha (campo pode ter sido descontinuado ou nunca
   * existiu; import não é o lugar de avisar isso). Valor vazio — ignorado (CSV em lote,
   * célula vazia é "sem opinião", não "obrigatório ausente": essa checagem é do endpoint
   * direto, `setValue`).
   */
  private async coerceMany(
    trx: Transaction<Database>,
    organizationId: string,
    entityType: CustomFieldEntityType,
    rawValuesByKey: Record<string, string>,
  ): Promise<{
    accepted: { definitionId: string; columns: ValueColumns }[];
    errors: { key: string; reason: string }[];
  }> {
    const keys = Object.keys(rawValuesByKey).filter((key) => rawValuesByKey[key]?.trim());
    if (keys.length === 0) return { accepted: [], errors: [] };

    const definitions = await this.loadDefinitions(trx, entityType);
    const byKey = new Map(definitions.map((definition) => [definition.key, definition]));
    const accepted: { definitionId: string; columns: ValueColumns }[] = [];
    const errors: { key: string; reason: string }[] = [];

    for (const key of keys) {
      const definition = byKey.get(key);
      if (!definition) continue;
      const coerced = await this.coerceValue(
        trx,
        organizationId,
        definition,
        rawValuesByKey[key]!.trim(),
      );
      if ("error" in coerced) {
        errors.push({ key, reason: coerced.error });
        continue;
      }
      accepted.push({ definitionId: definition.id, columns: coerced });
    }
    return { accepted, errors };
  }

  /**
   * Só valida (dryRun do import CSV) — mesma regra de `setManyFromImport`, sem gravar nada.
   */
  async previewImportValues(
    trx: Transaction<Database>,
    organizationId: string,
    entityType: CustomFieldEntityType,
    rawValuesByKey: Record<string, string>,
  ): Promise<{ errors: { key: string; reason: string }[] }> {
    const { errors } = await this.coerceMany(trx, organizationId, entityType, rawValuesByKey);
    return { errors };
  }

  /**
   * Caminho do import CSV de Empresas (`CompaniesService.importCsv`, coluna `custom:<key>`)
   * — roda DENTRO da transação que o import já abriu (`trx` recebido, nunca `withTenant`
   * próprio), para a empresa e os valores de campo personalizado nascerem atômicos.
   * Chamado DEPOIS do insert da empresa (precisa do id real).
   */
  async setManyFromImport(
    trx: Transaction<Database>,
    organizationId: string,
    entityType: CustomFieldEntityType,
    entityId: string,
    rawValuesByKey: Record<string, string>,
  ): Promise<{ errors: { key: string; reason: string }[] }> {
    const { accepted, errors } = await this.coerceMany(
      trx,
      organizationId,
      entityType,
      rawValuesByKey,
    );
    for (const { definitionId, columns } of accepted) {
      await this.upsertValue(trx, organizationId, entityType, entityId, definitionId, columns);
    }
    return { errors };
  }

  /**
   * U-CRMB-22 FECHO (CMCRM-050, agregação de relatório por campo personalizado, dono
   * 09/11/2026, QA F3 sessão final). Chamado por `AnalyticsService.distributionByCustomField`
   * — este é o ÚNICO lugar que valida `fieldDefinitionId` para a dimensão `custom:<id>` de
   * relatório: pertence a ESTA organização (RLS de `withTenant`/`trx`), é do `entityType`
   * pedido e está ATIVO (`deleted_at is null`), mesma checagem de `resolveCustomFieldListFilterIds`
   * — recusa com `BadRequestException` (400) em vez de devolver mapa vazio quando o id não
   * bate, para nunca parecer "nenhuma oportunidade tem valor" quando na verdade o id é
   * inválido/de outra organização. `fieldDefinitionId` nunca é interpolado em SQL — só passa
   * por `.where(coluna, "=", valor)` do Kysely (parametrizado), mesma disciplina do resto do
   * módulo. `entityIds` já vem filtrado pelo escopo do viewer (quem chama já aplicou
   * `list()`/`findById` do módulo dono da entidade) — aqui só busca e resolve o valor.
   */
  async loadActiveValueLabelsForEntities(
    tenantContext: TenantContext,
    entityTypeRaw: string,
    fieldDefinitionId: string,
    entityIds: string[],
  ): Promise<Map<string, string>> {
    const entityType = this.assertEntityType(entityTypeRaw);

    return withTenant(this.db, tenantContext, async (trx) => {
      const definition = await trx
        .selectFrom("custom_field_definitions")
        .select(["id", "field_type"])
        .where("id", "=", fieldDefinitionId)
        .where("entity_type", "=", entityType)
        .where("deleted_at", "is", null)
        .executeTakeFirst();
      if (!definition) {
        throw new BadRequestException(
          "campo personalizado inválido para esta organização/entidade",
        );
      }
      // `entityIds` vazio é um caso real (organização sem oportunidade aberta nenhuma) — só
      // depois de validar o campo, nunca antes (a validação não pode depender de haver
      // registro para checar).
      if (entityIds.length === 0) return new Map<string, string>();

      const rows = await trx
        .selectFrom("custom_field_values")
        .select([
          "entity_id",
          "value_text",
          "value_number",
          "value_date",
          "value_boolean",
          "value_option_id",
        ])
        .where("field_definition_id", "=", fieldDefinitionId)
        .where("entity_type", "=", entityType)
        .where("entity_id", "in", entityIds)
        .execute();

      const optionIds = rows
        .map((row) => row.value_option_id)
        .filter((id): id is string => id !== null);
      const optionLabelById = new Map<string, string>();
      if (optionIds.length > 0) {
        const options = await trx
          .selectFrom("custom_field_options")
          .select(["id", "label"])
          .where("id", "in", optionIds)
          .execute();
        for (const option of options) optionLabelById.set(option.id, option.label);
      }

      const result = new Map<string, string>();
      for (const row of rows) {
        let label: string | null = null;
        if (definition.field_type === "text") label = row.value_text;
        else if (definition.field_type === "number")
          label = row.value_number !== null ? String(Number(row.value_number)) : null;
        else if (definition.field_type === "date")
          label = row.value_date ? row.value_date.toISOString().slice(0, 10) : null;
        else if (definition.field_type === "boolean")
          label = row.value_boolean === null ? null : row.value_boolean ? "Sim" : "Não";
        else if (definition.field_type === "select" && row.value_option_id)
          label = optionLabelById.get(row.value_option_id) ?? null;
        if (label !== null) result.set(row.entity_id, label);
      }
      return result;
    });
  }
}
