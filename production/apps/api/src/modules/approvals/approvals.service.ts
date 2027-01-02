import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  HttpException,
  Inject,
  Injectable,
  NotFoundException,
} from "@nestjs/common";
import { EventEmitter2 } from "@nestjs/event-emitter";
import type { Kysely, Transaction } from "kysely";
import { sql } from "kysely";
import { withTenant, type Database, type TenantContext } from "db";
import { KYSELY_DB } from "../../db/db.module.js";
import { CompaniesService } from "../companies/companies.service.js";
import { LeadsService } from "../leads/leads.service.js";
import { OpportunitiesService } from "../opportunities/opportunities.service.js";
import { ProposalsService } from "../proposals/proposals.service.js";
import { ApprovalTiersService } from "../permissions/approval-tiers.service.js";
import type { DecideApprovalItemDto } from "./dto/decide-approval-item.dto.js";

const APPROVAL_COLUMNS = [
  "approvals.id",
  "approvals.category",
  "approvals.subject",
  "approvals.requested_by_user_id as requestedByUserId",
  "requester.name as requestedByUserName",
  "approvals.related_opportunity_id as relatedOpportunityId",
  "approvals.related_proposal_id as relatedProposalId",
  "approvals.related_lead_id as relatedLeadId",
  "approvals.related_company_id as relatedCompanyId",
  "approvals.evidence",
  "approvals.status",
  "approvals.created_at as createdAt",
  "approvals.updated_at as updatedAt",
  // Fase 6 do doc 14: a central de pendências do Meu Dia mostra prazo e alçada da aprovação —
  // as colunas já existiam (migration 0042) e simplesmente não eram lidas.
  "approvals.deadline_at as deadlineAt",
  "approvals.required_tier_level as requiredTierLevel",
  "approvals.current_tier_level as currentTierLevel",
] as const;

const ITEM_COLUMNS = [
  "approval_items.id",
  "approval_items.proposal_item_id as proposalItemId",
  "approval_items.label",
  "approval_items.status",
  "approval_items.decided_by_user_id as decidedByUserId",
  "approval_items.decided_at as decidedAt",
  "approval_items.payload",
  // U-CRMB-14 (QA F2, 08/11/2026, CMCRM-033) — "toda decisão exige justificativa": exposta
  // para quem lê depois, não só para quem decidiu.
  "approval_items.decision_justification as decisionJustification",
] as const;

/**
 * Dona de `approvals`/`approval_items` (doc 10 §2 item 3, Fase 9, estendida na Fase 10 para a
 * categoria 'ia' real). Depende de `ProposalsService`/`LeadsService` numa única direção
 * (nunca o contrário): `submitProposal`/`decideItem` (categoria 'comerciais') chamam
 * `ProposalsService.submitForSending`/`markItemDiscountApproved`/`capItemDiscount` para todo
 * efeito real em `proposals`/`proposal_items`; `list`/`findById` (qualquer categoria) chamam
 * `ProposalsService.findById`/`LeadsService.findById` só para herdar o recorte de
 * visibilidade — este serviço nunca escreve fora das suas próprias 2 tabelas.
 *
 * Recorte de visibilidade (doc 10 §3, checagem pedida explicitamente pelo prompt da Fase 9,
 * estendida na Fase 10): não reinventa um recorte próprio — herda o de `proposals` (que já
 * herda o de `opportunities`) para 'comerciais', e o de `leads` para 'ia' (mesmo raciocínio,
 * "ai-runs/ai-agents herdam da entidade associada").
 *
 * Decisão de arquitetura da Fase 10 (doc 10 §6, registrada no relatório desta fase): a
 * CRIAÇÃO de uma aprovação 'ia' não passa por um método aqui (ex. `submitAiSuggestion`) — o
 * `ai-agents` grava `approvals`/`approval_items` via INSERT direto (Kysely) dentro da
 * Activity real do Temporal que gera a sugestão (mesmo padrão de `persistDocumentResultActivity`/
 * `persistMeetingResultActivity`, Fase 6), porque a chamada ao provider de IA só pode
 * acontecer numa Activity (ADR 0005 §4 item 6) — processo separado (`infra/temporal`), sem
 * acesso ao container de DI do NestJS de `apps/api`, logo sem como injetar `ApprovalsService`.
 * Já a DECISÃO (`decideItem`, abaixo) É servida por `apps/api` via HTTP real — aqui sim há
 * DI, mas o EFEITO de uma decisão 'ia' (criar tarefa real, etc.) mora em `ai-agents`, não
 * neste serviço (evitaria a dependência circular `approvals -> ai-agents`, proibida pela
 * regra de módulo). Resolvido com `EventEmitter2` (`emitAsync`, aguardado antes de responder
 * — decisão continua SÍNCRONA do ponto de vista do usuário, mesma disciplina "decisão de
 * aprovação é sempre síncrona" já registrada na Fase 9): `decideItem` só atualiza o estado
 * real de `approvals`/`approval_items` para 'ia' e emite `ai.approval.decided`; quem ouve e
 * executa o efeito é um listener dentro de `ai-agents` (que importa `ApprovalsModule`, nunca
 * o contrário).
 */
