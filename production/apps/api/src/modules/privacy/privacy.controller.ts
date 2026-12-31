import {
  ConflictException,
  Body,
  Controller,
  Get,
  Inject,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
  Res,
  UseGuards,
} from "@nestjs/common";
import { ApiBearerAuth, ApiOperation, ApiTags } from "@nestjs/swagger";
import type { FastifyReply } from "fastify";
import type { TenantContext } from "db";
import { JwtAuthGuard } from "../identity/infrastructure/jwt-auth.guard.js";
import { TenantCtx } from "../identity/infrastructure/tenant-context.decorator.js";
import { OrgAdminGuard } from "../permissions/org-admin.guard.js";
import { AuditEventService } from "../audit/audit-event.service.js";
import { TenantExportJobService } from "./tenant-export-job.service.js";
import { ViewerEmail } from "../identity/infrastructure/viewer-email.decorator.js";
import { HeavyQuotaService } from "../shared/heavy-quota.service.js";
import {
  AssignDataSubjectRequestDto,
  CreateDataSubjectRequestDto,
} from "./dto/create-data-subject-request.dto.js";
import { RejectDataSubjectRequestDto } from "./dto/reject-data-subject-request.dto.js";
import { UpsertRetentionPolicyDto } from "./dto/upsert-retention-policy.dto.js";
import { PrivacyTemporalClientService } from "./privacy-temporal-client.service.js";
import { PrivacyService } from "./privacy.service.js";
import { PairErasureService } from "./pair-erasure.service.js";
import { DecidePairErasureDto } from "./dto/decide-pair-erasure.dto.js";
import { AuthClaims } from "../identity/infrastructure/auth-claims.decorator.js";
import { ConfirmacaoDeIdentidadeService } from "./confirmacao-de-identidade.service.js";
import { PreviaService } from "./previa.service.js";
import { AtendimentoTitularService } from "./atendimento-titular.service.js";
import {
  AnonymizeConfirmadoDto,
  ConfirmacaoDto,
  EncerrarTrocaDto,
  EntregarPedidoDto,
} from "./dto/confirmacao.dto.js";

/**
 * Fase 1 do doc 14 (LGPD e exportação). TODO endpoint aqui é `OrgAdminGuard`: expurgo,
 * anonimização e exportação do tenant inteiro são ações do administrador da organização — não
 * há recorte por capacidade porque não existe caso de uso real de delegar "apagar dado de
 * cliente" a um perfil de negócio.
 */
@ApiTags("privacy")
@Controller("privacy")
export class PrivacyController {
  constructor(
    @Inject(PrivacyService) private readonly privacy: PrivacyService,
    @Inject(TenantExportJobService) private readonly exportacoes: TenantExportJobService,
    @Inject(PrivacyTemporalClientService)
    private readonly temporal: PrivacyTemporalClientService,
    // Fase 3 (A10): cota de rota pesada, consumida por usuário depois da autenticação.
    @Inject(HeavyQuotaService) private readonly heavyQuota: HeavyQuotaService,
    @Inject(AuditEventService) private readonly auditoria: AuditEventService,
    @Inject(ConfirmacaoDeIdentidadeService)
    private readonly identidade: ConfirmacaoDeIdentidadeService,
    @Inject(PreviaService) private readonly previa: PreviaService,
    @Inject(AtendimentoTitularService) private readonly atendimento: AtendimentoTitularService,
    @Inject(PairErasureService) private readonly avisosDoPar: PairErasureService,
  ) {}

  private registrar(
    tenantContext: TenantContext,
    action: string,
    entityTable: string,
    entityId: string,
    detalhes?: Record<string, string>,
  ) {
    return this.auditoria.registrar(
      {
        organizationId: tenantContext.organizationId,
        actorUserId: tenantContext.actorUserId,
        requestId: tenantContext.requestId,
        traceId: tenantContext.traceId,
      },
      { action, entityTable, entityId, ...(detalhes ? { detalhes } : {}) },
      { obrigatorio: true },
    );
  }

