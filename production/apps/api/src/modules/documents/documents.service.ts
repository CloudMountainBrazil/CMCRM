import { createHash, randomUUID } from "node:crypto";
import {
  BadRequestException,
  ForbiddenException,
  ConflictException,
  Inject,
  Injectable,
  NotFoundException,
  UnprocessableEntityException,
} from "@nestjs/common";
import { sql, type Kysely, type Transaction } from "kysely";
import { withTenant, type Database, type TenantContext, arquivoLiberado } from "db";
import { KYSELY_DB } from "../../db/db.module.js";
import { CompaniesService } from "../companies/companies.service.js";
import { OpportunitiesService } from "../opportunities/opportunities.service.js";
import { LeadsService } from "../leads/leads.service.js";
import {
  putObject,
  getSignedUrl,
  buildStorageKey,
  readStoredObject,
} from "./storage/filesystem-storage.js";
import { detectMimeType, SIGNATURE_MIME_TYPES } from "./storage/mime.js";
import { DocumentsTemporalClientService } from "./documents-temporal-client.service.js";
import type { UpdateDocumentDto } from "./dto/update-document.dto.js";
import { assertNotArchived, assertOrgAdminForUnarchive } from "../permissions/archive.js";
import { resolveDocumentRowCondition } from "./document-scope.js";
import { dispatchDocument, dispatchLease } from "./document-dispatch.js";

interface ViewerScope {
  userId: string;
  role: string;
  profileSlug: string | null;
  /** Migration 0122: `legacy` vê a organização; `own` (e sem perfil) só o próprio. */
  dataScope: "legacy" | "own";
  teamId: string | null;
}

const DETAIL_COLUMNS = [
  "documents.id",
  "documents.file_name as fileName",
  "documents.declared_mime_type as declaredMimeType",
  "documents.detected_mime_type as detectedMimeType",
  "documents.size_bytes as sizeBytes",
  "documents.checksum_sha256 as checksumSha256",
  "documents.status",
  "documents.scan_verdict as scanVerdict",
  "documents.num_pages as numPages",
  "documents.num_chunks as numChunks",
  "documents.embedded_chunks as embeddedChunks",
  "documents.total_embedding_cost_usd as totalEmbeddingCostUsd",
  "documents.error_message as errorMessage",
  "documents.company_id as companyId",
  "company.name as companyName",
  "documents.opportunity_id as opportunityId",
  "opportunity.name as opportunityName",
  "documents.uploaded_by_user_id as uploadedByUserId",
  "uploader.name as uploadedByUserName",
  "documents.created_at as createdAt",
  "documents.updated_at as updatedAt",
  "documents.archived_at as archivedAt",
] as const;

function getStorageRoot(): string {
  const root = process.env.FILESYSTEM_STORAGE_ROOT;
  if (!root) throw new Error("FILESYSTEM_STORAGE_ROOT ausente (copiar .env.example para .env)");
  return root;
}

function getHmacSecret(): string {
  return process.env.SIGNED_URL_HMAC_SECRET ?? "dev-only-change-me";
}

/**
 * Dona de `documents`/`document_chunks` (doc 10 §2 item 3, Fase 6). Storage real (filesystem,
 * ADR 0010 §4.1) + processamento real (scan/extração/chunking/embeddings) delegado ao
 * Temporal (`DocumentsTemporalClientService`) — este service só faz a gravação local rápida e
 * a leitura/escopo, nunca chama ClamAV/OpenAI diretamente (isso é responsabilidade da
 * activity, doc 10 §3 "backend-first"). Vínculos com empresa/oportunidade validados chamando o
 * SERVIÇO do módulo dono, nunca SELECT direto (doc 10 §2 item 3).
 */
function assertLiberado(doc: { status: string; scanVerdict: string | null }): void {
  if (arquivoLiberado(doc)) return;
  if (doc.status === "infectado" || doc.scanVerdict === "infected")
    throw new ForbiddenException("download bloqueado — o arquivo foi reprovado no scan de vírus");
  throw new ForbiddenException(
    "download bloqueado — a verificação de segurança não foi concluída com aprovação",
  );
}

