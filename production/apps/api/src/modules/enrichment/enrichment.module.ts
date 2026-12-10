import { Module } from "@nestjs/common";
import { CnpjEnrichmentModule } from "../cnpj-enrichment/cnpj-enrichment.module.js";
import { IdentityModule } from "../identity/identity.module.js";
import { PeopleModule } from "../people/people.module.js";
import { PermissionsModule } from "../permissions/permissions.module.js";
import { EnrichmentController } from "./enrichment.controller.js";
import { EnrichmentService } from "./enrichment.service.js";

/**
 * Orquestrador único de enriquecimento (doc 14 §2 Fase 4).
 *
 * Importa `PeopleModule` porque `people` tem dono (doc 10 §2 item 3) e este módulo grava
 * contatos através dele, nunca por SELECT/INSERT direto. Não importa `CompaniesModule`: as
 * únicas colunas de `companies` que ele toca são as de enriquecimento, e importar o módulo
 * fecharia um ciclo (`CompaniesModule` importa este, para o `CompaniesService.update` poder
 * marcar campo editado à mão).
 *
 * `EnrichmentService` é exportado exatamente por isso — e para a varredura agendada do Temporal
 * ter uma única porta de entrada, em vez de um segundo caminho de enriquecimento.
 */
@Module({
  imports: [IdentityModule, PermissionsModule, PeopleModule, CnpjEnrichmentModule],
  controllers: [EnrichmentController],
  providers: [EnrichmentService],
  exports: [EnrichmentService],
})
export class EnrichmentModule {}
