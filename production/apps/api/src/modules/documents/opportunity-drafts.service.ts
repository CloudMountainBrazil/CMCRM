import { createHash } from "node:crypto";
import {
  BadRequestException,
  ConflictException,
  Inject,
  Injectable,
  NotFoundException,
} from "@nestjs/common";
import { ApiProperty } from "@nestjs/swagger";
import {
  Equals,
  IsUUID,
  IsArray,
  ArrayMaxSize,
  IsDateString,
  IsInt,
  IsOptional,
  IsString,
  Matches,
  MaxLength,
  Min,
} from "class-validator";
import { sql, type Kysely, type Transaction } from "kysely";
import { arquivoLiberado, withTenant, type Database, type TenantContext } from "db";
import { KYSELY_DB } from "../../db/db.module.js";
import { isValidCnpj, normalizeCnpj } from "../cnpj-enrichment/cnpj.util.js";
import { resolveCompanyReadCondition } from "../permissions/row-scope.js";
import { resolveOpportunityViewer } from "../permissions/opportunity-scope.js";
import { CreateOpportunityDto } from "../opportunities/dto/create-opportunity.dto.js";
import { OpportunitiesService } from "../opportunities/opportunities.service.js";
import { parecidosComLead } from "../radar/semelhantes.js";
import { readStoredObject } from "./storage/filesystem-storage.js";

const DATA = /^(?:\d{4}-\d{2}-\d{2})?$/;
const REVISAO_MUDOU =
  "A revisão mudou ou o arquivo foi bloqueado. Reabra a análise antes de continuar.";

export class SaveReviewDto {
  @ApiProperty() @Matches(/^[a-f0-9]{64}$/) checksumSha256!: string;
  @ApiProperty() @IsInt() @Min(0) version!: number;
  @ApiProperty() @IsString() @MaxLength(500) name!: string;
  @ApiProperty() @IsString() @MaxLength(64) value!: string;
  @ApiProperty() @IsString() @MaxLength(6000) description!: string;
  @ApiProperty() @IsString() @MaxLength(160) procurementModality!: string;
  @ApiProperty() @IsString() @MaxLength(160) procurementSubtype!: string;
  @ApiProperty() @Matches(DATA) deadline!: string;
  @ApiProperty() @Matches(DATA) expectedCloseDate!: string;
}

export class ConfirmDraftDto extends CreateOpportunityDto {
  @ApiProperty({ required: false }) @IsOptional() @IsInt() @Min(0) reviewVersion?: number;
  @ApiProperty({ enum: [true] }) @Equals(true) confirmed!: true;
  @ApiProperty() @Matches(/^[a-f0-9]{64}$/) checksumSha256!: string;
  @ApiProperty({ required: false }) @IsOptional() @IsString() @MaxLength(6000) description?: string;
  @ApiProperty({ required: false })
  @IsOptional()
  @IsDateString({ strict: true })
  @Matches(/^\d{4}-\d{2}-\d{2}$/)
  deadline?: string;
  @ApiProperty({ required: false })
  @IsOptional()
  @IsString()
  @MaxLength(160)
  procurementModality?: string;
  @ApiProperty({ required: false })
  @IsOptional()
  @IsString()
  @MaxLength(160)
  procurementSubtype?: string;
  /** Licitações parecidas que a pessoa conferiu e declarou serem outras. */
  @ApiProperty({ required: false })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(20)
  @IsUUID(undefined, { each: true })
  distinctFrom?: string[];
}

/** Impressão do pedido de confirmação: a mesma confirmação repetida devolve a mesma oportunidade. */
function receipt(dto: ConfirmDraftDto) {
  const entries = Object.entries(dto)
    .filter(([, value]) => value !== undefined)
    .map(([key, value]) => [
      key,
      key === "customFields" && value
        ? Object.entries(value as object).sort(([a], [b]) => a.localeCompare(b))
        : value,
    ])
    .sort(([a], [b]) => String(a).localeCompare(String(b)));
  return createHash("sha256").update(JSON.stringify(entries)).digest("hex");
}

function accessibleCompanies(
  trx: Transaction<Database>,
  scope: Awaited<ReturnType<typeof resolveCompanyReadCondition>>,
) {
  let query = trx
    .selectFrom("companies")
    .select(["id", "name", "tax_id"])
    .where("archived_at", "is", null);
  if (scope) query = query.where(scope);
  return query;
}

function cnpjSugerido(fields: unknown) {
  const value = (fields as { cnpj?: unknown } | null)?.cnpj;
  return typeof value === "string" && isValidCnpj(value) ? normalizeCnpj(value) : null;
}

