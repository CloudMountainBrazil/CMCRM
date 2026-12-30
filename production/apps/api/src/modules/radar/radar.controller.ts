import {
  Body,
  Controller,
  Get,
  Inject,
  Param,
  ParseUUIDPipe,
  Post,
  UseGuards,
} from "@nestjs/common";
import { ApiBearerAuth, ApiTags } from "@nestjs/swagger";
import {
  ArrayMaxSize,
  ArrayMinSize,
  ArrayUnique,
  IsArray,
  IsBoolean,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  Max,
  MaxLength,
  Min,
} from "class-validator";
import type { TenantContext } from "db";
import { TenantCtx } from "../identity/infrastructure/tenant-context.decorator.js";
import { JwtAuthGuard } from "../identity/infrastructure/jwt-auth.guard.js";
import { BusinessWriteGuard } from "../permissions/business-write.guard.js";
import { OrgAdminGuard } from "../permissions/org-admin.guard.js";
import { FONTES_ESTADUAIS } from "./estaduais/catalogo.js";
import { RadarService } from "./radar.service.js";

const STATES =
  "AC AL AM AP BA CE DF ES GO MA MG MS MT PA PB PE PI PR RJ RN RO RR RS SC SE SP TO".split(" ");

export class RadarPerfilDto {
  @IsArray()
  @ArrayUnique()
  @ArrayMinSize(1)
  @ArrayMaxSize(50)
  @IsString({ each: true })
  @MaxLength(90, { each: true })
  @Matches(/[\p{L}\p{N}]{2}/u, { each: true })
  terms!: string[];

  @IsArray()
  @ArrayUnique()
  @ArrayMaxSize(50)
  @IsString({ each: true })
  @MaxLength(90, { each: true })
  @Matches(/[\p{L}\p{N}]{2}/u, { each: true })
  exclude!: string[];

  @IsArray()
  @ArrayUnique()
  @ArrayMinSize(1)
  @ArrayMaxSize(27)
  @IsIn(STATES, { each: true })
  ufs!: string[];

  /** Códigos de modalidade do PNCP. */
  @IsArray()
  @ArrayUnique()
  @ArrayMinSize(1)
  @ArrayMaxSize(14)
  @IsInt({ each: true })
  @Min(1, { each: true })
  @Max(14, { each: true })
  modalities!: number[];

  /** Portais estaduais ligados; o estado precisa estar em `ufs`. */
  @IsOptional()
  @IsArray()
  @ArrayUnique()
  @IsIn(FONTES_ESTADUAIS, { each: true })
  fontes?: string[];

  @IsInt() @Min(1) @Max(720) minHours!: number;
  @IsBoolean() automatic!: boolean;
  @IsUUID() ownerId!: string;
}
export class RadarSalvarDto extends RadarPerfilDto {
  @IsBoolean() enabled!: boolean;
  @IsInt() @Min(0) revision!: number;
}

/** Só o perfil e a saúde da coleta, do Administrador. Lista e decisão são a etapa seguinte (L9). */
@Controller("radar")
@ApiBearerAuth()
@ApiTags("radar")
@UseGuards(JwtAuthGuard, BusinessWriteGuard, OrgAdminGuard)
export class RadarController {
  constructor(@Inject(RadarService) private readonly radar: RadarService) {}

  /** Origens, itens e edital de um certame (tela do Radar). */
  @Get("certames/:id/origens")
  origens(@TenantCtx() c: TenantContext, @Param("id", ParseUUIDPipe) id: string) {
    return this.radar.origens(c, id);
  }

  @Get("profile")
  status(@TenantCtx() c: TenantContext) {
    return this.radar.status(c);
  }

  @Post("profile")
  save(@TenantCtx() c: TenantContext, @Body() dto: RadarSalvarDto) {
    const { revision, enabled, ...profile } = dto;
    return this.radar.save(c, profile, enabled, revision);
  }

  @Post("profile/preview")
  preview(@TenantCtx() c: TenantContext, @Body() dto: RadarPerfilDto) {
    return this.radar.preview(c, dto);
  }
}
