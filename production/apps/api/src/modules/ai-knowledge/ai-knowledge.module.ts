import { Module } from "@nestjs/common";
import { IdentityModule } from "../identity/identity.module.js";
import { PermissionsModule } from "../permissions/permissions.module.js";
import { AiKnowledgeController } from "./ai-knowledge.controller.js";
import { AiKnowledgeService } from "./ai-knowledge.service.js";

/** Dono de `ai_knowledge_entries` (doc 10 §2 item 3, Fase 10). */
@Module({
  imports: [IdentityModule, PermissionsModule],
  controllers: [AiKnowledgeController],
  providers: [AiKnowledgeService],
  exports: [AiKnowledgeService],
})
export class AiKnowledgeModule {}
