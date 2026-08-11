import {
  BadGatewayException,
  BadRequestException,
  Injectable,
  Logger,
  NotFoundException,
} from "@nestjs/common";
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

/**
 * Dona real do fluxo de enriquecimento por CNPJ (doc 12 Fase 15) — usada tanto pelo bootstrap
 * de organização (`OrganizationsService.bootstrap`) quanto pela criação de Empresa do CRM
 * (`CompaniesService.create`), e exposta também via `CnpjEnrichmentController` para o
 * preview em tempo real do frontend (digitação/upload) nos dois cadastros.
 */
@Injectable()
export class CnpjEnrichmentService {
  private readonly logger = new Logger(CnpjEnrichmentService.name);

  /** Fail-fast real (dígito verificador) antes de qualquer chamada externa — nunca gasta uma consulta com CNPJ obviamente inválido. */
  async lookup(rawCnpj: string): Promise<CnpjEnrichmentResult> {
    const digits = normalizeCnpj(rawCnpj);
    if (!isValidCnpj(digits))
      throw new BadRequestException("CNPJ inválido (dígito verificador não confere)");

    try {
      return await fetchCnpjFromBrasilApi(digits);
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
  async tryEnrich(rawCnpj: string | null | undefined): Promise<CnpjEnrichmentResult | null> {
    if (!rawCnpj) return null;
    const digits = normalizeCnpj(rawCnpj);
    if (!isValidCnpj(digits)) return null;
    try {
      return await fetchCnpjFromBrasilApi(digits);
    } catch (err) {
      this.logger.warn(
        `enriquecimento de CNPJ ${digits} falhou (não bloqueia o cadastro): ${err instanceof Error ? err.message : String(err)}`,
      );
      return null;
    }
  }

  /**
   * Extração real do CNPJ a partir de um documento enviado (cartão CNPJ/comprovante) — via
   * texto real do PDF (determinístico, sem custo) quando disponível, ou via OCR de visão da
   * OpenAI para imagem (`extractCnpjFromImage`). Devolve o CNPJ extraído JÁ enriquecido
   * (poupa o frontend de uma segunda chamada).
   */
  async extractFromDocument(mimeType: string, buffer: Buffer): Promise<CnpjExtractionResult> {
    let candidate: string | null = null;

    if (mimeType === "application/pdf") {
      const text = await extractPdfFullText(buffer);
      candidate = findCnpjCandidateInText(text);
      if (!candidate) {
        throw new BadRequestException(
          "não foi possível ler um CNPJ válido no texto do PDF — tente uma foto nítida do documento ou digite o CNPJ manualmente",
        );
      }
    } else if (IMAGE_MIME_TYPES.has(mimeType)) {
      const apiKey = process.env.OPENAI_API_KEY;
      if (!apiKey)
        throw new BadGatewayException(
          "extração de CNPJ por imagem indisponível (sem credencial de IA de plataforma configurada) — digite o CNPJ manualmente",
        );
      const extracted = await extractCnpjFromImage(apiKey, buffer, mimeType);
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