const ANALISAVEL = /\.(pdf|png|jpe?g|webp|docx?|xlsx?|txt|csv|md)$/i;

@Injectable()
export class DocumentsService {
  constructor(
    @Inject(KYSELY_DB) private readonly db: Kysely<Database>,
    @Inject(CompaniesService) private readonly companies: CompaniesService,
    @Inject(OpportunitiesService) private readonly opportunities: OpportunitiesService,
    @Inject(DocumentsTemporalClientService)
    private readonly temporal: DocumentsTemporalClientService,
    @Inject(LeadsService) private readonly leads: LeadsService,
  ) {}

  private async resolveViewer(trx: Transaction<Database>, email: string): Promise<ViewerScope> {
    const user = await trx
      .selectFrom("users")
      .leftJoin("permission_profiles", "permission_profiles.id", "users.permission_profile_id")
      .select([
        "users.id",
        "users.role",
        "users.team_id as teamId",
        "permission_profiles.slug as profileSlug",
        "permission_profiles.data_scope as dataScope",
      ])
      .where("users.email", "=", email)
      .executeTakeFirst();
    if (!user) throw new ForbiddenException("usuário autenticado não encontrado na organização");
    return {
      userId: user.id,
      role: user.role,
      profileSlug: user.profileSlug ?? null,
      dataScope: user.dataScope ?? "own",
      teamId: user.teamId,
    };
  }

  /** Recorte por posse DIRETA (`uploaded_by_user_id`) — mesmo padrão de `activities`/`tasks` (Fase 4), sem dado real para escopar por vínculo de equipe ainda. */
  private async resolveScopeCondition(trx: Transaction<Database>, viewer: ViewerScope) {
    return resolveDocumentRowCondition(trx, viewer);
  }

  private selectDetail(trx: Transaction<Database>, id?: string) {
    let builder = trx
      .selectFrom("documents")
      .leftJoin("companies as company", "company.id", "documents.company_id")
      .leftJoin("opportunities as opportunity", "opportunity.id", "documents.opportunity_id")
      .leftJoin("users as uploader", "uploader.id", "documents.uploaded_by_user_id")
      .select(DETAIL_COLUMNS);
    if (id) builder = builder.where("documents.id", "=", id);
    return builder;
  }

  async list(
    tenantContext: TenantContext,
    viewerEmail: string,
    filter: {
      companyId?: string;
      opportunityId?: string;
      leadId?: string;
      /** D-ARQUIVAR (decisão do dono, 09/11/2026) — default esconde documento arquivado. */
      includeArchived?: boolean;
    },
  ) {
    return withTenant(this.db, tenantContext, async (trx) => {
      const viewer = await this.resolveViewer(trx, viewerEmail);
      // Rascunho não confirmado não é documento da organização: aparece só na tela de rascunhos.
      let builder = this.selectDetail(trx).where(
        sql<boolean>`(documents.draft_state is null or documents.draft_state = 'criada')`,
      );
      const scopeCondition = await this.resolveScopeCondition(trx, viewer);
      if (scopeCondition) builder = builder.where(scopeCondition);
      if (!filter.includeArchived) builder = builder.where("documents.archived_at", "is", null);
      if (filter.companyId) builder = builder.where("documents.company_id", "=", filter.companyId);
      if (filter.opportunityId)
        builder = builder.where("documents.opportunity_id", "=", filter.opportunityId);
      if (filter.leadId) builder = builder.where("documents.lead_id", "=", filter.leadId);
      return builder.orderBy("documents.created_at", "desc").limit(200).execute();
    });
  }

  async findById(tenantContext: TenantContext, viewerEmail: string, id: string) {
    return withTenant(this.db, tenantContext, async (trx) => {
      const viewer = await this.resolveViewer(trx, viewerEmail);
      let builder = this.selectDetail(trx, id);
      const scopeCondition = await this.resolveScopeCondition(trx, viewer);
      if (scopeCondition) builder = builder.where(scopeCondition);
      const document = await builder.executeTakeFirst();
      if (!document) throw new NotFoundException("documento não encontrado");
      return document;
    });
  }

