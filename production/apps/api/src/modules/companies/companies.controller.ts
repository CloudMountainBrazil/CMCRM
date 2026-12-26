import {
  Body,
  Controller,
  Get,
  Inject,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
  Req,
  UseGuards,
} from "@nestjs/common";
import { ApiBearerAuth, ApiOperation, ApiTags } from "@nestjs/swagger";
import type { FastifyRequest } from "fastify";
import type { Kysely } from "kysely";
import type { Database } from "db";
import { KYSELY_DB } from "../../db/db.module.js";
import { readSingleUpload } from "../shared/multipart-upload.js";
import type { TenantContext } from "db";
import { AccountIntelligenceService } from "../account-intelligence/account-intelligence.service.js";
import { DedupService } from "../dedup/dedup.service.js";
import { MergeEntityDto } from "../dedup/dto/merge-entity.dto.js";
import { JwtAuthGuard } from "../identity/infrastructure/jwt-auth.guard.js";
import { CnpjLookupRateLimitGuard } from "../cnpj-enrichment/cnpj-lookup-rate-limit.guard.js";
import { TenantCtx } from "../identity/infrastructure/tenant-context.decorator.js";
import { ViewerEmail } from "../identity/infrastructure/viewer-email.decorator.js";
import { BusinessWriteGuard } from "../permissions/business-write.guard.js";
import { HeavyQuotaService } from "../shared/heavy-quota.service.js";
import { CompaniesService } from "./companies.service.js";
import { AnalyzeCnpjDto } from "./dto/analyze-cnpj.dto.js";
import { AssignCompanyOwnerDto } from "./dto/assign-company-owner.dto.js";
import { CreateCompanyDto } from "./dto/create-company.dto.js";
import { UpdateCompanyDto } from "./dto/update-company.dto.js";
import { AskAccountQuestionDto } from "./dto/ask-account-question.dto.js";

/** doc 10 §6 item 1: @Inject() explícito em todo construtor Nest (esbuild/tsx não emite design:paramtypes). */
@ApiTags("companies")
@Controller("companies")
export class CompaniesController {
  constructor(
    @Inject(CompaniesService) private readonly companies: CompaniesService,
    @Inject(AccountIntelligenceService)
    private readonly accountIntelligence: AccountIntelligenceService,
    // Fase 3: limite de upload por organização exige o banco.
    @Inject(KYSELY_DB) private readonly db: Kysely<Database>,
    // Fase 6: as duas rotas de IA desta aba consomem a cota pesada por usuário (A4).
    @Inject(HeavyQuotaService) private readonly heavyQuota: HeavyQuotaService,
    @Inject(DedupService) private readonly dedup: DedupService,
  ) {}

  @Get()
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth()
  @ApiOperation({
    summary:
      "Lista empresas reais da organização; ?q= aciona busca full-text real (FTS + pg_trgm), nunca filtro em memória",
  })
  list(
    @TenantCtx() tenantContext: TenantContext,
    @ViewerEmail() viewerEmail: string,
    @Query("q") q?: string,
    /**
     * Fase 4 do doc 14 (escopo 4) — filtros de enriquecimento resolvidos no BANCO. Os filtros
     * de segmento/responsável que já existiam são de memória, sobre a página carregada; estes
     * varrem a base, que é o que "empresas com situação cadastral irregular" exige para ser uma
     * resposta de risco comercial e não uma amostra.
     */
    @Query("irregular") irregular?: string,
    @Query("businessSize") businessSize?: string,
    @Query("headcountMin") headcountMin?: string,
    @Query("headcountMax") headcountMax?: string,
    @Query("enrichment") enrichment?: string,
    /**
     * Obra F2 C4 (decisão do dono C4-6, 29/10/2026) — SOW/poder de compra comparáveis entre
     * contas: faixa, "sem estimativa" e ordenação resolvidos no BANCO, mesmo padrão dos
     * filtros de enriquecimento acima.
     */
    @Query("sowMin") sowMin?: string,
    @Query("sowMax") sowMax?: string,
    @Query("sowSemEstimativa") sowSemEstimativa?: string,
    @Query("purchasingPowerLevel") purchasingPowerLevel?: string,
    @Query("purchasingPowerSemEstimativa") purchasingPowerSemEstimativa?: string,
    @Query("sortBy") sortBy?: string,
    @Query("sortDir") sortDir?: string,
    /** D-ARQUIVAR (decisão do dono, 09/11/2026) — default esconde empresa arquivada. */
    @Query("includeArchived") includeArchived?: string,
    /** U-CRMB-22 onda 4 — filtro de lista por campo personalizado (os dois sempre juntos). */
    @Query("customFieldId") customFieldId?: string,
    @Query("customFieldValue") customFieldValue?: string,
    /** Obra "Dono e pipeline" — `semDono=true`: só contas sem responsável e não arquivadas. */
    @Query("semDono") semDono?: string,
  ) {
    const toInt = (value: string | undefined): number | undefined => {
      if (value === undefined || value.trim() === "") return undefined;
      const parsed = Number(value);
      return Number.isInteger(parsed) && parsed >= 0 ? parsed : undefined;
    };
    const toNumber = (value: string | undefined): number | undefined => {
      if (value === undefined || value.trim() === "") return undefined;
      const parsed = Number(value);
      return Number.isFinite(parsed) ? parsed : undefined;
    };
    return this.companies.list(
      tenantContext,
      q,
      {
        irregularOnly: irregular === "true",
        businessSize: businessSize?.trim() || undefined,
        headcountMin: toInt(headcountMin),
        headcountMax: toInt(headcountMax),
        enrichment: enrichment?.trim() || undefined,
        sowMin: toNumber(sowMin),
        sowMax: toNumber(sowMax),
        sowSemEstimativa: sowSemEstimativa === "true",
        purchasingPowerLevel: purchasingPowerLevel?.trim() || undefined,
        purchasingPowerSemEstimativa: purchasingPowerSemEstimativa === "true",
        sortBy: sortBy?.trim() || undefined,
        sortDir: sortDir === "desc" ? "desc" : sortDir === "asc" ? "asc" : undefined,
        includeArchived: includeArchived === "true",
        semDono: semDono === "true",
        customFieldId: customFieldId?.trim() || undefined,
        customFieldValue: customFieldValue?.trim() || undefined,
      },
      viewerEmail,
    );
  }

