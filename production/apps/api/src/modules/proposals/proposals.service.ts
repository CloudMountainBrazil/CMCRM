import { BadRequestException, ForbiddenException, Inject, Injectable, NotFoundException } from "@nestjs/common";
import type { Kysely, Transaction } from "kysely";
import { sql } from "kysely";
import { withTenant, type Database, type TenantContext } from "db";
import { KYSELY_DB } from "../../db/db.module.js";
import { OpportunitiesService } from "../opportunities/opportunities.service.js";
import { ProductsService } from "../products/products.service.js";
import type { CreateProposalDto } from "./dto/create-proposal.dto.js";
import type { UpdateProposalDto } from "./dto/update-proposal.dto.js";

const LIST_COLUMNS = [
  "proposals.id",
  "proposals.opportunity_id as opportunityId",
  "proposals.version",
  "proposals.status",
  "proposals.currency",
  "proposals.total_value as totalValue",
  "proposals.valid_until as validUntil",
  "proposals.conditions",
  "proposals.responsible_user_id as responsibleUserId",
  "responsible.name as responsibleUserName",
  "proposals.created_by_user_id as createdByUserId",
  "creator.name as createdByUserName",
  "proposals.sent_at as sentAt",
  "proposals.created_at as createdAt",
  "proposals.updated_at as updatedAt",
  sql<number>`(select count(*)::int from proposal_items where proposal_items.proposal_id = proposals.id)`.as("itemCount"),
] as const;

const ITEM_COLUMNS = [
  "proposal_items.id",
  "proposal_items.product_id as productId",
  "products.name as productName",
  "proposal_items.description",
  "proposal_items.quantity",
  "proposal_items.unit_price as unitPrice",
  "proposal_items.discount_percent as discountPercent",
  "proposal_items.line_total as lineTotal",
] as const;

/**
 * Dona de `proposals`/`proposal_items` (doc 10 §2 item 3). `opportunityId`/`productId` são
 * validados chamando o SERVIÇO do módulo dono (`OpportunitiesService.findById`/
 * `ProductsService.findById`, capturando `NotFoundException` e convertendo para 400) —
 * mesma regra reforçada desde a Fase 4, nunca um SELECT direto em `opportunities`/`products`.
 *
 * Recorte de visibilidade (doc 10 §3, prompt desta fase): proposta vive dependurada numa
 * oportunidade — não reinventa um recorte próprio (posse direta/equipe) para `proposals`;
 * herda o de `opportunities` chamando `OpportunitiesService.findById(tenantContext,
 * viewerEmail, opportunityId)` antes de listar/ler/criar — esse método já aplica RLS de
 * tenant E o recorte fino por perfil (`resolveScopeCondition`, Fase 3) e lança
 * `NotFoundException` se a oportunidade não existir, for de outro tenant OU estiver fora do
 * escopo do viewer, sem diferenciar (mesmo princípio de não vazar existência já usado em
 * todo o módulo `opportunities`).
 */
@Injectable()
export class ProposalsService {
  constructor(
    @Inject(KYSELY_DB) private readonly db: Kysely<Database>,
    @Inject(OpportunitiesService) private readonly opportunities: OpportunitiesService,
    @Inject(ProductsService) private readonly products: ProductsService,
  ) {}

  private async resolveViewer(trx: Transaction<Database>, email: string): Promise<{ userId: string }> {
    const user = await trx.selectFrom("users").select(["id"]).where("email", "=", email).executeTakeFirst();
    if (!user) throw new ForbiddenException("usuário autenticado não encontrado na organização");
    return { userId: user.id };
  }

  private async assertUserInOrg(trx: Transaction<Database>, userId: string) {
    const row = await trx.selectFrom("users").select("id").where("id", "=", userId).executeTakeFirst();
    if (!row) throw new BadRequestException("usuário inválido");
  }

  /** Validação de FK cross-módulo num corpo de escrita (`create`) — 400 real, mesmo padrão de `ActivitiesService.assertOpportunityRef`. */
  private async assertOpportunityAccess(tenantContext: TenantContext, viewerEmail: string, opportunityId: string) {
    try {
      return await this.opportunities.findById(tenantContext, viewerEmail, opportunityId);
    } catch {
      throw new BadRequestException("oportunidade inválida");
    }
  }