  private async assertCompanyRef(
    tenantContext: TenantContext,
    viewerEmail: string,
    companyId: string,
  ) {
    try {
      await this.companies.findById(tenantContext, companyId, viewerEmail);
    } catch {
      throw new BadRequestException("empresa inválida");
    }
    await withTenant(this.db, tenantContext, (trx) =>
      assertNotArchived(trx, "companies", companyId, "a empresa"),
    );
  }

  /**
   * D-ARQUIVAR (decisão do dono, 09/11/2026) — `documents` não tinha nenhum `PATCH` até aqui
   * (só `POST`/`GET`); este método existe só para o campo `archived` (sem rota `DELETE`,
   * mesmo padrão das outras 8 tabelas). `true` arquiva sem condição; `false` desarquiva,
   * restrito ao Administrador da Organização.
   */
  async update(
    tenantContext: TenantContext,
    viewerEmail: string,
    id: string,
    dto: UpdateDocumentDto,
  ) {
    return withTenant(this.db, tenantContext, async (trx) => {
      const viewer = await this.resolveViewer(trx, viewerEmail);
      let existingBuilder = trx
        .selectFrom("documents")
        .select(["id", "archived_at as archivedAt"])
        .where("id", "=", id);
      const scopeCondition = await this.resolveScopeCondition(trx, viewer);
      if (scopeCondition) existingBuilder = existingBuilder.where(scopeCondition);
      const existing = await existingBuilder.executeTakeFirst();
      if (!existing) throw new NotFoundException("documento não encontrado");

      if (dto.archived === false && existing.archivedAt) {
        await assertOrgAdminForUnarchive(trx, viewerEmail);
      }

      await trx
        .updateTable("documents")
        .set({
          ...(dto.archived !== undefined
            ? { archived_at: dto.archived ? new Date().toISOString() : null }
            : {}),
        })
        .where("id", "=", id)
        .execute();

      return this.selectDetail(trx, id).executeTakeFirstOrThrow();
    });
  }

  private async assertOpportunityRef(
    tenantContext: TenantContext,
    viewerEmail: string,
    opportunityId: string,
  ) {
    try {
      await this.opportunities.findById(tenantContext, viewerEmail, opportunityId);
    } catch {
      throw new BadRequestException("oportunidade inválida");
    }
  }

  /** Anexo no lead: mesma visibilidade do lead; depois de convertido, o anexo vai na oportunidade. */
  private async assertLeadRef(tenantContext: TenantContext, viewerEmail: string, leadId: string) {
    let lead: { status: string };
    try {
      lead = await this.leads.findById(tenantContext, viewerEmail, leadId);
    } catch {
      throw new BadRequestException("lead inválido");
    }
    if (lead.status === "convertido") {
      throw new BadRequestException("lead já convertido: anexe o arquivo na oportunidade");
    }
  }

