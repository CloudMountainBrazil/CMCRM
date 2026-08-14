import { Module } from "@nestjs/common";
import { AccountObjectionsService } from "./account-objections.service.js";

/**
 * Doc 14 Fase 7 (migration 0057). Módulo-folha (só depende de `KYSELY_DB`) de propósito — o
 * executor de aprovação (`AiApprovalDecisionListener`, em `ai-agents`) precisa dele sem criar
 * dependência circular nenhuma.
 */
@Module({
  providers: [AccountObjectionsService],
  exports: [AccountObjectionsService],
})
export class AccountObjectionsModule {}
