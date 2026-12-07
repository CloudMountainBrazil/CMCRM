import {
  Body,
  Controller,
  Delete,
  Get,
  Inject,
  Param,
  Patch,
  Post,
  UseGuards,
} from "@nestjs/common";
import { ApiBearerAuth, ApiOperation, ApiTags } from "@nestjs/swagger";
import type { TenantContext } from "db";
import { JwtAuthGuard } from "../identity/infrastructure/jwt-auth.guard.js";
import { TenantCtx } from "../identity/infrastructure/tenant-context.decorator.js";
import { ViewerEmail } from "../identity/infrastructure/viewer-email.decorator.js";
import { CreateSalesTargetDto } from "./dto/create-sales-target.dto.js";
import { UpdateSalesTargetDto } from "./dto/update-sales-target.dto.js";
import { SalesTargetsService } from "./sales-targets.service.js";

/** doc 10 §6 item 1: @Inject() explícito em todo construtor Nest. */
/**
 * ⚠ **`SalesTargetWriteGuard` saiu das rotas de escrita na Fase 5 do doc 14, e isso é
 * deliberado.** Ele é binário (pode/não pode cadastrar meta) e não sabe distinguir meta de
 * liderança de meta PESSOAL — e meta pessoal, por definição do escopo 4, qualquer usuário cria
 * para si. Manter o guard bloquearia o vendedor de definir a própria meta; removê-lo sem mais
 * nada liberaria vendedor a cadastrar meta oficial. A autorização passou para dentro do
 * serviço, onde a distinção existe: `create()` exige `canManage` quando `source = 'lider'`, e
 * `requireWritable()` exige ser o dono quando `source = 'pessoal'`. **`canManage` continua lendo
 * a MESMA capacidade `sales_targets.write` que o guard lia** — a permissão segue sendo dado
 * configurável (migration 0036), não slug hardcoded.
 */
@ApiTags("sales-targets")
@Controller("sales-targets")
export class SalesTargetsController {
  constructor(@Inject(SalesTargetsService) private readonly salesTargets: SalesTargetsService) {}

  @Get()
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth()
  @ApiOperation({
    summary:
      "Lista metas de vendas reais visíveis ao perfil do usuário (Gestor e Administrador: todas; demais perfis: só a própria)",
  })
  list(@TenantCtx() tenantContext: TenantContext, @ViewerEmail() viewerEmail: string) {
    return this.salesTargets.list(tenantContext, viewerEmail);
  }

  @Post()
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth()
  @ApiOperation({
    summary:
      "Cadastra meta de vendas real (vendedor OU equipe, período livre) — restrito a Administrador/Executivo Comercial",
  })
  create(
    @TenantCtx() tenantContext: TenantContext,
    @ViewerEmail() viewerEmail: string,
    @Body() dto: CreateSalesTargetDto,
  ) {
    return this.salesTargets.create(tenantContext, viewerEmail, dto);
  }

  @Patch(":id")
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth()
  @ApiOperation({
    summary:
      "Edita valor/período/meta superior/rótulo. Meta de liderança: só Administrador/Executivo. Meta pessoal: só o dono (doc 14 Fase 5).",
  })
  update(
    @TenantCtx() tenantContext: TenantContext,
    @ViewerEmail() viewerEmail: string,
    @Param("id") id: string,
    @Body() dto: UpdateSalesTargetDto,
  ) {
    return this.salesTargets.update(tenantContext, viewerEmail, id, dto);
  }

  @Delete(":id")
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth()
  @ApiOperation({
    summary: "Remove meta de vendas real — restrito a Administrador/Executivo Comercial",
  })
  remove(
    @TenantCtx() tenantContext: TenantContext,
    @ViewerEmail() viewerEmail: string,
    @Param("id") id: string,
  ) {
    return this.salesTargets.remove(tenantContext, viewerEmail, id);
  }
}