@Injectable()
export class ApprovalsService {
  constructor(
    @Inject(KYSELY_DB) private readonly db: Kysely<Database>,
    @Inject(ProposalsService) private readonly proposals: ProposalsService,
    @Inject(LeadsService) private readonly leads: LeadsService,
    @Inject(OpportunitiesService) private readonly opportunities: OpportunitiesService,
    @Inject(CompaniesService) private readonly companies: CompaniesService,
    @Inject(EventEmitter2) private readonly events: EventEmitter2,
    // Fase 3 (doc 14 §2, escopo 5) — teto de auto-aprovação vem das faixas, não de uma coluna.
    @Inject(ApprovalTiersService) private readonly approvalTiers: ApprovalTiersService,
  ) {}

  private async resolveActor(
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

  private selectListBuilder(trx: Transaction<Database>) {
    return (
      trx
        .selectFrom("approvals")
        .leftJoin("users as requester", "requester.id", "approvals.requested_by_user_id")
        // O cartão diz o cliente e o negócio — "Proposta v1" sozinho não dizia o que se decidia.
        .leftJoin("opportunities as negocio", "negocio.id", "approvals.related_opportunity_id")
        .leftJoin("companies as cliente", (j) =>
          j.on(
            sql<boolean>`cliente.id = coalesce(negocio.company_id, approvals.related_company_id)`,
          ),
        )
        .select(APPROVAL_COLUMNS)
        .select(["negocio.name as opportunityName", "cliente.name as companyName"])
    );
  }

  private selectItems(trx: Transaction<Database>, approvalId: string) {
    return trx
      .selectFrom("approval_items")
      .leftJoin("users as decisor", "decisor.id", "approval_items.decided_by_user_id")
      .select(ITEM_COLUMNS)
      .select("decisor.name as decidedByUserName")
      .where("approval_items.approval_id", "=", approvalId)
      .orderBy("approval_items.created_at", "asc");
  }

  private deriveOverallStatus(itemStatuses: string[]): string {
    if (itemStatuses.every((status) => status === "aprovado")) return "aprovada";
    if (itemStatuses.every((status) => status === "rejeitado")) return "rejeitada";
    if (itemStatuses.some((status) => status !== "pendente")) return "parcial";
    return "pendente";
  }

  /**
   * Fase 10: cada categoria herda o recorte da entidade que a originou — 'comerciais' de
   * `proposals`, 'ia' de `leads` OU `opportunities` (doc 12 §3 Fase 17: achado real, não
   * hipotético — os 3 novos agentes com efeito real sobre oportunidade, `Inteligência de
   * Oportunidade`/`Gestor Comercial`, criavam a aprovação normalmente via
   * `runAiAgentActivity`/`related_opportunity_id`, mas ficavam INVISÍVEIS em `list()`/
   * `findById()` — nem apareciam na fila, nem podiam ser decididas via `PATCH`, 404 real —
   * porque este método/`scopeKey()` só conheciam `relatedProposalId`/`relatedLeadId`,
   * comportamento aqui documentado como deliberado até o momento em que um agente propusesse
   * de verdade sobre uma oportunidade, o que só passou a acontecer nesta fase).
   */
  private async isRowInScope(
    tenantContext: TenantContext,
    viewerEmail: string,
    row: {
      relatedProposalId: string | null;
      relatedLeadId: string | null;
      relatedOpportunityId: string | null;
      relatedCompanyId: string | null;
      requestedByUserId?: string | null;
    },
  ): Promise<boolean> {
    if (row.relatedProposalId) {
      const viaOpportunity = await this.proposals
        .findById(tenantContext, viewerEmail, row.relatedProposalId)
        .then(() => true)
        .catch(() => false);
      if (viaOpportunity) return true;
      // CRM-B / N-CRM-B03: o gestor DIRETO do solicitante decide a faixa 2 (D30) mesmo quando a
      // oportunidade não tem dono (ou o dono está fora da equipe dele) — a visibilidade da
      // aprovação segue o SOLICITANTE, não só o dono da oportunidade.
      return this.isDirectManagerOfRequester(
        tenantContext,
        viewerEmail,
        row.relatedProposalId,
        row.requestedByUserId ?? null,
      );
    }
    if (row.relatedLeadId) {
      return this.leads
        .findById(tenantContext, viewerEmail, row.relatedLeadId)
        .then(() => true)
        .catch(() => false);
    }
    if (row.relatedOpportunityId) {
      return this.opportunities
        .findById(tenantContext, viewerEmail, row.relatedOpportunityId)
        .then(() => true)
        .catch(() => false);
    }
    // doc 12 §3 Fase 13 — companies não tem recorte por usuário/equipe (`CompaniesService.
    // findById` já não recebe `viewerEmail`, mesmo padrão de acesso org-wide já usado pelo
    // resto do módulo `companies`); só confirma que a empresa é real e do mesmo tenant.
    if (row.relatedCompanyId) {
      return this.companies
        .findById(tenantContext, row.relatedCompanyId, viewerEmail)
        .then(() => true)
        .catch(() => false);
    }
    return false;
  }

  /** `true` se o viewer é o gestor direto de quem solicitou a aprovação ou criou a proposta. */
  private async isDirectManagerOfRequester(
    tenantContext: TenantContext,
    viewerEmail: string,
    proposalId: string,
    requestedByUserId: string | null,
  ): Promise<boolean> {
    return withTenant(this.db, tenantContext, async (trx) => {
      const viewer = await trx
        .selectFrom("users")
        .select("id")
        .where("email", "=", viewerEmail)
        .executeTakeFirst();
      if (!viewer) return false;
      const proposal = await trx
        .selectFrom("proposals")
        .select("created_by_user_id as createdByUserId")
        .where("id", "=", proposalId)
        .executeTakeFirst();
      const requesters = [requestedByUserId, proposal?.createdByUserId ?? null];
      for (const requester of requesters) {
        if (!requester) continue;
        const managerId = await this.approvalTiers.resolveDirectManagerId(trx, requester);
        if (managerId === viewer.id) return true;
      }
      return false;
    });
  }

  private scopeKey(row: {
    relatedProposalId: string | null;
    relatedLeadId: string | null;
    relatedOpportunityId: string | null;
    relatedCompanyId: string | null;
  }): string | null {
    if (row.relatedProposalId) return `p:${row.relatedProposalId}`;
    if (row.relatedLeadId) return `l:${row.relatedLeadId}`;
    if (row.relatedOpportunityId) return `o:${row.relatedOpportunityId}`;
    if (row.relatedCompanyId) return `c:${row.relatedCompanyId}`;
    return null;
  }

  /**
   * O mesmo recorte de `isRowInScope`, resolvido para a fila inteira: uma consulta de escopo por
   * entidade (não uma por linha). Devolve as chaves (`scopeKey`) que o viewer enxerga.
   */
  private async scopeKeysInView(
    tenantContext: TenantContext,
    viewerEmail: string,
    rows: Array<Parameters<ApprovalsService["isRowInScope"]>[2]>,
  ): Promise<Set<string>> {
    // A primeira linha de cada chave decide, como no `findById` por linha.
    const byKey = new Map<string, (typeof rows)[number]>();
    for (const row of rows) {
      const key = this.scopeKey(row);
      if (key && !byKey.has(key)) byKey.set(key, row);
    }
    const idsOf = (prefix: string) =>
      [...byKey.keys()].filter((key) => key.startsWith(prefix)).map((key) => key.slice(2));
    // Recusa de acesso (viewer sem usuário) vale "nada visível"; erro de banco sobe.
    const orNone = (promise: Promise<Set<string>>) =>
      promise.catch((error: unknown) => {
        if (error instanceof HttpException) return new Set<string>();
        throw error;
      });
    const [proposals, leads, opportunities, companies] = await Promise.all([
      orNone(this.proposals.visibleIds(tenantContext, viewerEmail, idsOf("p:"))),
      orNone(this.leads.visibleIds(tenantContext, viewerEmail, idsOf("l:"))),
      orNone(this.opportunities.visibleIds(tenantContext, viewerEmail, idsOf("o:"))),
      orNone(this.companies.visibleIds(tenantContext, viewerEmail, idsOf("c:"))),
    ]);
    const visible = new Set<string>([
      ...[...proposals].map((id) => `p:${id}`),
      ...[...leads].map((id) => `l:${id}`),
      ...[...opportunities].map((id) => `o:${id}`),
      ...[...companies].map((id) => `c:${id}`),
    ]);
    // CRM-B / N-CRM-B03: proposta fora do escopo ainda aparece ao gestor DIRETO do solicitante.
    for (const [key, row] of byKey) {
      if (!row.relatedProposalId || visible.has(key)) continue;
      const manages = await this.isDirectManagerOfRequester(
        tenantContext,
        viewerEmail,
        row.relatedProposalId,
        row.requestedByUserId ?? null,
      );
      if (manages) visible.add(key);
    }
    return visible;
  }

  /**
   * O contador da barra. Mesmo recorte de `list` (`scopeKeysInView`), sem itens nem alçada por
   * linha: a barra pedia a fila inteira só para contar.
   */
  async pendingCount(tenantContext: TenantContext, viewerEmail: string) {
    const rows = await withTenant(this.db, tenantContext, (trx) =>
      this.selectListBuilder(trx).where("approvals.status", "=", "pendente").execute(),
    );
    const inView = await this.scopeKeysInView(tenantContext, viewerEmail, rows);
    const naVista = rows.filter((row) => {
      const key = this.scopeKey(row);
      return key !== null && inView.has(key);
    });
    // O pedido que a própria pessoa fez não é pendência dela: ela não pode decidir.
    const proprios = await Promise.all(
      naVista.map((row) => this.autorNaoDecide(tenantContext, viewerEmail, row.requestedByUserId)),
    );
    const count = proprios.filter((proprio) => !proprio).length;
    return { count };
  }

  /**
   * Fila real de aprovações (doc 10 §3, "fila de aprovações real"). Escopo e itens vêm em lote;
   * uma proposta/lead fora do escopo do viewer (outra equipe) é OMITIDO da lista, nunca lança
   * erro (é uma listagem, não uma busca por id).
   */
  async list(tenantContext: TenantContext, viewerEmail: string) {
    const rows = await withTenant(this.db, tenantContext, (trx) =>
      this.selectListBuilder(trx).orderBy("approvals.created_at", "desc").execute(),
    );

    const inView = await this.scopeKeysInView(tenantContext, viewerEmail, rows);
    const visible = rows.filter((row) => {
      const key = this.scopeKey(row);
      return key !== null && inView.has(key);
    });
    if (visible.length === 0) return [];

    const items = await withTenant(this.db, tenantContext, (trx) =>
      trx
        .selectFrom("approval_items")
        .leftJoin("users as decisor", "decisor.id", "approval_items.decided_by_user_id")
        .select(ITEM_COLUMNS)
        .select(["approval_items.approval_id as approvalId", "decisor.name as decidedByUserName"])
        .where(
          "approval_items.approval_id",
          "in",
          visible.map((row) => row.id),
        )
        .orderBy("approval_items.created_at", "asc")
        .execute(),
    );

    return Promise.all(
      visible.map((approval) =>
        this.withDecisionAbility(tenantContext, viewerEmail, {
          ...approval,
          items: items
            .filter((item) => item.approvalId === approval.id)
            .map(({ approvalId: _approvalId, ...item }) => item),
        }),
      ),
    );
  }

  /**
   * D-AUTOAPROVACAO (dono, 08/11/2026): quem pediu não decide, salvo se a organização liberar.
   * A MESMA função responde à tela (`viewerIsRequester`) e recusa em `decideItem`.
   */
  private async autorNaoDecide(
    tenantContext: TenantContext,
    viewerEmail: string,
    requestedByUserId: string | null | undefined,
  ): Promise<boolean> {
    if (!requestedByUserId) return false;
    return withTenant(this.db, tenantContext, async (trx) => {
      const { userId } = await this.resolveActor(trx, viewerEmail);
      if (userId !== requestedByUserId) return false;
      const org = await trx
        .selectFrom("organizations")
        .select("discount_self_decision_allowed as liberado")
        .where("id", "=", tenantContext.organizationId)
        .executeTakeFirstOrThrow();
      return !org.liberado;
    });
  }

  private async withDecisionAbility<
    T extends {
      category: string;
      relatedProposalId: string | null;
      requestedByUserId?: string | null;
      items: Array<{ id: string; proposalItemId: string | null; status: string }>;
    },
  >(tenantContext: TenantContext, viewerEmail: string, approval: T) {
    const comAlcada = await this.porAlcada(tenantContext, viewerEmail, approval);
    const viewerIsRequester =
      approval.items.some((item) => item.status === "pendente") &&
      (await this.autorNaoDecide(tenantContext, viewerEmail, approval.requestedByUserId));
    return { ...comAlcada, viewerIsRequester };
  }

  /**
   * CRM-NEG D2 (dono, 06/12/2026): "15–30% decide o gestor direto; 30–50% exceção, decide o
   * administrador (o Diretor só se for gestor direto). Rejeitar exige a mesma alçada de
   * aprovar." O backend já recusa com 403 (`assertCanDecideDiscount`/`assertIsDeciderFor`);
   * aqui a MESMA regra é perguntada antes, por item pendente, para a tela só oferecer o botão a
   * quem o servidor deixa decidir. Não afrouxa nada: quem decide continua sendo
   * `decideItem`. `null` = não se aplica (categoria sem alçada de desconto) — a tela cai na
   * regra de capacidade de sempre. `deciderLabel` é só texto de leitura para quem não decide.
   */
  private async porAlcada<
    T extends {
      category: string;
      relatedProposalId: string | null;
      items: Array<{ id: string; proposalItemId: string | null; status: string }>;
    },
  >(
    tenantContext: TenantContext,
    viewerEmail: string,
    approval: T,
  ): Promise<
    Omit<T, "items"> & {
      deciderLabel: string | null;
      items: Array<
        T["items"][number] & { viewerCanApprove: boolean | null; viewerCanReject: boolean | null }
      >;
    }
  > {
    const neutral = () => ({
      ...approval,
      deciderLabel: null as string | null,
      items: approval.items.map((item) => ({
        ...item,
        viewerCanApprove: null as boolean | null,
        viewerCanReject: null as boolean | null,
      })),
    });
    if (approval.category !== "comerciais" || !approval.relatedProposalId) return neutral();
    if (!approval.items.some((item) => item.status === "pendente")) return neutral();

    let proposal;
    try {
      proposal = await this.proposals.findById(
        tenantContext,
        viewerEmail,
        approval.relatedProposalId,
      );
    } catch {
      return neutral();
    }

    const attempt = (check: () => Promise<unknown>) =>
      check().then(
        () => true,
        () => false,
      );
    const canReject = await attempt(() =>
      this.approvalTiers.assertIsDeciderFor(tenantContext, viewerEmail, proposal.createdByUserId),
    );
    const items = await Promise.all(
      approval.items.map(async (item) => {
        if (item.status !== "pendente") {
          return { ...item, viewerCanApprove: null as boolean | null, viewerCanReject: null };
        }
        const proposalItem = proposal.items.find(
          (candidate) => candidate.id === item.proposalItemId,
        );
        const viewerCanApprove = proposalItem
          ? await attempt(() =>
              this.approvalTiers.assertCanDecideDiscount(
                tenantContext,
                viewerEmail,
                Number(proposalItem.discountPercent),
                proposal.createdByUserId,
              ),
            )
          : false;
        return { ...item, viewerCanApprove, viewerCanReject: canReject as boolean | null };
      }),
    );

    const deciderLabel = await withTenant(this.db, tenantContext, async (trx) => {
      const managerId = await this.approvalTiers.resolveDirectManagerId(
        trx,
        proposal.createdByUserId,
      );
      if (!managerId) return "Administrador da Organização";
      const manager = await trx
        .selectFrom("users")
        .select("name")
        .where("id", "=", managerId)
        .executeTakeFirst();
      return manager?.name ?? "Administrador da Organização";
    });

    return { ...approval, deciderLabel: deciderLabel as string | null, items };
  }

  async findById(tenantContext: TenantContext, viewerEmail: string, id: string) {
    const approval = await withTenant(this.db, tenantContext, (trx) =>
      this.selectListBuilder(trx).where("approvals.id", "=", id).executeTakeFirst(),
    );
    if (!approval || !this.scopeKey(approval))
      throw new NotFoundException("aprovação não encontrada");
    const inScope = await this.isRowInScope(tenantContext, viewerEmail, approval);
    if (!inScope) throw new NotFoundException("aprovação não encontrada");
    const items = await withTenant(this.db, tenantContext, (trx) =>
      this.selectItems(trx, id).execute(),
    );
    return this.withDecisionAbility(tenantContext, viewerEmail, { ...approval, items });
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
      // Fase 8 (doc 14 §8.2, item 25 do §4.3) — a faixa que cobre o PIOR desconto da leva
      // determina a alçada/prazo da aprovação como um todo (a aprovação é uma unidade; um item
      // dentro dela pode precisar de uma alçada maior que os outros, e é essa a que manda).
      // Antes desta fase estas colunas (migration 0042) só existiam, nunca eram escritas.
      const tiers = await this.approvalTiers.list(tenantContext);
      const highestDiscount = Math.max(...result.overItems.map((item) => item.discountPercent));
      const decidingTier = this.approvalTiers.resolveTier(tiers, highestDiscount);

      const created = await withTenant(this.db, tenantContext, async (trx) => {
        const actor = await this.resolveActor(trx, viewerEmail);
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
            required_tier_level: decidingTier?.level ?? null,
            current_tier_level: decidingTier?.level ?? null,
            deadline_at: decidingTier ? this.approvalTiers.deadlineFor(decidingTier) : null,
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

        await this.notifyOrgAdminsOfApproval(
          trx,
          tenantContext.organizationId,
          `Desconto acima do limite — Proposta v${result.proposal.version}`,
          insertedApproval.id,
          // N-CRM-B04: o gestor direto do vendedor é quem decide a faixa intermediária (D30).
          await this.approvalTiers.resolveDirectManagerId(trx, result.proposal.createdByUserId),
        );

        return insertedApproval.id;
      });

      return {
        requiresApproval: true as const,
        approval: await this.findById(tenantContext, viewerEmail, created),
      };
    } catch (error) {
      if (this.isUniqueViolation(error)) {
        throw new BadRequestException("já existe uma aprovação pendente para esta proposta");
      }
      throw error;
    }
  }

