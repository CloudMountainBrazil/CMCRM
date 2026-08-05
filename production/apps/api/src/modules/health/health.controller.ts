import { Controller, Get } from "@nestjs/common";
import { ApiOperation, ApiTags } from "@nestjs/swagger";

@ApiTags("health")
@Controller("health")
export class HealthController {
  @Get()
  @ApiOperation({ summary: "Liveness — sem autenticação, só confirma que o processo está de pé" })
  getHealth() {
    return { ok: true, service: "cmcrm-api", timestamp: new Date().toISOString() };
  }
}
