import {
  ConflictException,
  BadRequestException,
  Inject,
  Injectable,
  NotFoundException,
} from "@nestjs/common";
import { sql, type Kysely, type Transaction } from "kysely";
import { withTenant, type Database, type TenantContext } from "db";
import { KYSELY_DB } from "../../db/db.module.js";
import { OpportunitiesService } from "../opportunities/opportunities.service.js";
import { ProductsService } from "../products/products.service.js";
import { ProposalsService } from "../proposals/proposals.service.js";
import { ValueTrailService, type LinhaDaTrilha } from "../value-trail/value-trail.service.js";
import type { CreateOpportunityProductDto } from "./dto/create-opportunity-product.dto.js";
import type { UpdateOpportunityProductDto } from "./dto/update-opportunity-product.dto.js";

/**
 * O BOM aprovado (C5, decisão do dono 24/09/2026) é a proposta que pela D21 já decidiu o VALOR
 * da oportunidade — nunca uma regra nova. `ValueTrailService.listarDaOportunidade` só grava
 * `source: "proposal"` quando a ingestão do PreSales (`presales-inbound.service.ts`, `VALOR_VALE`
 * + `tipoCarregaPreco`, privados daquele módulo) já confirmou que a proposta é comercial/
 * técnico-comercial E está num estado que vale preço — rascunho, em aprovação e rejeitada NUNCA
 * chegam a gravar essa linha. Por isso a escolha aqui é só "a linha `proposal` mais recente":
 * o filtro já foi aplicado antes de a linha existir, e repeti-lo aqui duplicaria a regra do D21
 * em dois lugares que podem divergir.
 *
 * `linhas` chega ordenada DESC por `occurredAt` (contrato de `listarDaOportunidade`) — a busca
 * não reordena, só filtra a origem.
 */
export function escolherPropostaAprovada(
  linhas: readonly Pick<LinhaDaTrilha, "source" | "proposalId">[],
): string | null {
  const linha = linhas.find((l) => l.source === "proposal" && l.proposalId);
  return linha?.proposalId ?? null;
}

const COLUMNS = [
  "opportunity_products.id",
  "opportunity_products.opportunity_id as opportunityId",
  "opportunity_products.product_id as productId",
  "products.code as productCode",
  "products.name as productName",
  "products.status as productStatus",
  "opportunity_products.quantity",
  "opportunity_products.estimated_price as estimatedPrice",
  "opportunity_products.notes",
  "opportunity_products.promoted_proposal_id as promotedProposalId",
  // CRM-FINAL2 D1: proposta do Pre-Sales é lida pela versão do Pre-Sales (a do CRM é só ordem).
  sql<
    number | null
  >`coalesce((select ppp.presales_version from presales_proposal_provenance ppp where ppp.proposal_id = proposals.id limit 1), proposals.version)`.as(
    "promotedProposalVersion",
  ),
  "proposals.status as promotedProposalStatus",
  "opportunity_products.promoted_at as promotedAt",
  "opportunity_products.created_by_user_id as createdByUserId",
  "creator.name as createdByUserName",
  "opportunity_products.created_at as createdAt",
  "opportunity_products.updated_at as updatedAt",
] as const;

function selectItems(trx: Transaction<Database>) {
  return trx
    .selectFrom("opportunity_products")
    .leftJoin("products", "products.id", "opportunity_products.product_id")
    .leftJoin("proposals", "proposals.id", "opportunity_products.promoted_proposal_id")
    .leftJoin("users as creator", "creator.id", "opportunity_products.created_by_user_id")
    .select(COLUMNS);
}