  @Get("confirmacao")
  @UseGuards(JwtAuthGuard, OrgAdminGuard)
  @ApiBearerAuth()
  @ApiOperation({
    summary: "Como quem está na sessão confirma a identidade antes de ação sem volta.",
  })
  confirmacao(@TenantCtx() tenantContext: TenantContext, @AuthClaims() claims: { sid?: string }) {
    return this.identidade.situacao(tenantContext, claims?.sid);
  }

  @Get("retention/preview")
  @UseGuards(JwtAuthGuard, OrgAdminGuard)
  @ApiBearerAuth()
  @ApiOperation({
    summary: "Quantos registros o expurgo apagaria agora, por tipo. Não apaga nada.",
  })
  previaDoExpurgo(@TenantCtx() tenantContext: TenantContext) {
    return this.previa.expurgo(tenantContext);
  }

  @Get("retention-policies/:dataType/preview")
  @UseGuards(JwtAuthGuard, OrgAdminGuard)
  @ApiBearerAuth()
  @ApiOperation({ summary: "Quantos registros sairiam com este prazo. Não salva nem apaga." })
  previaDoPrazo(
    @TenantCtx() tenantContext: TenantContext,
    @Param("dataType") dataType: string,
    @Query("dias") dias: string,
  ) {
    return this.previa.prazo(tenantContext, dataType, Number(dias));
  }

  @Get("data-subject-requests/:id/preview")
  @UseGuards(JwtAuthGuard, OrgAdminGuard)
  @ApiBearerAuth()
  @ApiOperation({ summary: "O que o esquecimento elimina, anonimiza e guarda. Não muda nada." })
  previaDoEsquecimento(
    @TenantCtx() tenantContext: TenantContext,
    @Param("id", ParseUUIDPipe) id: string,
  ) {
    return this.previa.esquecimento(tenantContext, id);
  }

  @Post("data-subject-requests/:id/file")
  @UseGuards(JwtAuthGuard, OrgAdminGuard)
  @ApiBearerAuth()
  @ApiOperation({ summary: "Prepara o arquivo do pedido de acesso ou portabilidade." })
  async arquivoDoTitular(
    @TenantCtx() tenantContext: TenantContext,
    @ViewerEmail() viewerEmail: string,
    @Param("id", ParseUUIDPipe) id: string,
  ) {
    await this.heavyQuota.consume(viewerEmail, "subject-export");
    await this.registrar(tenantContext, "privacy.subject_export", "data_subject_requests", id);
    return this.atendimento.preparar(tenantContext, id);
  }

  @Post("data-subject-requests/:id/deliver")
  @UseGuards(JwtAuthGuard, OrgAdminGuard)
  @ApiBearerAuth()
  @ApiOperation({ summary: "Registra a entrega e a resposta ao titular e conclui o pedido." })
  async entregar(
    @TenantCtx() tenantContext: TenantContext,
    @Param("id", ParseUUIDPipe) id: string,
    @Body() dto: EntregarPedidoDto,
  ) {
    await this.registrar(tenantContext, "privacy.subject_delivered", "data_subject_requests", id, {
      forma: dto.forma,
    });
    return this.atendimento.entregar(tenantContext, id, dto);
  }

  @Post("data-subject-requests/:id/close")
  @UseGuards(JwtAuthGuard, OrgAdminGuard)
  @ApiBearerAuth()
  @ApiOperation({
    summary:
      "Encerra o pedido de acesso ou portabilidade preso em registro ilegível, com motivo. Sem volta e auditado.",
  })
  async encerrarPedido(
    @TenantCtx() tenantContext: TenantContext,
    @AuthClaims() claims: { sid?: string },
    @Param("id", ParseUUIDPipe) id: string,
    @Body() dto: EncerrarTrocaDto,
  ) {
    await this.identidade.exigir(tenantContext, claims?.sid, dto.senha);
    const motivo = await this.atendimento.motivoDoEncerramento(tenantContext, id, dto.motivo);
    // A trilha vem antes, como no resto desta tela: sem registro, a ação não roda.
    await this.registrar(
      tenantContext,
      "privacy.access_closed_unopened",
      "data_subject_requests",
      id,
      { motivo },
    );
    return this.atendimento.encerrarSemAbrir(tenantContext, id, motivo);
  }

