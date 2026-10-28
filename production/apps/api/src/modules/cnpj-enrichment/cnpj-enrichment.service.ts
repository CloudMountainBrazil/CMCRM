import {
  BadGatewayException,
  BadRequestException,
  Injectable,
  Logger,
  NotFoundException,
} from "@nestjs/common";
import { randomUUID } from "node:crypto";
import { Inject } from "@nestjs/common";
import { withTenant, resolveCmsaasApiKey, type Database, type TenantContext } from "db";
import { Kysely } from "kysely";
import { ConfigService } from "@nestjs/config";
import { KYSELY_DB } from "../../db/db.module.js";
import { requireEnv } from "../../config/require-env.js";
import { buildStorageKey, putObject } from "../documents/storage/filesystem-storage.js";
import { CnpjOcrTemporalClientService } from "./cnpj-ocr-temporal-client.service.js";
import {
  fetchCnpjFromBrasilApi,
  CnpjLookupNotFoundError,
  CnpjLookupUpstreamError,
} from "./brasilapi.client.js";
import { extractPdfFullText } from "./pdf-cnpj-extractor.js";
import { extractCnpjFromImage } from "./vision-cnpj-extractor.js";
import { findCnpjCandidateInText, isValidCnpj, normalizeCnpj } from "./cnpj.util.js";
import type { CnpjEnrichmentResult } from "./cnpj-enrichment.types.js";

const IMAGE_MIME_TYPES = new Set(["image/jpeg", "image/jpg", "image/png", "image/webp"]);

export interface CnpjExtractionResult {
  cnpj: string;
  enrichment: CnpjEnrichmentResult;
}

/** Fase 2 (doc 14 §2 item 13) — resposta imediata do upload de IMAGEM com organização: o job real roda no Temporal. */
export interface CnpjExtractionJobDto {
  runId: string;
  status: "processando";
}

/** Estado de um job de OCR, lido de `ai_runs` (a mesma linha que registra o custo real da extração). */
export interface CnpjExtractionStatusDto {
  runId: string;
  status: "processando" | "concluido" | "sem_resultado" | "falha";
  cnpj: string | null;
  enrichment: CnpjEnrichmentResult | null;
  errorMessage: string | null;
}

function getStorageRoot(): string {
  const root = process.env.FILESYSTEM_STORAGE_ROOT;
  if (!root) throw new Error("FILESYSTEM_STORAGE_ROOT não configurado");
  return root;
}

/**
 * Dona real do fluxo de enriquecimento por CNPJ (doc 12 Fase 15) — usada tanto pelo bootstrap
 * de organização (`OrganizationsService.bootstrap`) quanto pela criação de Empresa do CRM
 * (`CompaniesService.create`), e exposta também via `CnpjEnrichmentController` para o
 * preview em tempo real do frontend (digitação/upload) nos dois cadastros.
 */
@Injectable()
export class CnpjEnrichmentService {
  private readonly logger = new Logger(CnpjEnrichmentService.name);

  constructor(
    @Inject(KYSELY_DB) private readonly db: Kysely<Database>,
    @Inject(CnpjOcrTemporalClientService)
    private readonly ocrTemporal: CnpjOcrTemporalClientService,
    @Inject(ConfigService) private readonly config: ConfigService,
  ) {}

