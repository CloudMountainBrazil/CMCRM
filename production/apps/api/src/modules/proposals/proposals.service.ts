import {
  BadRequestException,
  ForbiddenException,
  Inject,
  Injectable,
  NotFoundException,
} from "@nestjs/common";
import type { Kysely, Transaction } from "kysely";
import { sql } from "kysely";
import { withTenant, type Database, type TenantContext } from "db";
import { KYSELY_DB } from "../../db/db.module.js";
import { OpportunitiesService } from "../opportunities/opportunities.service.js";
import { ProductsService } from "../products/products.service.js";
import { ApprovalTiersService } from "../permissions/approval-tiers.service.js";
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
  sql<number>`(select count(*)::int from proposal_items where proposal_items.proposal_id = proposals.id)`.as(
    "itemCount",
  ),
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
  // Fase 9 (doc 10 §3): distingue "acima do limite, aprovado de verdade" de "acima do limite, nunca decidido" — ver ProposalsService.submitForSending.
  "proposal_items.discount_approved as discountApproved",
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
    // Fase 3 (doc 14 §2, escopo 5) — alçadas em faixas substituem o teto único de desconto.
    @Inject(ApprovalTiersService) private readonly approvalTiers: ApprovalTiersService,
  ) {}

  private async resolveViewer(
    trx: Transaction<Database>,
    email: string,
  ): Promise<{ userId: string }> {
    const user = await trx
      .selectFrom("users")
      .select(["id"])
      .where("email", "=", email)
      .executeTakeFirst();
    if (!user) throw new ForbiddenException("usuário autenticado não encontrado na organização");
    return { userId: user.id };
  }

  private async assertUserInOrg(trx: Transaction<Database>, userId: string) {
    const row = await trx
      .selectFrom("users")
      .select("id")
      .where("id", "=", userId)
      .executeTakeFirst();
    if (!row) throw new BadRequestException("usuário inválido");
  }

  /** Validação de FK cross-módulo num corpo de escrita (`create`) — 400 real, mesmo padrão de `ActivitiesService.assertOpportunityRef`. */
  private async assertOpportunityAccess(
    tenantContext: TenantContext,
    viewerEmail: string,
    opportunityId: string,
  ) {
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
  private async assertOpportunityReadAccess(
    tenantContext: TenantContext,
    viewerEmail: string,
    opportunityId: string,
  ) {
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
  async listByOpportunity(
    tenantContext: TenantContext,
    viewerEmail: string,
    opportunityId?: string,
  ) {
    // Query param real, não validado pelo Nest por não ser DTO de corpo — sem isto, uma
    // chamada sem `?opportunityId=` cairia como `undefined` na query do Kysely e viraria um
    // 500 genérico (doc 00 §5 regra 7 proíbe), em vez de um 400 real e visível.
    if (!opportunityId) throw new BadRequestException("opportunityId é obrigatório");
    await this.assertOpportunityReadAccess(tenantContext, viewerEmail, opportunityId);
    return withTenant(this.db, tenantContext, (trx) =>
      this.selectListBuilder(trx)
        .where("proposals.opportunity_id", "=", opportunityId)
        .orderBy("proposals.version", "desc")
        .execute(),
    );
  }

  async findById(tenantContext: TenantContext, viewerEmail: string, id: string) {
    const proposal = await withTenant(this.db, tenantContext, (trx) =>
      this.selectListBuilder(trx).where("proposals.id", "=", id).executeTakeFirst(),
    );
    if (!proposal) throw new NotFoundException("proposta não encontrada");
    // Não vaza existência de uma proposta cuja oportunidade dona está fora do escopo do
    // viewer (mesmo princípio de `findById` de `opportunities`/`activities`).
    try {
      await this.opportunities.findById(tenantContext, viewerEmail, proposal.opportunityId);
    } catch {
      throw new NotFoundException("proposta não encontrada");
    }
    const items = await withTenant(this.db, tenantContext, (trx) =>
      this.selectItems(trx, id).execute(),
    );
    return { ...proposal, items };
  }

  private buildLatestProposalSummary(
    version: number,
    status: string,
    currency: string,
    totalValue: number,
  ): string {
    // 'aguardando_aprovacao' (Fase 9, doc 10 §3): status interno, nunca client-settable via UpdateProposalDto — só ProposalsService.submitForSending grava.
    const statusLabel: Record<string, string> = {
      rascunho: "Rascunho",
      aguardando_aprovacao: "Aguardando aprovação",
      enviada: "Enviada",
      aceita: "Aceita",
      recusada: "Recusada",
    };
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
        const lineTotal =
          Math.round(item.quantity * unitPrice * (1 - discountPercent / 100) * 100) / 100;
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
    const totalValue =
      Math.round(resolvedItems.reduce((sum, item) => sum + item.lineTotal, 0) * 100) / 100;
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
      latestProposalSummary: this.buildLatestProposalSummary(
        created.version,
        "rascunho",
        currency,
        totalValue,
      ),
    });

    return this.findById(tenantContext, viewerEmail, created.id);
  }

  /**
   * Achado de segurança desta fase (doc 10 §6, Fase 9): `UpdateProposalDto.status` (Fase 9)
   * deliberadamente NÃO inclui mais 'enviada' — `class-validator` (`@IsIn`) já rejeita a
   * transição direta antes deste método rodar, o typechecker confirma a exclusão em tempo de
   * compilação (`dto.status` nunca é 'enviada' aqui). O único caminho real para 'enviada' é
   * `ProposalsService.submitForSending` (chamado por `POST /approvals/proposal-submissions`),
   * síncrono para desconto dentro do limite, condicionado a uma aprovação real do módulo
   * `approvals` acima dele.
   */
  async update(
    tenantContext: TenantContext,
    viewerEmail: string,
    id: string,
    dto: UpdateProposalDto,
  ) {
    const existing = await this.findById(tenantContext, viewerEmail, id);

    await withTenant(this.db, tenantContext, async (trx) => {
      if (dto.responsibleUserId) await this.assertUserInOrg(trx, dto.responsibleUserId);
      await trx
        .updateTable("proposals")
        .set({
          ...(dto.status !== undefined ? { status: dto.status } : {}),
          ...(dto.conditions !== undefined ? { conditions: dto.conditions } : {}),
          ...(dto.validUntil !== undefined ? { valid_until: dto.validUntil } : {}),
          ...(dto.responsibleUserId !== undefined
            ? { responsible_user_id: dto.responsibleUserId }
            : {}),
        })
        .where("id", "=", id)
        .execute();
    });

    const nextStatus = dto.status ?? existing.status;
    await this.opportunities.update(tenantContext, viewerEmail, existing.opportunityId, {
      latestProposalSummary: this.buildLatestProposalSummary(
        existing.version,
        nextStatus,
        existing.currency,
        Number(existing.totalValue),
      ),
    });

    return this.findById(tenantContext, viewerEmail, id);
  }

  /**
   * Fase 9 (doc 10 §3): ÚNICO caminho real para uma proposta chegar a 'enviada' — `update()`
   * bloqueia essa transição direta desde esta fase (achado de segurança acima). Lê o limite
   * real da organização (`organizations.discount_approval_threshold_percent`, tabela core,
   * leitura direta — mesmo racional já usado para `users` na Fase 8: não é violação de module
   * boundary) e compara contra cada item. Item com `discountApproved=true` (aprovado de
   * verdade pelo módulo `approvals`, achado registrado nesta fase) NUNCA conta como acima do
   * limite aqui, mesmo que o desconto armazenado continue tecnicamente acima do valor —
   * `proposals` não precisa saber QUEM aprovou nem COMO, só que já foi aprovado; não importa
   * `ApprovalsModule` (unidirecional, `approvals` depende de `proposals`, nunca o contrário).
   * Dentro do limite: aplica a transição imediatamente (aprovação automática, doc 10 §3).
   * Acima do limite: marca 'aguardando_aprovacao' (nunca client-settable via UpdateProposalDto)
   * e devolve os itens excedentes — quem cria a aprovação real (tabela de outro módulo) é
   * `ApprovalsService`, chamando este método, nunca esta classe escrevendo em `approvals`.
   */
  async submitForSending(tenantContext: TenantContext, viewerEmail: string, id: string) {
    const existing = await this.findById(tenantContext, viewerEmail, id);
    if (existing.status !== "rascunho" && existing.status !== "aguardando_aprovacao") {
      throw new BadRequestException(
        "só é possível enviar uma proposta em rascunho ou aguardando aprovação",
      );
    }

    /**
     * Fase 3 (doc 14 §2, escopo 5): o teto de auto-aprovação deixou de ser
     * `organizations.discount_approval_threshold_percent` e passou a ser o `max_percent` da
     * faixa automática de `approval_tiers` (migration 0042). Mesma semântica de antes — abaixo
     * dele nada precisa de aprovação — mas agora há faixas acima dele com aprovador de verdade.
     */
    const tiers = await this.approvalTiers.list(tenantContext);
    const threshold = tiers.find((tier) => tier.autoApprove)?.maxPercent ?? 0;

    /**
     * Novo: desconto acima da ÚLTIMA faixa não é "pendente de aprovação", é **impossível de
     * aprovar** — nenhuma alçada o cobre. Recusar aqui, no envio, é honesto; deixar entrar na
     * fila criaria de novo um item que só pode ser rejeitado, que é o §4.3 item 5.
     */
    const ceiling = this.approvalTiers.ceilingOf(tiers);
    const uncoverable = existing.items.filter(
      (item) => Number(item.discountPercent) > ceiling && !item.discountApproved,
    );
    if (uncoverable.length > 0) {
      const worst = Math.max(...uncoverable.map((item) => Number(item.discountPercent)));
      throw new BadRequestException(
        `a proposta tem ${uncoverable.length} item(ns) com desconto acima da última alçada ` +
          `configurada (maior: ${worst}%, teto: ${ceiling}%) — nenhuma alçada pode aprovar ` +
          `esse valor. Reduza o desconto ou ajuste as faixas em Administração > Regras comerciais.`,
      );
    }

    const overItems = existing.items.filter(
      (item) => Number(item.discountPercent) > threshold && !item.discountApproved,
    );

    if (overItems.length === 0) {
      await withTenant(this.db, tenantContext, (trx) =>
        trx
          .updateTable("proposals")
          .set({ status: "enviada", sent_at: new Date().toISOString() })
          .where("id", "=", id)
          .execute(),
      );
      await this.opportunities.update(tenantContext, viewerEmail, existing.opportunityId, {
        latestProposalSummary: this.buildLatestProposalSummary(
          existing.version,
          "enviada",
          existing.currency,
          Number(existing.totalValue),
        ),
      });
      return {
        requiresApproval: false as const,
        proposal: await this.findById(tenantContext, viewerEmail, id),
      };
    }

    if (existing.status !== "aguardando_aprovacao") {
      await withTenant(this.db, tenantContext, (trx) =>
        trx
          .updateTable("proposals")
          .set({ status: "aguardando_aprovacao" })
          .where("id", "=", id)
          .execute(),
      );
      await this.opportunities.update(tenantContext, viewerEmail, existing.opportunityId, {
        latestProposalSummary: this.buildLatestProposalSummary(
          existing.version,
          "aguardando_aprovacao",
          existing.currency,
          Number(existing.totalValue),
        ),
      });
    }
    return {
      requiresApproval: true as const,
      proposal: await this.findById(tenantContext, viewerEmail, id),
      overItems: overItems.map((item) => ({
        id: item.id,
        description: item.description,
        discountPercent: Number(item.discountPercent),
      })),
      threshold,
    };
  }

  /**
   * Efeito real de uma decisão 'aprovado' (Fase 9, chamado por `ApprovalsService`, nunca por
   * um controller público direto — sem endpoint HTTP próprio).
   *
   * CMCRM-P4-001 (Alto, achado na Fase 4, decidido em 12/08/2026 no fechamento do programa):
   * antes daquela correção, um único `gestor-comercial` aprovava sozinho QUALQUER desconto,
   * incluindo 100% -- o único teto existente (`discount_approval_threshold_percent` da
   * organização) só era aplicado no caminho de REJEIÇÃO (`capItemDiscount`, abaixo), nunca no
   * de aprovação. Aquele fix bloqueou a aprovação acima do teto e registrou o motivo: **não
   * existia uma segunda alçada real**.
   *
   * **Fase 3 (doc 14 §2, escopo 5) — a segunda alçada existe agora, e este bloqueio sai.**
   * O efeito colateral daquele fix era a pendência §4.3 item 5: um item só entrava na fila por
   * exceder o teto, e aprovar acima do teto era proibido, então na prática **só era possível
   * rejeitar** e a "aprovação parcial" da UI nunca podia ter um item aprovado. Desconto acima da
   * última faixa continua recusado — mas por não existir alçada que o cubra, o que é uma regra
   * de negócio configurável, não uma lacuna de implementação.
   *
   * **Fase 8 (doc 14 §8.2, D30) — quem decide deixou de ser "qualquer usuário com a capacidade
   * da faixa" e passou a ser SEMPRE o gestor real do vendedor que criou a proposta**
   * (`teams.manager_user_id`, resolvido em runtime por
   * `ApprovalTiersService.assertCanDecideDiscount()` a partir de `proposal.createdByUserId`). A
   * capacidade da faixa (`approvals.decide`/`approvals.decide.exception`) continua exigida, mas
   * agora só do gestor — ele precisa SER o gestor E TER a alçada. `org_admin` continua passando
   * sempre. Uma organização pode desligar a aprovação acima do teto inteiramente (migration
   * 0063) — nesse caso ninguém aprova, só rejeita, mesmo `org_admin`.
   */
  async markItemDiscountApproved(
    tenantContext: TenantContext,
    viewerEmail: string,
    proposalId: string,
    itemId: string,
  ) {
    const proposal = await this.findById(tenantContext, viewerEmail, proposalId);
    await this.assertOpportunityReadAccess(tenantContext, viewerEmail, proposal.opportunityId);

    const item = proposal.items.find((candidate) => candidate.id === itemId);
    if (!item) throw new NotFoundException("item da proposta não encontrado");

    // Lança `ForbiddenException` quando o ator não é o gestor real do vendedor que criou a
    // proposta (Fase 8, doc 14 §8.2), quando o gestor não tem a capacidade da faixa, quando a
    // organização desligou a aprovação acima do teto, ou quando nenhuma faixa cobre o desconto.
    // Fail-closed, igual a `assertCapability`.
    await this.approvalTiers.assertCanDecideDiscount(
      tenantContext,
      viewerEmail,
      Number(item.discountPercent),
      proposal.createdByUserId,
    );

    await withTenant(this.db, tenantContext, (trx) =>
      trx
        .updateTable("proposal_items")
        .set({ discount_approved: true })
        .where("id", "=", itemId)
        .where("proposal_id", "=", proposalId)
        .execute(),
    );
  }

  /**
   * Efeito real de uma decisão 'rejeitado' (Fase 9, chamado por `ApprovalsService`): desconto
   * solicitado não foi autorizado — capa de volta ao limite da organização (nunca a zero,
   * nunca cancela o item), recalcula `line_total` do item e `total_value` da proposta
   * inteira. Item capado nunca mais fica "acima do limite" (fica exatamente no limite),
   * `discount_approved` é irrelevante aqui (não precisa da flag para passar em
   * `submitForSending` — já está em conformidade pelo próprio valor).
   */
  async capItemDiscount(
    tenantContext: TenantContext,
    viewerEmail: string,
    proposalId: string,
    itemId: string,
    thresholdPercent: number,
  ) {
    const proposal = await this.findById(tenantContext, viewerEmail, proposalId);
    const item = proposal.items.find((candidate) => candidate.id === itemId);
    if (!item) throw new NotFoundException("item da proposta não encontrado");

    const newLineTotal =
      Math.round(
        Number(item.quantity) * Number(item.unitPrice) * (1 - thresholdPercent / 100) * 100,
      ) / 100;

    await withTenant(this.db, tenantContext, async (trx) => {
      await trx
        .updateTable("proposal_items")
        .set({ discount_percent: thresholdPercent, line_total: newLineTotal })
        .where("id", "=", itemId)
        .where("proposal_id", "=", proposalId)
        .execute();

      const totals = await trx
        .selectFrom("proposal_items")
        .select(sql<string>`coalesce(sum(line_total), 0)`.as("total"))
        .where("proposal_id", "=", proposalId)
        .executeTakeFirstOrThrow();
      await trx
        .updateTable("proposals")
        .set({ total_value: totals.total })
        .where("id", "=", proposalId)
        .execute();
    });
  }
}