  /** Mesmo padrão de `ProductsService.isUniqueCodeViolation` (Fase 8) — `approvals_org_proposal_pending_unique_idx` (migration 0011). */
  private isUniqueViolation(error: unknown): boolean {
    return (
      typeof error === "object" &&
      error !== null &&
      "code" in error &&
      (error as { code?: string }).code === "23505"
    );
  }

  /**
   * Fase 21 (doc 12 §3, Tema 8 Parte B) — notificação real ("aprovações pendentes"). Escrita
   * direta em `notifications` (INSERT via Kysely, mesma trx) em vez de injetar
   * `NotificationsModule` aqui: `approvals` não precisa de leitura/regra de negócio do módulo
   * de notificações, só grava uma linha própria — importar o módulo inteiro para isso seria
   * acoplamento desnecessário (mesmo raciocínio de "3 linhas simples > abstração prematura"
   * já registrado em outras fases). Destinatários: todo `org_admin` (sempre decide) e o gestor direto
   * do vendedor (`teams.manager_user_id`, D30 — N-CRM-B04).
   */
  private async notifyOrgAdminsOfApproval(
    trx: Transaction<Database>,
    organizationId: string,
    subject: string,
    approvalId: string,
    directManagerUserId: string | null = null,
  ): Promise<void> {
    const admins = await trx
      .selectFrom("users")
      .select("id")
      .where("role", "=", "org_admin")
      .execute();
    const recipients = new Set(admins.map((admin) => admin.id));
    if (directManagerUserId) recipients.add(directManagerUserId);
    if (recipients.size === 0) return;
    await trx
      .insertInto("notifications")
      .values(
        [...recipients].map((userId) => ({
          organization_id: organizationId,
          user_id: userId,
          kind: "aprovacao_pendente",
          title: `Aprovação pendente: ${subject}`,
          route: "/app/approvals",
          source_table: "approvals",
          source_id: approvalId,
        })),
      )
      .execute();
  }

