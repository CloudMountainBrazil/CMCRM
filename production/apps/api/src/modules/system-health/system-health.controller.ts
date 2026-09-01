import { BadRequestException, Controller, Get, Inject, Query, UseGuards } from "@nestjs/common";
import { ApiBearerAuth, ApiOperation, ApiTags } from "@nestjs/swagger";
import { JwtAuthGuard } from "../identity/infrastructure/jwt-auth.guard.js";
import { OrgAdminGuard } from "../permissions/org-admin.guard.js";
import { SystemHealthService, type GranularidadeDeHardware } from "./system-health.service.js";

const GRANULARIDADES_VALIDAS = new Set<GranularidadeDeHardware>(["minute", "hour", "day"]);
const DOZE_HORAS_MS = 12 * 60 * 60 * 1000;
// Um pouco mais que 366 dias - cobre o atalho "Este ano" sem abrir a porta pra uma consulta sem
// fim (mesmo teto usado no Presales e no CMSaaS pro popup equivalente).
const JANELA_MAXIMA_MS = 400 * 24 * 60 * 60 * 1000;

/**
 * `GET /system-health/hardware` (F11, 01/09/2026) - historico de CPU/memoria/disco/servicos
 * DESTE processo. `OrgAdminGuard` sozinho (leitura de saude da instalacao, mesma fronteira de
 * `getUpdateStatus` em platform-operations.controller.ts) - sem `PlatformOperatorGuard`, porque
 * nao ha acao nenhuma aqui, so leitura.
 */
@ApiTags("system-health")
@Controller("system-health")
export class SystemHealthController {
  constructor(
    @Inject(SystemHealthService)
    private readonly systemHealth: SystemHealthService,
  ) {}

  @Get("hardware")
  @UseGuards(JwtAuthGuard, OrgAdminGuard)
  @ApiBearerAuth()
  @ApiOperation({
    summary:
      "Historico de CPU/memoria/disco/servicos deste processo. Sem from/to, atalho pras ultimas 12h por minuto (os 4 cartoes da tela); com from/to/granularity, o popup de historico.",
  })
  async getHardware(
    @Query("from") fromRaw?: string,
    @Query("to") toRaw?: string,
    @Query("granularity") granularityRaw?: string,
  ) {
    const granularity = (granularityRaw ?? "minute") as GranularidadeDeHardware;
    if (!GRANULARIDADES_VALIDAS.has(granularity)) {
      throw new BadRequestException("granularity inválido. Use minute, hour ou day.");
    }

    const agora = new Date();
    const to = toRaw ? new Date(toRaw) : agora;
    const from = fromRaw ? new Date(fromRaw) : new Date(agora.getTime() - DOZE_HORAS_MS);

    if (Number.isNaN(from.getTime()) || Number.isNaN(to.getTime())) {
      throw new BadRequestException("from/to precisam ser datas válidas (ISO 8601).");
    }
    if (from >= to) {
      throw new BadRequestException("from precisa ser anterior a to.");
    }
    if (to.getTime() - from.getTime() > JANELA_MAXIMA_MS) {
      throw new BadRequestException("Período máximo é de aproximadamente 1 ano.");
    }

    const pontos = await this.systemHealth.consultarHistorico({ from, to, granularity });
    return { granularity, pontos };
  }
}