  @Get("summary")
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth()
  @ApiOperation({
    summary:
      "Faixa de indicadores da carteira: valor de hoje contado NO BANCO (não sobre as 500 linhas da lista), período anterior e série diária quando houver",
  })
  portfolioSummary(@TenantCtx() tenantContext: TenantContext, @ViewerEmail() viewerEmail: string) {
    return this.companies.portfolioSummary(tenantContext, viewerEmail);
  }

  @Get(":id")
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth()
  @ApiOperation({ summary: "Empresa real por id" })
  findById(
    @TenantCtx() tenantContext: TenantContext,
    @ViewerEmail() viewerEmail: string,
    @Param("id") id: string,
  ) {
    return this.companies.findById(tenantContext, id, viewerEmail, { read: true });
  }

  @Post()
  @UseGuards(JwtAuthGuard, BusinessWriteGuard)
  @ApiBearerAuth()
  @ApiOperation({
    summary:
      "Cria empresa real. Restrito a perfis com permissão de escrita (403 real para Visualizador).",
  })
  create(
    @TenantCtx() tenantContext: TenantContext,
    @ViewerEmail() viewerEmail: string,
    @Body() dto: CreateCompanyDto,
  ) {
    return this.companies.create(tenantContext, viewerEmail, dto);
  }

  /**
   * Atribuição pelo card "Contas sem responsável". Declarada ANTES de `:id`: com a ordem
   * invertida o Fastify trataria `sem-dono` como o id de `PATCH :id/...`. Segue o padrão de
   * `PATCH /opportunities/unassigned/:id/owner`.
   */
  @Patch("sem-dono/:id/dono")
  @UseGuards(JwtAuthGuard, BusinessWriteGuard)
  @ApiBearerAuth()
  @ApiOperation({
    summary:
      "Atribui responsável a uma conta que ainda não tem (fila de contas sem responsável). Exige companies.owner.queue; 409 se a conta já tem responsável; 422 se o usuário não é ativo desta organização.",
  })
  assignUnowned(
    @TenantCtx() tenantContext: TenantContext,
    @ViewerEmail() viewerEmail: string,
    @Param("id", ParseUUIDPipe) id: string,
    @Body() dto: AssignCompanyOwnerDto,
  ) {
    return this.companies.assignUnowned(tenantContext, viewerEmail, id, dto.ownerUserId);
  }

  @Patch(":id")
  @UseGuards(JwtAuthGuard, BusinessWriteGuard)
  @ApiBearerAuth()
  @ApiOperation({
    summary:
      "Edita empresa real. Restrito a perfis com permissão de escrita. Marcar isStrategic=true dispara enriquecimento automático real de inteligência de conta (doc 12 Fase 16).",
  })
  update(
    @TenantCtx() tenantContext: TenantContext,
    @ViewerEmail() viewerEmail: string,
    @Param("id") id: string,
    @Body() dto: UpdateCompanyDto,
  ) {
    return this.companies.update(tenantContext, id, dto, viewerEmail);
  }

