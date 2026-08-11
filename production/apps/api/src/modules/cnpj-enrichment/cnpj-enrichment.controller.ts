import {
  BadRequestException,
  Body,
  Controller,
  Inject,
  Post,
  Req,
  UseGuards,
} from "@nestjs/common";
import { ApiOperation, ApiTags } from "@nestjs/swagger";
import type { FastifyRequest } from "fastify";
import { CnpjEnrichmentService } from "./cnpj-enrichment.service.js";
import { LookupCnpjDto } from "./dto/lookup-cnpj.dto.js";
import { SimpleRateLimitGuard } from "./simple-rate-limit.guard.js";

/**
 * doc 10 §6 item 1: `@Inject()` explícito em todo construtor Nest. Sem `JwtAuthGuard` — os 2
 * cadastros que consomem este módulo (wizard de Setup e "+ Empresa") incluem o caso
 * deliberadamente SEM sessão (bootstrap de organização, mesma situação de
 * `organizations/bootstrap-status`); rate limit real (`SimpleRateLimitGuard`) no lugar de
 * autenticação para conter custo/abuso (doc 12 Fase 15).
 */
@ApiTags("cnpj-enrichment")
@Controller("cnpj-enrichment")
@UseGuards(SimpleRateLimitGuard)
export class CnpjEnrichmentController {
  constructor(@Inject(CnpjEnrichmentService) private readonly enrichment: CnpjEnrichmentService) {}

  @Post("lookup")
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
  @ApiOperation({
    summary:
      "Extração real de CNPJ a partir de documento enviado (cartão CNPJ/comprovante) — texto de PDF ou OCR de visão para imagem — já devolve o enriquecimento.",
  })
  async extract(@Req() request: FastifyRequest) {
    const file = await request.file();
    if (!file) throw new BadRequestException("nenhum arquivo enviado (campo multipart 'file')");
    const buffer = await file.toBuffer();
    return this.enrichment.extractFromDocument(file.mimetype, buffer);
  }
}