/** F07: o próprio documento é o rascunho. Só o autor o vê, e nada nasce antes da confirmação. */
@Injectable()
export class OpportunityDraftsService {
  constructor(
    @Inject(KYSELY_DB) private readonly db: Kysely<Database>,
    @Inject(OpportunitiesService) private readonly opportunities: OpportunitiesService,
  ) {}

  /** A revisão é privada por RLS: a transação precisa saber quem é o autor. */
  private async comoAutor<T>(
    context: TenantContext,
    email: string,
    fn: (trx: Transaction<Database>, userId: string) => Promise<T>,
  ): Promise<T> {
    const viewer = await withTenant(this.db, context, (trx) =>
      resolveOpportunityViewer(trx, email),
    );
    return withTenant(this.db, { ...context, actorUserId: viewer.userId }, (trx) =>
      fn(trx, viewer.userId),
    );
  }

  async list(context: TenantContext, email: string, id?: string) {
    return this.comoAutor(context, email, async (trx, userId) => {
      let query = trx
        .selectFrom("documents")
        .select([
          "id",
          "file_name as fileName",
          "checksum_sha256 as checksumSha256",
          "created_at as createdAt",
          "draft_state as state",
          "status",
          "draft_fields as fields",
          sql<unknown>`(select jsonb_build_object('version', version, 'edits', edits)
            from document_reviews where document_id = documents.id
            and checksum = documents.checksum_sha256 and documents.scan_verdict = 'clean')`.as(
            "review",
          ),
          "error_message as note",
        ])
        .where("uploaded_by_user_id", "=", userId)
        .where("draft_state", "in", ["analisando", "revisao", "manual"])
        .where("archived_at", "is", null);
      if (id) query = query.where("id", "=", id);
      const rows = await query.orderBy("created_at", "desc").limit(50).execute();
      const cnpjs = rows.map((row) => cnpjSugerido(row.fields)).filter((v): v is string => !!v);
      const matches = cnpjs.length
        ? await accessibleCompanies(trx, await resolveCompanyReadCondition(trx, email))
            .where(sql<string>`regexp_replace(companies.tax_id, '[^0-9]', '', 'g')`, "in", [
              ...new Set(cnpjs),
            ])
            .execute()
        : [];
      return rows.map((row) => {
        const cnpj = cnpjSugerido(row.fields);
        const same = matches.filter((c) => c.tax_id && normalizeCnpj(c.tax_id) === cnpj);
        const company = cnpj && same.length === 1 ? same[0]! : null;
        return { ...row, matchedCompany: company ? { id: company.id, name: company.name } : null };
      });
    });
  }

  async review(context: TenantContext, email: string, id: string, dto: SaveReviewDto) {
    return this.comoAutor(context, email, async (trx, userId) => {
      const { version, checksumSha256, ...fields } = dto;
      const doc = await trx
        .selectFrom("documents")
        .select(["organization_id", "status", "scan_verdict", "checksum_sha256"])
        .where("id", "=", id)
        .where("uploaded_by_user_id", "=", userId)
        .where("draft_state", "in", ["revisao", "manual"])
        .where("archived_at", "is", null)
        .forUpdate()
        .executeTakeFirst();
      if (!doc) throw new NotFoundException("Rascunho não encontrado.");
      if (
        !arquivoLiberado({ status: doc.status, scanVerdict: doc.scan_verdict }) ||
        doc.status !== "processado" ||
        doc.checksum_sha256 !== checksumSha256
      )
        throw new ConflictException(REVISAO_MUDOU);
      const edits = JSON.stringify(fields);
      const saved = await sql<{ version: number }>`
        insert into document_reviews(document_id, organization_id, author_id, checksum, edits, version)
        select ${id}::uuid, ${doc.organization_id}::uuid, ${userId}::uuid, ${checksumSha256}, ${edits}::jsonb, 1
        where ${version}::int = 0 or exists(select 1 from document_reviews where document_id = ${id}::uuid)
        on conflict (document_id) do update set edits = excluded.edits, saved_at = now(),
          version = case when document_reviews.edits = excluded.edits then document_reviews.version
                    else document_reviews.version + 1 end
        where document_reviews.checksum = excluded.checksum and (document_reviews.version = ${version}::int
          or (document_reviews.version = ${version}::int + 1 and document_reviews.edits = excluded.edits))
        returning version`.execute(trx);
      if (!saved.rows[0]) throw new ConflictException(REVISAO_MUDOU);
      return saved.rows[0];
    });
  }