  /**
   * Upload real: valida FK cross-módulo, grava em disco (checksum/MIME reais calculados na
   * gravação — nunca confiados do chamador, doc 06 §12.3), insere o registro `enviado` e
   * inicia o workflow real de processamento (scan → extração → chunking → embeddings). Limite
   * de tamanho já foi aplicado em `readUploads()` (multipart-upload.ts), contra o teto por
   * organização/plataforma — o chamador (`documents.controller.ts`) só chega aqui com um
   * arquivo que já passou por aquele limite; achado 23/09/2026: este service tinha um segundo
   * teto próprio, `10 * 1024 * 1024`, mais estreito e nunca atualizado quando o teto de
   * negócio subiu para 25MB — rejeitava em silêncio qualquer arquivo entre 10 e 25MB mesmo com
   * a tela e o resto da API já tratando esse tamanho como válido.
   */
  async upload(
    tenantContext: TenantContext,
    viewerEmail: string,
    input: {
      fileName: string;
      declaredMimeType: string;
      data: Buffer;
      companyId?: string;
      opportunityId?: string;
      leadId?: string;
      /** F07: arquivo que abre um rascunho privado de oportunidade, sem vínculo nenhum. */
      draft?: boolean;
      /** R4-3-005: só `MeetingRecordService`, depois de conferir o acesso à reunião. */
      meetingId?: string;
    },
  ) {
    if (input.data.length === 0) throw new BadRequestException("arquivo vazio");
    if (input.companyId) await this.assertCompanyRef(tenantContext, viewerEmail, input.companyId);
    if (input.opportunityId)
      await this.assertOpportunityRef(tenantContext, viewerEmail, input.opportunityId);

    if (input.leadId) await this.assertLeadRef(tenantContext, viewerEmail, input.leadId);

    const documentId = randomUUID();
    // CMCRM-P3-003 (Fase 3, segurança — Alto): `input.fileName` é o `filename` cru do
    // multipart (header `Content-Disposition`, 100% controlado pelo cliente) -- usá-lo como
    // segmento de path permitia `../<outroDocumentId>/arquivo` sobrescrever um documento já
    // escaneado de OUTRO registro, servindo conteúdo malicioso sob o veredito de antivírus
    // dele (mesma classe de bug já corrigida no caminho IMAP, `imap-sync.ts`, nunca
    // propagada para cá). Chave derivada só de identificadores gerados pelo servidor (ver
    // `buildStorageKey`); o nome original do arquivo continua preservado na coluna
    // `file_name` para exibição.
    // CMCRM-031 (QA E2E 08/11/2026): ate aqui a deteccao por magic bytes so rodava no WORKER
    // do Temporal, depois da API ja ter respondido 201 e do documento ja estar listado -- a
    // divergencia entre declarado e detectado nunca virava recusa, virava falha de activity
    // (texto em ingles vazando pra tela). Verificar aqui, ANTES de gravar em disco ou criar o
    // registro, so para os tipos de assinatura forte (pdf/png/jpeg/wav/executavel): os demais
    // tipos aceitos (docx/xlsx/csv/txt/zip...) nao tem assinatura confiavel em detectMimeType
    // e cairiam no fallback generico, que geraria falso positivo.
    const detectedMimeType = detectMimeType(input.data);
    if (SIGNATURE_MIME_TYPES.has(detectedMimeType) && detectedMimeType !== input.declaredMimeType) {
      throw new UnprocessableEntityException(
        `o conteúdo de "${input.fileName}" não corresponde ao tipo declarado ` +
          `(detectado: ${detectedMimeType}, declarado: ${input.declaredMimeType})`,
      );
    }

    if (input.draft && !ANALISAVEL.test(input.fileName)) {
      throw new UnprocessableEntityException(
        "Use PDF, imagem PNG, JPEG ou WebP, Word, Excel, TXT, CSV ou Markdown.",
      );
    }

    const storageKey = buildStorageKey("documents", documentId);
    const checksum = createHash("sha256").update(input.data).digest("hex");

    const { document, isNew } = await withTenant(this.db, tenantContext, async (trx) => {
      const viewer = await this.resolveViewer(trx, viewerEmail);
      const existingId = await this.findSameDelivery(trx, tenantContext, viewer, checksum, input);
      if (existingId) {
        const existing = await this.selectDetail(trx, existingId).executeTakeFirstOrThrow();
        return { document: existing, isNew: false };
      }
      const meta = await putObject(getStorageRoot(), {
        organizationId: tenantContext.organizationId,
        key: storageKey,
        data: input.data,
        declaredMimeType: input.declaredMimeType,
      });
      await trx
        .insertInto("documents")
        .values({
          id: documentId,
          organization_id: tenantContext.organizationId,
          company_id: input.companyId ?? null,
          opportunity_id: input.opportunityId ?? null,
          lead_id: input.leadId ?? null,
          meeting_id: input.meetingId ?? null,
          file_name: input.fileName,
          storage_key: storageKey,
          declared_mime_type: input.declaredMimeType,
          detected_mime_type: meta.detectedMimeType,
          size_bytes: meta.sizeBytes,
          checksum_sha256: meta.checksumSha256,
          status: "processando",
          draft_state: input.draft ? "analisando" : null,
          dispatch_due_at: dispatchLease(),
          uploaded_by_user_id: viewer.userId,
        })
        .execute();
      const inserted = await this.selectDetail(trx, documentId).executeTakeFirstOrThrow();
      return { document: inserted, isNew: true };
    });

    if (isNew) {
      await dispatchDocument(this.temporal, {
        organizationId: tenantContext.organizationId,
        documentId,
        storageKey,
      });
    }

    return document;
  }

