import {
  BadRequestException,
  ConflictException,
  Inject,
  Injectable,
  NotFoundException,
} from "@nestjs/common";
import type { Kysely, Transaction } from "kysely";
import { withTenant, type Database, type TenantContext } from "db";
import { KYSELY_DB } from "../../db/db.module.js";
import {
  CUSTOM_FIELD_ENTITY_TYPES,
  type CustomFieldEntityType,
  type CustomFieldType,
} from "./custom-fields.constants.js";
import type { CreateCustomFieldDefinitionDto } from "./dto/create-custom-field-definition.dto.js";
import type { UpdateCustomFieldDefinitionDto } from "./dto/update-custom-field-definition.dto.js";

export interface CustomFieldOptionDto {
  id: string;
  label: string;
  sortOrder: number;
}

export interface CustomFieldDefinitionDto {
  id: string;
  entityType: CustomFieldEntityType;
  key: string;
  label: string;
  fieldType: CustomFieldType;
  required: boolean;
  showInForm: boolean;
  showInDetail: boolean;
  showInList: boolean;
  showInFilter: boolean;
  sortOrder: number;
  options: CustomFieldOptionDto[];
}

/**
 * U-CRMB-22 onda 1 (CMCRM-050, D-CAMPOS-CRM, dono 09/11/2026). Dono deste módulo: ninguém
 * mais grava em `custom_field_definitions`/`custom_field_options` — mesmo princípio de
 * `CompaniesService` para `companies` (doc 10 §2 item 3).
 */
@Injectable()
export class CustomFieldDefinitionsService {
  constructor(@Inject(KYSELY_DB) private readonly db: Kysely<Database>) {}

  private async loadOptions(
    trx: Transaction<Database>,
    fieldDefinitionId: string,
  ): Promise<CustomFieldOptionDto[]> {
    const rows = await trx
      .selectFrom("custom_field_options")
      .select(["id", "label", "sort_order as sortOrder"])
      .where("field_definition_id", "=", fieldDefinitionId)
      .where("deleted_at", "is", null)
      .orderBy("sort_order", "asc")
      .execute();
    return rows;
  }

  private toDto(
    row: {
      id: string;
      entity_type: string;
      key: string;
      label: string;
      field_type: string;
      required: boolean;
      show_in_form: boolean;
      show_in_detail: boolean;
      show_in_list: boolean;
      show_in_filter: boolean;
      sort_order: number;
    },
    options: CustomFieldOptionDto[],
  ): CustomFieldDefinitionDto {
    return {
      id: row.id,
      entityType: row.entity_type as CustomFieldEntityType,
      key: row.key,
      label: row.label,
      fieldType: row.field_type as CustomFieldType,
      required: row.required,
      showInForm: row.show_in_form,
      showInDetail: row.show_in_detail,
      showInList: row.show_in_list,
      showInFilter: row.show_in_filter,
      sortOrder: row.sort_order,
      options,
    };
  }

  async list(
    tenantContext: TenantContext,
    entityType?: string,
  ): Promise<CustomFieldDefinitionDto[]> {
    if (entityType && !CUSTOM_FIELD_ENTITY_TYPES.includes(entityType as CustomFieldEntityType)) {
      throw new BadRequestException(`entityType inválido: ${entityType}`);
    }
    return withTenant(this.db, tenantContext, async (trx) => {
      let query = trx
        .selectFrom("custom_field_definitions")
        .select([
          "id",
          "entity_type",
          "key",
          "label",
          "field_type",
          "required",
          "show_in_form",
          "show_in_detail",
          "show_in_list",
          "show_in_filter",
          "sort_order",
        ])
        .where("deleted_at", "is", null);
      if (entityType) query = query.where("entity_type", "=", entityType);
      const rows = await query.orderBy("sort_order", "asc").orderBy("created_at", "asc").execute();

      const result: CustomFieldDefinitionDto[] = [];
      for (const row of rows) {
        const options = row.field_type === "select" ? await this.loadOptions(trx, row.id) : [];
        result.push(this.toDto(row, options));
      }
      return result;
    });
  }