  async confirm(context: TenantContext, email: string, id: string, dto: ConfirmDraftDto) {
    if (dto.confirmed !== true || !dto.name?.trim())
      throw new BadRequestException("Revise o nome e confirme os dados.");
    const digest = receipt(dto);
    const done = await this.comoAutor(context, email, async (trx, userId) => {
      const doc = await trx
        .selectFrom("documents")
        .select([
          "storage_key",
          "status",
          "scan_verdict",
          "checksum_sha256",
          "opportunity_id",
          "draft_state",
          "draft_receipt",
        ])
        .where("id", "=", id)
        .where("uploaded_by_user_id", "=", userId)
        .where("draft_state", "is not", null)
        .where("archived_at", "is", null)
        .forUpdate()
        .executeTakeFirst();
      if (!doc) throw new NotFoundException("Rascunho não encontrado.");
      if (doc.draft_state === "criada") {
        if (!doc.opportunity_id || doc.draft_receipt !== digest)
          throw new ConflictException(
            "Este arquivo já originou uma oportunidade. Consulte o histórico.",
          );
        return { repetida: doc.opportunity_id };
      }
      if (
        !["revisao", "manual"].includes(doc.draft_state ?? "") ||
        doc.status !== "processado" ||
        doc.scan_verdict !== "clean" ||
        doc.checksum_sha256 !== dto.checksumSha256
      )
        throw new ConflictException(
          "Arquivo indisponível ou alterado. Confira a análise e a versão.",
        );
      const review = await sql<{ version: number }>`
        select version from document_reviews where document_id = ${id}::uuid for update`.execute(
        trx,
      );
      if ((review.rows[0]?.version ?? 0) !== (dto.reviewVersion ?? 0))
        throw new ConflictException(REVISAO_MUDOU);
      await this.conferirBytes(context, doc.storage_key, dto.checksumSha256);
      const company = await accessibleCompanies(trx, await resolveCompanyReadCondition(trx, email))
        .where("id", "=", dto.companyId)
        .forUpdate()
        .executeTakeFirst();
      if (!company) throw new NotFoundException("Empresa não disponível para esta oportunidade.");

      // Arquivo de um edital que já tem lead: avisa antes de gravar; quem decide é a pessoa.
      const parecidas = await parecidosComLead(
        trx,
        context.organizationId,
        {
          orgao: company.name,
          cnpj: company.tax_id,
          ano: Number((dto.deadline ?? new Date().toISOString()).slice(0, 4)),
          objeto: dto.description?.trim() || dto.name,
          valor: dto.value ?? null,
          prazo: dto.deadline ?? null,
        },
        dto.distinctFrom,
      );
      if (parecidas.length)
        throw new ConflictException({
          code: "BID_SIMILAR",
          message: "Pode ser repetida: já existe um lead de uma licitação parecida. Confira antes.",
          candidates: parecidas,
        });
      const created = await this.opportunities.createInTransaction(trx, context, email, dto);
      const id2 = created.id as string;
      await trx
        .updateTable("opportunities")
        .set({
          description: dto.description?.trim() || null,
          deadline: dto.deadline ?? null,
          procurement_modality: dto.procurementModality?.trim() || null,
          procurement_subtype: dto.procurementSubtype?.trim() || null,
        })
        .where("id", "=", id2)
        .execute();
      // A revisão privada acaba aqui: o que vale é a oportunidade confirmada.
      await sql`delete from document_reviews where document_id = ${id}::uuid`.execute(trx);
      await trx
        .updateTable("documents")
        .set({
          company_id: dto.companyId,
          opportunity_id: id2,
          draft_state: "criada",
          draft_receipt: digest,
          draft_fields: null,
        })
        .where("id", "=", id)
        .execute();
      return { criada: id2 };
    });
    return this.opportunities.findById(context, email, done.repetida ?? done.criada!);
  }

  private async conferirBytes(context: TenantContext, key: string, checksum: string) {
    const root = process.env.FILESYSTEM_STORAGE_ROOT;
    if (!root) throw new Error("FILESYSTEM_STORAGE_ROOT ausente");
    const bytes = await readStoredObject(root, context.organizationId, key).catch(() => null);
    if (!bytes || createHash("sha256").update(bytes).digest("hex") !== checksum)
      throw new ConflictException(
        "O arquivo de origem mudou ou está indisponível. Confira a versão antes de continuar.",
      );
  }
}