  @Get("retention-policies")
  @UseGuards(JwtAuthGuard, OrgAdminGuard)
  @ApiBearerAuth()
  @ApiOperation({
    summary:
      "Catálogo de tipos de dado com a política de retenção da organização (ou o padrão sugerido, quando ainda não configurada).",
  })
  listRetentionPolicies(@TenantCtx() tenantContext: TenantContext) {
    return this.privacy.listRetentionPolicies(tenantContext);
  }

  @Patch("retention-policies/:dataType")
  @UseGuards(JwtAuthGuard, OrgAdminGuard)
  @ApiBearerAuth()
  @ApiOperation({ summary: "Define prazo e liga/desliga a retenção de um tipo de dado." })
  upsertRetentionPolicy(
    @TenantCtx() tenantContext: TenantContext,
    @Param("dataType") dataType: string,
    @Body() dto: UpsertRetentionPolicyDto,
  ) {
    return this.privacy.upsertRetentionPolicy(tenantContext, dataType, dto);
  }

  @Post("retention/run")
  @UseGuards(JwtAuthGuard, OrgAdminGuard)
  @ApiBearerAuth()
  @ApiOperation({
    summary:
      "Executa a varredura de expurgo agora, só nesta organização (o agendamento diário roda o mesmo workflow). Irreversível.",
  })
  async runRetentionSweep(
    @TenantCtx() tenantContext: TenantContext,
    @AuthClaims() claims: { sid?: string },
    @Body() dto: ConfirmacaoDto,
  ) {
    await this.identidade.exigir(tenantContext, claims?.sid, dto?.senha);
    await this.registrar(
      tenantContext,
      "privacy.retention_run",
      "organizations",
      tenantContext.organizationId,
    );
    // `actorUserId` propagado de propósito: expurgo é irreversível e a trilha precisa dizer
    // QUEM disparou, não só que aconteceu (achado da revisão de segurança desta fase).
    return this.temporal.runRetentionSweep(tenantContext.organizationId, tenantContext.actorUserId);
  }

  @Get("erasure-jobs")
  @UseGuards(JwtAuthGuard, OrgAdminGuard)
  @ApiBearerAuth()
  @ApiOperation({ summary: "Andamento e resultado da troca de texto em segundo plano." })
  andamentoDaTroca(@TenantCtx() tenantContext: TenantContext) {
    return this.privacy.listarTrocas(tenantContext);
  }

  @Post("erasure-jobs/:id/resume")
  @UseGuards(JwtAuthGuard, OrgAdminGuard)
  @ApiBearerAuth()
  @ApiOperation({ summary: "Continua uma troca de texto que parou. Não abre outra." })
  async continuarTroca(
    @TenantCtx() tenantContext: TenantContext,
    @Param("id", ParseUUIDPipe) id: string,
  ) {
    await this.registrar(tenantContext, "privacy.erasure_resumed", "erasure_text_jobs", id);
    return this.privacy.continuarTroca(tenantContext, id);
  }

  @Post("erasure-jobs/:id/close")
  @UseGuards(JwtAuthGuard, OrgAdminGuard)
  @ApiBearerAuth()
  @ApiOperation({
    summary: "Encerra a troca presa em registro ilegível, com motivo. Sem volta e auditado.",
  })
  async encerrarTroca(
    @TenantCtx() tenantContext: TenantContext,
    @AuthClaims() claims: { sid?: string },
    @Param("id", ParseUUIDPipe) id: string,
    @Body() dto: EncerrarTrocaDto,
  ) {
    await this.identidade.exigir(tenantContext, claims?.sid, dto.senha);
    const motivo = await this.privacy.motivoDoEncerramento(tenantContext, id, dto.motivo);
    await this.registrar(
      tenantContext,
      "privacy.erasure_closed_unchecked",
      "erasure_text_jobs",
      id,
      { motivo },
    );
    return this.privacy.encerrarTroca(tenantContext, id, motivo);
  }

