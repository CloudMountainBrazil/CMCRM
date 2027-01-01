import {
  Body,
  Controller,
  Get,
  Inject,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
  Sse,
  UseGuards,
} from "@nestjs/common";
import type { Observable } from "rxjs";
import { ApiBearerAuth, ApiOperation, ApiTags } from "@nestjs/swagger";
import type { TenantContext } from "db";
import { JwtAuthGuard } from "../identity/infrastructure/jwt-auth.guard.js";
import { WorkerSecretGuard } from "../ai-autonomy/worker-secret.guard.js";
import { TenantCtx } from "../identity/infrastructure/tenant-context.decorator.js";
import { ViewerEmail } from "../identity/infrastructure/viewer-email.decorator.js";
import { BusinessWriteGuard } from "../permissions/business-write.guard.js";
import { RascunharFichaDto } from "./dto/rascunhar-ficha.dto.js";
import { CriarDemandaDto, ReenviarDemandaDto } from "./dto/criar-demanda.dto.js";
import { NotificarMudancaInternaDto } from "./dto/notificar-mudanca-interna.dto.js";
import { DecidirCancelamentoDto, PedirCancelamentoDto } from "./dto/cancelar-demanda.dto.js";
import { OrgAdminGuard } from "../permissions/org-admin.guard.js";
import { PresalesService } from "./presales.service.js";

/**
 * F2 do doc 16 — o envio da oportunidade para a fila de pré-vendas.
 *
 * Sem permissão nova: D08 decidiu que o envio é livre para qualquer vendedor, e o controle de
 * volume vive na fila do outro lado, não nesta porta. O que já existe basta — `JwtAuthGuard` para
 * autenticar e `BusinessWriteGuard` para separar quem escreve de quem só olha.
 */
@ApiTags("presales")
@Controller("presales")
export class PresalesController {
  constructor(@Inject(PresalesService) private readonly presales: PresalesService) {}

  @Get("status")
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth()
  @ApiOperation({
    summary:
      "Estado do par com o CMPCP, como a licença assinada o entrega (D39): se há chave, o que o /pair/verify respondeu e se os ambientes cruzam",
  })
  status() {
    return this.presales.status();
  }

  @Post("verify")
  @UseGuards(JwtAuthGuard, BusinessWriteGuard)
  @ApiBearerAuth()
  @ApiOperation({
    summary: "Verifica o par contra a porta do CMPCP agora, sem esperar o próximo heartbeat",
  })
  verificar() {
    return this.presales.verificarAgora();
  }

  @Post("opportunities/:opportunityId/sheet-draft")
  @UseGuards(JwtAuthGuard, BusinessWriteGuard)
  @ApiBearerAuth()
  @ApiOperation({
    summary:
      "A IA do CRM lê o texto já extraído dos documentos e propõe a ficha (D09); o vendedor confere e confirma antes de enviar",
  })
  async rascunhar(
    @TenantCtx() tenantContext: TenantContext,
    @ViewerEmail() viewerEmail: string,
    @Param("opportunityId") opportunityId: string,
    @Body() dto: RascunharFichaDto,
  ) {
    await this.presales.assertOportunidadeVisivel(tenantContext, viewerEmail, opportunityId);
    const rascunho = await this.presales.rascunharFicha(tenantContext, opportunityId, {
      viewerEmail,
      documentIds: dto.documentIds ?? [],
    });
    return this.presales.paraQuemLe(tenantContext, viewerEmail, opportunityId, rascunho);
  }

  @Get("opportunities/:opportunityId/demands")
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth()
  @ApiOperation({
    summary: "Histórico de demandas desta oportunidade (D26), com o estado real de cada entrega",
  })
  async listar(
    @TenantCtx() tenantContext: TenantContext,
    @ViewerEmail() viewerEmail: string,
    @Param("opportunityId") opportunityId: string,
  ) {
    await this.presales.assertOportunidadeVisivel(tenantContext, viewerEmail, opportunityId);
    return this.presales.listarDemandas(tenantContext, opportunityId, viewerEmail);
  }

