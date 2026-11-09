import { BadRequestException, Inject, Injectable, NotFoundException } from "@nestjs/common";
import type { Kysely, Transaction } from "kysely";
import { withTenant, type Database, type TenantContext } from "db";
import { KYSELY_DB } from "../../db/db.module.js";
import type { CreateProductDto } from "./dto/create-product.dto.js";
import type { UpdateProductDto } from "./dto/update-product.dto.js";

const DETAIL_COLUMNS = [
  "id",
  "code",
  "name",
  "description",
  "category",
  "unit",
  "reference_price as referencePrice",
  "currency",
  "status",
  "tags",
  "created_at as createdAt",
  "updated_at as updatedAt",
] as const;

/**
 * Dona de `products` (doc 10 §2 item 3) — nenhum outro módulo consulta esta tabela direto;
 * `proposals` valida `productId` chamando `ProductsService.findById()`, nunca por SELECT
 * direto (mesma regra reforçada desde a Fase 4). Catálogo é visível à organização inteira
 * (sem recorte de posse por perfil — doc 01 não descreve escopo fino para "catálogo de
 * produtos", diferente de oportunidades/leads; não fabricado sem regra explícita, mesmo
 * princípio já usado nas Fases 1-4 para adiar recorte sem dado real para escopar contra).
 */
@Injectable()
export class ProductsService {
  constructor(@Inject(KYSELY_DB) private readonly db: Kysely<Database>) {}

  async list(tenantContext: TenantContext, status?: string) {
    return withTenant(this.db, tenantContext, async (trx) => {
      let builder = trx.selectFrom("products").select(DETAIL_COLUMNS);
      if (status) builder = builder.where("status", "=", status);
      return builder.orderBy("name", "asc").limit(500).execute();
    });
  }

  private selectDetail(trx: Transaction<Database>, id: string) {
    return trx.selectFrom("products").select(DETAIL_COLUMNS).where("id", "=", id);
  }

  async findById(tenantContext: TenantContext, id: string) {
    const product = await withTenant(this.db, tenantContext, (trx) =>
      this.selectDetail(trx, id).executeTakeFirst(),
    );
    if (!product) throw new NotFoundException("produto não encontrado");
    return product;
  }

  /**
   * `products_org_code_unique_idx` (migration 0010): 2 produtos com o mesmo `code` na mesma
   * organização violam a constraint real (`23505`) — capturado aqui e convertido em 400 real
   * e visível, nunca um 500 genérico (doc 00 §5 regra 7, mesmo tratamento já dado a erros de
   * integração externa não-HTTP na Fase 5).
   */
  async create(tenantContext: TenantContext, dto: CreateProductDto) {
    try {
      return await withTenant(this.db, tenantContext, async (trx) => {
        const inserted = await trx
          .insertInto("products")
          .values({
            organization_id: tenantContext.organizationId,
            code: dto.code,
            name: dto.name,
            description: dto.description ?? null,
            category: dto.category ?? null,
            unit: dto.unit ?? "unidade",
            reference_price: dto.referencePrice,
            currency: dto.currency ?? "BRL",
            status: dto.status ?? "ativo",
            tags: dto.tags ?? [],
          })
          .returning(["id"])
          .executeTakeFirstOrThrow();
        return this.selectDetail(trx, inserted.id).executeTakeFirstOrThrow();
      });
    } catch (error) {
      if (this.isUniqueCodeViolation(error)) {
        throw new BadRequestException(
          `já existe um produto com o código "${dto.code}" nesta organização`,
        );
      }
      throw error;
    }
  }

  async update(tenantContext: TenantContext, id: string, dto: UpdateProductDto) {
    try {
      return await withTenant(this.db, tenantContext, async (trx) => {
        const existing = await trx
          .selectFrom("products")
          .select(["id"])
          .where("id", "=", id)
          .executeTakeFirst();
        if (!existing) throw new NotFoundException("produto não encontrado");

        await trx
          .updateTable("products")
          .set({
            ...(dto.code !== undefined ? { code: dto.code } : {}),
            ...(dto.name !== undefined ? { name: dto.name } : {}),
            ...(dto.description !== undefined ? { description: dto.description } : {}),
            ...(dto.category !== undefined ? { category: dto.category } : {}),
            ...(dto.unit !== undefined ? { unit: dto.unit } : {}),
            ...(dto.referencePrice !== undefined ? { reference_price: dto.referencePrice } : {}),
            ...(dto.currency !== undefined ? { currency: dto.currency } : {}),
            ...(dto.status !== undefined ? { status: dto.status } : {}),
            ...(dto.tags !== undefined ? { tags: dto.tags } : {}),
          })
          .where("id", "=", id)
          .execute();

        return this.selectDetail(trx, id).executeTakeFirstOrThrow();
      });
    } catch (error) {
      if (this.isUniqueCodeViolation(error)) {
        throw new BadRequestException(
          `já existe um produto com o código "${dto.code}" nesta organização`,
        );
      }
      throw error;
    }
  }

  /**
   * U-CRMB-05 (QA F2, 08/11/2026, CMCRM-060) — "mesmo em uso por proposta" era exatamente o
   * que faltava dizer ANTES do clique: `proposal_items.product_id` usa `on delete set null`
   * (migration 0010), então remover não dá erro nem corrompe a proposta (cada item já tem
   * sua própria cópia de `description`/`unit_price`) — mas o VÍNCULO com o produto desaparece
   * em silêncio. `EditProductDialog.tsx` chama isto ao abrir a confirmação, para avisar
   * quando a remoção vai desfazer esse vínculo em propostas que já existem.
   */
  async usage(tenantContext: TenantContext, id: string) {
    return withTenant(this.db, tenantContext, async (trx) => {
      const existing = await trx
        .selectFrom("products")
        .select(["id"])
        .where("id", "=", id)
        .executeTakeFirst();
      if (!existing) throw new NotFoundException("produto não encontrado");
      const row = await trx
        .selectFrom("proposal_items")
        .select((eb) => eb.fn.count<string>("proposal_id").distinct().as("proposalCount"))
        .where("product_id", "=", id)
        .executeTakeFirstOrThrow();
      return { proposalCount: Number(row.proposalCount) };
    });
  }

  /**
   * `proposal_items.product_id` usa `on delete set null` (migration 0010) — apagar um
   * produto não corrompe propostas já criadas, cada item já guarda sua própria cópia de
   * `description`/`unit_price` no momento em que foi adicionado.
   */
  async remove(tenantContext: TenantContext, id: string) {
    return withTenant(this.db, tenantContext, async (trx) => {
      const existing = await trx
        .selectFrom("products")
        .select(["id"])
        .where("id", "=", id)
        .executeTakeFirst();
      if (!existing) throw new NotFoundException("produto não encontrado");
      await trx.deleteFrom("products").where("id", "=", id).execute();
      return { id };
    });
  }

  private isUniqueCodeViolation(error: unknown): boolean {
    return (
      typeof error === "object" &&
      error !== null &&
      "code" in error &&
      (error as { code?: string }).code === "23505"
    );
  }
}
