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
import type { Kysely } from "kysely";
import type { Database } from "db";
import { KYSELY_DB } from "../../db/db.module.js";
import { readSingleUpload } from "../shared/multipart-upload.js";
import type { TenantContext } from "db";
import { CnpjEnrichmentService } from "./cnpj-enrichment.service.js";
import { LookupCnpjDto } from "./dto/lookup-cnpj.dto.js";
import { JwtAuthGuard } from "../identity/infrastructure/jwt-auth.guard.js";
import { CnpjLookupRateLimitGuard } from "./cnpj-lookup-rate-limit.guard.js";
import { PostInstallAuthGuard } from "./post-install-auth.guard.js";
import { SimpleRateLimitGuard } from "./simple-rate-limit.guard.js";

/**
 * doc 10 §6 item 1: `@Inject()` explícito em todo construtor Nest. `extract` chama a OpenAI
 * de verdade (custo real) — CMCRM-P3-002 (Fase 3, segurança): ganhou `PostInstallAuthGuard`,
 * público só enquanto NENHUMA organização existir (mesmo padrão de
 * `organizations/bootstrap`), exigindo sessão real depois disso. `lookup` ganhou o MESMO
 * `PostInstallAuthGuard` na revisão de segurança da Fase 2 (TAREFA X2C, achado Médio #2):
 * era público para sempre e gastava a cota de instalação do CMSaaS compartilhada com o uso
 * autenticado (`CreateCompanyDialog`/`ImportCompaniesDialog`) — ver
 * `cnpj-lookup-rate-limit.guard.ts`.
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
  constructor(
    @Inject(CnpjEnrichmentService) private readonly enrichment: CnpjEnrichmentService,
    // Fase 3: limite de upload por organização exige o banco.
    @Inject(KYSELY_DB) private readonly db: Kysely<Database>,
  ) {}

  @Post("lookup")
  @UseGuards(PostInstallAuthGuard, CnpjLookupRateLimitGuard)
  @ApiOperation({
    summary:
      "Preview real de enriquecimento por CNPJ digitado (CMSaaS/Receita Federal) — dígito verificador validado antes de qualquer chamada externa. Público só durante o wizard de Setup (nenhuma organização ainda); depois disso exige sessão.",
  })
  lookup(@Req() request: FastifyRequest, @Body() dto: LookupCnpjDto) {
    const tenantContext = tenantContextFromRequest(request);
    return this.enrichment.lookup(dto.cnpj, tenantContext?.organizationId ?? null);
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
    /**
     * Fase 3 (doc 14 §2, escopo 6 / A6): allowlist de tipo (cartão CNPJ é imagem ou PDF) e limite
     * de tamanho por organização em vez dos 10MB cravados em `main.ts`.
     *
     * O tenant é resolvido ANTES de ler o arquivo porque este endpoint também atende o wizard de
     * Setup, que roda sem organização nenhuma (pendência §4.3 item 17). Sem tenant, o limite que
     * vale é o teto da instalação.
     */
    const tenantContext = tenantContextFromRequest(request);
    const file = await readSingleUpload(request, this.db, tenantContext, "imagem");
    const buffer = file.data;

    // Fase 2 (doc 14 §2 item 13) — o OCR de IMAGEM sai do request HTTP. Só o caminho sem
    // organização (wizard de Setup) segue síncrono: sem tenant não há `ai_runs` para registrar o
    // custo nem sessão para acompanhar o job. PDF continua síncrono para todo mundo — é regex
    // sobre o texto do próprio arquivo, não custa nada e responde na hora.
    if (tenantContext && file.declaredMimeType !== "application/pdf") {
      return this.enrichment.startAsyncImageExtraction(
        tenantContext,
        file.declaredMimeType,
        buffer,
      );
    }
    return this.enrichment.extractFromDocument(file.declaredMimeType, buffer);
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