  /**
   * Fase 2 (doc 14 §2 item 13) — inicia a extração de CNPJ por OCR **fora do request HTTP**.
   *
   * Grava o arquivo no storage do tenant, cria a linha de `ai_runs` que vai carregar o custo
   * real da extração, dispara o workflow e devolve o `runId` na hora. Nada de esperar 30
   * segundos com a conexão aberta: quem acompanha é `getExtractionStatus`.
   */
  async startAsyncImageExtraction(
    tenantContext: TenantContext,
    mimeType: string,
    buffer: Buffer,
  ): Promise<CnpjExtractionJobDto> {
    if (!IMAGE_MIME_TYPES.has(mimeType)) {
      throw new BadRequestException(
        `tipo de arquivo não suportado para extração por imagem: ${mimeType} (envie JPEG/PNG/WebP)`,
      );
    }

    const runId = randomUUID();
    const storageKey = buildStorageKey("cnpj-ocr", runId);
    await putObject(getStorageRoot(), {
      organizationId: tenantContext.organizationId,
      key: storageKey,
      data: buffer,
      declaredMimeType: mimeType,
    });

    await withTenant(this.db, tenantContext, (trx) =>
      trx
        .insertInto("ai_runs")
        .values({
          id: runId,
          organization_id: tenantContext.organizationId,
          agent_key: "sistema:ocr-cnpj",
          trigger_type: "manual",
          mode: "real",
          target_type: "cnpj-extraction",
          target_id: runId,
          input_snapshot: JSON.stringify({ mimeType, sizeBytes: buffer.length }),
          status: "em_execucao",
        })
        .execute(),
    );

    await this.ocrTemporal.startOcr({
      organizationId: tenantContext.organizationId,
      runId,
      storageKey,
      mimeType,
    });

    return { runId, status: "processando" };
  }

  /**
   * Estado real do job de OCR. O enriquecimento (BrasilAPI, gratuito) é feito aqui, na
   * consulta, e não no worker — assim o worker fica responsável só pela parte paga.
   */
  async getExtractionStatus(
    tenantContext: TenantContext,
    runId: string,
  ): Promise<CnpjExtractionStatusDto> {
    const run = await withTenant(this.db, tenantContext, (trx) =>
      trx
        .selectFrom("ai_runs")
        .select(["id", "status", "output", "error_message as errorMessage"])
        .where("id", "=", runId)
        .where("agent_key", "=", "sistema:ocr-cnpj")
        .executeTakeFirst(),
    );
    if (!run) throw new NotFoundException("extração de CNPJ não encontrada");

    const output = (run.output ?? {}) as { cnpj?: string | null };
    const cnpj = typeof output.cnpj === "string" ? output.cnpj : null;

    if (run.status === "em_execucao") {
      return { runId, status: "processando", cnpj: null, enrichment: null, errorMessage: null };
    }
    if (run.status === "concluido" && cnpj && isValidCnpj(cnpj)) {
      const normalized = normalizeCnpj(cnpj);
      return {
        runId,
        status: "concluido",
        cnpj: normalized,
        enrichment: await this.lookup(normalized, tenantContext.organizationId),
        errorMessage: null,
      };
    }
    if (run.status === "concluido" || run.status === "sem_resultado") {
      return {
        runId,
        status: "sem_resultado",
        cnpj: null,
        enrichment: null,
        errorMessage:
          "não foi possível identificar um CNPJ válido na imagem — tente uma foto mais nítida ou digite o CNPJ manualmente",
      };
    }
    return {
      runId,
      status: "falha",
      cnpj: null,
      enrichment: null,
      errorMessage: run.errorMessage ?? "falha ao extrair o CNPJ",
    };
  }

  /** Fail-fast real (dígito verificador) antes de qualquer chamada externa — nunca gasta uma consulta com CNPJ obviamente inválido. */
  async lookup(rawCnpj: string, organizationId?: string | null): Promise<CnpjEnrichmentResult> {
    const digits = normalizeCnpj(rawCnpj);
    if (!isValidCnpj(digits))
      throw new BadRequestException("CNPJ inválido (dígito verificador não confere)");

    try {
      return await fetchCnpjFromBrasilApi(digits, { organizationId: organizationId ?? null });
    } catch (err) {
      if (err instanceof CnpjLookupNotFoundError) throw new NotFoundException(err.message);
      if (err instanceof CnpjLookupUpstreamError) throw new BadGatewayException(err.message);
      throw err;
    }
  }