  /**
   * F12 do doc 16 — o primeiro canal de push da API (doc 06 §6.5: SSE é o padrão do CMCRM para
   * status e notificação). Só leitura, mesmo guard de `listar` acima; a autorização real (a
   * oportunidade pertence a este tenant) é conferida dentro de `streamOportunidade`, antes de
   * abrir o stream.
   */
  @Sse("opportunities/:opportunityId/stream")
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth()
  @ApiOperation({
    summary:
      "Canal de push (SSE) da aba CMPCP desta oportunidade: um sinal por mudança de demanda, mais heartbeat a cada 20s",
  })
  async stream(
    @TenantCtx() tenantContext: TenantContext,
    @ViewerEmail() viewerEmail: string,
    @Param("opportunityId") opportunityId: string,
  ): Promise<Observable<{ data: unknown }>> {
    await this.presales.assertOportunidadeVisivel(tenantContext, viewerEmail, opportunityId);
    return this.presales.streamOportunidade(tenantContext, opportunityId);
  }

  /**
   * F12 do doc 16 — o outro lado do canal de push. `presales-inbound.service.ts` roda dentro
   * DESTE processo (API) e emite direto no `EventEmitter2` local; a mudança de
   * `delivery_status` (pendente → entregando → entregue/falhou) acontece no WORKER do Temporal,
   * um processo separado, sem acesso ao `EventEmitter2` da API. Este endpoint é a ponte —
   * mesmo canal worker→API que a Fase 1 do doc 20 abriu para a autonomia de IA
   * (`WorkerSecretGuard`, segredo compartilhado, comparação em tempo constante — reusado, não
   * reimplementado).
   */
  @Post("internal/demand-updated")
  @UseGuards(WorkerSecretGuard)
  @ApiOperation({
    summary: "Canal interno worker→API: emite o sinal de push quando a ENTREGA muda de estado",
  })
  notificarInterno(@Body() corpo: NotificarMudancaInternaDto): { ok: true } {
    this.presales.notificarMudancaDaDemandaInterna(corpo);
    return { ok: true };
  }

  @Post("opportunities/:opportunityId/demands")
  @UseGuards(JwtAuthGuard, BusinessWriteGuard)
  @ApiBearerAuth()
  @ApiOperation({
    summary:
      "Envia a oportunidade para a fila de pré-vendas — ficha incompleta é recusada aqui (D09), entrega em segundo plano (D10)",
  })
  async criar(
    @TenantCtx() tenantContext: TenantContext,
    @ViewerEmail() viewerEmail: string,
    @Param("opportunityId") opportunityId: string,
    @Body() dto: CriarDemandaDto,
  ) {
    await this.presales.assertOportunidadeVisivel(tenantContext, viewerEmail, opportunityId);
    return this.presales.criarDemanda(tenantContext, viewerEmail, opportunityId, {
      sheet: dto.sheet,
      objective: dto.objective,
      documentIds: dto.documentIds,
      documentHashes: dto.documentHashes,
      marginPercent: dto.marginPercent,
      clientRequestId: dto.clientRequestId,
      baseSequence: dto.baseSequence,
    });
  }

  @Post("demands/:demandId/retry")
  @UseGuards(JwtAuthGuard, BusinessWriteGuard)
  @ApiBearerAuth()
  @ApiOperation({
    summary:
      "Reenvia a MESMA demanda: mesmo envelope, mesma Idempotency-Key — nunca abre uma segunda",
  })
  async reenviar(
    @TenantCtx() tenantContext: TenantContext,
    @ViewerEmail() viewerEmail: string,
    @Param("demandId") demandId: string,
    @Body() dto: ReenviarDemandaDto,
  ) {
    await this.presales.assertDemandaVisivel(tenantContext, viewerEmail, demandId);
    return this.presales.reenviar(tenantContext, demandId, dto.confirmed);
  }

