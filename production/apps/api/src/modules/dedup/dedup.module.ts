import { Module } from "@nestjs/common";
import { IdentityModule } from "../identity/identity.module.js";
import { PermissionsModule } from "../permissions/permissions.module.js";
import { EntityMergesController } from "./entity-merges.controller.js";
import { DedupService } from "./dedup.service.js";

/**
 * doc 14 Fase 7 — deduplicação assistida. `DedupService` é exportado para `CompaniesModule`/
 * `PeopleModule` montarem as rotas `dedup-candidates`/`merge-preview`/`merge` nos controllers
 * DONOS (`CompaniesController`/`PeopleController`, mesmo prefixo `/companies`/`/people` que já
 * existe) — evita um `@Controller` novo competindo pelo mesmo prefixo. `EntityMergesController`
 * (`POST /entity-merges/:id/undo`) mora aqui porque `undo` não pertence a nenhuma das duas
 * entidades especificamente (reverte `companies` OU `people`, conforme `entity_merges.entity_table`).
 */
@Module({
  imports: [IdentityModule, PermissionsModule],
  controllers: [EntityMergesController],
  providers: [DedupService],
  exports: [DedupService],
})
export class DedupModule {}