  /**
   * Aba Inteligência — **leitura, custo zero** (doc 14 Fase 6, escopo 1). Devolve os fatos
   * determinísticos (recalculados no banco a cada chamada) + a última análise de IA em cache,
   * com o motivo de estar velha quando estiver. Nenhum provedor é chamado aqui.
   */
  @Get(":id/intelligence")
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth()
  @ApiOperation({
    summary:
      "Painel real da aba Inteligência: health score e fatores, riscos, o que mudou desde a última visita, whitespace, benchmark e a análise de IA em cache (custo zero).",
  })
  async getIntelligence(
    @TenantCtx() tenantContext: TenantContext,
    @ViewerEmail() viewerEmail: string,
    @Param("id") id: string,
  ) {
    await this.companies.findById(tenantContext, id, viewerEmail, { read: true });
    return this.accountIntelligence.getPanel(tenantContext, viewerEmail, id);
  }

  /** Dispara a geração — a ÚNICA operação da aba que custa dinheiro (uma chamada estruturada). */
  @Post(":id/intelligence/generate")
  @UseGuards(JwtAuthGuard, BusinessWriteGuard)
  @ApiBearerAuth()
  @ApiOperation({
    summary:
      "Gera a análise de IA da conta em UMA chamada estruturada (síntese real), atualizando o cache. Cooldown real de 10 minutos por empresa.",
  })
  async generateIntelligence(
    @TenantCtx() tenantContext: TenantContext,
    @ViewerEmail() viewerEmail: string,
    @Param("id") id: string,
  ) {
    await this.heavyQuota.consume(viewerEmail, "account-intelligence-generate");
    const company = await this.companies.findById(tenantContext, id, viewerEmail);
    return this.accountIntelligence.enrich(
      tenantContext,
      viewerEmail,
      { id: company.id, taxId: company.taxId, domain: company.domain, name: company.name ?? "" },
      "manual",
    );
  }

  /** Pergunta pontual com escopo travado nesta conta (terminal `submit_account_answer`). */
  @Post(":id/intelligence/ask")
  @UseGuards(JwtAuthGuard, BusinessWriteGuard)
  @ApiBearerAuth()
  @ApiOperation({
    summary:
      "Pergunta em linguagem natural sobre ESTA conta — o escopo é garantido pelas ferramentas do agente, que só leem a empresa alvo.",
  })
  async askIntelligence(
    @TenantCtx() tenantContext: TenantContext,
    @ViewerEmail() viewerEmail: string,
    @Param("id") id: string,
    @Body() dto: AskAccountQuestionDto,
  ) {
    /**
     * Achado ALTO (A4): `ask` não tinha cooldown, cota nem rate limit — só o teto global de
     * 600 req/min por IP. Um usuário com `business.write` conseguia disparar centenas de
     * execuções pagas por minuto. A cota pesada é por USUÁRIO e já existe no produto.
     */
    await this.heavyQuota.consume(viewerEmail, "account-intelligence-ask");
    const company = await this.companies.findById(tenantContext, id, viewerEmail);
    return this.accountIntelligence.ask(
      tenantContext,
      viewerEmail,
      { id: company.id, taxId: company.taxId, domain: company.domain, name: company.name ?? "" },
      dto.question,
    );
  }

  /**
   * Polling da execução. Consolidar aqui (e não na Activity do Temporal) mantém a regra de
   * negócio no serviço e é idempotente: o `on conflict` grava sempre o mesmo run.
   */
  @Get(":id/intelligence/runs/:runId")
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth()
  @ApiOperation({
    summary:
      "Status real de uma execução de inteligência de conta; ao concluir, consolida a análise no cache da empresa.",
  })
  async getIntelligenceRun(
    @TenantCtx() tenantContext: TenantContext,
    @ViewerEmail() viewerEmail: string,
    @Param("id", ParseUUIDPipe) id: string,
    @Param("runId", ParseUUIDPipe) runId: string,
  ) {
    await this.companies.findById(tenantContext, id, viewerEmail);
    await this.accountIntelligence.assertSeesWholeAccount(tenantContext, viewerEmail, id);
    const result = await this.accountIntelligence.consolidateRun(tenantContext, id, runId);
    const run = result.run;
    if (!run) return null;
    return {
      id: run.id,
      status: run.status,
      output: run.output,
      evidence: run.evidence,
      confidence: run.confidence,
      errorMessage: run.errorMessage,
      consolidated: result.consolidated,
      createdAt: run.createdAt,
      finishedAt: run.finishedAt,
    };
  }

