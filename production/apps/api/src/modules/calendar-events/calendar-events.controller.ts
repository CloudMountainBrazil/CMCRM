import {
  Body,
  Controller,
  Delete,
  Get,
  Inject,
  Param,
  Patch,
  Post,
  Query,
  UseGuards,
} from "@nestjs/common";
import { ApiBearerAuth, ApiOperation, ApiTags } from "@nestjs/swagger";
import type { TenantContext } from "db";
import { JwtAuthGuard } from "../identity/infrastructure/jwt-auth.guard.js";
import { TenantCtx } from "../identity/infrastructure/tenant-context.decorator.js";
import { ViewerEmail } from "../identity/infrastructure/viewer-email.decorator.js";
import { BusinessWriteGuard } from "../permissions/business-write.guard.js";
import { CalendarEventsService } from "./calendar-events.service.js";
import { CreateCalendarEventDto } from "./dto/create-calendar-event.dto.js";
import { UpdateCalendarEventDto } from "./dto/update-calendar-event.dto.js";

/**
 * Fase 11.1 (doc 12): API direta — a tela `/app/calendar` é a Fase 11.2.
 *
 * CMCRM-P3-001 (Fase 3, segurança): a analogia original com Companies/People (doc 10 §6
 * v1.4 achado 5, "recorte fino adiado sem caso de uso real") não se sustenta aqui —
 * Companies/People são registros de negócio compartilhados da organização; calendar_events
 * é a agenda PESSOAL sincronizada da conta Google/Outlook de cada usuário, e editar/excluir
 * aqui reescreve/apaga de verdade o evento na conta pessoal do dono via os tokens OAuth
 * dele. Corrigido: list/findById/update/remove agora exigem posse (`owner_user_id`) ou
 * `org_admin` — ver `CalendarEventsService.resolveViewer()`.
 */
@ApiTags("calendar-events")
@Controller("calendar-events")
export class CalendarEventsController {
  constructor(@Inject(CalendarEventsService) private readonly service: CalendarEventsService) {}

  @Get()
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth()
  @ApiOperation({
    summary: "Lista eventos reais de calendário (manuais + sincronizados) numa janela de tempo",
  })
  list(
    @TenantCtx() tenantContext: TenantContext,
    @ViewerEmail() viewerEmail: string,
    @Query("from") from?: string,
    @Query("to") to?: string,
    @Query("ownerUserId") ownerUserId?: string,
  ) {
    return this.service.list(tenantContext, viewerEmail, { from, to, ownerUserId });
  }

  @Get(":id")
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth()
  @ApiOperation({ summary: "Evento de calendário real por id" })
  findById(
    @TenantCtx() tenantContext: TenantContext,
    @ViewerEmail() viewerEmail: string,
    @Param("id") id: string,
  ) {
    return this.service.findById(tenantContext, viewerEmail, id);
  }

  @Post()
  @UseGuards(JwtAuthGuard, BusinessWriteGuard)
  @ApiBearerAuth()
  @ApiOperation({
    summary:
      "Cria evento real — com `target`, escreve de volta no Google/Microsoft antes de persistir; sem `target`, evento manual local-only",
  })
  create(
    @TenantCtx() tenantContext: TenantContext,
    @ViewerEmail() viewerEmail: string,
    @Body() dto: CreateCalendarEventDto,
  ) {
    return this.service.create(tenantContext, viewerEmail, dto);
  }

  @Patch(":id")
  @UseGuards(JwtAuthGuard, BusinessWriteGuard)
  @ApiBearerAuth()
  @ApiOperation({
    summary:
      "Atualiza evento real — se sincronizado, escreve de volta no provedor real antes de persistir",
  })
  update(
    @TenantCtx() tenantContext: TenantContext,
    @ViewerEmail() viewerEmail: string,
    @Param("id") id: string,
    @Body() dto: UpdateCalendarEventDto,
  ) {
    return this.service.update(tenantContext, viewerEmail, id, dto);
  }

  @Delete(":id")
  @UseGuards(JwtAuthGuard, BusinessWriteGuard)
  @ApiBearerAuth()
  @ApiOperation({
    summary:
      "Exclui evento real — se sincronizado, exclui no provedor real antes de excluir localmente",
  })
  remove(
    @TenantCtx() tenantContext: TenantContext,
    @ViewerEmail() viewerEmail: string,
    @Param("id") id: string,
  ) {
    return this.service.remove(tenantContext, viewerEmail, id);
  }
}
