import { Body, Controller, Delete, Get, Inject, Post, Put, Query, UseGuards } from "@nestjs/common";
import { ApiBearerAuth, ApiOperation, ApiTags } from "@nestjs/swagger";
import type { TenantContext } from "db";
import { JwtAuthGuard } from "../identity/infrastructure/jwt-auth.guard.js";
import { TenantCtx } from "../identity/infrastructure/tenant-context.decorator.js";
import { ViewerEmail } from "../identity/infrastructure/viewer-email.decorator.js";
import { OrgAdminGuard } from "../permissions/org-admin.guard.js";
import { PlatformOperatorGuard } from "../permissions/platform-operator.guard.js";
import { AuthClaims } from "../identity/infrastructure/auth-claims.decorator.js";
import type { CmcrmTokenClaims } from "../auth/token-claims.js";
import { AuditEventService } from "../audit/audit-event.service.js";
import { PlatformOperationsService } from "./platform-operations.service.js";
import { SubscriptionService } from "./subscription.service.js";
import { UpdateCmsaasApiKeyDto } from "./dto/update-cmsaas-api-key.dto.js";
import { ScheduleUpdateDto } from "./dto/schedule-update.dto.js";
import { UpdatesService } from "./updates.service.js";

/**
 * `GET /platform-operations/status` (doc 10 §3 Fase 12, doc 07 §2.17) — alimenta "Dados e
 * branding"/"Assinatura e contrato" na Administração (`AdminOrganizationPage`), dado real
 * vindo do CMSaaS via heartbeat cacheado. Sem guard extra além de `JwtAuthGuard` (leitura,
 * não sensível — nome/cidade/estado/logo/plano já era o que a tela sempre mostrou, mesmo
 * padrão de `AnalyticsController`).
 *
 * ## A exceção pública, e por que ela é uma rota separada (F6 do doc 17)
 *
 * `GET /platform-operations/marca-publica` NÃO tem guard nenhum, de propósito: quem consulta é a
 * tela de entrada, antes de existir sessão. Rota pública neste repo é isto e só isto — a ausência
 * de `@UseGuards(JwtAuthGuard)` —, porque não há decorator `@Public()` nem allowlist para
 * consultar (ver a nota do próprio `jwt-auth.guard.ts`); o `HealthController` é o precedente.
 *
 * Ela devolve OUTRO recorte, montado por outra consulta (`getMarcaPublica`), e não o `status`
 * filtrado: só nome e logo do cliente. Plano, módulos, estado da licença, modo de bloqueio e
 * saúde do heartbeat continuam exigindo sessão — juntos são o mapa da instalação, e uma tela de
 * login não é lugar de publicá-lo.
 */
@ApiTags("platform-operations")
@Controller("platform-operations")
export class PlatformOperationsController {
  constructor(
    @Inject(PlatformOperationsService)
    private readonly platformOperations: PlatformOperationsService,
    @Inject(SubscriptionService)
    private readonly subscription: SubscriptionService,
    @Inject(UpdatesService)
    private readonly updates: UpdatesService,
    @Inject(AuditEventService) private readonly auditoria: AuditEventService,
  ) {}

  /**
   * AUD5 — as tabelas `platform_*` não têm `organization_id`, então o trigger não as alcança: a
   * trilha é este evento, no tenant de quem agiu. AUD6: gravado ANTES da ação e obrigatório
   * (fail-closed, como o export): se o registro falhar, a ação não acontece. Por isso o evento diz
   * o que foi PEDIDO, não o desfecho (o desfecho da atualização fica em `platform_update_history`). `entity_id` é a
   * organização (a coluna é `uuid` e as linhas de `platform_*` são singletons de texto). Nunca a
   * chave, nem o corpo do pedido: só o código da ação.
   */
  private auditar(
    tenantContext: TenantContext,
    action: string,
    entityTable: string,
    detalhes: Record<string, string | number | boolean | null> = {},
  ): Promise<void> {
    return this.auditoria.registrar(
      {
        organizationId: tenantContext.organizationId,
        actorUserId: tenantContext.actorUserId,
        requestId: tenantContext.requestId,
        traceId: tenantContext.traceId,
      },
      { action, entityTable, entityId: tenantContext.organizationId, detalhes },
      { obrigatorio: true },
    );
  }