  /**
   * Achado de revisão de segurança (Fase 8, mesmo princípio do achado 8 da Fase 3, doc 10
   * §6 v1.5): `proposals` não tem recorte de visibilidade próprio — herda o de
   * `opportunities` inteiro. `listByOpportunity`/`findById` são operações de LEITURA por
   * referência, não validação de corpo de escrita — usam 404 (não 400), mesmo padrão de
   * não vazar existência já usado em todo o módulo `opportunities`/`activities`, em vez de
   * `assertOpportunityAccess` (400, reservado à validação de FK em `create`).
   */
  private async assertOpportunityReadAccess(tenantContext: TenantContext, viewerEmail: string, opportunityId: string) {
    try {
      return await this.opportunities.findById(tenantContext, viewerEmail, opportunityId);
    } catch {
      throw new NotFoundException("oportunidade não encontrada");
    }
  }

  private selectItems(trx: Transaction<Database>, proposalId: string) {
    return trx
      .selectFrom("proposal_items")
      .leftJoin("products", "products.id", "proposal_items.product_id")
      .select(ITEM_COLUMNS)
      .where("proposal_items.proposal_id", "=", proposalId)
      .orderBy("proposal_items.created_at", "asc");
  }

  private selectListBuilder(trx: Transaction<Database>) {
    return trx
      .selectFrom("proposals")
      .leftJoin("users as responsible", "responsible.id", "proposals.responsible_user_id")
      .leftJoin("users as creator", "creator.id", "proposals.created_by_user_id")
      .select(LIST_COLUMNS);
  }

  /** Propostas reais de uma oportunidade (aba "Propostas" da Oportunidade 360, doc 10 §3). */
  async listByOpportunity(tenantContext: TenantContext, viewerEmail: string, opportunityId?: string) {
    // Query param real, não validado pelo Nest por não ser DTO de corpo — sem isto, uma
    // chamada sem `?opportunityId=` cairia como `undefined` na query do Kysely e viraria um
    // 500 genérico (doc 00 §5 regra 7 proíbe), em vez de um 400 real e visível.
    if (!opportunityId) throw new BadRequestException("opportunityId é obrigatório");
    await this.assertOpportunityReadAccess(tenantContext, viewerEmail, opportunityId);
    return withTenant(this.db, tenantContext, (trx) =>
      this.selectListBuilder(trx).where("proposals.opportunity_id", "=", opportunityId).orderBy("proposals.version", "desc").execute(),
    );
  }

  async findById(tenantContext: TenantContext, viewerEmail: string, id: string) {
    const proposal = await withTenant(this.db, tenantContext, (trx) => this.selectListBuilder(trx).where("proposals.id", "=", id).executeTakeFirst());
    if (!proposal) throw new NotFoundException("proposta não encontrada");
    // Não vaza existência de uma proposta cuja oportunidade dona está fora do escopo do
    // viewer (mesmo princípio de `findById` de `opportunities`/`activities`).
    try {
      await this.opportunities.findById(tenantContext, viewerEmail, proposal.opportunityId);
    } catch {
      throw new NotFoundException("proposta não encontrada");
    }
    const items = await withTenant(this.db, tenantContext, (trx) => this.selectItems(trx, id).execute());
    return { ...proposal, items };
  }

  private buildLatestProposalSummary(version: number, status: string, currency: string, totalValue: number): string {
    const statusLabel: Record<string, string> = { rascunho: "Rascunho", enviada: "Enviada", aceita: "Aceita", recusada: "Recusada" };
    return `Proposta v${version} • ${statusLabel[status] ?? status} • ${currency} ${totalValue.toFixed(2)}`;
  }

