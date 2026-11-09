import { Module } from "@nestjs/common";
import { IdentityModule } from "../identity/identity.module.js";
import { LeadsModule } from "../leads/leads.module.js";
import { OpportunitiesModule } from "../opportunities/opportunities.module.js";
import { PermissionsModule } from "../permissions/permissions.module.js";
import { CustomFieldDefinitionsController } from "./custom-field-definitions.controller.js";
import { CustomFieldDefinitionsService } from "./custom-field-definitions.service.js";
import { CustomFieldValuesController } from "./custom-field-values.controller.js";
import { CustomFieldValuesService } from "./custom-field-values.service.js";

/**
 * U-CRMB-22 onda 1. Módulo-folha (doc 10 §2 item 3): não importa `CompaniesModule`/
 * `PeopleModule` — a checagem de existência do registro lê a tabela direto por `entity_type`
 * (`CustomFieldValuesService.assertEntityExists`), em vez de depender do serviço de cada
 * entidade. É por isso que `CompaniesModule` pode importar ESTE módulo (para o import CSV)
 * sem criar ciclo.
 *
 * U-CRMB-22-VISIBILIDADE (achado da revisão de segurança sobre ebb86fa1, 09/11/2026): deixou
 * de valer para `opportunity`/`lead` — as duas têm recorte de visibilidade por dono/equipe
 * (`gestor-comercial`/`pre-vendas`, ver `OpportunitiesService.resolveScopeCondition`/
 * `LeadsService.resolveScopeCondition`) que a checagem antiga (só tenant/RLS) não aplicava ao
 * valor de campo personalizado. `OpportunitiesModule`/`LeadsModule` entraram para
 * `CustomFieldValuesService` poder REUSAR `findById` de cada um (não duplicar a regra de
 * escopo) — não há ciclo: nem `OpportunitiesModule` nem `LeadsModule` (direto ou via
 * `PresalesModule`/`ValueTrailModule`) importam `CustomFieldsModule`/`CompaniesModule`/
 * `AutomationsModule` (os 2 únicos importadores hoje deste módulo). `company`/`person`
 * continuam sem recorte de visibilidade nenhum — não há o que reusar para eles (ver
 * `08-PENDENCIAS.md`).
 */
@Module({
  imports: [IdentityModule, PermissionsModule, OpportunitiesModule, LeadsModule],
  controllers: [CustomFieldDefinitionsController, CustomFieldValuesController],
  providers: [CustomFieldDefinitionsService, CustomFieldValuesService],
  exports: [CustomFieldValuesService],
})
export class CustomFieldsModule {}
