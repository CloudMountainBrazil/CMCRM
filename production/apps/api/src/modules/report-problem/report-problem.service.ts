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

/** Acima disto o relato é recusado aqui, antes de qualquer envio. */
const LIMITE = {
  descricao: 5_000,
  contexto: 10_000,
  endereco: 2_000,
  anexoBytes: 8 * 1024 * 1024,
};

/** Tira `?…` e `#…` de qualquer URL dentro do texto: é onde moram token, busca e dado de pessoa. */
const semParametros = (texto: string) =>
  texto.replace(/\b(https?:\/\/[^\s?#"'<>]+)[?#][^\s"'<>]*/gi, "$1");

function limparUrls(valor: unknown): unknown {
  if (typeof valor === "string") return semParametros(valor);
  if (Array.isArray(valor)) return valor.map(limparUrls);
  if (valor !== null && typeof valor === "object") {
    return Object.fromEntries(Object.entries(valor).map(([k, v]) => [k, limparUrls(v)]));
  }
  return valor;
}

function conferirLimites(input: ReportProblemInput): void {
  const passou = (o: string, limite: string) => {
    throw new BadRequestException(`${o} passa do limite de ${limite}`);
  };
  if (input.description.length > LIMITE.descricao)
    passou("a descrição", `${LIMITE.descricao} caracteres`);
  if (JSON.stringify(input.context ?? {}).length > LIMITE.contexto)
    passou("o contexto", `${LIMITE.contexto} caracteres`);
  if ((input.pageUrl?.length ?? 0) > LIMITE.endereco)
    passou("o endereço da página", `${LIMITE.endereco} caracteres`);
  if ((input.attachment?.data.length ?? 0) > LIMITE.anexoBytes) passou("o anexo", "8 MB");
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
    conferirLimites(input);
    const description = redactFreeText(semParametros(input.description));
    // `input.context` vem de `JSON.parse` no controller, sem lista de chaves permitidas — um
    // cliente pode mandar, por fora da UI (ex.: curl direto na rota), `{ organizationId: "org-B" }`
    // tentando atribuir o relato a outra organização. Por isso o spread do cliente vem PRIMEIRO
    // e a identidade do servidor (`tenantContext`) é escrita DEPOIS, por cima: não importa o que
    // `input.context` contenha, `organizationId`/`userId` SEMPRE saem do TenantContext, nunca da
    // entrada do usuário. (`pageUrl` não é identidade — mantido do input por conveniência.)
    const context = redactStructuredFields({
      ...(limparUrls(input.context ?? {}) as Record<string, unknown>),
      pageUrl: input.pageUrl?.split(/[?#]/)[0] ?? null,
      organizationId: tenantContext.organizationId,
      userId: tenantContext.actorUserId ?? tenantContext.userId ?? null,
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
