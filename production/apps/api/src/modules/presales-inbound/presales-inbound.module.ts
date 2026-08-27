import { Module } from "@nestjs/common";
import { PresalesInboundController } from "./presales-inbound.controller.js";
import { PresalesInboundService } from "./presales-inbound.service.js";
import { PresalesInboundEmailService } from "./presales-inbound-email.service.js";
import { PairKeyVerifierService } from "./pair-key-verifier.service.js";
import { ValueTrailModule } from "../value-trail/value-trail.module.js";

/**
 * F3 do doc 16 — a porta de máquina que o PreSales chama.
 *
 * Módulo próprio, e não uma rota a mais em `presales`: aquele módulo é a IDA (a tela do vendedor,
 * a ficha por IA, o envio) e vive atrás de `JwtAuthGuard`; este é a VOLTA, autenticado por chave
 * de par e sem sessão humana em lugar nenhum. Misturar os dois deixaria um controller com dois
 * regimes de autenticação, que é o tipo de arquivo em que um `@UseGuards` esquecido não aparece.
 */
@Module({
  imports: [ValueTrailModule],
  controllers: [PresalesInboundController],
  providers: [PresalesInboundService, PresalesInboundEmailService, PairKeyVerifierService],
  exports: [PresalesInboundService],
})
export class PresalesInboundModule {}
