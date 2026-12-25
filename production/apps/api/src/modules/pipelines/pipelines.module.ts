import { Module } from "@nestjs/common";
import { IdentityModule } from "../identity/identity.module.js";
import { LossReasonsService } from "./loss-reasons.service.js";
import { PipelinesController } from "./pipelines.controller.js";
import { PipelinesService } from "./pipelines.service.js";

@Module({
  imports: [IdentityModule],
  controllers: [PipelinesController],
  providers: [PipelinesService, LossReasonsService],
  exports: [PipelinesService],
})
export class PipelinesModule {}