  @Get("status")
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth()
  @ApiOperation({
    summary:
      "Snapshot real do heartbeat mais recente contra o CMSaaS (branding, plano, contrato, status da licença) — null se nenhum heartbeat rodou ainda",
  })
  getStatus() {
    return this.platformOperations.getStatus();
  }

  /**
   * PÚBLICA — sem `@UseGuards`, sem `@ApiBearerAuth`. A ausência do guard É a decisão; ver o
   * cabeçalho desta classe. Nunca lança: a tela de entrada trata "sem marca" e "não deu para
   * saber" como a mesma coisa, que é não mostrar nada.
   */
  @Get("marca-publica")
  @ApiOperation({
    summary:
      'Nome e logo do cliente desta instalação, para o "Licensed to" da tela de entrada. Sem autenticação e sem o resto do snapshot. `{ temMarca: false, nome: null, logoBase64: null }` quando não há marca.',
  })
  getMarcaPublica() {
    return this.platformOperations.getMarcaPublica();
  }

  // -------------------------------------------------------------------------------------------
  // Fase 2 de `fleet-manager:docs/cdc/14` (ADR 0013 §2.2-§2.4) — Administração → Subscrição.
  //
  // A fronteira de permissão aqui não é uniforme, e o motivo é o do ADR §2.3: LER o que o CMSaaS
  // manda é informação da instalação que qualquer usuário autenticado já enxergava em "Dados e
  // branding"; AGIR sobre a integração (trocar credencial, forçar heartbeat, testar conexão) é
  // administração. O recorte de `audience` das mensagens é resolvido dentro do serviço, por
  // e-mail — não pelo guard, porque não é binário: um não-admin lê a lista, só não vê o que é
  // `admin_only`.
  // -------------------------------------------------------------------------------------------

  @Get("messages")
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth()
  @ApiOperation({
    summary:
      "Mensagens recebidas do CMSaaS (histórico da Subscrição). `admin_only` só para administradores.",
  })
  listMessages(
    @TenantCtx() tenantContext: TenantContext,
    @ViewerEmail() email: string,
    @Query("limit") limit?: string,
  ) {
    return this.subscription.listMessages(tenantContext, email, limit ? Number(limit) : undefined);
  }

  @Get("notices")
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth()
  @ApiOperation({
    summary:
      "Avisos a exibir no shell agora — só mensagens com assinatura verificada, não vencidas e do público certo",
  })
  listNotices(@TenantCtx() tenantContext: TenantContext, @ViewerEmail() email: string) {
    return this.subscription.listShellNotices(tenantContext, email);
  }

  @Get("commands")
  @UseGuards(JwtAuthGuard, OrgAdminGuard)
  @ApiBearerAuth()
  @ApiOperation({ summary: "Comandos recebidos do CMSaaS e o que o CMCRM fez com cada um" })
  listCommands(@Query("limit") limit?: string) {
    return this.subscription.listCommands(limit ? Number(limit) : undefined);
  }

  @Get("iacache")
  @UseGuards(JwtAuthGuard, OrgAdminGuard)
  @ApiBearerAuth()
  @ApiOperation({
    summary:
      "Uso offline antigo (IAcache, desligado) pendente de envio ou recusado pelo CMSaaS, com o motivo",
  })
  getIacache() {
    return this.subscription.getIacache();
  }

  @Get("credential")
  @UseGuards(JwtAuthGuard, OrgAdminGuard)
  @ApiBearerAuth()
  @ApiOperation({
    summary:
      "De onde vem a chave da API do CMSaaS em uso (banco/ambiente) e os 4 últimos caracteres — nunca a chave",
  })
  getCredential() {
    return this.subscription.getCredential();
  }

  @Put("credential")
  @UseGuards(JwtAuthGuard, OrgAdminGuard)
  @ApiBearerAuth()
  @ApiOperation({
    summary:
      "Grava a chave da API do CMSaaS cifrada no banco (write-only). Passa a valer nos dois processos sem reiniciar nada.",
  })
  async updateCredential(
    @TenantCtx() tenantContext: TenantContext,
    @Body() body: UpdateCmsaasApiKeyDto,
  ) {
    await this.auditar(tenantContext, "platform.credential.updated", "platform_cmsaas_credential", {
      bloqueioEmVigor: (await this.subscription.modoDeBloqueio()) ?? "nenhum",
    });
    return this.subscription.updateApiKey(tenantContext, body.apiKey);
  }