/**
 * Dona de `opportunity_products` (F3 do programa CMCRM, migration 0080) — vínculo produto↔
 * oportunidade FORA de uma Proposta, rascunho/pré-proposta informal. `opportunityId` é sempre
 * validado chamando `OpportunitiesService.findById` (404 honesto, nunca confirma existência
 * cross-tenant/fora de escopo — mesmo padrão de `StakeholdersService`).
 *
 * Regra de reconciliação com a aba Propostas (prompt da F3, mesmo princípio de fonte única de
 * verdade já resolvido para o valor da oportunidade por `value-trail.ts` — evita duas fontes de
 * verdade do mesmo preço): `promote()` migra os itens de rascunho AINDA NÃO promovidos para uma
 * Proposta real, compondo `ProposalsService.create` (nunca duplicando o cálculo de preço/
 * versão/total ali). Depois de promovido, o item vira histórico read-only aqui —
 * `update()`/`remove()` recusam (`assertNaoPromovido`) — e o preço real passa a morar só na
 * Proposta.
 */
@Injectable()
export class OpportunityProductsService {
  constructor(
    @Inject(KYSELY_DB) private readonly db: Kysely<Database>,
    @Inject(OpportunitiesService) private readonly opportunities: OpportunitiesService,
    @Inject(ProductsService) private readonly products: ProductsService,
    @Inject(ProposalsService) private readonly proposals: ProposalsService,
    @Inject(ValueTrailService) private readonly valueTrail: ValueTrailService,
  ) {}

  private async assertOpportunityReadAccess(
    tenantContext: TenantContext,
    viewerEmail: string,
    opportunityId: string | undefined,
  ): Promise<void> {
    if (!opportunityId) throw new BadRequestException("opportunityId é obrigatório");
    try {
      await this.opportunities.findById(tenantContext, viewerEmail, opportunityId);
    } catch {
      throw new NotFoundException("oportunidade não encontrada");
    }
  }

  async list(tenantContext: TenantContext, viewerEmail: string, opportunityId?: string) {
    await this.assertOpportunityReadAccess(tenantContext, viewerEmail, opportunityId);
    return withTenant(this.db, tenantContext, (trx) =>
      selectItems(trx)
        .where("opportunity_products.opportunity_id", "=", opportunityId!)
        .orderBy("opportunity_products.created_at", "asc")
        .execute(),
    );
  }

  /**
   * O BOM aprovado (C5, decisão do dono 24/09/2026, segunda seção da aba Produtos) — somente
   * leitura, nunca a intenção do vendedor. "Aprovada" aqui é a MESMA proposta que já decidiu o
   * valor corrente da oportunidade (D21): busca a trilha (`listarDaOportunidade`, já existente,
   * já ordenada pelo instante do fato) e pega a Proposta real da última linha `source:
   * "proposal"` via `escolherPropostaAprovada` — sem reaplicar `VALOR_VALE`/`tipoCarregaPreco`
   * aqui. `ProposalsService.findById` já traz itens, totais e `presales.approvedAt`; nenhum
   * cálculo de preço/desconto é refeito nesta classe.
   */
  async approvedBom(tenantContext: TenantContext, viewerEmail: string, opportunityId?: string) {
    await this.assertOpportunityReadAccess(tenantContext, viewerEmail, opportunityId);
    // CRM-ENT (ordem do dono, 07/12/2026): o BOM mostra SEMPRE os itens da proposta mais recente
    // ENTREGUE pelo Pre-Sales — com o valor igual ao da oportunidade ou não (antes só aparecia se a
    // trilha de valor tivesse uma linha da proposta, e sumia quando o valor não mudava). Sem
    // proposta do Pre-Sales, vale a regra anterior (a que decidiu o valor, D21).
    const entregue = await withTenant(this.db, tenantContext, (trx) =>
      trx
        .selectFrom("proposals")
        .select("id")
        .where("opportunity_id", "=", opportunityId!)
        .where("origin", "=", "presales")
        .where("archived_at", "is", null)
        // CRM-DISC: o que o PreSales descartou sai do BOM; o vigente volta a ser a versão anterior.
        .where("presales_discarded_at", "is", null)
        .orderBy("created_at", "desc")
        .orderBy("version", "desc")
        .executeTakeFirst(),
    );
    let proposalId: string | null = entregue?.id ?? null;
    if (!proposalId) {
      const trilha = await this.valueTrail.listarDaOportunidade(tenantContext, opportunityId!, 200);
      const descartadas = await withTenant(this.db, tenantContext, (trx) =>
        trx
          .selectFrom("proposals")
          .select("id")
          .where("opportunity_id", "=", opportunityId!)
          .where((eb) =>
            eb.or([eb("presales_discarded_at", "is not", null), eb("archived_at", "is not", null)]),
          )
          .execute(),
      );
      const fora = new Set(descartadas.map((d) => d.id));
      proposalId = escolherPropostaAprovada(
        trilha.filter((l) => !l.proposalId || !fora.has(l.proposalId)),
      );
    }
    if (!proposalId) return { proposal: null };
    const proposal = await this.proposals.findById(tenantContext, viewerEmail, proposalId);
    return { proposal };
  }

