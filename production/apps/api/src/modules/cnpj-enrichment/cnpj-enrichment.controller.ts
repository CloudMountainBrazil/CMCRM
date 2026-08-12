import {
  BadRequestException,
  Body,
  Controller,
  Get,
  Inject,
  Param,
  Post,
  Req,
  UseGuards,
} from "@nestjs/common";
import { ApiOperation, ApiTags } from "@nestjs/swagger";
import type { FastifyRequest } from "fastify";
import type { TenantContext } from "db";
import { CnpjEnrichmentService } from "./cnpj-enrichment.service.js";
import { LookupCnpjDto } from "./dto/lookup-cnpj.dto.js";
import { JwtAuthGuard } from "../identity/infrastructure/jwt-auth.guard.js";
import { PostInstallAuthGuard } from "./post-install-auth.guard.js";
import { SimpleRateLimitGuard } from "./simple-rate-limit.guard.js";

/**
 * doc 10 §6 item 1: `@Inject()` explícito em todo construtor Nest. `lookup` continua sem
 * `JwtAuthGuard` (consulta gratuita à BrasilAPI, precisa funcionar no wizard de Setup sem
 * sessão); rate limit real (`SimpleRateLimitGuard`) no lugar de autenticação para conter
 * abuso. `extract` chama a OpenAI de verdade (custo real) — CMCRM-P3-002 (Fase 3,
 * segurança): ganhou `PostInstallAuthGuard`, público só enquanto NENHUMA organização
 * existir (mesmo padrão de `organizations/bootstrap`), exigindo sessão real depois disso.
 */
/**
 * Fase 2 (doc 14 §2 item 13) — `PostInstallAuthGuard` deixa passar sem sessão SÓ enquanto
 * nenhuma organização existe (wizard de Setup); depois disso exige JWT e `JwtAuthGuard`
 * popula `request.tenantContext`. Esta função é o que distingue os dois casos sem lançar:
 * com tenant, o OCR de imagem vira job assíncrono no Temporal; sem tenant, segue síncrono.
 */
function tenantContextFromRequest(request: FastifyRequest): TenantContext | null {
  return (request as FastifyRequest & { tenantContext?: TenantContext }).tenantContext ?? null;
}

@ApiTags("cnpj-enrichment")
@Controller("cnpj-enrichment")
export class CnpjEnrichmentController {
  constructor(@Inject(CnpjEnrichmentService) private readonly enrichment: CnpjEnrichmentService) {}

  @Post("lookup")
  @UseGuards(SimpleRateLimitGuard)
  @ApiOperation({
    summary:
      "Preview real de enriquecimento por CNPJ digitado (BrasilAPI) — dígito verificador validado antes de qualquer chamada externa.",
  })
  lookup(@Body() dto: LookupCnpjDto) {
    return this.enrichment.lookup(dto.cnpj);
  }

  /**
   * Upload real via `@fastify/multipart` (campo 'file'), mesmo padrão de
   * `DocumentsController.upload`/`CompaniesController.importCsv` — mas processamento
   * síncrono e efêmero (nunca persiste o arquivo em storage, doc 12 Fase 15: só extrai o
   * CNPJ e descarta o buffer).
   */
  @Post("extract")
  @UseGuards(SimpleRateLimitGuard, PostInstallAuthGuard)
  @ApiOperation({
    summary:
      "Extração real de CNPJ a partir de documento enviado (cartão CNPJ/comprovante). PDF: texto real, síncrono e sem custo. Imagem com sessão: OCR assíncrono no Temporal (devolve runId).",
  })
  async extract(@Req() request: FastifyRequest) {
    const file = await request.file();
    if (!file) throw new BadRequestException("nenhum arquivo enviado (campo multipart 'file')");
    const buffer = await file.toBuffer();

    // Fase 2 (doc 14 §2 item 13) — o OCR de IMAGEM sai do request HTTP. Só o caminho sem
    // organização (wizard de Setup, antes de a primeira organização existir) segue síncrono:
    // sem tenant não há `ai_runs` para registrar o custo nem sessão para acompanhar o job.
    // PDF continua síncrono para todo mundo — é regex sobre o texto do próprio arquivo, não
    // custa nada e responde na hora.
    const tenantContext = tenantContextFromRequest(request);
    if (tenantContext && file.mimetype !== "application/pdf") {
      return this.enrichment.startAsyncImageExtraction(tenantContext, file.mimetype, buffer);
    }
    return this.enrichment.extractFromDocument(file.mimetype, buffer);
  }

  /**
   * Revisão de segurança da Fase 2 (Médio #3): este GET fica FORA do `SimpleRateLimitGuard`.
   * O guard conta 20 requisições por IP a cada 60s e o cliente faz um polling de até 60
   * consultas para acompanhar a extração — o próprio fluxo se auto-derrubava com 429 depois
   * de ~20 segundos. O endpoint exige sessão (`JwtAuthGuard`) e lê só a própria organização,
   * então o guard anônimo (que existe para conter abuso do `lookup`/`extract` públicos) não
   * é o controle certo aqui.
   */
  @Get("extract/:runId")
  @UseGuards(JwtAuthGuard)
  @ApiOperation({
    summary: "Estado real da extração assíncrona de CNPJ por OCR (Fase 2, doc 14 §2 item 13).",
  })
  async extractStatus(@Req() request: FastifyRequest, @Param("runId") runId: string) {
    const tenantContext = tenantContextFromRequest(request);
    if (!tenantContext)
      throw new BadRequestException("sessão necessária para consultar a extração");
    return this.enrichment.getExtractionStatus(tenantContext, runId);
  }
}
