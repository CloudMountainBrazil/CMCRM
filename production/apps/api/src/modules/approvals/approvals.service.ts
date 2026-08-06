import { BadRequestException, ForbiddenException, Inject, Injectable, NotFoundException } from "@nestjs/common";
import type { Kysely, Transaction } from "kysely";
import { withTenant, type Database, type TenantContext } from "db";
import { KYSELY_DB } from "../../db/db.module.js";
import { ProposalsService } from "../proposals/proposals.service.js";
import type { DecideApprovalItemDto } from "./dto/decide-approval-item.dto.js";

const APPROVAL_COLUMNS = [
  "approvals.id",
  "approvals.category",
  "approvals.subject",
  "approvals.requested_by_user_id as requestedByUserId",
  "requester.name as requestedByUserName",
  "approvals.related_opportunity_id as relatedOpportunityId",
  "approvals.related_proposal_id as relatedProposalId",
  "approvals.evidence",
  "approvals.status",
  "approvals.created_at as createdAt",
  "approvals.updated_at as updatedAt",
] as const;

const ITEM_COLUMNS = [
  "approval_items.id",
  "approval_items.proposal_item_id as proposalItemId",
  "approval_items.label",
  "approval_items.status",
  "approval_items.decided_by_user_id as decidedByUserId",
  "approval_items.decided_at as decidedAt",
] as const;

/**
 * Dona de `approvals`/`approval_items` (doc 10 §2 item 3, Fase 9). Depende de
 * `ProposalsService` numa única direção (nunca o contrário — `proposals` não importa
 * `ApprovalsModule`, mesmo padrão de `proposals` dependendo de `opportunities`/`products`):
 * `submitProposal`/`decideItem` chamam `ProposalsService.submitForSending` /
 * `markItemDiscountApproved` / `capItemDiscount` para todo efeito real em `proposals`/
 * `proposal_items` — este serviço nunca escreve fora das suas próprias 2 tabelas.
 *
 * Recorte de visibilidade (doc 10 §3, checagem pedida explicitamente pelo prompt desta
 * fase): não reinventa um recorte próprio — herda o de `proposals` (que já herda o de
 * `opportunities`), chamando `ProposalsService.findById` antes de expor qualquer aprovação.
 */
@Injectable()
export class ApprovalsService {
  constructor(
    @Inject(KYSELY_DB) private readonly db: Kysely<Database>,
    @Inject(ProposalsService) private readonly proposals: ProposalsService,
  ) {}

  private async resolveActor(trx: Transaction<Database>, email: string): Promise<{ userId: string }> {
    const user = await trx.selectFrom("users").select(["id"]).where("email", "=", email).executeTakeFirst();
    if (!user) throw new ForbiddenException("usuário autenticado não encontrado na organização");
    return { userId: user.id };
  }

  private selectListBuilder(trx: Transaction<Database>) {
    return trx.selectFrom("approvals").leftJoin("users as requester", "requester.id", "approvals.requested_by_user_id").select(APPROVAL_COLUMNS);
  }

  private selectItems(trx: Transaction<Database>, approvalId: string) {
    return trx.selectFrom("approval_items").select(ITEM_COLUMNS).where("approval_items.approval_id", "=", approvalId).orderBy("approval_items.created_at", "asc");
  }

  private deriveOverallStatus(itemStatuses: string[]): string {
    if (itemStatuses.every((status) => status === "aprovado")) return "aprovada";
    if (itemStatuses.every((status) => status === "rejeitado")) return "rejeitada";
    if (itemStatuses.some((status) => status !== "pendente")) return "parcial";
    return "pendente";
  }