  @Post("test-connection")
  @UseGuards(JwtAuthGuard, OrgAdminGuard)
  @ApiBearerAuth()
  @ApiOperation({
    summary:
      "Testa a conexão com o CMSaaS a partir do processo da API (poll leve, sem heartbeat completo)",
  })
  async testConnection(@TenantCtx() tenantContext: TenantContext) {
    await this.auditar(tenantContext, "platform.connection.tested", "platform_commands");
    return this.subscription.testConnection();
  }

  @Post("force-heartbeat")
  @UseGuards(JwtAuthGuard, OrgAdminGuard)
  @ApiBearerAuth()
  @ApiOperation({
    summary: "Dispara o heartbeat real agora, no worker Temporal, sem esperar os 1800s do Schedule",
  })
  async forceHeartbeat(@TenantCtx() tenantContext: TenantContext) {
    await this.auditar(tenantContext, "platform.heartbeat.forced", "platform_commands");
    return this.subscription.forceHeartbeat();
  }

  // -------------------------------------------------------------------------------------------
  // Fase 5 de `fleet-manager:docs/cdc/14` (ADR 0013 §2.8, decisão D6) — Administração →
  // Atualizações.
  //
  // A fronteira de permissão aqui é DUPLA, e é o ponto da decisão D6: **ler** o Sistema de
  // Atualização é de `org_admin` (é informação da instalação que um administrador precisa ter);
  // **agir** exige, ALÉM disso, o papel de realm `cmcrm-platform-operator`. Os dois guards juntos,
  // nunca um só: `org_admin` sozinho deixaria o admin de um cliente trocar a versão da instalação
  // de todos, e o papel de realm sozinho autorizaria agir sem ser administrador de nada.
  // -------------------------------------------------------------------------------------------

  @Get("updates")
  @UseGuards(JwtAuthGuard, OrgAdminGuard)
  @ApiBearerAuth()
  @ApiOperation({
    summary:
      "Versão em execução, versão oferecida pelo CMSaaS, idade dessa informação, agendamento e o plano por peça da atualização",
  })
  getUpdateStatus(@AuthClaims() claims: CmcrmTokenClaims) {
    return this.updates.getStatus(claims);
  }

  @Get("updates/history")
  @UseGuards(JwtAuthGuard, OrgAdminGuard)
  @ApiBearerAuth()
  @ApiOperation({
    summary: "Histórico de solicitações de atualização, com o desfecho real de cada uma",
  })
  getUpdateHistory(@Query("limit") limit?: string) {
    return this.updates.listarHistorico(limit ? Number(limit) : undefined);
  }

  @Post("updates/apply-now")
  @UseGuards(JwtAuthGuard, OrgAdminGuard, PlatformOperatorGuard)
  @ApiBearerAuth()
  @ApiOperation({
    summary:
      "Solicita a atualização agora. Força um heartbeat antes de decidir, para não agir sobre um dado de até 30 minutos atrás.",
  })
  async applyUpdateNow(
    @AuthClaims() claims: CmcrmTokenClaims,
    @TenantCtx() tenantContext: TenantContext,
  ) {
    await this.auditar(tenantContext, "platform.update.apply_now", "platform_update_history");
    return this.updates.aplicarAgora(claims, tenantContext);
  }

  @Post("updates/schedule")
  @UseGuards(JwtAuthGuard, OrgAdminGuard, PlatformOperatorGuard)
  @ApiBearerAuth()
  @ApiOperation({ summary: "Planeja a atualização para uma data e hora futuras" })
  async scheduleUpdate(
    @AuthClaims() claims: CmcrmTokenClaims,
    @TenantCtx() tenantContext: TenantContext,
    @Body() body: ScheduleUpdateDto,
  ) {
    await this.auditar(tenantContext, "platform.update.scheduled", "platform_update_state", {
      paraQuando: body.paraQuando,
    });
    return this.updates.agendar(claims, tenantContext, body.paraQuando);
  }

  @Delete("updates/schedule")
  @UseGuards(JwtAuthGuard, OrgAdminGuard, PlatformOperatorGuard)
  @ApiBearerAuth()
  @ApiOperation({ summary: "Cancela o agendamento existente" })
  async cancelScheduledUpdate(@TenantCtx() tenantContext: TenantContext) {
    await this.auditar(
      tenantContext,
      "platform.update.schedule_cancelled",
      "platform_update_state",
    );
    return this.updates.cancelarAgendamento();
  }
}