  /**
   * U-CRMB-18 (QA F3, 09/11/2026, CMCRM-045) — a notificacao "Aprovacao pendente: ..." criada
   * por `notifyOrgAdminsOfApproval` ficava com `read_at` nulo para sempre depois do item ser
   * decidido: o unico jeito de marca-la lida era `PATCH /notifications/:id/read`, que exige o
   * usuario abrir o sino e clicar, nao a decisao em si. Resolve (marca lida) todas as
   * notificacoes desta aprovacao quando ela deixa de precisar de atencao (aprovada/rejeitada
   * por completo) -- 'parcial' ainda tem item pendente, continua precisando de atencao.
   *
   * CMCRM-F4-007 (QA F4, 10/11/2026): marcar lida resolvia o sino, mas o TEXTO continuava
   * "Aprovação pendente: ..." para sempre — quem abria a notificação depois de decidida lia
   * uma frase que já não era verdade. `outcome` é sempre "aprovada"/"rejeitada" aqui (quem
   * chama só entra neste método nesses dois casos — "parcial" não chega a chamar).
   */
  private async resolveApprovalNotifications(
    trx: Transaction<Database>,
    approvalId: string,
    outcome: "aprovada" | "rejeitada",
  ): Promise<void> {
    const label = outcome === "aprovada" ? "Aprovação aprovada" : "Aprovação rejeitada";
    const pendentes = await trx
      .selectFrom("notifications")
      .select(["id", "title"])
      .where("source_table", "=", "approvals")
      .where("source_id", "=", approvalId)
      .where("read_at", "is", null)
      .execute();
    const now = new Date().toISOString();
    for (const notification of pendentes) {
      await trx
        .updateTable("notifications")
        .set({
          read_at: now,
          title: notification.title.replace(/^Aprovação pendente:/, `${label}:`),
        })
        .where("id", "=", notification.id)
        .execute();
    }
  }