  @Get("envios")
  @UseGuards(JwtAuthGuard, OrgAdminGuard)
  @ApiBearerAuth()
  @ApiOperation({
    summary: "Envios ao CMPCP que ainda não chegaram, com motivo e próxima tentativa",
  })
  envios(@TenantCtx() tenantContext: TenantContext) {
    return this.presales.envios(tenantContext);
  }

  @Get("envios/falhas")
  @UseGuards(JwtAuthGuard, OrgAdminGuard)
  @ApiBearerAuth()
  @ApiOperation({ summary: "Rotinas de envio ao CMPCP que estão falhando nesta organização" })
  falhasDeEnvio(@TenantCtx() tenantContext: TenantContext) {
    return this.presales.falhasDeEnvio(tenantContext);
  }

  @Post("envios/:id/retry")
  @UseGuards(JwtAuthGuard, BusinessWriteGuard)
  @ApiBearerAuth()
  @ApiOperation({ summary: "Envia de novo o MESMO item da fila de saída ao CMPCP" })
  reenviarEnvio(
    @TenantCtx() tenantContext: TenantContext,
    @ViewerEmail() viewerEmail: string,
    @Param("id", ParseUUIDPipe) id: string,
  ) {
    return this.presales.reenviarEnvio(tenantContext, viewerEmail, id);
  }

  @Get("response-times")
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth()
  @ApiOperation({
    summary:
      "Média da equipe de pré-vendas na janela pedida (D20) — agregado, nunca por pessoa: o desempenho individual fica no CMPCP",
  })
  mediasDeResposta(@TenantCtx() tenantContext: TenantContext, @Query("days") days?: string) {
    return this.presales.mediasDeResposta(tenantContext, Number.parseInt(days ?? "", 10));
  }

  @Post("demands/:demandId/cancel")
  @UseGuards(JwtAuthGuard, BusinessWriteGuard)
  @ApiBearerAuth()
  @ApiOperation({
    summary:
      "Pede o cancelamento da demanda (D18): nasce PENDENTE e nada sai daqui até o líder direto aprovar",
  })
  async pedirCancelamento(
    @TenantCtx() tenantContext: TenantContext,
    @ViewerEmail() viewerEmail: string,
    @Param("demandId") demandId: string,
    @Body() dto: PedirCancelamentoDto,
  ) {
    await this.presales.assertDemandaVisivel(tenantContext, viewerEmail, demandId);
    return this.presales.pedirCancelamento(tenantContext, viewerEmail, demandId, dto.justification);
  }

  @Post("cancellations/:cancellationId/decide")
  @UseGuards(JwtAuthGuard, BusinessWriteGuard)
  @ApiBearerAuth()
  @ApiOperation({
    summary:
      "O líder direto decide (D18) — aprovado, o cancelamento vai ao CMPCP pelo worker; recusado, nada viaja",
  })
  decidirCancelamento(
    @TenantCtx() tenantContext: TenantContext,
    @ViewerEmail() viewerEmail: string,
    @Param("cancellationId") cancellationId: string,
    @Body() dto: DecidirCancelamentoDto,
  ) {
    return this.presales.decidirCancelamento(tenantContext, viewerEmail, cancellationId, {
      aprovado: dto.aprovado,
      note: dto.note,
    });
  }

  @Post("demands/:demandId/reconcile")
  @UseGuards(JwtAuthGuard, BusinessWriteGuard)
  @ApiBearerAuth()
  @ApiOperation({
    summary:
      "Lê no CMPCP o estado atual da demanda (reconciliação; a F3 troca isto por evento empurrado)",
  })
  async reconciliar(
    @TenantCtx() tenantContext: TenantContext,
    @ViewerEmail() viewerEmail: string,
    @Param("demandId") demandId: string,
  ) {
    await this.presales.assertDemandaVisivel(tenantContext, viewerEmail, demandId);
    return this.presales.reconciliar(tenantContext, demandId);
  }
}
