import {
  BadRequestException,
  Body,
  Controller,
  Get,
  Inject,
  Param,
  ParseUUIDPipe,
  Post,
  Req,
  UnauthorizedException,
  UseGuards,
  type RawBodyRequest,
} from "@nestjs/common";
import { ApiBearerAuth, ApiTags } from "@nestjs/swagger";
import { createHmac, timingSafeEqual } from "node:crypto";
import { plainToInstance, Type } from "class-transformer";
import {
  ArrayMaxSize,
  ArrayMinSize,
  ArrayUnique,
  IsArray,
  IsBoolean,
  IsEmail,
  IsFQDN,
  IsIn,
  IsInt,
  IsISO8601,
  IsObject,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  Max,
  MaxLength,
  Min,
  validateSync,
} from "class-validator";
import type { TenantContext } from "db";
import type { FastifyRequest } from "fastify";
import { TenantCtx } from "../identity/infrastructure/tenant-context.decorator.js";
import { JwtAuthGuard } from "../identity/infrastructure/jwt-auth.guard.js";
import { BusinessWriteGuard } from "../permissions/business-write.guard.js";
import { OrgAdminGuard } from "../permissions/org-admin.guard.js";
import { isValidCnpj } from "../cnpj-enrichment/cnpj.util.js";
import { SupplierService } from "./supplier.service.js";

/** Até 2 MiB de mensagem: os anexos chegam em base64 dentro do envelope assinado. */
export const LIMITE_DO_ENVELOPE = 3 * 1024 * 1024;

export const LIMITE_DO_CORPO = 20_000;

/** Texto limpo para leitura: sem marcas de imagem embutida, caracteres de controle ou buracos. */
export function textoLimpo(bruto: string | undefined): string | undefined {
  const t = (bruto ?? "")
    .replace(/\r\n?/g, "\n")
    .replace(/\[(?:cid|image|img):[^\]\n]*\]/gi, "")
    .replace(/[^\P{Cc}\n\t]/gu, "")
    .split("\n")
    .map((linha) => linha.trimEnd())
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim()
    .slice(0, LIMITE_DO_CORPO)
    // O corte pode partir um emoji ao meio; o banco recusa a metade solta.
    .replace(/\p{Cs}/gu, "\uFFFD");
  return t || undefined;
}

export const TIPOS_DE_EVENTO = [
  "convite",
  "prazo",
  "documentos",
  "suspensao",
  "cancelamento",
  "status",
] as const;

export class InboxDto {
  @IsEmail() @MaxLength(254) address!: string;
  @IsArray()
  @ArrayUnique()
  @ArrayMinSize(1)
  @ArrayMaxSize(30)
  @IsFQDN({}, { each: true })
  domains!: string[];
  @IsBoolean() enabled!: boolean;
}

/** Campos comerciais lidos da mensagem. Nada além disto é guardado. */
export class CamposDoPortal {
  @Matches(/^\d{14}$/) cnpj!: string;
  @Matches(/^[\p{L}\d._/-]{1,80}$/u) process!: string;
  @Matches(/^[\p{L}\d._/-]{1,40}$/u) lot!: string;
  @IsIn(TIPOS_DE_EVENTO) kind!: (typeof TIPOS_DE_EVENTO)[number];
  @Type(() => Number) @IsInt() @Min(1) @Max(2147483647) revision!: number;
  @IsString() @Matches(/^[^<>\p{Cc}@]{3,200}$/u) title!: string;
  @IsISO8601({ strict: true })
  @Matches(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d{1,6})?)?(?:Z|[-+]\d{2}:\d{2})$/)
  deadline!: string;
  @IsOptional() @Matches(/^[\p{L}\d._/-]{1,40}$/u) number?: string;
  @IsOptional() @IsString() @Matches(/^[^<>\p{Cc}@]{3,200}$/u) agency?: string;
}

/** O que o servidor de e-mail entrega. `domain` é o remetente que ELE autenticou (DMARC). */
export class Envelope {
  @IsString() @MaxLength(254) recipient!: string;
  @IsString() @MaxLength(253) domain!: string;
  @IsString() @MaxLength(253) senderDomain!: string;
  @Matches(/^[a-f0-9]{64}$/) messageHash!: string;
  @IsOptional() @IsObject() fields?: Record<string, unknown>;
  /** Parte de texto da mensagem. HTML, cabeçalhos e anexos não vêm. */
  @IsOptional() @IsString() @MaxLength(LIMITE_DO_CORPO) body?: string;
  @IsArray() @ArrayMaxSize(10) @IsString({ each: true }) attachments!: string[];
}