  async create(
    tenantContext: TenantContext,
    viewerEmail: string,
    opportunityId: string | undefined,
    createdByUserId: string | null,
    dto: CreateOpportunityProductDto,
  ) {
    await this.assertOpportunityReadAccess(tenantContext, viewerEmail, opportunityId);
    let product;
    try {
      product = await this.products.findById(tenantContext, dto.productId);
    } catch {
      throw new BadRequestException("produto inválido");
    }
    const estimatedPrice = dto.estimatedPrice ?? Number(product.referencePrice);

    return withTenant(this.db, tenantContext, async (trx) => {
      const inserted = await trx
        .insertInto("opportunity_products")
        .values({
          organization_id: tenantContext.organizationId,
          opportunity_id: opportunityId!,
          product_id: dto.productId,
          quantity: dto.quantity ?? 1,
          estimated_price: estimatedPrice,
          notes: dto.notes ?? null,
          created_by_user_id: createdByUserId,
        })
        .returning(["id"])
        .executeTakeFirstOrThrow();

      return selectItems(trx)
        .where("opportunity_products.id", "=", inserted.id)
        .executeTakeFirstOrThrow();
    });
  }

  private async findOwnedRow(trx: Transaction<Database>, opportunityId: string, id: string) {
    const existing = await trx
      .selectFrom("opportunity_products")
      .select(["id", "promoted_proposal_id as promotedProposalId"])
      .where("id", "=", id)
      .where("opportunity_id", "=", opportunityId)
      .executeTakeFirst();
    if (!existing) throw new NotFoundException("item não encontrado");
    return existing;
  }

  /** Item já promovido é histórico read-only (regra de reconciliação da F3) — nunca editado/removido aqui. */
  private assertNaoPromovido(item: { promotedProposalId: string | null }): void {
    if (item.promotedProposalId) {
      throw new BadRequestException(
        "este item já foi promovido a uma Proposta e virou histórico read-only — para mudar preço ou quantidade, edite a Proposta real na aba Propostas.",
      );
    }
  }

  async update(
    tenantContext: TenantContext,
    viewerEmail: string,
    opportunityId: string | undefined,
    id: string,
    dto: UpdateOpportunityProductDto,
  ) {
    await this.assertOpportunityReadAccess(tenantContext, viewerEmail, opportunityId);
    return withTenant(this.db, tenantContext, async (trx) => {
      const existing = await this.findOwnedRow(trx, opportunityId!, id);
      this.assertNaoPromovido(existing);

      await trx
        .updateTable("opportunity_products")
        .set({
          ...(dto.quantity !== undefined ? { quantity: dto.quantity } : {}),
          ...(dto.estimatedPrice !== undefined ? { estimated_price: dto.estimatedPrice } : {}),
          ...(dto.notes !== undefined ? { notes: dto.notes } : {}),
        })
        .where("id", "=", id)
        .execute();

      return selectItems(trx).where("opportunity_products.id", "=", id).executeTakeFirstOrThrow();
    });
  }

