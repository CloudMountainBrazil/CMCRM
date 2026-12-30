import {
  Body,
  Controller,
  Get,
  Inject,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Put,
  Query,
  Res,
  UseGuards,
} from "@nestjs/common";
import { ApiBearerAuth, ApiOperation, ApiTags } from "@nestjs/swagger";
import type { FastifyReply } from "fastify";
import type { TenantContext } from "db";
import { JwtAuthGuard } from "../identity/infrastructure/jwt-auth.guard.js";
import { TenantCtx } from "../identity/infrastructure/tenant-context.decorator.js";
import { ViewerEmail } from "../identity/infrastructure/viewer-email.decorator.js";
import { DedupService } from "../dedup/dedup.service.js";
import { MergeEntityDto } from "../dedup/dto/merge-entity.dto.js";
import { AuditEventService } from "../audit/audit-event.service.js";
import { ReportsViewGuard } from "../permissions/reports-view.guard.js";
import { buildCsv } from "../shared/csv-export.js";
import { BusinessWriteGuard } from "../permissions/business-write.guard.js";
import { CreatePersonDto, SetReportsToDto } from "./dto/create-person.dto.js";
import { LinkCompanyDto } from "./dto/link-company.dto.js";
import { UpdatePersonDto } from "./dto/update-person.dto.js";
import { PeopleService } from "./people.service.js";

/** doc 10 §6 item 1: @Inject() explícito em todo construtor Nest (esbuild/tsx não emite design:paramtypes). */
@ApiTags("people")
@Controller("people")
export class PeopleController {
  constructor(
    @Inject(PeopleService) private readonly people: PeopleService,
    @Inject(DedupService) private readonly dedup: DedupService,
    @Inject(AuditEventService) private readonly auditoria: AuditEventService,
  ) {}

  @Get()
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth()
  @ApiOperation({
    summary:
      "Lista pessoas reais da organização; ?q= aciona busca full-text real; ?companyId= filtra vínculos com uma empresa",
  })
  list(
    @TenantCtx() tenantContext: TenantContext,
    @ViewerEmail() viewerEmail: string,
    @Query("q") q?: string,
    @Query("companyId") companyId?: string,
    /** D-ARQUIVAR (decisão do dono, 09/11/2026) — default esconde pessoa arquivada. */
    @Query("includeArchived") includeArchived?: string,
    /** U-CRMB-22 onda 4 — filtro de lista por campo personalizado (os dois sempre juntos). */
    @Query("customFieldId") customFieldId?: string,
    @Query("customFieldValue") customFieldValue?: string,
  ) {
    return this.people.list(
      tenantContext,
      q,
      companyId,
      includeArchived === "true",
      customFieldId?.trim() || undefined,
      customFieldValue?.trim() || undefined,
      viewerEmail,
    );
  }

  @Get("summary")
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth()
  @ApiOperation({
    summary:
      "Faixa de indicadores do cadastro: valor de hoje contado NO BANCO (não sobre as 500 linhas da lista), período anterior e série diária quando houver",
  })
  registrySummary(@TenantCtx() tenantContext: TenantContext, @ViewerEmail() viewerEmail: string) {
    return this.people.registrySummary(tenantContext, viewerEmail);
  }

  /**
   * CRM-L14 — exportação CSV de pessoas. Declarada ANTES de `:id`; sem esta rota, `/people/export`
   * caía em `:id` e o Postgres recusava "export" como uuid (500). É a MESMA consulta da lista
   * (recorte por perfil, arquivadas fora, titular anonimizado fora, teto de 500), então o arquivo
   * nunca traz mais do que a tela mostra. Exige `reports.view` e grava `people.export` em audit_log
   * ANTES de entregar (obrigatório: sem rastro, sem arquivo).
   */
  @Get("export")
  @UseGuards(JwtAuthGuard, ReportsViewGuard)
  @ApiBearerAuth()
  @ApiOperation({
    summary:
      "Exporta em CSV as pessoas que o perfil enxerga (mesmos filtros da lista; anonimizadas ficam de fora; no máximo 500 linhas).",
  })
  async exportCsv(
    @TenantCtx() tenantContext: TenantContext,
    @ViewerEmail() viewerEmail: string,
    @Res() reply: FastifyReply,
    @Query("q") q?: string,
    @Query("companyId") companyId?: string,
    @Query("includeArchived") includeArchived?: string,
    @Query("customFieldId") customFieldId?: string,
    @Query("customFieldValue") customFieldValue?: string,
  ) {
    const rows = await this.people.list(
      tenantContext,
      q,
      companyId,
      includeArchived === "true",
      customFieldId?.trim() || undefined,
      customFieldValue?.trim() || undefined,
      viewerEmail,
    );
    await this.auditoria.registrar(
      {
        organizationId: tenantContext.organizationId,
        actorUserId: tenantContext.actorUserId,
        requestId: tenantContext.requestId,
        traceId: tenantContext.traceId,
      },
      {
        action: "people.export",
        entityTable: "people",
        entityId: tenantContext.organizationId,
        detalhes: { rota: "GET /people/export", linhas: rows.length },
      },
      { obrigatorio: true },
    );
    const csv = buildCsv(
      [
        "Nome",
        "Cargo",
        "Departamento",
        "Empresa",
        "E-mails",
        "Telefones",
        "Responsável",
        "Papel na decisão",
        "Influência",
        "Status",
        "Último contato",
        "Criada em",
      ],
      rows.map((r) => [
        r.name,
        r.title,
        r.department,
        r.companyName,
        r.emails,
        r.phones,
        r.ownerName,
        r.decisionRole,
        r.influence,
        r.status,
        r.lastInteractionAt,
        r.createdAt,
      ]),
    );
    await reply
      .header("content-type", "text/csv; charset=utf-8")
      .header(
        "content-disposition",
        `attachment; filename="pessoas-${new Date().toISOString().slice(0, 10)}.csv"`,
      )
      .send(csv);
  }

