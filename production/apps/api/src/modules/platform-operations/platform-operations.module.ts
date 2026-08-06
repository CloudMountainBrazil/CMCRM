import { Module } from "@nestjs/common";
import { IdentityModule } from "../identity/identity.module.js";
import { PlatformOperationsController } from "./platform-operations.controller.js";
import { PlatformOperationsService } from "./platform-operations.service.js";

@Module({
  imports: [IdentityModule],
  controllers: [PlatformOperationsController],
  providers: [PlatformOperationsService],
  exports: [PlatformOperationsService],
})
export class PlatformOperationsModule {}