  /**
   * Fila real de aprovações (doc 10 §3, "fila de aprovações real"). `proposals` faz N+1
   * checagens de escopo aqui (uma por `relatedProposalId` único, não por linha) — volume real
   * de aprovações pendentes é baixo (fila de exceção, não tabela de fato), mesma disciplina de
   * "3 linhas simples > abstração prematura" já usada no resto do código; uma proposta fora do
   * escopo do viewer (outra equipe) é OMITIDA da lista, nunca lança erro (é uma listagem, não
   * uma busca por id — não vazar existência não se aplica aqui do mesmo jeito).
   */
  async list(tenantContext: TenantContext, viewerEmail: string) {
    const rows = await withTenant(this.db, tenantContext, (trx) => this.selectListBuilder(trx).orderBy("approvals.created_at", "desc").execute());

    const scopeCache = new Map<string, boolean>();
    const visible = [];
    for (const row of rows) {
      if (!row.relatedProposalId) continue;
      let inScope = scopeCache.get(row.relatedProposalId);
      if (inScope === undefined) {
        inScope = await this.proposals
          .findById(tenantContext, viewerEmail, row.relatedProposalId)
          .then(() => true)
          .catch(() => false);
        scopeCache.set(row.relatedProposalId, inScope);
      }
      if (inScope) visible.push(row);
    }

    const withItems = await Promise.all(
      visible.map(async (approval) => ({
        ...approval,
        items: await withTenant(this.db, tenantContext, (trx) => this.selectItems(trx, approval.id).execute()),
      })),
    );
    return withItems;
  }

  async findById(tenantContext: TenantContext, viewerEmail: string, id: string) {
    const approval = await withTenant(this.db, tenantContext, (trx) => this.selectListBuilder(trx).where("approvals.id", "=", id).executeTakeFirst());
    if (!approval || !approval.relatedProposalId) throw new NotFoundException("aprovação não encontrada");
    try {
      await this.proposals.findById(tenantContext, viewerEmail, approval.relatedProposalId);
    } catch {
      throw new NotFoundException("aprovação não encontrada");
    }
    const items = await withTenant(this.db, tenantContext, (trx) => this.selectItems(trx, id).execute());
    return { ...approval, items };
  }

  /**
   * Ponto de entrada real de "enviar proposta" (doc 10 §3, único caller de
   * `ProposalsService.submitForSending`). Dentro do limite: aplica direto (aprovação
   * automática). Acima do limite: cria a fila real (`approvals`/`approval_items`, tabelas
   * próprias) e deixa a proposta em 'aguardando_aprovacao' — índice único parcial
   * (`approvals_org_proposal_pending_unique_idx`) barra uma segunda submissão enquanto a
   * primeira ainda está pendente, capturado aqui como 400 real (mesmo padrão de `products`
   * Fase 8 para o código Postgres 23505), nunca um 500 genérico.
   */
  async submitProposal(tenantContext: TenantContext, viewerEmail: string, proposalId: string) {
    const result = await this.proposals.submitForSending(tenantContext, viewerEmail, proposalId);
    if (!result.requiresApproval) {
      return { requiresApproval: false as const, proposal: result.proposal };
    }

    try {
      const created = await withTenant(this.db, tenantContext, async (trx) => {
        const actor = await this.resolveActor(trx, viewerEmail);
        const highestDiscount = Math.max(...result.overItems.map((item) => item.discountPercent));
        const insertedApproval = await trx
          .insertInto("approvals")
          .values({
            organization_id: tenantContext.organizationId,
            category: "comerciais",
            subject: `Desconto acima do limite — Proposta v${result.proposal.version}`,
            requested_by_user_id: actor.userId,
            related_opportunity_id: result.proposal.opportunityId,
            related_proposal_id: proposalId,
            evidence: `Desconto de ${highestDiscount}% solicitado, acima do limite de ${result.threshold}% da organização.`,
            status: "pendente",
          })
          .returning(["id"])
          .executeTakeFirstOrThrow();

        await trx
          .insertInto("approval_items")
          .values(
            result.overItems.map((item) => ({
              organization_id: tenantContext.organizationId,
              approval_id: insertedApproval.id,
              proposal_item_id: item.id,
              label: `${item.description} — desconto de ${item.discountPercent}% solicitado (limite ${result.threshold}%)`,
              status: "pendente",
            })),
          )
          .execute();

        return insertedApproval.id;
      });

      return { requiresApproval: true as const, approval: await this.findById(tenantContext, viewerEmail, created) };
    } catch (error) {
      if (this.isUniqueViolation(error)) {
        throw new BadRequestException("já existe uma aprovação pendente para esta proposta");
      }
      throw error;
    }
  }

