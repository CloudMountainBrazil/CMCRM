import { Module } from "@nestjs/common";
import { DbModule } from "../../db/db.module.js";
import { HealthController } from "./health.controller.js";
import { HealthReadinessService } from "./health-readiness.service.js";

@Module({
  imports: [DbModule],
  controllers: [HealthController],
  providers: [HealthReadinessService],
})
export class HealthModule {}