export class Decisao {
  @IsBoolean() approve!: boolean;
  /** Registrar direto numa oportunidade em aberto, sem criar lead. */
  @IsOptional() @IsUUID() opportunityId?: string;
}
export class Atribuicao {
  @IsUUID() ownerId!: string;
}

function valido<T extends object>(classe: new () => T, dado: unknown): T | null {
  if (!dado || typeof dado !== "object" || Array.isArray(dado)) return null;
  const x = plainToInstance(classe, dado);
  return validateSync(x, { whitelist: true, forbidNonWhitelisted: true }).length ? null : x;
}

export function camposValidos(dado: unknown): CamposDoPortal | null {
  const c = valido(CamposDoPortal, dado);
  return c &&
    c.title.trim().length >= 3 &&
    isValidCnpj(c.cnpj) &&
    !Number.isNaN(Date.parse(c.deadline))
    ? c
    : null;
}

/**
 * Autentica a ORGANIZAÇÃO pela assinatura antes de qualquer leitura do conteúdo. Depois confere só
 * a forma do envelope; os campos da mensagem são lidos mais adiante, por origem já aceita.
 */
export function abrirEnvelope(
  org: string,
  key: Buffer | null,
  raw: Buffer | undefined,
  stamp: unknown,
  signature: unknown,
): Envelope {
  if (
    !key ||
    !raw ||
    typeof stamp !== "string" ||
    !/^\d{10}$/.test(stamp) ||
    Math.abs(Date.now() / 1000 - Number(stamp)) > 300 ||
    typeof signature !== "string" ||
    !/^[a-f0-9]{64}$/.test(signature)
  )
    throw new UnauthorizedException();
  const digest = createHmac("sha256", key).update(`${org}.${stamp}.`).update(raw).digest();
  if (!timingSafeEqual(digest, Buffer.from(signature, "hex"))) throw new UnauthorizedException();
  let input: unknown;
  try {
    input = JSON.parse(raw.toString("utf8"));
  } catch {
    throw new BadRequestException("Envelope inválido.");
  }
  const envelope = valido(Envelope, input);
  if (!envelope) throw new BadRequestException("Envelope inválido.");
  return envelope;
}

@ApiTags("supplier-events")
@Controller("supplier-events")
export class SupplierController {
  constructor(@Inject(SupplierService) private readonly supplier: SupplierService) {}

  /** Sem sessão de usuário: quem autentica é a assinatura do conector da organização. */
  @Post("inbound/:org")
  async receive(
    @Param("org", ParseUUIDPipe) org: string,
    @Req() req: RawBodyRequest<FastifyRequest>,
  ) {
    const envelope = abrirEnvelope(
      org,
      await this.supplier.connectorKey(org),
      req.rawBody,
      req.headers["x-cm-timestamp"],
      req.headers["x-cm-signature"],
    );
    return this.supplier.receive(org, envelope);
  }

  @Get("inbox")
  @ApiBearerAuth()
  @UseGuards(JwtAuthGuard, OrgAdminGuard)
  inbox(@TenantCtx() c: TenantContext) {
    return this.supplier.inbox(c);
  }

  @Post("inbox")
  @ApiBearerAuth()
  @UseGuards(JwtAuthGuard, OrgAdminGuard)
  save(@TenantCtx() c: TenantContext, @Body() dto: InboxDto) {
    return this.supplier.save(c, dto);
  }

  @Post("inbox/key")
  @ApiBearerAuth()
  @UseGuards(JwtAuthGuard, OrgAdminGuard)
  newKey(@TenantCtx() c: TenantContext) {
    return this.supplier.newKey(c);
  }

  @Get()
  @ApiBearerAuth()
  @UseGuards(JwtAuthGuard, BusinessWriteGuard)
  list(@TenantCtx() c: TenantContext) {
    return this.supplier.list(c);
  }

  @Post(":id/decision")
  @ApiBearerAuth()
  @UseGuards(JwtAuthGuard, BusinessWriteGuard)
  decide(
    @TenantCtx() c: TenantContext,
    @Param("id", ParseUUIDPipe) id: string,
    @Body() dto: Decisao,
  ) {
    return this.supplier.decide(c, id, dto.approve, dto.opportunityId);
  }

  @Post(":id/assign")
  @ApiBearerAuth()
  @UseGuards(JwtAuthGuard, BusinessWriteGuard)
  assign(
    @TenantCtx() c: TenantContext,
    @Param("id", ParseUUIDPipe) id: string,
    @Body() dto: Atribuicao,
  ) {
    return this.supplier.assign(c, id, dto.ownerId);
  }
}