  /**
   * N-CRM-B04 — aviso ao solicitante quando a aprovação sai da fila (nenhum item pendente).
   * Não avisa quem decidiu a própria aprovação (exceção de autoaprovação): já sabe.
   */
  private async notifyRequesterOfDecision(
    trx: Transaction<Database>,
    approval: { id: string; subject: string; requestedByUserId: string | null; category: string },
    overallStatus: string,
    deciderUserId: string,
  ): Promise<void> {
    if (approval.category !== "comerciais") return;
    if (!approval.requestedByUserId || approval.requestedByUserId === deciderUserId) return;
    const RESULTADOS: Record<string, string> = {
      aprovada: "aprovada",
      rejeitada: "rejeitada — a proposta voltou a rascunho",
    };
    const resultado = RESULTADOS[overallStatus] ?? "decidida parcialmente";
    const orgRow = await trx
      .selectFrom("approvals")
      .select("organization_id")
      .where("id", "=", approval.id)
      .executeTakeFirstOrThrow();
    await trx
      .insertInto("notifications")
      .values({
        organization_id: orgRow.organization_id,
        user_id: approval.requestedByUserId,
        kind: "aprovacao_decidida",
        title: `Sua aprovação foi ${resultado}: ${approval.subject}`,
        route: "/app/approvals",
        source_table: "approvals_decision",
        source_id: approval.id,
      })
      .execute();
  }

