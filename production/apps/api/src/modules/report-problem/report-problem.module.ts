import { Module } from "@nestjs/common";
import { IdentityModule } from "../identity/identity.module.js";
import { ReportProblemController } from "./report-problem.controller.js";
import { ReportProblemService } from "./report-problem.service.js";

@Module({
  imports: [IdentityModule],
  controllers: [ReportProblemController],
  providers: [ReportProblemService],
})
export class ReportProblemModule {}
