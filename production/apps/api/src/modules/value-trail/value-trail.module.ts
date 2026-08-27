import { Module } from "@nestjs/common";
import { IdentityModule } from "../identity/identity.module.js";
import { ValueTrailController } from "./value-trail.controller.js";
import { ValueTrailService } from "./value-trail.service.js";

/**
 * F4 do doc 16 — a trilha de valor (D21).
 *
 * Módulo próprio, e não uma parte de `opportunities`: quem escreve na trilha são TRÊS caminhos
 * diferentes (a edição da oportunidade, o retrato do projeto e a proposta que chega do PreSales), e
 * dois deles vivem em `presales-inbound`. Pendurar o serviço em `opportunities` faria
 * `presales-inbound` depender do módulo inteiro de oportunidades para escrever uma linha.
 */
@Module({
  imports: [IdentityModule],
  controllers: [ValueTrailController],
  providers: [ValueTrailService],
  exports: [ValueTrailService],
})
export class ValueTrailModule {}
