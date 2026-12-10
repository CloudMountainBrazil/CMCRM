import { Module } from "@nestjs/common";
import { PresalesInboundController } from "./presales-inbound.controller.js";
import { PresalesInboundService } from "./presales-inbound.service.js";
import { PresalesInboundEmailService } from "./presales-inbound-email.service.js";
import { PairKeyVerifierService } from "./pair-key-verifier.service.js";
import { ValueTrailModule } from "../value-trail/value-trail.module.js";
import { EnrichmentModule } from "../enrichment/enrichment.module.js";
import { OpportunityMessagingModule } from "../opportunity-messaging/opportunity-messaging.module.js";

/**
 * F3 do doc 16 — a porta de máquina que o PreSales chama.
 *
 * Módulo próprio, e não uma rota a mais em `presales`: aquele módulo é a IDA (a tela do vendedor,
 * a ficha por IA, o envio) e vive atrás de `JwtAuthGuard`; este é a VOLTA, autenticado por chave
 * de par e sem sessão humana em lugar nenhum. Misturar os dois deixaria um controller com dois
 * regimes de autenticação, que é o tipo de arquivo em que um `@UseGuards` esquecido não aparece.
 */
@Module({
  // `EnrichmentModule` (CRM-L11b; antes `CnpjEnrichmentModule`) entra na F6: `POST /companies` dispara o MESMO enriquecimento por
  // CNPJ que o formulário de empresa dispara — a spec o pede em voz alta, e uma empresa criada
  // pelo pré-vendas não pode nascer mais pobre do que a criada pelo vendedor ao lado. Ele importa
  // só `IdentityModule`, então não fecha ciclo com este.
  // F5: `OpportunityMessagingModule` entra para a porta de entrada poder gravar a mensagem que
  // o PreSales manda (`receberMensagem` → `registrarMensagem` → `OpportunityMessagingService.
  // recordFromPresales`, dentro da MESMA transação da idempotência deste módulo). Ele importa
  // `OpportunitiesModule` (que importa `PresalesModule`, não este), sem ciclo.
  imports: [ValueTrailModule, EnrichmentModule, OpportunityMessagingModule],
  controllers: [PresalesInboundController],
  providers: [PresalesInboundService, PresalesInboundEmailService, PairKeyVerifierService],
  exports: [PresalesInboundService],
})
export class PresalesInboundModule {}
