import { BadGatewayException, BadRequestException, Inject, Injectable } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import type { Kysely } from "kysely";
import { resolveCmsaasApiKey, type Database, type TenantContext } from "db";
import { KYSELY_DB } from "../../db/db.module.js";
import { requireEnv } from "../../config/require-env.js";
import { redactFreeText, redactStructuredFields } from "./redact-secrets.js";
import { sendCmsaasBugReport, type ScreenshotAttachment } from "./cmsaas-bug-report.client.js";
import type { ReportProblemResponseDto } from "./dto/report-problem-response.dto.js";

export interface ReportProblemInput {
  description: string;
  pageUrl?: string;
  /** Contexto livre do front (navegador, última resposta de erro etc.) — ainda não redigido. */
  context?: Record<string, unknown>;
  attachment?: ScreenshotAttachment;
}

/**
 * `report-problem` (B4a) — o usuário relata um problema de dentro do CMCRM; o relato tem de
 * chegar ao CMSaaS, que é quem atende. Esta service é o ÚNICO ponto que aplica a redação
 * (PEÇA 1) antes de entregar ao transporte (PEÇA 2, `cmsaas-bug-report.client.ts`) — a rota
 * (PEÇA 3) não fala com o CMSaaS diretamente, de propósito, para não existir um segundo
 * caminho que esqueça de redigir.
 *
 * Mesmo padrão de `CnpjEnrichmentService` para a chave da instalação: `resolveCmsaasApiKey`
 * (banco cifrado com fallback de `.env`, sem cache) + `BadGatewayException` quando ausente —
 * nunca uma segunda forma de ler a chave.
 */
@Injectable()
export class ReportProblemService {
  constructor(
    @Inject(KYSELY_DB) private readonly db: Kysely<Database>,
    @Inject(ConfigService) private readonly config: ConfigService,
  ) {}

  async report(
    tenantContext: TenantContext,
    input: ReportProblemInput,
  ): Promise<ReportProblemResponseDto> {
    const description = redactFreeText(input.description);
    // Contexto sempre inclui de onde veio o relato (organização/usuário) — dado do NOSSO lado,
    // nunca de entrada do usuário, então não some na redação por nome (nenhum dos dois é chave).
    const context = redactStructuredFields({
      pageUrl: input.pageUrl ?? null,
      organizationId: tenantContext.organizationId,
      userId: tenantContext.actorUserId ?? tenantContext.userId ?? null,
      ...input.context,
    }) as Record<string, unknown>;

    const { apiKey } = await resolveCmsaasApiKey(this.db);
    if (!apiKey) {
      throw new BadGatewayException(
        "envio do relato indisponível (a chave da instalação no CMSaaS não está configurada) — tente novamente mais tarde",
      );
    }
    const baseUrl = requireEnv(this.config, "CMSAAS_BASE_URL");

    const resultado = await sendCmsaasBugReport(
      { baseUrl, apiKey },
      { description, context, attachment: input.attachment },
    );

    if (!resultado.ok) {
      // 400 é recusa da ENTRADA do usuário (ex.: anexo fora da allowlist) — o resto (401/403/
      // rede) é falha de integração, que o front não pode consertar sozinho.
      if (resultado.httpStatus === 400) throw new BadRequestException(resultado.message);
      throw new BadGatewayException(resultado.message);
    }

    return { confirmationCode: resultado.confirmationCode };
  }
}
