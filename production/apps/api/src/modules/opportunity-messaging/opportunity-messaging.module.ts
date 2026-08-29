import { Module } from "@nestjs/common";
import { IdentityModule } from "../identity/identity.module.js";
import { OpportunitiesModule } from "../opportunities/opportunities.module.js";
import { PermissionsModule } from "../permissions/permissions.module.js";
import { OpportunityMessagingController } from "./opportunity-messaging.controller.js";
import { OpportunityMessagingService } from "./opportunity-messaging.service.js";
import { OpportunityMessagingTemporalClientService } from "./opportunity-messaging-temporal-client.service.js";

/**
 * F5 — mensageria interna Comercial↔PreSales, thread por oportunidade (migration 0081).
 * `OpportunitiesModule` entra pelo mesmo motivo que em `DocumentsModule`/`CommunicationsModule`:
 * `OpportunitiesService.findById` é o único mecanismo de acesso reusado, nenhum critério novo.
 * Exporta o service para `PresalesInboundModule` poder gravar a mensagem que chega do PreSales
 * (dentro da MESMA transação da idempotência dele) e para `TodayModule` poder ler as threads
 * pendentes do Meu Dia.
 */
@Module({
  imports: [IdentityModule, PermissionsModule, OpportunitiesModule],
  controllers: [OpportunityMessagingController],
  providers: [OpportunityMessagingService, OpportunityMessagingTemporalClientService],
  exports: [OpportunityMessagingService],
})
export class OpportunityMessagingModule {}