  /**
   * A mesma entrega repetida (clique duplo, reenvio depois de queda) devolve o documento que já
   * existe: mesmo conteúdo, mesmo autor e mesmo vínculo. A trava vale até o fim da transação, para
   * duas entregas simultâneas não passarem juntas. Documento que falhou pode ser enviado de novo.
   */
  private async findSameDelivery(
    trx: Transaction<Database>,
    tenantContext: TenantContext,
    viewer: ViewerScope,
    checksum: string,
    target: {
      companyId?: string;
      opportunityId?: string;
      leadId?: string;
      meetingId?: string;
      draft?: boolean;
    },
  ): Promise<string | undefined> {
    const key = [
      tenantContext.organizationId,
      viewer.userId,
      checksum,
      target.companyId,
      target.opportunityId,
      target.leadId,
      target.draft ? "rascunho" : "",
      target.meetingId,
    ].join(":");
    await sql`select pg_advisory_xact_lock(hashtextextended(${key}, 0))`.execute(trx);
    const found = await trx
      .selectFrom("documents")
      .select("id")
      .where("checksum_sha256", "=", checksum)
      .where("uploaded_by_user_id", "=", viewer.userId)
      .where(sql<boolean>`company_id is not distinct from ${target.companyId ?? null}`)
      .where(sql<boolean>`opportunity_id is not distinct from ${target.opportunityId ?? null}`)
      .where(sql<boolean>`lead_id is not distinct from ${target.leadId ?? null}`)
      .where(sql<boolean>`meeting_id is not distinct from ${target.meetingId ?? null}`)
      .where("status", "in", ["processando", "processado"])
      .where("archived_at", "is", null)
      .where(
        target.draft
          ? sql<boolean>`draft_state in ('analisando','revisao','manual')`
          : sql<boolean>`draft_state is null`,
      )
      .executeTakeFirst();
    return found?.id;
  }

  /** URL assinada com expiração (doc 06 §12.3) — nunca uma URL pública permanente. */
  async getDownloadUrl(tenantContext: TenantContext, viewerEmail: string, id: string) {
    // findById aplica o escopo de visibilidade real (404 se fora do escopo do perfil) antes
    // de gerar a URL assinada — resultado descartado de propósito, só a checagem importa aqui.
    await this.findById(tenantContext, viewerEmail, id);
    const doc = await withTenant(this.db, tenantContext, (trx) =>
      trx
        .selectFrom("documents")
        .select(["storage_key as storageKey", "status", "scan_verdict as scanVerdict"])
        .where("id", "=", id)
        .executeTakeFirstOrThrow(),
    );
    // A-C-07 (SEGINFO; dono 06/12/2026) e A08: em análise, reprovado ou com erro não se baixa.
    assertLiberado(doc);
    return getSignedUrl(getStorageRoot(), getHmacSecret(), {
      organizationId: tenantContext.organizationId,
      key: doc.storageKey,
      expiresInSeconds: 300,
    });
  }

  /**
   * F07/A08: o arquivo em si. Exige o mesmo acesso da ficha, a aprovação do antivírus e que os
   * bytes no disco sejam os que foram recebidos e varridos.
   */
  async download(tenantContext: TenantContext, viewerEmail: string, id: string) {
    await this.findById(tenantContext, viewerEmail, id);
    const doc = await withTenant(this.db, tenantContext, (trx) =>
      trx
        .selectFrom("documents")
        .select([
          "storage_key as storageKey",
          "file_name as fileName",
          "checksum_sha256 as checksum",
          "status",
          "scan_verdict as scanVerdict",
        ])
        .where("id", "=", id)
        .executeTakeFirstOrThrow(),
    );
    assertLiberado(doc);
    const data = await readStoredObject(
      getStorageRoot(),
      tenantContext.organizationId,
      doc.storageKey,
    ).catch(() => null);
    if (!data || createHash("sha256").update(data).digest("hex") !== doc.checksum)
      throw new ConflictException("o arquivo mudou ou não está disponível no armazenamento");
    return { fileName: doc.fileName, data };
  }
}