  /**
   * Cria proposta real vinculada a uma oportunidade (doc 10 §3, critério central desta fase).
   * Cada item referencia um produto do catálogo (`ProductsService.findById`), mas grava uma
   * CÓPIA de `name`/`referencePrice` no momento da criação (`description`/`unit_price` em
   * `proposal_items`) — a proposta é uma fotografia no tempo, não um espelho ao vivo do
   * catálogo (mesmo racional do `on delete set null` da migration 0010).
   */
  async create(tenantContext: TenantContext, viewerEmail: string, dto: CreateProposalDto) {
    await this.assertOpportunityAccess(tenantContext, viewerEmail, dto.opportunityId);

    const resolvedItems = await Promise.all(
      dto.items.map(async (item) => {
        let product;
        try {
          product = await this.products.findById(tenantContext, item.productId);
        } catch {
          throw new BadRequestException("produto inválido");
        }
        const unitPrice = Number(product.referencePrice);
        const discountPercent = item.discountPercent ?? 0;
        const lineTotal = Math.round(item.quantity * unitPrice * (1 - discountPercent / 100) * 100) / 100;
        return {
          productId: item.productId,
          description: product.name,
          quantity: item.quantity,
          unitPrice,
          discountPercent,
          lineTotal,
        };
      }),
    );
    const totalValue = Math.round(resolvedItems.reduce((sum, item) => sum + item.lineTotal, 0) * 100) / 100;
    const currency = dto.currency ?? "BRL";

    const created = await withTenant(this.db, tenantContext, async (trx) => {
      const actor = await this.resolveViewer(trx, viewerEmail);
      if (dto.responsibleUserId) await this.assertUserInOrg(trx, dto.responsibleUserId);

      const existingCount = await trx
        .selectFrom("proposals")
        .select(sql<number>`count(*)::int`.as("count"))
        .where("opportunity_id", "=", dto.opportunityId)
        .executeTakeFirstOrThrow();
      const version = existingCount.count + 1;

      const insertedProposal = await trx
        .insertInto("proposals")
        .values({
          organization_id: tenantContext.organizationId,
          opportunity_id: dto.opportunityId,
          version,
          status: "rascunho",
          currency,
          total_value: totalValue,
          valid_until: dto.validUntil ?? null,
          conditions: dto.conditions ?? null,
          responsible_user_id: dto.responsibleUserId ?? null,
          created_by_user_id: actor.userId,
        })
        .returning(["id"])
        .executeTakeFirstOrThrow();

      await trx
        .insertInto("proposal_items")
        .values(
          resolvedItems.map((item) => ({
            organization_id: tenantContext.organizationId,
            proposal_id: insertedProposal.id,
            product_id: item.productId,
            description: item.description,
            quantity: item.quantity,
            unit_price: item.unitPrice,
            discount_percent: item.discountPercent,
            line_total: item.lineTotal,
          })),
        )
        .execute();

      return { id: insertedProposal.id, version };
    });

    // Cross-módulo via serviço dono (doc 10 §2 item 3), nunca UPDATE direto em `opportunities`
    // daqui — mantém `latestProposalSummary` (já lido pela aba "Visão geral") em sincronia
    // com a proposta real mais recente.
    await this.opportunities.update(tenantContext, viewerEmail, dto.opportunityId, {
      latestProposalSummary: this.buildLatestProposalSummary(created.version, "rascunho", currency, totalValue),
    });

    return this.findById(tenantContext, viewerEmail, created.id);
  }

  async update(tenantContext: TenantContext, viewerEmail: string, id: string, dto: UpdateProposalDto) {
    const existing = await this.findById(tenantContext, viewerEmail, id);

    await withTenant(this.db, tenantContext, async (trx) => {
      if (dto.responsibleUserId) await this.assertUserInOrg(trx, dto.responsibleUserId);
      await trx
        .updateTable("proposals")
        .set({
          ...(dto.status !== undefined ? { status: dto.status } : {}),
          ...(dto.status === "enviada" ? { sent_at: new Date().toISOString() } : {}),
          ...(dto.conditions !== undefined ? { conditions: dto.conditions } : {}),
          ...(dto.validUntil !== undefined ? { valid_until: dto.validUntil } : {}),
          ...(dto.responsibleUserId !== undefined ? { responsible_user_id: dto.responsibleUserId } : {}),
        })
        .where("id", "=", id)
        .execute();
    });

    const nextStatus = dto.status ?? existing.status;
    await this.opportunities.update(tenantContext, viewerEmail, existing.opportunityId, {
      latestProposalSummary: this.buildLatestProposalSummary(existing.version, nextStatus, existing.currency, Number(existing.totalValue)),
    });

    return this.findById(tenantContext, viewerEmail, id);
  }
}