  /**
   * Enriquecimento "melhor esforço" — usado pelos dois cadastros reais (bootstrap/empresa)
   * DEPOIS de o CNPJ já ter sido aceito no formulário: uma falha aqui NUNCA bloqueia a
   * criação do tenant/empresa (mesma disciplina de "produto funciona com integração
   * indisponível", doc 00 §5 regra 9) — só resulta em colunas de enriquecimento nulas,
   * registrado em log real, nunca em erro silencioso disfarçado de sucesso.
   */
  async tryEnrich(
    rawCnpj: string | null | undefined,
    organizationId?: string | null,
  ): Promise<CnpjEnrichmentResult | null> {
    if (!rawCnpj) return null;
    const digits = normalizeCnpj(rawCnpj);
    if (!isValidCnpj(digits)) return null;
    try {
      return await fetchCnpjFromBrasilApi(digits, { organizationId: organizationId ?? null });
    } catch (err) {
      this.logger.warn(
        `enriquecimento de CNPJ ${digits} falhou (não bloqueia o cadastro): ${err instanceof Error ? err.message : String(err)}`,
      );
      return null;
    }
  }

  /**
   * Extração real do CNPJ a partir de um documento enviado (cartão CNPJ/comprovante).
   *
   * ⚠ **Caminho SÍNCRONO, restrito ao wizard de Setup** desde a Fase 2 do plano de produção
   * (doc 14 §2 item 13). Para PDF ele continua sendo o caminho normal de todo mundo: a
   * extração é determinística (texto do próprio PDF, regex) e não custa nada nem chama IA.
   * Para IMAGEM há OCR pago, e aí este caminho só é usado quando ainda NÃO existe organização
   * — o wizard de Setup roda antes da primeira organização existir, então não há tenant para
   * registrar custo em `ai_runs` nem sessão para acompanhar um job assíncrono. Com organização
   * (todo o uso no CRM), quem manda é `startAsyncImageExtraction` + Temporal.
   */
  async extractFromDocument(mimeType: string, buffer: Buffer): Promise<CnpjExtractionResult> {
    let candidate: string | null;

    if (mimeType === "application/pdf") {
      const text = await extractPdfFullText(buffer);
      candidate = findCnpjCandidateInText(text);
      if (!candidate) {
        throw new BadRequestException(
          "não foi possível ler um CNPJ válido no texto do PDF — tente uma foto nítida do documento ou digite o CNPJ manualmente",
        );
      }
    } else if (IMAGE_MIME_TYPES.has(mimeType)) {
      // Fase 4 do doc 14 (D11) — a chave de plataforma (`OPENAI_API_KEY`) saiu daqui: a chamada
      // passou a ir pelo ai-proxy do CMSaaS, com a MESMA credencial da instalação que o resto do
      // produto usa (`resolveCmsaasApiKey`, banco cifrado, sem cache). D16: síncrono, porque há
      // uma pessoa parada no wizard de Setup — falha vira mensagem legível, nunca exceção crua.
      const { apiKey } = await resolveCmsaasApiKey(this.db);
      if (!apiKey)
        throw new BadGatewayException(
          "extração de CNPJ por imagem indisponível (a chave da instalação no CMSaaS não está configurada) — digite o CNPJ manualmente",
        );
      const baseUrl = requireEnv(this.config, "CMSAAS_BASE_URL");
      let extracted: string | null;
      try {
        extracted = await extractCnpjFromImage(
          { baseUrl, apiKey, natureza: "sincrono" },
          buffer,
          mimeType,
        );
      } catch (erro) {
        throw new BadGatewayException(
          `extração de CNPJ por imagem indisponível (${erro instanceof Error ? erro.message : String(erro)}) — digite o CNPJ manualmente`,
        );
      }
      if (!extracted || !isValidCnpj(extracted)) {
        throw new BadRequestException(
          "não foi possível identificar um CNPJ válido na imagem — tente uma foto mais nítida ou digite o CNPJ manualmente",
        );
      }
      candidate = normalizeCnpj(extracted);
    } else {
      throw new BadRequestException(
        `tipo de arquivo não suportado para extração de CNPJ: ${mimeType} (envie PDF ou imagem JPEG/PNG/WebP)`,
      );
    }

    const enrichment = await this.lookup(candidate);
    return { cnpj: candidate, enrichment };
  }
}