  /**
   * Decisão real por item — bifurca por categoria (doc 10 §6, Fase 10):
   * - 'comerciais' (Fase 9, comportamento INALTERADO): efeito imediato em
   *   `proposals`/`proposal_items` via `ProposalsService`, nunca escrita direta; ao decidir o
   *   último item pendente, finaliza chamando `submitForSending` de novo.
   * - 'ia' (Fase 10, novo): este serviço só atualiza `approval_items`/`approvals` (as próprias
   *   tabelas) e emite `ai.approval.decided` — o efeito real (criar tarefa, etc.) mora no
   *   listener de `ai-agents` (ver nota de arquitetura no topo do arquivo). `emitAsync`
   *   aguarda o listener terminar antes de responder — decisão continua síncrona do ponto de
   *   vista do usuário.
   */
  /**
   * Quem decide primeiro leva. A aprovação fica travada até o commit, para duas decisões de itens
   * diferentes não deixarem de ver uma à outra; o item só muda se ainda está pendente.
   */
  private async tomarItem(
    trx: Transaction<Database>,
    approvalId: string,
    itemId: string,
    dto: DecideApprovalItemDto,
    userId: string,
  ) {
    await trx
      .selectFrom("approvals")
      .select("id")
      .where("id", "=", approvalId)
      .forUpdate()
      .execute();
    const tomado = await trx
      .updateTable("approval_items")
      .set({
        status: dto.decision,
        decided_by_user_id: userId,
        decided_at: new Date().toISOString(),
        // U-CRMB-14 (QA F2, 08/11/2026, CMCRM-033): "toda decisão exige justificativa".
        decision_justification: dto.justification,
      })
      .where("id", "=", itemId)
      .where("status", "=", "pendente")
      .executeTakeFirst();
    if (tomado.numUpdatedRows === 0n) throw new BadRequestException("item já decidido");
  }