  /**
   * Achado real da F2 (`StakeholdersService.remove`): todo `DELETE` deste repo devolve corpo
   * JSON, nunca vazio/204 — o client do frontend chama `response.json()` fora do caso 204 e um
   * 200 com corpo vazio quebra o parse, mascarando o sucesso real.
   */
  async remove(
    tenantContext: TenantContext,
    viewerEmail: string,
    opportunityId: string | undefined,
    id: string,
  ): Promise<{ removed: true }> {
    await this.assertOpportunityReadAccess(tenantContext, viewerEmail, opportunityId);
    return withTenant(this.db, tenantContext, async (trx) => {
      const existing = await this.findOwnedRow(trx, opportunityId!, id);
      this.assertNaoPromovido(existing);
      await trx.deleteFrom("opportunity_products").where("id", "=", id).execute();
      return { removed: true };
    });
  }

  /**
   * "Promover a Proposta" (botão só na aba de Oportunidade, prompt da F3): migra TODOS os itens
   * de rascunho ainda não promovidos desta oportunidade para uma Proposta real de uma vez,
   * compondo `ProposalsService.create` — que recalcula o preço de cada item pelo
   * `referencePrice` ATUAL do catálogo, não pelo `estimatedPrice` congelado no rascunho (pode
   * estar desatualizado). Mesma decisão de fonte única de verdade de `value-trail.ts`: o preço
   * real de uma Proposta nasce do catálogo no momento da criação, nunca de uma estimativa
   * antiga. Itens cujo produto foi removido do catálogo (`productId` nulo) ficam de fora —
   * continuam como rascunho, sinalizando que precisam de um produto válido antes de promover.
   *
   * Duas escritas separadas (criação da Proposta, depois marcação dos itens como promovidos) —
   * mesmo nível de atomicidade já aceito por `ProposalsService.create` (que também encadeia um
   * `withTenant` seguido de uma chamada a `OpportunitiesService.update` fora da transação): uma
   * falha entre as duas deixaria itens não marcados, e uma nova tentativa criaria uma Proposta
   * duplicada — risco conhecido, não é um caminho novo neste código.
   */
  async promote(
    tenantContext: TenantContext,
    viewerEmail: string,
    opportunityId: string | undefined,
  ) {
    await this.assertOpportunityReadAccess(tenantContext, viewerEmail, opportunityId);

    const draftRows = await withTenant(this.db, tenantContext, (trx) =>
      trx
        .selectFrom("opportunity_products")
        .select(["id", "product_id as productId", "quantity"])
        .where("opportunity_id", "=", opportunityId!)
        .where("promoted_proposal_id", "is", null)
        .execute(),
    );
    if (draftRows.length === 0) {
      throw new BadRequestException("nenhum item de rascunho para promover");
    }
    const promotableRows = draftRows.filter(
      (row): row is typeof row & { productId: string } => row.productId !== null,
    );
    if (promotableRows.length === 0) {
      throw new BadRequestException(
        "todos os itens de rascunho têm produto removido do catálogo — vincule um produto válido antes de promover",
      );
    }

    // Os itens são tomados na transação que cria a versão: o segundo clique não cria outra.
    const tomar = async (trx: Transaction<Database>, proposalId: string) => {
      const tomados = await trx
        .updateTable("opportunity_products")
        .set({ promoted_proposal_id: proposalId, promoted_at: new Date().toISOString() })
        .where(
          "id",
          "in",
          promotableRows.map((row) => row.id),
        )
        .where("promoted_proposal_id", "is", null)
        .executeTakeFirst();
      if (Number(tomados.numUpdatedRows) !== promotableRows.length) {
        throw new ConflictException("estes itens já foram promovidos; recarregue a página");
      }
    };

    return this.proposals.create(
      tenantContext,
      viewerEmail,
      {
        opportunityId: opportunityId!,
        items: promotableRows.map((row) => ({
          productId: row.productId,
          quantity: Number(row.quantity),
        })),
      },
      tomar,
    );
  }
}
