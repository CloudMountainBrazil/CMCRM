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
  UseGuards,
} from "@nestjs/common";
import { ApiBearerAuth, ApiOperation, ApiTags } from "@nestjs/swagger";
import type { TenantContext } from "db";
import { JwtAuthGuard } from "../identity/infrastructure/jwt-auth.guard.js";
import { TenantCtx } from "../identity/infrastructure/tenant-context.decorator.js";
import { ViewerEmail } from "../identity/infrastructure/viewer-email.decorator.js";
import { BusinessWriteGuard } from "../permissions/business-write.guard.js";
import { CreateTaskDto } from "./dto/create-task.dto.js";
import { ClientResponseDto } from "./dto/client-response.dto.js";
import { BulkTaskActionDto } from "./dto/bulk-task-action.dto.js";
import { UpdateTaskDto } from "./dto/update-task.dto.js";
import { TasksService } from "./tasks.service.js";

/** doc 10 §6 item 1: @Inject() explícito em todo construtor Nest. */
@ApiTags("tasks")
@Controller("tasks")
export class TasksController {
  constructor(@Inject(TasksService) private readonly tasks: TasksService) {}

  /** Painel "Tarefas" de Meu Dia (doc 10 §3, Fase 4), consumido via polling real pelo frontend. */
  @Get("me/day")
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth()
  @ApiOperation({
    summary: "Tarefas atrasadas e de hoje atribuídas ao usuário autenticado (Meu Dia)",
  })
  myDay(@TenantCtx() tenantContext: TenantContext, @ViewerEmail() viewerEmail: string) {
    return this.tasks.listMyDay(tenantContext, viewerEmail);
  }

  @Get()
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth()
  @ApiOperation({
    summary:
      "Lista tarefas reais visíveis ao perfil do usuário (Gestor: só a equipe; Pré-vendas: só as próprias)",
  })
  list(
    @TenantCtx() tenantContext: TenantContext,
    @ViewerEmail() viewerEmail: string,
    @Query("companyId") companyId?: string,
    @Query("opportunityId") opportunityId?: string,
    @Query("personId") personId?: string,
    @Query("status") status?: string,
    /** D-ARQUIVAR (decisão do dono, 09/11/2026) — default esconde tarefa arquivada. */
    @Query("includeArchived") includeArchived?: string,
  ) {
    return this.tasks.list(tenantContext, viewerEmail, {
      companyId,
      opportunityId,
      personId,
      status,
      includeArchived: includeArchived === "true",
    });
  }

  /**
   * U-CRMB-20 (QA F3, 09/11/2026, CMCRM-047) — recorte aplicado a `list()` (organização,
   * equipe ou carteira pessoal), para o KPI da tela escolher o rótulo certo. Registrada ANTES
   * de `:id` para não ser engolida pelo parâmetro de rota.
   */
  @Get("scope")
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth()
  @ApiOperation({ summary: "Recorte de visibilidade de tarefas aplicado ao usuário autenticado" })
  async scope(@TenantCtx() tenantContext: TenantContext, @ViewerEmail() viewerEmail: string) {
    return { scope: await this.tasks.describeScope(tenantContext, viewerEmail) };
  }

  @Get("metrics/performance")
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth()
  @ApiOperation({
    summary: "Atraso histórico e tempo até a primeira resposta confirmada, no recorte do perfil",
  })
  performance(
    @TenantCtx() tenantContext: TenantContext,
    @ViewerEmail() viewerEmail: string,
    @Query("from") from?: string,
    @Query("to") to?: string,
    @Query("assigneeUserId", new ParseUUIDPipe({ optional: true })) assigneeUserId?: string,
  ) {
    return this.tasks.performance(tenantContext, viewerEmail, { from, to, assigneeUserId });
  }

  @Post(":id/client-response")
  @UseGuards(JwtAuthGuard, BusinessWriteGuard)
  @ApiBearerAuth()
  @ApiOperation({ summary: "Confirma a primeira resposta ao cliente desta tarefa" })
  clientResponse(
    @TenantCtx() tenantContext: TenantContext,
    @ViewerEmail() viewerEmail: string,
    @Param("id", ParseUUIDPipe) id: string,
    @Body() dto: ClientResponseDto,
  ) {
    return this.tasks.confirmClientResponse(tenantContext, viewerEmail, id, dto.respondedAt);
  }

  @Get(":id")
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth()
  @ApiOperation({ summary: "Tarefa real por id (404 se fora do escopo de visibilidade do perfil)" })
  findById(
    @TenantCtx() tenantContext: TenantContext,
    @ViewerEmail() viewerEmail: string,
    @Param("id") id: string,
  ) {
    return this.tasks.findById(tenantContext, viewerEmail, id);
  }

  @Post()
  @UseGuards(JwtAuthGuard, BusinessWriteGuard)
  @ApiBearerAuth()
  @ApiOperation({
    summary: "Cria tarefa real, opcionalmente vinculada a empresa/oportunidade/pessoa",
  })
  create(
    @TenantCtx() tenantContext: TenantContext,
    @ViewerEmail() viewerEmail: string,
    @Body() dto: CreateTaskDto,
  ) {
    return this.tasks.create(tenantContext, viewerEmail, dto);
  }

  @Patch(":id")
  @UseGuards(JwtAuthGuard, BusinessWriteGuard)
  @ApiBearerAuth()
  @ApiOperation({ summary: "Edita campos da tarefa (inclui status)" })
  update(
    @TenantCtx() tenantContext: TenantContext,
    @ViewerEmail() viewerEmail: string,
    @Param("id") id: string,
    @Body() dto: UpdateTaskDto,
  ) {
    return this.tasks.update(tenantContext, viewerEmail, id, dto);
  }

  @Patch("bulk")
  @UseGuards(JwtAuthGuard, BusinessWriteGuard)
  @ApiBearerAuth()
  @ApiOperation({
    summary:
      "Ação em massa real: concluir/reatribuir/mudar prioridade de várias tarefas selecionadas, respeitando o escopo do perfil",
  })
  bulkAction(
    @TenantCtx() tenantContext: TenantContext,
    @ViewerEmail() viewerEmail: string,
    @Body() dto: BulkTaskActionDto,
  ) {
    return this.tasks.bulkAction(tenantContext, viewerEmail, dto);
  }

  @Patch(":id/complete")
  @UseGuards(JwtAuthGuard, BusinessWriteGuard)
  @ApiBearerAuth()
  @ApiOperation({ summary: "Atalho real do botão 'Concluir' — grava completed_at" })
  complete(
    @TenantCtx() tenantContext: TenantContext,
    @ViewerEmail() viewerEmail: string,
    @Param("id") id: string,
  ) {
    return this.tasks.complete(tenantContext, viewerEmail, id);
  }
}