  async decideItem(
    tenantContext: TenantContext,
    viewerEmail: string,
    approvalId: string,
    itemId: string,
    dto: DecideApprovalItemDto,
  ) {
    const approval = await this.findById(tenantContext, viewerEmail, approvalId);
    const item = approval.items.find((candidate) => candidate.id === itemId);
    if (!item) throw new NotFoundException("item de aprovação não encontrado");
    // "item já decidido" revela estado: em comerciais só depois da alçada (CRM-A, SEGINFO).
    if (approval.category !== "comerciais" && item.status !== "pendente")
      throw new BadRequestException("item já decidido");

    /**
     * U-CRMB-14 (QA F2, 08/11/2026, CMCRM-033) — D-AUTOAPROVACAO (dono, 08/11/2026): quem
     * SOLICITOU a aprovação (`approvals.requested_by_user_id`, gravado em `submitProposal`)
     * não pode DECIDIR a própria, a não ser que a organização ligue
     * `discount_self_decision_allowed` explicitamente (migration 0096). Checado ANTES de
     * `ApprovalDeciderGuard` já ter deixado passar pela capacidade — a capacidade diz "pode
     * decidir aprovações", não "pode decidir QUALQUER aprovação, inclusive a própria".
     */
    if (await this.autorNaoDecide(tenantContext, viewerEmail, approval.requestedByUserId)) {
      throw new ConflictException(
        "quem solicitou esta aprovação não pode decidir o próprio desconto nesta organização",
      );
    }
    if (approval.category === "comerciais") {
      if (!approval.relatedProposalId || !item.proposalItemId)
        throw new BadRequestException("aprovação sem proposta associada");

      const proposal = await this.proposals.findById(
        tenantContext,
        viewerEmail,
        approval.relatedProposalId,
      );

      /**
       * CRM-A (SEGINFO, 07/12/2026) — ordem: ESCOPO (404, em `findById`) -> ALÇADA (403) ->
       * ESTADO (409/400). Quem não tem alçada recebe 403 seja qual for o estado da proposta;
       * o 409 só aparece para quem tem acesso e alçada, senão viraria oráculo de estado.
       */
      if (dto.decision === "rejeitado") {
        // S-CRM-03 (dono, 06/12/2026): rejeitar exige ser o gestor direto do vendedor ou
        // administrador, como aprovar. Antes de qualquer escrita (`capItemDiscount` abaixo).
        await this.approvalTiers.assertIsDeciderFor(
          tenantContext,
          viewerEmail,
          proposal.createdByUserId,
        );
      } else {
        const proposalItem = proposal.items.find(
          (candidate) => candidate.id === item.proposalItemId,
        );
        if (!proposalItem) throw new NotFoundException("item da proposta não encontrado");
        await this.approvalTiers.assertCanDecideDiscount(
          tenantContext,
          viewerEmail,
          Number(proposalItem.discountPercent),
          proposal.createdByUserId,
        );
      }

      if (item.status !== "pendente") throw new BadRequestException("item já decidido");

      /**
       * N-CRM-B01 — pré-condição ANTES de gravar qualquer coisa: a proposta precisa seguir
       * aguardando_aprovacao. Se já foi aceita/recusada/enviada (dado antigo ou corrida), a
       * decisão não commita e a API responde 409, em vez de gravar o item e só depois falhar
       * com 400 no `submitForSending`.
       */
      if (proposal.status !== "aguardando_aprovacao") {
        throw new ConflictException(
          `a proposta está '${proposal.status}' e não aguarda mais aprovação — esta decisão não pode ser registrada`,
        );
      }

      // Achado da revisão de segurança pós-implementação da Fase 9: `stillPending` NÃO pode
      // usar o `approval.items` buscado no início da chamada — sob 2 decisões concorrentes de
      // itens diferentes da mesma aprovação, cada chamada veria o item irmão ainda 'pendente'
      // (a outra transação ainda não commitou) e nenhuma das duas finalizaria o envio,
      // deixando a proposta presa em 'aguardando_aprovacao' para sempre. `siblingStatuses` é
      // lido de novo, DEPOIS do UPDATE deste item, dentro da mesma transação que já o commitou.
      // Conferências e leituras antes; a gravação entra na transação de quem tomar o item.
      const efeitoNaProposta =
        dto.decision === "aprovado"
          ? await this.proposals.markItemDiscountApproved(
              tenantContext,
              viewerEmail,
              approval.relatedProposalId,
              item.proposalItemId,
            )
          : /**
             * Fase 3 (doc 14 §2, escopo 5): rejeitar continua capando o desconto no teto de
             * AUTO-APROVAÇÃO — o `max_percent` da faixa automática de `approval_tiers`, que é o
             * substituto exato do antigo `organizations.discount_approval_threshold_percent`.
             * Capar no teto da faixa em que o item caiu deixaria o desconto ainda pendente de
             * aprovação depois de uma rejeição, o que não é rejeitar.
             */
            await this.proposals.capItemDiscount(
              tenantContext,
              viewerEmail,
              approval.relatedProposalId,
              item.proposalItemId,
              await this.approvalTiers.autoApproveCeiling(tenantContext),
            );

      const siblingStatuses = await withTenant(this.db, tenantContext, async (trx) => {
        const actor = await this.resolveActor(trx, viewerEmail);
        await this.tomarItem(trx, approvalId, itemId, dto, actor.userId);
        await efeitoNaProposta(trx);

        const rows = await trx
          .selectFrom("approval_items")
          .select("status")
          .where("approval_id", "=", approvalId)
          .execute();
        const overallStatus = this.deriveOverallStatus(rows.map((row) => row.status));
        await trx
          .updateTable("approvals")
          .set({ status: overallStatus })
          .where("id", "=", approvalId)
          .execute();
        if (overallStatus === "aprovada" || overallStatus === "rejeitada") {
          await this.resolveApprovalNotifications(trx, approvalId, overallStatus);
        }
        // N-CRM-B04: ao decidir o ÚLTIMO item, o solicitante é avisado do resultado.
        // Só quando NENHUM item está pendente: a decisão parcial não avisa (CHANGELOG).
        if (!rows.some((row) => row.status === "pendente")) {
          await this.notifyRequesterOfDecision(trx, approval, overallStatus, actor.userId);
        }
        return rows.map((row) => row.status);
      });

      const stillPending = siblingStatuses.some((status) => status === "pendente");
      if (!stillPending) {
        if (this.deriveOverallStatus(siblingStatuses) === "rejeitada") {
          // Decisão do dono (06/12/2026, S-CRM-03): tudo rejeitado → a proposta volta a
          // rascunho para o vendedor; não vai ao cliente.
          await this.proposals.returnToDraft(
            tenantContext,
            viewerEmail,
            approval.relatedProposalId,
          );
        } else {
          await this.proposals.submitForSending(
            tenantContext,
            viewerEmail,
            approval.relatedProposalId,
          );
        }
      }

      return this.findById(tenantContext, viewerEmail, approvalId);
    }

    if (approval.category === "ia") {
      if (!approval.relatedLeadId && !approval.relatedOpportunityId && !approval.relatedCompanyId)
        throw new BadRequestException("aprovação sem entidade associada");

      await withTenant(this.db, tenantContext, async (trx) => {
        const actor = await this.resolveActor(trx, viewerEmail);
        await this.tomarItem(trx, approvalId, itemId, dto, actor.userId);
        const rows = await trx
          .selectFrom("approval_items")
          .select("status")
          .where("approval_id", "=", approvalId)
          .execute();
        const overallStatus = this.deriveOverallStatus(rows.map((row) => row.status));
        await trx
          .updateTable("approvals")
          .set({ status: overallStatus })
          .where("id", "=", approvalId)
          .execute();
        if (overallStatus === "aprovada" || overallStatus === "rejeitada") {
          await this.resolveApprovalNotifications(trx, approvalId, overallStatus);
        }
      });

      // Aguardado (emitAsync) — decisão continua síncrona para quem chamou este método
      // (mesma garantia "decisão de aprovação é sempre síncrona" da Fase 9), mas a EXECUÇÃO
      // do efeito real (ex. criar tarefa) mora no listener de `ai-agents`, não aqui — ver
      // nota de arquitetura no topo do arquivo.
      await this.events.emitAsync("ai.approval.decided", {
        tenantContext,
        viewerEmail,
        approvalId,
        itemId,
        decision: dto.decision,
        payload: item.payload as Record<string, unknown> | null,
        relatedLeadId: approval.relatedLeadId,
        relatedOpportunityId: approval.relatedOpportunityId,
        relatedCompanyId: approval.relatedCompanyId,
      });

      return this.findById(tenantContext, viewerEmail, approvalId);
    }

    throw new BadRequestException(
      `decisão real ainda não implementada para a categoria '${approval.category}'`,
    );
  }
}
