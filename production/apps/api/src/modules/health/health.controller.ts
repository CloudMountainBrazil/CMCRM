import { Controller, Get, Inject, Res } from "@nestjs/common";
import { ApiOperation, ApiTags } from "@nestjs/swagger";
import type { FastifyReply } from "fastify";
import { HealthReadinessService } from "./health-readiness.service.js";

@ApiTags("health")
@Controller("health")
export class HealthController {
  constructor(@Inject(HealthReadinessService) private readonly readiness: HealthReadinessService) {}

  @Get()
  @ApiOperation({ summary: "Liveness — sem autenticação, só confirma que o processo está de pé" })
  getHealth() {
    return { ok: true, service: "cmcrm-api", timestamp: new Date().toISOString() };
  }

  @Get("readiness")
  @ApiOperation({
    summary:
      "Readiness — sem autenticação; toca Postgres e Temporal de verdade e devolve 503 se algum falhar",
  })
  async getReadiness(@Res() reply: FastifyReply) {
    const result = await this.readiness.check();
    reply
      .status(result.ok ? 200 : 503)
      .type("application/json")
      .send(result);
  }
}