  /**
   * Fase 4 do doc 19 — o que a tela consulta ao digitar o CNPJ ou soltar o cartão: dado
   * público real e o veredito de vínculo econômico. **Não cria nada** e **não consome
   * Econodata** (D04) — é o passo que existe justamente para a pessoa ver antes de decidir.
   */
  @Post("cnpj-analysis")
  // Piloto cloudflare (15/12/2026): sem limite próprio, cada chamada vira consulta externa +
  // varredura das empresas do tenant. Mesmo teto (20/min por IP) do /cnpj-enrichment/lookup.
  @UseGuards(JwtAuthGuard, CnpjLookupRateLimitGuard)
  @ApiBearerAuth()
  @ApiOperation({
    summary:
      "Análise real de um CNPJ: enriquecimento público (BrasilAPI) + vínculo econômico provado pelo quadro de sócios.",
  })
  async analyzeCnpj(
    @TenantCtx() tenantContext: TenantContext,
    @ViewerEmail() viewerEmail: string,
    @Body() dto: AnalyzeCnpjDto,
  ) {
    return this.companies.analyzeCnpj(tenantContext, viewerEmail, dto.cnpj);
  }

  /**
   * Import real de CSV via `@fastify/multipart` (registrado em `main.ts`) — lido do stream
   * multipart direto, sem `@nestjs/platform-express`/Multer (não faz parte da stack Fastify
   * desta API, doc 06 §21.2). Sem DTO de corpo (multipart, não JSON) — por isso não passa
   * pelo `ValidationPipe` global; validação de linhas acontece em `CompaniesService.importCsv`.
   */
  @Post("import")
  @UseGuards(JwtAuthGuard, BusinessWriteGuard)
  @ApiBearerAuth()
  @ApiOperation({
    summary:
      "Import real de lista de empresas via CSV (campo multipart 'file'), respeitando o limite de linhas por arquivo. '?dryRun=true' só valida e devolve a prévia, sem gravar nada (U-CRMB-13).",
  })
  async importCsv(
    @TenantCtx() tenantContext: TenantContext,
    @ViewerEmail() viewerEmail: string,
    @Req() request: FastifyRequest,
    @Query("dryRun") dryRun?: string,
  ) {
    /**
     * Fase 3 (doc 14 §2, escopo 6 / A6): allowlist de tipo (só CSV) e limite de tamanho **por
     * organização** em vez dos 10MB cravados em `main.ts`.
     */
    const file = await readSingleUpload(request, this.db, tenantContext, "planilha");
    const buffer = file.data;
    return this.companies.importCsv(tenantContext, buffer.toString("utf-8"), {
      dryRun: dryRun === "true",
      viewerEmail,
    });
  }
  /** doc 14 Fase 7 — candidatos a duplicata (heurística determinística: CNPJ igual ou nome muito similar via pg_trgm). */
  @Get("dedup-candidates")
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth()
  @ApiOperation({
    summary:
      "Pares de empresas candidatas a duplicata (CNPJ normalizado igual ou nome muito similar) — heurística determinística, sem IA",
  })
  dedupCandidates(@TenantCtx() tenantContext: TenantContext, @ViewerEmail() viewerEmail: string) {
    return this.dedup.companyDedupCandidates(tenantContext, viewerEmail);
  }

  /** doc 14 Fase 7 — preview obrigatório antes de qualquer merge: nunca executa nada. */
  @Get(":winnerId/merge-preview")
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth()
  @ApiOperation({
    summary:
      "Preview do merge de duplicata (não executa nada): campos que mudariam no vencedor e toda FK que seria reatribuída",
  })
  mergePreview(
    @TenantCtx() tenantContext: TenantContext,
    @ViewerEmail() viewerEmail: string,
    @Param("winnerId") winnerId: string,
    @Query("loserId") loserId: string,
  ) {
    return this.dedup.mergePreview(tenantContext, "companies", winnerId, loserId, viewerEmail);
  }

  /** doc 14 Fase 7 — merge real e destrutivo, mas reversível via `POST /entity-merges/:id/undo`. */
  @Post(":winnerId/merge")
  @UseGuards(JwtAuthGuard, BusinessWriteGuard)
  @ApiBearerAuth()
  @ApiOperation({
    summary:
      "Merge real de duplicata: reatribui toda FK do perdedor para o vencedor, mescla campos vazios e apaga o perdedor (reversível)",
  })
  merge(
    @TenantCtx() tenantContext: TenantContext,
    @ViewerEmail() viewerEmail: string,
    @Param("winnerId") winnerId: string,
    @Body() dto: MergeEntityDto,
  ) {
    return this.dedup.merge(tenantContext, viewerEmail, "companies", winnerId, dto.loserId);
  }
}
