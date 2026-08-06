import { Module } from "@nestjs/common";
import { IdentityModule } from "../identity/identity.module.js";
import { PermissionsModule } from "../permissions/permissions.module.js";
import { AiMemoryController } from "./ai-memory.controller.js";
import { AiMemoryService } from "./ai-memory.service.js";

/** Dono de `ai_memory_entries` (doc 10 §2 item 3, Fase 10). */
@Module({
  imports: [IdentityModule, PermissionsModule],
  controllers: [AiMemoryController],
  providers: [AiMemoryService],
  exports: [AiMemoryService],
})
export class AiMemoryModule {}
