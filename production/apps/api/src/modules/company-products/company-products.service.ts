import { BadRequestException, Inject, Injectable, NotFoundException } from "@nestjs/common";
import type { Kysely, Transaction } from "kysely";
import { withTenant, type Database, type TenantContext } from "db";
import { KYSELY_DB } from "../../db/db.module.js";
import { CompaniesService } from "../companies/companies.service.js";
import { ProductsService } from "../products/products.service.js";
import type { CreateCompanyProductDto } from "./dto/create-company-product.dto.js";
import type { UpdateCompanyProductDto } from "./dto/update-company-product.dto.js";

const COLUMNS = [
  "company_products.id",
  "company_products.company_id as companyId",
  "company_products.product_id as productId",
  "products.code as productCode",
  "products.name as productName",
  "products.status as productStatus",
  "company_products.quantity",
  "company_products.estimated_price as estimatedPrice",
  "company_products.notes",
  "company_products.created_by_user_id as createdByUserId",
  "creator.name as createdByUserName",
  "company_products.created_at as createdAt",
  "company_products.updated_at as updatedAt",
] as const;

function selectItems(trx: Transaction<Database>) {
  return trx
    .selectFrom("company_products")
    .leftJoin("products", "products.id", "company_products.product_id")
    .leftJoin("users as creator", "creator.id", "company_products.created_by_user_id")
    .select(COLUMNS);
}

/**
 * Dona de `company_products` (F3 do programa CMCRM, migration 0080) — vínculo produto↔empresa,
 * puro registro/histórico de relacionamento (o prompt da F3 é explícito: NUNCA promove a
 * Proposta diretamente — proposta sempre nasce de uma oportunidade, ver
 * `OpportunityProductsService.promote`). `companyId` é sempre validado chamando
 * `CompaniesService.findById` (404 honesto, mesmo padrão de `StakeholdersService`), `productId`
 * chamando `ProductsService.findById` (400 na escrita — FK cross-módulo num corpo, mesmo padrão
 * de `ProposalsService.create`).
 */
@Injectable()
export class CompanyProductsService {
  constructor(
    @Inject(KYSELY_DB) private readonly db: Kysely<Database>,
    @Inject(CompaniesService) private readonly companies: CompaniesService,
    @Inject(ProductsService) private readonly products: ProductsService,
  ) {}

  private async assertCompanyExists(
    tenantContext: TenantContext,
    companyId: string | undefined,
    viewerEmail?: string,
    read = false,
  ): Promise<void> {
    if (!companyId) throw new BadRequestException("companyId é obrigatório");
    // `CompaniesService.findById` já lança `NotFoundException` (404 honesto) para empresa
    // inexistente ou fora do tenant — nada a converter aqui, diferente de `OpportunitiesService`.
    // CRM-L12: a listagem (aba Produtos da ficha) lê com o critério da lista; escrita só a própria.
    await this.companies.findById(tenantContext, companyId, viewerEmail, { read });
  }

  async list(tenantContext: TenantContext, companyId?: string, viewerEmail?: string) {
    await this.assertCompanyExists(tenantContext, companyId, viewerEmail, true);
    return withTenant(this.db, tenantContext, (trx) =>
      selectItems(trx)
        .where("company_products.company_id", "=", companyId!)
        .orderBy("company_products.created_at", "asc")
        .execute(),
    );
  }

  async create(
    tenantContext: TenantContext,
    companyId: string | undefined,
    createdByUserId: string | null,
    dto: CreateCompanyProductDto,
    viewerEmail?: string,
  ) {
    await this.assertCompanyExists(tenantContext, companyId, viewerEmail);
    let product;
    try {
      product = await this.products.findById(tenantContext, dto.productId);
    } catch {
      throw new BadRequestException("produto inválido");
    }
    const estimatedPrice = dto.estimatedPrice ?? Number(product.referencePrice);

    return withTenant(this.db, tenantContext, async (trx) => {
      const inserted = await trx
        .insertInto("company_products")
        .values({
          organization_id: tenantContext.organizationId,
          company_id: companyId!,
          product_id: dto.productId,
          quantity: dto.quantity ?? 1,
          estimated_price: estimatedPrice,
          notes: dto.notes ?? null,
          created_by_user_id: createdByUserId,
        })
        .returning(["id"])
        .executeTakeFirstOrThrow();

      return selectItems(trx)
        .where("company_products.id", "=", inserted.id)
        .executeTakeFirstOrThrow();
    });
  }

  async update(
    tenantContext: TenantContext,
    companyId: string | undefined,
    id: string,
    dto: UpdateCompanyProductDto,
    viewerEmail?: string,
  ) {
    await this.assertCompanyExists(tenantContext, companyId, viewerEmail);
    return withTenant(this.db, tenantContext, async (trx) => {
      const existing = await trx
        .selectFrom("company_products")
        .select(["id"])
        .where("id", "=", id)
        .where("company_id", "=", companyId!)
        .executeTakeFirst();
      if (!existing) throw new NotFoundException("vínculo não encontrado");

      await trx
        .updateTable("company_products")
        .set({
          ...(dto.quantity !== undefined ? { quantity: dto.quantity } : {}),
          ...(dto.estimatedPrice !== undefined ? { estimated_price: dto.estimatedPrice } : {}),
          ...(dto.notes !== undefined ? { notes: dto.notes } : {}),
        })
        .where("id", "=", id)
        .execute();

      return selectItems(trx).where("company_products.id", "=", id).executeTakeFirstOrThrow();
    });
  }

  /**
   * Achado real da F2 (`StakeholdersService.remove`): todo `DELETE` deste repo devolve corpo
   * JSON, nunca vazio/204 — o client do frontend (`apps/web/src/api/client.ts`) chama
   * `response.json()` fora do caso 204 e um 200 com corpo vazio quebra o parse com erro
   * genérico, mascarando o sucesso real.
   */
  async remove(
    tenantContext: TenantContext,
    companyId: string | undefined,
    id: string,
    viewerEmail?: string,
  ): Promise<{ removed: true }> {
    await this.assertCompanyExists(tenantContext, companyId, viewerEmail);
    return withTenant(this.db, tenantContext, async (trx) => {
      const existing = await trx
        .selectFrom("company_products")
        .select(["id"])
        .where("id", "=", id)
        .where("company_id", "=", companyId!)
        .executeTakeFirst();
      if (!existing) throw new NotFoundException("vínculo não encontrado");
      await trx.deleteFrom("company_products").where("id", "=", id).execute();
      return { removed: true };
    });
  }
}
