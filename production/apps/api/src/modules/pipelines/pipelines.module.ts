import { Module } from "@nestjs/common";
import { IdentityModule } from "../identity/identity.module.js";
import { PipelinesController } from "./pipelines.controller.js";
import { PipelinesService } from "./pipelines.service.js";

@Module({
  imports: [IdentityModule],
  controllers: [PipelinesController],
  providers: [PipelinesService],
  exports: [PipelinesService],
})
export class PipelinesModule {}