  @Get("erasure-demands")
  @UseGuards(JwtAuthGuard, OrgAdminGuard)
  @ApiBearerAuth()
  @ApiOperation({ summary: "Demandas não entregues que ainda guardam o nome de pessoa eliminada." })
  demandasRetidas(@TenantCtx() tenantContext: TenantContext) {
    return this.privacy.listarDemandasRetidas(tenantContext);
  }

  @Post("erasure-demands/:id/discard")
  @UseGuards(JwtAuthGuard, OrgAdminGuard)
  @ApiBearerAuth()
  @ApiOperation({ summary: "Descarta demanda que falhou e aplica a cópia sem o nome. Sem volta." })
  async descartarDemanda(
    @TenantCtx() tenantContext: TenantContext,
    @Param("id", ParseUUIDPipe) id: string,
  ) {
    await this.registrar(tenantContext, "privacy.erasure_demand_discarded", "presales_demands", id);
    return this.privacy.descartarDemanda(tenantContext, id);
  }

  @Get("pair-erasures")
  @UseGuards(JwtAuthGuard, OrgAdminGuard)
  @ApiBearerAuth()
  @ApiOperation({ summary: "Pedidos de esquecimento vindos do pré-vendas e avisos não entregues." })
  avisosDeEsquecimento(@TenantCtx() tenantContext: TenantContext) {
    return this.avisosDoPar.listar(tenantContext);
  }

  @Post("pair-erasures/:id/decision")
  @UseGuards(JwtAuthGuard, OrgAdminGuard)
  @ApiBearerAuth()
  @ApiOperation({ summary: "Decide um pedido vindo do pré-vendas. Uma vez só, auditado." })
  decidirAviso(
    @TenantCtx() tenantContext: TenantContext,
    @Param("id", ParseUUIDPipe) id: string,
    @Body() dto: DecidePairErasureDto,
  ) {
    return this.avisosDoPar.decidir(tenantContext, id, dto.decision, dto.reason);
  }

  @Get("data-subject-requests")
  @UseGuards(JwtAuthGuard, OrgAdminGuard)
  @ApiBearerAuth()
  @ApiOperation({ summary: "Pedidos de titular registrados (art. 18 da LGPD)." })
  listRequests(@TenantCtx() tenantContext: TenantContext) {
    return this.privacy.listDataSubjectRequests(tenantContext);
  }

  @Post("data-subject-requests")
  @UseGuards(JwtAuthGuard, OrgAdminGuard)
  @ApiBearerAuth()
  @ApiOperation({ summary: "Registra um pedido de titular. Não executa nada ainda." })
  createRequest(
    @TenantCtx() tenantContext: TenantContext,
    @Body() dto: CreateDataSubjectRequestDto,
  ) {
    return this.privacy.createDataSubjectRequest(tenantContext, dto);
  }

  @Post("data-subject-requests/:id/responsible")
  @UseGuards(JwtAuthGuard, OrgAdminGuard)
  @ApiBearerAuth()
  @ApiOperation({ summary: "Define o responsável por um pedido pendente." })
  async assignRequest(
    @TenantCtx() tenantContext: TenantContext,
    @Param("id", ParseUUIDPipe) id: string,
    @Body() dto: AssignDataSubjectRequestDto,
  ) {
    const pedido = await this.privacy.assignDataSubjectRequest(
      tenantContext,
      id,
      dto.responsibleUserId,
    );
    await this.registrar(tenantContext, "privacy.request_assigned", "data_subject_requests", id, {
      responsavel: dto.responsibleUserId,
    });
    return pedido;
  }

  @Post("data-subject-requests/:id/execute")
  @UseGuards(JwtAuthGuard, OrgAdminGuard)
  @ApiBearerAuth()
  @ApiOperation({
    summary:
      "Executa um pedido de esquecimento: anonimiza o titular e apaga as comunicações dele. Irreversível.",
  })
  async executeRequest(
    @TenantCtx() tenantContext: TenantContext,
    @AuthClaims() claims: { sid?: string },
    @Param("id", ParseUUIDPipe) id: string,
    @Body() dto: ConfirmacaoDto,
  ) {
    await this.identidade.exigir(tenantContext, claims?.sid, dto?.senha);
    await this.registrar(tenantContext, "privacy.forget", "data_subject_requests", id);
    return this.eliminando(tenantContext, () =>
      this.privacy.executeForgetRequest(tenantContext, id),
    );
  }

