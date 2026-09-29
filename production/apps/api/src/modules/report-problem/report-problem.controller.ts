import { BadRequestException, Controller, Inject, Post, Req, UseGuards } from "@nestjs/common";
import { ApiBearerAuth, ApiOperation, ApiTags } from "@nestjs/swagger";
import type { FastifyRequest } from "fastify";
import type { Kysely } from "kysely";
import type { Database, TenantContext } from "db";
import { KYSELY_DB } from "../../db/db.module.js";
import { JwtAuthGuard } from "../identity/infrastructure/jwt-auth.guard.js";
import { TenantCtx } from "../identity/infrastructure/tenant-context.decorator.js";
import { readFieldsAndUpload } from "../shared/multipart-upload.js";
import { ReportProblemService } from "./report-problem.service.js";
import type { ReportProblemResponseDto } from "./dto/report-problem-response.dto.js";

/**
 * `POST /report-problem` — o front chama ESTA rota, nunca o CMSaaS direto (o navegador NUNCA
 * toca a chave da instalação). DIVERGE de `DocumentsController.upload`/
 * `OpportunityMessagingController` (que levam texto por query string ao lado do arquivo): aqui
 * `description`/`pageUrl`/`context` vêm como CAMPOS do CORPO multipart, lidos com o arquivo
 * numa só passada por `readFieldsAndUpload` (achado de segurança — `description` é texto livre
 * digitado por um humano, e por query string vaza em log de acesso, log de proxy e histórico do
 * navegador ANTES de a redação de `redact-secrets` rodar). Arquivo OPCIONAL (a descrição
 * sozinha já é um relato válido).
 *
 * `JwtAuthGuard` sozinho (sem guard de permissão): reportar um problema não é uma ação de
 * negócio do CRM, é um canal de suporte aberto a qualquer usuário autenticado da instalação.
 */
@ApiTags("report-problem")
@Controller("report-problem")
export class ReportProblemController {
  constructor(
    @Inject(ReportProblemService) private readonly reportProblem: ReportProblemService,
    // Só para `readUploads` resolver o teto de upload da organização (mesmo padrão de
    // `OpportunityMessagingController`) — o resto da leitura/escrita do relato é da service.
    @Inject(KYSELY_DB) private readonly db: Kysely<Database>,
  ) {}

  @Post()
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth()
  @ApiOperation({
    summary:
      "Envia um relato de problema ao CMSaaS (com anexo opcional); devolve só o código de confirmação",
  })
  async report(
    @TenantCtx() tenantContext: TenantContext,
    @Req() request: FastifyRequest,
  ): Promise<ReportProblemResponseDto> {
    // `readUploads` só recusa por allowlist/tamanho aqui (perfil "imagem" já cobre png/jpeg/
    // webp/pdf, mais frouxo que o necessário); a allowlist FINAL e mais estrita do CMSaaS
    // (só png/jpeg/webp, por conteúdo) é conferida de novo no transporte (PEÇA 2), que é quem
    // sabe o que o CMSaaS de fato aceita — defesa em profundidade, não duplicação por acidente.
    const { fields, upload } = await readFieldsAndUpload(
      request,
      this.db,
      tenantContext,
      ["description", "pageUrl", "context"] as const,
      "imagem",
    );

    if (!fields.description || !fields.description.trim()) {
      throw new BadRequestException("descrição do problema é obrigatória");
    }

    let context: Record<string, unknown> | undefined;
    if (fields.context) {
      try {
        context = JSON.parse(fields.context) as Record<string, unknown>;
      } catch {
        throw new BadRequestException("contexto do relato não é um JSON válido");
      }
    }

    return this.reportProblem.report(tenantContext, {
      description: fields.description,
      pageUrl: fields.pageUrl,
      context,
      attachment: upload
        ? {
            fileName: upload.fileName,
            declaredMimeType: upload.declaredMimeType,
            data: upload.data,
          }
        : undefined,
    });
  }
}