  async findById(tenantContext: TenantContext, id: string): Promise<CustomFieldDefinitionDto> {
    return withTenant(this.db, tenantContext, async (trx) => {
      const row = await trx
        .selectFrom("custom_field_definitions")
        .select([
          "id",
          "entity_type",
          "key",
          "label",
          "field_type",
          "required",
          "show_in_form",
          "show_in_detail",
          "show_in_list",
          "show_in_filter",
          "sort_order",
        ])
        .where("id", "=", id)
        .where("deleted_at", "is", null)
        .executeTakeFirst();
      if (!row) throw new NotFoundException("campo personalizado não encontrado");
      const options = row.field_type === "select" ? await this.loadOptions(trx, row.id) : [];
      return this.toDto(row, options);
    });
  }

  async create(
    tenantContext: TenantContext,
    dto: CreateCustomFieldDefinitionDto,
  ): Promise<CustomFieldDefinitionDto> {
    const key = dto.key.trim().toLowerCase();
    if (dto.fieldType === "select") {
      if (!dto.options || dto.options.length === 0) {
        throw new BadRequestException("fieldType 'select' exige ao menos uma opção");
      }
    } else if (dto.options && dto.options.length > 0) {
      throw new BadRequestException(`fieldType '${dto.fieldType}' não aceita 'options'`);
    }

    return withTenant(this.db, tenantContext, async (trx) => {
      const existing = await trx
        .selectFrom("custom_field_definitions")
        .select(["id"])
        .where("organization_id", "=", tenantContext.organizationId)
        .where("entity_type", "=", dto.entityType)
        .where("key", "=", key)
        .where("deleted_at", "is", null)
        .executeTakeFirst();
      if (existing) {
        throw new ConflictException(
          `já existe um campo personalizado com key '${key}' para ${dto.entityType}`,
        );
      }

      const inserted = await trx
        .insertInto("custom_field_definitions")
        .values({
          organization_id: tenantContext.organizationId,
          entity_type: dto.entityType,
          key,
          label: dto.label,
          field_type: dto.fieldType,
          required: dto.required ?? false,
          show_in_form: dto.showInForm ?? true,
          show_in_detail: dto.showInDetail ?? true,
          show_in_list: dto.showInList ?? false,
          show_in_filter: dto.showInFilter ?? false,
          sort_order: dto.sortOrder ?? 0,
        })
        .returning([
          "id",
          "entity_type",
          "key",
          "label",
          "field_type",
          "required",
          "show_in_form",
          "show_in_detail",
          "show_in_list",
          "show_in_filter",
          "sort_order",
        ])
        .executeTakeFirstOrThrow();

      let options: CustomFieldOptionDto[] = [];
      if (dto.fieldType === "select" && dto.options) {
        options = await this.insertOptions(
          trx,
          tenantContext.organizationId,
          inserted.id,
          dto.options,
        );
      }
      return this.toDto(inserted, options);
    });
  }

  private async insertOptions(
    trx: Transaction<Database>,
    organizationId: string,
    fieldDefinitionId: string,
    labels: string[],
  ): Promise<CustomFieldOptionDto[]> {
    const trimmed = [...new Set(labels.map((label) => label.trim()).filter(Boolean))];
    if (trimmed.length === 0) throw new BadRequestException("options não pode ficar vazio");
    const rows = await trx
      .insertInto("custom_field_options")
      .values(
        trimmed.map((label, index) => ({
          organization_id: organizationId,
          field_definition_id: fieldDefinitionId,
          label,
          sort_order: index,
        })),
      )
      .returning(["id", "label", "sort_order as sortOrder"])
      .execute();
    return rows;
  }