  @Post("data-subject-requests/:id/reject")
  @UseGuards(JwtAuthGuard, OrgAdminGuard)
  @ApiBearerAuth()
  @ApiOperation({ summary: "Recusa um pedido de titular, registrando o motivo." })
  rejectRequest(
    @TenantCtx() tenantContext: TenantContext,
    @Param("id") id: string,
    @Body() dto: RejectDataSubjectRequestDto,
  ) {
    return this.privacy.rejectDataSubjectRequest(tenantContext, id, dto?.notes);
  }

  /**
   * As exportações com o dado do titular caem mesmo quando a eliminação para no meio
   * (`ConflictException`): o cadastro já está anonimizado.
   */
  private async eliminando<T>(tenantContext: TenantContext, executar: () => Promise<T>) {
    try {
      const feito = await executar();
      await this.exportacoes.descartarAposEsquecimento(tenantContext);
      return feito;
    } catch (erro) {
      if (erro instanceof ConflictException) {
        await this.exportacoes.descartarAposEsquecimento(tenantContext);
      }
      throw erro;
    }
  }

  @Post("anonymize")
  @UseGuards(JwtAuthGuard, OrgAdminGuard)
  @ApiBearerAuth()
  @ApiOperation({
    summary:
      "Anonimiza um contato diretamente (registra o pedido correspondente já concluído). Irreversível.",
  })
  async anonymize(
    @TenantCtx() tenantContext: TenantContext,
    @AuthClaims() claims: { sid?: string },
    @Body() dto: AnonymizeConfirmadoDto,
  ) {
    await this.identidade.exigir(tenantContext, claims?.sid, dto.senha);
    await this.registrar(
      tenantContext,
      "privacy.anonymize",
      dto.subjectType === "pessoa" ? "people" : "leads",
      dto.subjectId,
    );
    return this.eliminando(tenantContext, () =>
      this.privacy.anonymizeContact(tenantContext, dto.subjectType, dto.subjectId),
    );
  }

  @Get("export")
  @UseGuards(JwtAuthGuard, OrgAdminGuard)
  @ApiBearerAuth()
  @ApiOperation({ summary: "Situação da última exportação da organização." })
  async exportacao(@TenantCtx() tenantContext: TenantContext) {
    return { exportacao: await this.exportacoes.ultima(tenantContext) };
  }

  @Post("export")
  @UseGuards(JwtAuthGuard, OrgAdminGuard)
  @ApiBearerAuth()
  @ApiOperation({
    summary: "Pede a exportação dos dados da organização; o worker gera o arquivo.",
  })
  async pedirExportacao(
    @TenantCtx() tenantContext: TenantContext,
    @ViewerEmail() viewerEmail: string,
  ) {
    // Cota por usuário (429 + `retryAfterSeconds`), consumida só depois de autenticado.
    await this.heavyQuota.consume(viewerEmail, "tenant-export");
    return { exportacao: await this.exportacoes.pedir(tenantContext) };
  }

  @Post("export/:id/cancel")
  @UseGuards(JwtAuthGuard, OrgAdminGuard)
  @ApiBearerAuth()
  async cancelarExportacao(
    @TenantCtx() tenantContext: TenantContext,
    @Param("id", ParseUUIDPipe) id: string,
  ) {
    return { exportacao: await this.exportacoes.cancelar(tenantContext, id) };
  }

  @Get("export/:id/file")
  @UseGuards(JwtAuthGuard, OrgAdminGuard)
  @ApiBearerAuth()
  async arquivoDaExportacao(
    @TenantCtx() tenantContext: TenantContext,
    @Param("id", ParseUUIDPipe) id: string,
    @Res() reply: FastifyReply,
  ) {
    const { arquivo, nome, tamanho } = await this.exportacoes.entregar(tenantContext, id);
    await reply
      .header("content-type", "application/json; charset=utf-8")
      .header("content-disposition", `attachment; filename="${nome}"`)
      .header("content-length", tamanho)
      .send(arquivo);
  }
}