  @Get("birthday-reminders")
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth()
  @ApiOperation({
    summary: "Aniversários dos próximos 7 dias nos contatos sob minha responsabilidade",
  })
  birthdayReminders(@TenantCtx() tenantContext: TenantContext) {
    return this.people.birthdayReminders(tenantContext);
  }

  @Get(":id")
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth()
  @ApiOperation({ summary: "Pessoa real por id, com empresas vinculadas" })
  findById(
    @TenantCtx() tenantContext: TenantContext,
    @ViewerEmail() viewerEmail: string,
    @Param("id", ParseUUIDPipe) id: string,
  ) {
    return this.people.findById(tenantContext, id, viewerEmail);
  }

  @Post()
  @UseGuards(JwtAuthGuard, BusinessWriteGuard)
  @ApiBearerAuth()
  @ApiOperation({
    summary:
      "Cria pessoa real, opcionalmente já vinculada a uma empresa (companyId). Restrito a perfis com permissão de escrita.",
  })
  create(
    @TenantCtx() tenantContext: TenantContext,
    @ViewerEmail() viewerEmail: string,
    @Body() dto: CreatePersonDto,
  ) {
    return this.people.create(tenantContext, dto, viewerEmail);
  }

  @Patch(":id")
  @UseGuards(JwtAuthGuard, BusinessWriteGuard)
  @ApiBearerAuth()
  @ApiOperation({ summary: "Edita pessoa real. Restrito a perfis com permissão de escrita." })
  update(
    @TenantCtx() tenantContext: TenantContext,
    @ViewerEmail() viewerEmail: string,
    @Param("id", ParseUUIDPipe) id: string,
    @Body() dto: UpdatePersonDto,
  ) {
    return this.people.update(tenantContext, id, dto, viewerEmail);
  }

  /**
   * Organograma de uma empresa (escopo 7 do doc 14 §2 Fase 4). Devolve as pessoas com o gestor
   * atual **e** a sugestão automática por nível de decisão para quem ainda não tem vínculo — a
   * sugestão nunca é gravada, é o usuário quem confirma (D12/D16).
   */
  @Get("hierarchy/:companyId")
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth()
  @ApiOperation({
    summary:
      "Organograma real da empresa: quem reporta a quem, mais sugestão automática por nível de decisão (não gravada — o usuário confirma).",
  })
  hierarchy(
    @TenantCtx() tenantContext: TenantContext,
    @ViewerEmail() viewerEmail: string,
    @Param("companyId", ParseUUIDPipe) companyId: string,
  ) {
    return this.people.getCompanyHierarchy(tenantContext, companyId, viewerEmail);
  }

  /**
   * Único caminho de escrita de `reports_to_person_id`. Endpoint dedicado, e não um campo no
   * `PATCH /people/:id`, porque as duas guardas obrigatórias (ciclo e pessoa de outra
   * organização) vivem no serviço — um segundo caminho de escrita as contornaria.
   */
  @Put(":id/reports-to")
  @UseGuards(JwtAuthGuard, BusinessWriteGuard)
  @ApiBearerAuth()
  @ApiOperation({
    summary:
      "Define a quem a pessoa reporta (`managerId: null` remove). Recusa ciclo e pessoa de outra organização.",
  })
  setReportsTo(
    @TenantCtx() tenantContext: TenantContext,
    @ViewerEmail() viewerEmail: string,
    @Param("id", ParseUUIDPipe) id: string,
    @Body() dto: SetReportsToDto,
  ) {
    return this.people.setReportsTo(tenantContext, id, dto.managerId ?? null, viewerEmail);
  }

  @Post(":id/companies")
  @UseGuards(JwtAuthGuard, BusinessWriteGuard)
  @ApiBearerAuth()
  @ApiOperation({
    summary:
      "Vincula (ou atualiza o vínculo com) uma empresa real. Restrito a perfis com permissão de escrita.",
  })
  linkCompany(
    @TenantCtx() tenantContext: TenantContext,
    @ViewerEmail() viewerEmail: string,
    @Param("id", ParseUUIDPipe) id: string,
    @Body() dto: LinkCompanyDto,
  ) {
    return this.people.linkCompany(tenantContext, id, dto, viewerEmail);
  }
  /** doc 14 Fase 7 — candidatos a duplicata: e-mail igual OU nome muito similar dentro da MESMA empresa (nunca entre empresas diferentes). */
  @Get("dedup-candidates")
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth()
  @ApiOperation({
    summary:
      "Pares de pessoas candidatas a duplicata (e-mail igual ou nome muito similar na mesma empresa) — heurística determinística, sem IA",
  })
  dedupCandidates(@TenantCtx() tenantContext: TenantContext, @ViewerEmail() viewerEmail: string) {
    return this.dedup.personDedupCandidates(tenantContext, viewerEmail);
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
    @Param("winnerId", ParseUUIDPipe) winnerId: string,
    @Query("loserId") loserId: string,
  ) {
    return this.dedup.mergePreview(tenantContext, "people", winnerId, loserId, viewerEmail);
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
    @Param("winnerId", ParseUUIDPipe) winnerId: string,
    @Body() dto: MergeEntityDto,
  ) {
    return this.dedup.merge(tenantContext, viewerEmail, "people", winnerId, dto.loserId);
  }
}