  /** Mesmo padrão de `ProductsService.isUniqueCodeViolation` (Fase 8) — `approvals_org_proposal_pending_unique_idx` (migration 0011). */
  private isUniqueViolation(error: unknown): boolean {
    return typeof error === "object" && error !== null && "code" in error && (error as { code?: string }).code === "23505";
  }

  /**
   * Decisão real por item (doc 10 §3, "aprovação parcial real... agora com efeito real no
   * dado"): cada item decidido aplica efeito IMEDIATO em `proposals`/`proposal_items` (via
   * `ProposalsService`, nunca escrita direta) — não espera os demais itens da mesma aprovação
   * serem decididos. Quando o último item pendente é resolvido (aprovado OU capado por
   * rejeição, os dois deixam o item em conformidade com o limite), finaliza chamando
   * `submitForSending` de novo — por essa altura nenhum item real segue acima do limite sem
   * decisão, então a transição para 'enviada' se aplica sozinha, sem caso especial.
   */
  async decideItem(tenantContext: TenantContext, viewerEmail: string, approvalId: string, itemId: string, dto: DecideApprovalItemDto) {
    const approval = await this.findById(tenantContext, viewerEmail, approvalId);
    const item = approval.items.find((candidate) => candidate.id === itemId);
    if (!item) throw new NotFoundException("item de aprovação não encontrado");
    if (item.status !== "pendente") throw new BadRequestException("item já decidido");
    if (!approval.relatedProposalId || !item.proposalItemId) throw new BadRequestException("aprovação sem proposta associada");

    if (dto.decision === "aprovado") {
      await this.proposals.markItemDiscountApproved(tenantContext, viewerEmail, approval.relatedProposalId, item.proposalItemId);
    } else {
      const orgThreshold = await withTenant(this.db, tenantContext, async (trx) => {
        const org = await trx
          .selectFrom("organizations")
          .select("discount_approval_threshold_percent as threshold")
          .where("id", "=", tenantContext.organizationId)
          .executeTakeFirstOrThrow();
        return Number(org.threshold);
      });
      await this.proposals.capItemDiscount(tenantContext, viewerEmail, approval.relatedProposalId, item.proposalItemId, orgThreshold);
    }

    // Achado da revisão de segurança pós-implementação desta fase: `stillPending` NÃO pode
    // usar o `approval.items` buscado no início da chamada — sob 2 decisões concorrentes de
    // itens diferentes da mesma aprovação, cada chamada veria o item irmão ainda 'pendente'
    // (a outra transação ainda não commitou) e nenhuma das duas finalizaria o envio,
    // deixando a proposta presa em 'aguardando_aprovacao' para sempre. `siblingStatuses` é
    // lido de novo, DEPOIS do UPDATE deste item, dentro da mesma transação que já o commitou.
    const siblingStatuses = await withTenant(this.db, tenantContext, async (trx) => {
      const actor = await this.resolveActor(trx, viewerEmail);
      await trx
        .updateTable("approval_items")
        .set({ status: dto.decision, decided_by_user_id: actor.userId, decided_at: new Date().toISOString() })
        .where("id", "=", itemId)
        .execute();

      const rows = await trx.selectFrom("approval_items").select("status").where("approval_id", "=", approvalId).execute();
      await trx
        .updateTable("approvals")
        .set({ status: this.deriveOverallStatus(rows.map((row) => row.status)) })
        .where("id", "=", approvalId)
        .execute();
      return rows.map((row) => row.status);
    });

    const stillPending = siblingStatuses.some((status) => status === "pendente");
    if (!stillPending) {
      await this.proposals.submitForSending(tenantContext, viewerEmail, approval.relatedProposalId);
    }

    return this.findById(tenantContext, viewerEmail, approvalId);
  }
}
