import { Module } from "@nestjs/common";
import { IdentityModule } from "../identity/identity.module.js";
import { PermissionsModule } from "../permissions/permissions.module.js";
import { CustomFieldDefinitionsController } from "./custom-field-definitions.controller.js";
import { CustomFieldDefinitionsService } from "./custom-field-definitions.service.js";
import { CustomFieldValuesController } from "./custom-field-values.controller.js";
import { CustomFieldValuesService } from "./custom-field-values.service.js";

/**
 * U-CRMB-22 onda 1. Módulo-folha (doc 10 §2 item 3): não importa `CompaniesModule`/
 * `PeopleModule`/`LeadsModule`/`OpportunitiesModule` — a checagem de existência do registro
 * lê a tabela direto por `entity_type` (`CustomFieldValuesService.assertEntityExists`), em
 * vez de depender do serviço de cada entidade. É por isso que `CompaniesModule` pode
 * importar ESTE módulo (para o import CSV) sem criar ciclo.
 */
@Module({
  imports: [IdentityModule, PermissionsModule],
  controllers: [CustomFieldDefinitionsController, CustomFieldValuesController],
  providers: [CustomFieldDefinitionsService, CustomFieldValuesService],
  exports: [CustomFieldValuesService],
})
export class CustomFieldsModule {}
