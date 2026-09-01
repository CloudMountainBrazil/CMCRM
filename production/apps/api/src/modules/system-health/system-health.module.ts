import { Module } from "@nestjs/common";
import { IdentityModule } from "../identity/identity.module.js";
import { SystemHealthController } from "./system-health.controller.js";
import { SystemHealthService } from "./system-health.service.js";

@Module({
  imports: [IdentityModule],
  controllers: [SystemHealthController],
  providers: [SystemHealthService],
  exports: [SystemHealthService],
})
export class SystemHealthModule {}
