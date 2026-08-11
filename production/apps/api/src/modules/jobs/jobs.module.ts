import { Module } from "@nestjs/common";
import { IdentityModule } from "../identity/identity.module.js";
import { JobsController } from "./jobs.controller.js";
import { JobsService } from "./jobs.service.js";

/** Leitura de `job_runs` (sem dono de escrita aqui — só `infra/temporal` grava, doc 12 §3 Fase 21) e de `ai_runs` (dono real: `ai-runs`) escopado ao próprio usuário. */
@Module({
  imports: [IdentityModule],
  controllers: [JobsController],
  providers: [JobsService],
})
export class JobsModule {}
