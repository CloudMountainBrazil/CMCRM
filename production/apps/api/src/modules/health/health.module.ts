import { Module } from "@nestjs/common";
import { ConfigModule } from "@nestjs/config";
import { DbModule } from "../../db/db.module.js";
import { HealthController } from "./health.controller.js";
import { HealthReadinessService } from "./health-readiness.service.js";

@Module({
  imports: [DbModule, ConfigModule],
  controllers: [HealthController],
  providers: [HealthReadinessService],
})
export class HealthModule {}
