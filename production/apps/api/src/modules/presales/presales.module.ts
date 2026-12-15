import { Module } from "@nestjs/common";
import { IdentityModule } from "../identity/identity.module.js";
import { PermissionsModule } from "../permissions/permissions.module.js";
import { PresalesController } from "./presales.controller.js";
import { PresalesService } from "./presales.service.js";
import { PresalesTemporalClientService } from "./presales-temporal-client.service.js";
import { PairKeyVerifierService } from "../presales-inbound/pair-key-verifier.service.js";

@Module({
  imports: [IdentityModule, PermissionsModule],
  controllers: [PresalesController],
  // `PairKeyVerifierService` é provido aqui (instância própria, cache próprio) e não importado de
  // `PresalesInboundModule`: este importa `OpportunityMessagingModule` -> `OpportunitiesModule` ->
  // este módulo, e importar de volta fecharia o ciclo (CRM-Q3 a).
  providers: [PresalesService, PresalesTemporalClientService, PairKeyVerifierService],
  exports: [PresalesService],
})
export class PresalesModule {}
