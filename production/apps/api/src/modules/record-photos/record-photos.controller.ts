import {
  BadRequestException,
  Controller,
  Delete,
  Get,
  Inject,
  Param,
  ParseEnumPipe,
  ParseUUIDPipe,
  Post,
  Query,
  Req,
  Res,
  UseGuards,
} from "@nestjs/common";
import { ApiBearerAuth, ApiOperation, ApiTags } from "@nestjs/swagger";
import type { TenantContext } from "db";
import type { FastifyReply, FastifyRequest } from "fastify";
import { JwtAuthGuard } from "../identity/infrastructure/jwt-auth.guard.js";
import { TenantCtx } from "../identity/infrastructure/tenant-context.decorator.js";
import { ViewerEmail } from "../identity/infrastructure/viewer-email.decorator.js";
import { BusinessWriteGuard } from "../permissions/business-write.guard.js";
import { FOTO_MAX_BYTES, prepararFoto } from "./photo-image.js";
import { RecordPhotosService, TIPOS_COM_FOTO, type TipoComFoto } from "./record-photos.service.js";

const TipoPipe = new ParseEnumPipe(Object.fromEntries(TIPOS_COM_FOTO.map((t) => [t, t])));

async function arquivoEnviado(request: FastifyRequest): Promise<Buffer> {
  const recusa = "envie a foto como arquivo (JPG, PNG ou WebP de até 10 MB)";
  if (!request.isMultipart()) throw new BadRequestException(recusa);
  const arquivo = await request.file({ limits: { fileSize: FOTO_MAX_BYTES, files: 1 } });
  if (!arquivo) throw new BadRequestException(recusa);
  try {
    return await arquivo.toBuffer();
  } catch {
    throw new BadRequestException(recusa);
  }
}

@ApiTags("record-photos")
@Controller("record-photos")
export class RecordPhotosController {
  constructor(@Inject(RecordPhotosService) private readonly photos: RecordPhotosService) {}

  @Post("check")
  @UseGuards(JwtAuthGuard, BusinessWriteGuard)
  @ApiBearerAuth()
  @ApiOperation({ summary: "Confere uma foto antes de criar o cadastro; nada é gravado." })
  async check(@Req() request: FastifyRequest) {
    await prepararFoto(await arquivoEnviado(request));
    return { ok: true };
  }

  @Get(":tipo/:id")
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth()
  @ApiOperation({ summary: "Foto do cadastro (?size=thumb); 204 quando não há." })
  async read(
    @TenantCtx() tenantContext: TenantContext,
    @ViewerEmail() viewerEmail: string,
    @Param("tipo", TipoPipe) tipo: TipoComFoto,
    @Param("id", ParseUUIDPipe) id: string,
    @Query("size") size: string | undefined,
    @Res() reply: FastifyReply,
  ) {
    const foto = await this.photos.ler(
      tenantContext,
      viewerEmail,
      tipo,
      id,
      size === "thumb" ? "thumb" : "full",
    );
    reply.header("Cache-Control", "private, no-store");
    if (!foto) return reply.status(204).send();
    return reply.header("Content-Type", "image/jpeg").send(foto);
  }

  @Post(":tipo/:id")
  @UseGuards(JwtAuthGuard, BusinessWriteGuard)
  @ApiBearerAuth()
  @ApiOperation({ summary: "Envia ou troca a foto; arquivo inválido mantém a anterior." })
  async write(
    @TenantCtx() tenantContext: TenantContext,
    @ViewerEmail() viewerEmail: string,
    @Param("tipo", TipoPipe) tipo: TipoComFoto,
    @Param("id", ParseUUIDPipe) id: string,
    @Req() request: FastifyRequest,
  ) {
    await this.photos.gravar(tenantContext, viewerEmail, tipo, id, await arquivoEnviado(request));
    return { ok: true };
  }

  @Delete(":tipo/:id")
  @UseGuards(JwtAuthGuard, BusinessWriteGuard)
  @ApiBearerAuth()
  @ApiOperation({ summary: "Remove a foto do cadastro." })
  async remove(
    @TenantCtx() tenantContext: TenantContext,
    @ViewerEmail() viewerEmail: string,
    @Param("tipo", TipoPipe) tipo: TipoComFoto,
    @Param("id", ParseUUIDPipe) id: string,
  ) {
    await this.photos.remover(tenantContext, viewerEmail, tipo, id);
    return { ok: true };
  }
}
