import {
  BadRequestException,
  Body,
  Controller,
  Get,
  Inject,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
  UseGuards,
} from "@nestjs/common";
import { ApiBearerAuth, ApiTags } from "@nestjs/swagger";
import { Type } from "class-transformer";
import {
  ArrayMaxSize,
  IsArray,
  IsBoolean,
  IsIn,
  IsInt,
  IsISO8601,
  IsNumber,
  IsOptional,
  IsString,
  IsUUID,
  Max,
  MaxLength,
  Min,
  MinLength,
  ValidateIf,
  ValidateNested,
} from "class-validator";
import type { TenantContext } from "db";
import { TenantCtx } from "../identity/infrastructure/tenant-context.decorator.js";
import { ViewerEmail } from "../identity/infrastructure/viewer-email.decorator.js";
import { JwtAuthGuard } from "../identity/infrastructure/jwt-auth.guard.js";
import { BusinessWriteGuard } from "../permissions/business-write.guard.js";
import { LicitacaoDto } from "../leads/dto/create-lead.dto.js";
import { NoticeFiles } from "./notice-files.js";
import { ParesService } from "./pares.service.js";
import { GRUPOS, RadarTelaService, type Grupo } from "./radar-tela.service.js";

class VersaoDto {
  @IsInt() @Min(1) sequence!: number;
}
class DecisaoDto extends VersaoDto {
  @IsBoolean() accept!: boolean;
}
class DataDto extends VersaoDto {
  @IsIn(["proposta", "abertura", "sessao"]) kind!: "proposta" | "abertura" | "sessao";
  /** Nulo volta à data da fonte. */
  @ValidateIf((_o: unknown, v: unknown) => v !== null) @IsISO8601({ strict: true }) date!:
    string | null;
}
class SepararDto extends VersaoDto {
  @IsInt() @Min(1) item!: number;
  @IsString() @MinLength(3) @MaxLength(500) reason!: string;
  @IsUUID() ownerId!: string;
  @IsOptional() @IsNumber() @Min(0) @Max(1e15) originValue?: number;
  @IsOptional() @IsUUID() proposalWithoutLot?: string;
}
class PdfDto extends VersaoDto {
  @IsInt() @Min(1) @Max(2147483647) number!: number;
}
class ParDto {
  @IsBoolean() same!: boolean;
}
class VincularDto {
  @IsUUID() leadId!: string;
  @ValidateNested() @Type(() => LicitacaoDto) bid!: LicitacaoDto;
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(20)
  @IsUUID(undefined, { each: true })
  distinctFrom?: string[];
}

/** Tela de licitações em Leads: o recorte é o da carteira de quem pede, decidido no serviço. */
@Controller("licitacoes")
@ApiBearerAuth()
@ApiTags("licitacoes")
@UseGuards(JwtAuthGuard)
export class BidsController {
  constructor(
    @Inject(RadarTelaService) private readonly tela: RadarTelaService,
    @Inject(ParesService) private readonly pares: ParesService,
    @Inject(NoticeFiles) private readonly files: NoticeFiles,
  ) {}

  @Get()
  list(
    @TenantCtx() c: TenantContext,
    @Query("group") group = "decidir",
    @Query("q") q = "",
    @Query("page") page = "0",
  ) {
    if (
      !GRUPOS.includes(group as Grupo) ||
      typeof q !== "string" ||
      q.length > 120 ||
      !/^\d{1,5}$/.test(page)
    )
      throw new BadRequestException("Filtro inválido.");
    return this.tela.list(c, group as Grupo, q.trim(), Number(page));
  }

  @Get("pares")
  listPares(@TenantCtx() c: TenantContext) {
    return this.pares.list(c);
  }

  @Post("pares/:id/decisao")
  @UseGuards(BusinessWriteGuard)
  decidePar(
    @TenantCtx() c: TenantContext,
    @Param("id", ParseUUIDPipe) id: string,
    @Body() d: ParDto,
  ) {
    return this.pares.decide(c, id, d.same);
  }

  @Post("pares/:id/desfazer")
  @UseGuards(BusinessWriteGuard)
  undoPar(@TenantCtx() c: TenantContext, @Param("id", ParseUUIDPipe) id: string) {
    return this.pares.undo(c, id);
  }

  @Post("vincular")
  @UseGuards(BusinessWriteGuard)
  link(@TenantCtx() c: TenantContext, @ViewerEmail() email: string, @Body() d: VincularDto) {
    return this.tela.link(c, email, d.leadId, { ...d.bid, distinctFrom: d.distinctFrom });
  }

  @Get(":id")
  detail(@TenantCtx() c: TenantContext, @Param("id", ParseUUIDPipe) id: string) {
    return this.tela.detail(c, id);
  }

  @Post(":id/decisao")
  @UseGuards(BusinessWriteGuard)
  decide(
    @TenantCtx() c: TenantContext,
    @Param("id", ParseUUIDPipe) id: string,
    @Body() d: DecisaoDto,
  ) {
    return this.tela.decide(c, id, d.sequence, d.accept);
  }

  @Post(":id/ciencia")
  @UseGuards(BusinessWriteGuard)
  ack(@TenantCtx() c: TenantContext, @Param("id", ParseUUIDPipe) id: string, @Body() d: VersaoDto) {
    return this.tela.acknowledge(c, id, d.sequence);
  }

  @Post(":id/data")
  @UseGuards(BusinessWriteGuard)
  setDate(
    @TenantCtx() c: TenantContext,
    @Param("id", ParseUUIDPipe) id: string,
    @Body() d: DataDto,
  ) {
    return this.tela.setDate(c, id, d.sequence, d.kind, d.date);
  }

  @Post(":id/separar")
  @UseGuards(BusinessWriteGuard)
  separate(
    @TenantCtx() c: TenantContext,
    @Param("id", ParseUUIDPipe) id: string,
    @Body() d: SepararDto,
  ) {
    return this.tela.separate(c, id, d);
  }

  @Post(":id/pdf")
  @UseGuards(BusinessWriteGuard)
  copy(@TenantCtx() c: TenantContext, @Param("id", ParseUUIDPipe) id: string, @Body() d: PdfDto) {
    return this.files.copy(c, id, d);
  }
}