  /**
   * Atualiza metadado do campo (nunca `entityType`/`fieldType` — trocar o tipo depois de
   * valor gravado corromperia o sentido das colunas `value_*` já escritas). Quando
   * `options` vem preenchido num campo 'select', faz o DIFF contra as opções ativas atuais:
   * rótulo que já existe é mantido (preserva o `id`, e com ele todo valor já gravado
   * apontando para ele); rótulo novo é inserido; rótulo removido do array é soft-deleted
   * (nunca `DELETE` — `custom_field_values.value_option_id` de um registro antigo continua
   * válido e legível, só para de aparecer como opção selecionável).
   */
  async update(
    tenantContext: TenantContext,
    id: string,
    dto: UpdateCustomFieldDefinitionDto,
  ): Promise<CustomFieldDefinitionDto> {
    return withTenant(this.db, tenantContext, async (trx) => {
      const current = await trx
        .selectFrom("custom_field_definitions")
        .select(["id", "field_type"])
        .where("id", "=", id)
        .where("deleted_at", "is", null)
        .executeTakeFirst();
      if (!current) throw new NotFoundException("campo personalizado não encontrado");

      if (dto.options && current.field_type !== "select") {
        throw new BadRequestException("'options' só se aplica a fieldType 'select'");
      }

      const patch: Record<string, unknown> = {};
      if (dto.label !== undefined) patch.label = dto.label;
      if (dto.required !== undefined) patch.required = dto.required;
      if (dto.showInForm !== undefined) patch.show_in_form = dto.showInForm;
      if (dto.showInDetail !== undefined) patch.show_in_detail = dto.showInDetail;
      if (dto.showInList !== undefined) patch.show_in_list = dto.showInList;
      if (dto.showInFilter !== undefined) patch.show_in_filter = dto.showInFilter;
      if (dto.sortOrder !== undefined) patch.sort_order = dto.sortOrder;

      const updated =
        Object.keys(patch).length > 0
          ? await trx
              .updateTable("custom_field_definitions")
              .set(patch)
              .where("id", "=", id)
              .returning([
                "id",
                "entity_type",
                "key",
                "label",
                "field_type",
                "required",
                "show_in_form",
                "show_in_detail",
                "show_in_list",
                "show_in_filter",
                "sort_order",
              ])
              .executeTakeFirstOrThrow()
          : await trx
              .selectFrom("custom_field_definitions")
              .select([
                "id",
                "entity_type",
                "key",
                "label",
                "field_type",
                "required",
                "show_in_form",
                "show_in_detail",
                "show_in_list",
                "show_in_filter",
                "sort_order",
              ])
              .where("id", "=", id)
              .executeTakeFirstOrThrow();

      let options = await this.loadOptions(trx, id);
      if (dto.options) {
        const wantedLabels = [...new Set(dto.options.map((label) => label.trim()).filter(Boolean))];
        if (wantedLabels.length === 0)
          throw new BadRequestException("options não pode ficar vazio");
        const wantedLower = new Set(wantedLabels.map((label) => label.toLowerCase()));
        const toRemove = options.filter((option) => !wantedLower.has(option.label.toLowerCase()));
        const keptLower = new Set(
          options
            .filter((option) => wantedLower.has(option.label.toLowerCase()))
            .map((option) => option.label.toLowerCase()),
        );
        const toInsert = wantedLabels.filter((label) => !keptLower.has(label.toLowerCase()));

        if (toRemove.length > 0) {
          await trx
            .updateTable("custom_field_options")
            .set({ deleted_at: new Date().toISOString() })
            .where(
              "id",
              "in",
              toRemove.map((option) => option.id),
            )
            .execute();
        }
        if (toInsert.length > 0) {
          await this.insertOptions(trx, tenantContext.organizationId, id, toInsert);
        }
        options = await this.loadOptions(trx, id);
      }

      return this.toDto(updated, updated.field_type === "select" ? options : []);
    });
  }

  /**
   * Soft delete — NUNCA `DELETE` físico: `custom_field_values` já gravado continua
   * existindo e legível (histórico preservado), só para de aparecer em formulário/filtro
   * novo (`list()` já filtra `deleted_at is null`).
   */
  async remove(tenantContext: TenantContext, id: string): Promise<void> {
    await withTenant(this.db, tenantContext, async (trx) => {
      const result = await trx
        .updateTable("custom_field_definitions")
        .set({ deleted_at: new Date().toISOString() })
        .where("id", "=", id)
        .where("deleted_at", "is", null)
        .executeTakeFirst();
      if (result.numUpdatedRows === BigInt(0)) {
        throw new NotFoundException("campo personalizado não encontrado");
      }
    });
  }
}
