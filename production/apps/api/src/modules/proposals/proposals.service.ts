import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Inject,
  Injectable,
  NotFoundException,
  ServiceUnavailableException,
} from "@nestjs/common";
import type { Kysely, Transaction } from "kysely";
import { sql } from "kysely";
import {
  whereOpportunityNotDeleted,
  withTenant,
  type Database,
  type TenantContext,
  scanWithClamav,
  linkDoPar,
} from "db";
import { KYSELY_DB } from "../../db/db.module.js";
import { OpportunitiesService } from "../opportunities/opportunities.service.js";
import { ProductsService } from "../products/products.service.js";
import { ValueTrailService } from "../value-trail/value-trail.service.js";
import { descartarVersao } from "../presales-inbound/proposal-discard.js";
import { ApprovalTiersService } from "../permissions/approval-tiers.service.js";
// Reaproveitado do módulo `documents` (mesmo padrão já usado por
// `CommunicationsService.getAttachmentContent`) — utilitário de storage sem estado, não é
// acesso a tabela de outro módulo.
import { readStoredObject } from "../documents/storage/filesystem-storage.js";
import type { CreateProposalDto } from "./dto/create-proposal.dto.js";
import type { UpdateProposalDto } from "./dto/update-proposal.dto.js";
import { assertOrgAdminForUnarchive } from "../permissions/archive.js";
import { perfilComercialPodeTrocarDono } from "../opportunities/perfis-que-atribuem.js";
import { buildLatestProposalSummary } from "./proposal-summary.js";
import { ESTADO_DO_PRESALES_SQL } from "./presales-estado.js";
import { isOwnRowsProfile } from "../permissions/row-scope.js";

function getStorageRoot(): string {
  const root = process.env.FILESYSTEM_STORAGE_ROOT;
  if (!root) throw new Error("FILESYSTEM_STORAGE_ROOT ausente.");
  return root;
}

/** Cópia de `OpportunitiesService`/`SearchService` — mesma forma, sem importar o `private` da classe dona. */
interface ViewerScope {
  userId: string;
  role: string;
  profileSlug: string | null;
  /** Migration 0122: `legacy` vê a organização; `own` (e sem perfil) só o próprio. */
  dataScope: "legacy" | "own";
  teamId: string | null;
}

const LIST_COLUMNS = [
  "proposals.id",
  "proposals.opportunity_id as opportunityId",
  "proposals.version",
  "proposals.status",
  // F4 do doc 16 (D22/D24): 'crm' | 'presales'. A tela precisa dizer de onde a proposta veio antes
  // de o usuário abrir qualquer detalhe — e é esta coluna que impede a alçada de reabrir o que o
  // Pre-Sales já aprovou sem pagar um join em toda listagem.
  "proposals.origin",
  "proposals.currency",
  "proposals.total_value as totalValue",
  "proposals.net_total_value as netTotalValue",
  "proposals.cbs_value as cbsValue",
  "proposals.ibs_value as ibsValue",
  // LOTE24 (migration 0308): CBS e IBS com a marca, como o CMPCP mandou.
  "proposals.ibs_cbs as ibsCbs",
  "proposals.valid_until as validUntil",
  "proposals.conditions",
  "proposals.responsible_user_id as responsibleUserId",
  "responsible.name as responsibleUserName",
  "proposals.created_by_user_id as createdByUserId",
  "creator.name as createdByUserName",
  "proposals.sent_at as sentAt",
  "proposals.created_at as createdAt",
  "proposals.updated_at as updatedAt",
  "proposals.archived_at as archivedAt",
  // R2-07: proposta do CMPCP sem preço (mesma regra de `propostaSemPreco`); a tela diz "sem preço".
  sql<boolean>`(proposals.origin = 'presales' and (
    exists (select 1 from presales_proposal_provenance ppp where ppp.proposal_id = proposals.id and ppp.proposal_type = 'technical')
    or (proposals.total_value = 0 and not exists (select 1 from proposal_items i where i.proposal_id = proposals.id))
  ))`.as("priceMissing"),
  // CRM-DISC (migration 0152): o PreSales descartou este rascunho. Nulo = vigente.
  "proposals.presales_discarded_at as presalesDiscardedAt",
  sql<number>`(select count(*)::int from proposal_items where proposal_items.proposal_id = proposals.id)`.as(
    "itemCount",
  ),
  // CRM-FINAL2 D1: a proposta do Pre-Sales é lida pela versão DO PRE-SALES (a do vendedor no CRM,
  // `version`, é só o número de ordem na oportunidade e inclui as propostas dele). Nulo = nasceu no CRM.
  sql<
    number | null
  >`(select ppp.presales_version from presales_proposal_provenance ppp where ppp.proposal_id = proposals.id limit 1)`.as(
    "presalesVersion",
  ),
  // CRM-FINAL2 D1: o estado que o Pre-Sales vive hoje. Enquanto o registro entregue está em estado
  // de elaboração (draft/in_approval/revised/rejected), os EVENTOS dizem mais que o último envelope:
  // `proposal_ready` da mesma versão = aprovada; `proposal_submitted` = em aprovação.
  sql<
    string | null
  >`(select ${ESTADO_DO_PRESALES_SQL} from presales_proposal_provenance ppp where ppp.proposal_id = proposals.id limit 1)`.as(
    "presalesEstado",
  ),
  // CRM-ENT: o PDF entregue pelo Pre-Sales aparece no cartão da proposta e na aba Documentos sem
  // abrir o detalhe. Só existe quando o arquivo já foi RECEBIDO (`document_uploaded_at`); o nome é
  // o declarado pelo PreSales e o download é sempre `GET /proposals/:id/document`.
  sql<
    string | null
  >`(select ppp.document_filename from presales_proposal_provenance ppp where ppp.proposal_id = proposals.id and ppp.document_uploaded_at is not null limit 1)`.as(
    "documentFilename",
  ),
  sql<
    string | null
  >`(select ppp.document_size_bytes::text from presales_proposal_provenance ppp where ppp.proposal_id = proposals.id and ppp.document_uploaded_at is not null limit 1)`.as(
    "documentSizeBytes",
  ),
  sql<
    string | null
  >`(select ppp.document_uploaded_at from presales_proposal_provenance ppp where ppp.proposal_id = proposals.id and ppp.document_uploaded_at is not null limit 1)`.as(
    "documentReceivedAt",
  ),
] as const;

// Lista GLOBAL (decisão do dono, 11/10/2026: o menu "Propostas" virou lista real em vez de
// 404) precisa dizer de QUAL empresa e QUAL oportunidade — ausentes de LIST_COLUMNS porque a
// aba da Oportunidade 360 já sabe a própria oportunidade e não paga esse join.
const GLOBAL_LIST_COLUMNS = [
  ...LIST_COLUMNS,
  "opportunities.name as opportunityName",
  "companies.name as companyName",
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
  // F4 do doc 16 (D23): o código com que o item veio do Pre-Sales. Preenchido casando ou não com o
  // catálogo — `productId` nulo com `externalCode` presente é exatamente "veio com código e não
  // achamos o produto", que é diferente de "veio sem código".
  "proposal_items.external_code as externalCode",
  // CRM-ENT2 (migration 0151): opcionais do item entregue pelo CMPCP; nulos quando não vieram.
  // `confidence` e `tax_percent` seguem como string (numeric do Postgres), como os outros números.
  "proposal_items.part_number as partNumber",
  "proposal_items.manufacturer",
  "proposal_items.unit",
  "proposal_items.category",
  "proposal_items.specification",
  "proposal_items.confidence",
  "proposal_items.tax_percent as taxPercent",
  "proposal_items.taxes",
  "proposal_items.ibs_cbs as ibsCbs",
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
/**
 * CRM-FINAL1 D3: quem aprovou ESTA etapa. `details.approver_name` (opcional, declarado pelo
 * Pre-Sales no `proposal_step_approved`) vale mais que o ator do evento, que costuma vir vazio;
 * sem nenhum dos dois, `null` e a tela mostra a etapa sem nome.
 */
export function nomeDeQuemAprovouAEtapa(
  details: Record<string, unknown> | null | undefined,
  atorDoEvento: string | null,
): string | null {
  const declarado = details?.approver_name;
  if (typeof declarado === "string" && declarado.trim()) return declarado.trim();
  return atorDoEvento?.trim() || null;
}

/** CRM-FINAL2 D3: papel de quem aprovou a etapa (`details.approver_role`, opcional); `null` se não veio. */
export function papelDeQuemAprovouAEtapa(
  details: Record<string, unknown> | null | undefined,
): string | null {
  const declarado = details?.approver_role;
  return typeof declarado === "string" && declarado.trim() ? declarado.trim() : null;
}

/**
 * CRM-FINAL2 D4: as etapas aprovadas de UMA versão, uma linha por etapa. O Pre-Sales manda
 * `proposal_step_approved` em TODAS as etapas (a última inclusive) e depois `proposal_ready`;
 * `proposal_ready` não é etapa e nunca entra aqui. Reenvio da mesma etapa vale o mais recente.
 */
export function etapasAprovadasDaVersao(
  eventos: ReadonlyArray<{
    approvedByName: string | null;
    approvedAt: Date | string;
    details: Record<string, unknown> | null;
  }>,
  versaoDoPresales: number,
) {
  const porEtapa = new Map<
    number | null,
    {
      step: number | null;
      stepsTotal: number | null;
      approvedByName: string | null;
      approverRole: string | null;
      approvedAt: string;
    }
  >();
  let semNumero = 0;
  for (const e of eventos) {
    if (Number(e.details?.proposal_version) !== Number(versaoDoPresales)) continue;
    const step = e.details?.step === undefined ? null : Number(e.details.step);
    const linha = {
      step,
      stepsTotal: e.details?.steps_total === undefined ? null : Number(e.details.steps_total),
      approvedByName: nomeDeQuemAprovouAEtapa(e.details, e.approvedByName),
      approverRole: papelDeQuemAprovouAEtapa(e.details),
      approvedAt: e.approvedAt instanceof Date ? e.approvedAt.toISOString() : String(e.approvedAt),
    };
    // Sem número de etapa não há como dizer "mesma etapa": cada evento vira a sua linha.
    porEtapa.set(step === null ? -++semNumero : step, linha);
  }
  return [...porEtapa.values()].sort((a, b) => (a.step ?? 0) - (b.step ?? 0));
}

const MUDOU_DE_SITUACAO = "a proposta mudou de situação enquanto isso; recarregue a página";

@Injectable()
export class ProposalsService {
  constructor(
    @Inject(KYSELY_DB) private readonly db: Kysely<Database>,
    @Inject(OpportunitiesService) private readonly opportunities: OpportunitiesService,
    @Inject(ProductsService) private readonly products: ProductsService,
    // Fase 3 (doc 14 §2, escopo 5) — alçadas em faixas substituem o teto único de desconto.
    @Inject(ApprovalTiersService) private readonly approvalTiers: ApprovalTiersService,
    // CRM-L10: o descarte da proposta local reajusta o vigente pela mesma rotina do Pre-Sales.
    @Inject(ValueTrailService) private readonly valueTrail: ValueTrailService,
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

  /** Cópia de `OpportunitiesService.resolveViewer` (private na classe dona), mesmo padrão já usado por `SearchService`. */
  private async resolveViewerScope(
    trx: Transaction<Database>,
    email: string,
  ): Promise<ViewerScope> {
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

  /**
   * Cópia exata de `OpportunitiesService.resolveScopeCondition` (private na classe dona),
   * mesmo padrão já usado por `SearchService`. `proposals` não tem coluna própria de escopo
   * (ver cabeçalho da classe) — a lista global reaplica aqui o MESMO recorte fino por perfil
   * que `assertOpportunityReadAccess` já aplica na listagem por oportunidade, por JOIN com
   * `opportunities`. Sem isso o tenant continuaria coberto por `withTenant`/RLS, mas um perfil
   * restrito (ex.: pre-vendas) passaria a ver proposta de oportunidade fora do seu escopo —
   * vazamento de dado comercial entre usuários da mesma organização.
   */
  private async resolveOpportunityScope(trx: Transaction<Database>, viewer: ViewerScope) {
    // CRM-B (dono, 06/12/2026): Executivo e Visualizador NÃO veem mais a organização — caem no
    // predicado de dono do fim da função (`isOwnRowsProfile`).
    if (viewer.role === "org_admin") {
      return null;
    }
    if (viewer.profileSlug === "gestor-comercial") {
      const managedTeams = await trx
        .selectFrom("teams")
        .select("id")
        .where("manager_user_id", "=", viewer.userId)
        .execute();
      const teamIds = managedTeams.map((t) => t.id);
      if (teamIds.length === 0) return sql<boolean>`false`;
      return sql<boolean>`opportunities.owner_user_id in (select id from users where team_id in (${sql.join(teamIds)}))`;
    }
    if (viewer.profileSlug === "pre-vendas") {
      return sql<boolean>`(opportunities.owner_user_id = ${viewer.userId} or opportunities.presales_user_id = ${viewer.userId})`;
    }
    // `data_scope` legacy (perfil de antes da migration 0122) mantém a visão da organização;
    // `own`, e usuário sem perfil, só enxergam o que é seu (decisão do dono, 18/11/2026).
    if (viewer.dataScope === "legacy" && !isOwnRowsProfile(viewer)) return null;
    return sql<boolean>`opportunities.owner_user_id = ${viewer.userId}`;
  }

  /**
   * Lista GLOBAL de propostas da organização (decisão do dono, 11/10/2026: o menu
   * "Propostas" virou lista real em vez de "Not Found"). Mesmo padrão de
   * `OpportunitiesService.list()` — `withTenant` + `resolveOpportunityScope` só quando
   * não-nulo + `orderBy` + `limit(500)` sem cursor.
   */
  /** D-ARQUIVAR (decisão do dono, 09/11/2026) — `includeArchived` default `false`. */
  private async listAll(
    tenantContext: TenantContext,
    viewerEmail: string,
    includeArchived?: boolean,
  ) {
    return withTenant(this.db, tenantContext, async (trx) => {
      const viewer = await this.resolveViewerScope(trx, viewerEmail);
      let builder = trx
        .selectFrom("proposals")
        .innerJoin("opportunities", "opportunities.id", "proposals.opportunity_id")
        .innerJoin("companies", "companies.id", "opportunities.company_id")
        .leftJoin("users as responsible", "responsible.id", "proposals.responsible_user_id")
        .leftJoin("users as creator", "creator.id", "proposals.created_by_user_id")
        .select(GLOBAL_LIST_COLUMNS)
        .$call(whereOpportunityNotDeleted);
      if (!includeArchived) builder = builder.where("proposals.archived_at", "is", null);

      const scopeCondition = await this.resolveOpportunityScope(trx, viewer);
      if (scopeCondition) builder = builder.where(scopeCondition);

      return builder.orderBy("proposals.created_at", "desc").limit(500).execute();
    });
  }

  /**
   * Propostas reais de uma oportunidade (aba "Propostas" da Oportunidade 360, doc 10 §3) ou,
   * sem `?opportunityId`, a lista GLOBAL da organização (ver `listAll`).
   */
  async listByOpportunity(
    tenantContext: TenantContext,
    viewerEmail: string,
    opportunityId?: string,
    includeArchived?: boolean,
  ) {
    if (!opportunityId) return this.listAll(tenantContext, viewerEmail, includeArchived);
    await this.assertOpportunityReadAccess(tenantContext, viewerEmail, opportunityId);
    return withTenant(this.db, tenantContext, (trx) => {
      let builder = this.selectListBuilder(trx).where(
        "proposals.opportunity_id",
        "=",
        opportunityId,
      );
      if (!includeArchived) builder = builder.where("proposals.archived_at", "is", null);
      return builder.orderBy("proposals.version", "desc").execute();
    });
  }

  /**
   * Dos `ids`, as propostas que `findById` entregaria a este viewer: a proposta existe e a
   * oportunidade dona está no escopo dele. Duas consultas, qualquer que seja o número de ids.
   */
  async visibleIds(
    tenantContext: TenantContext,
    viewerEmail: string,
    ids: string[],
  ): Promise<Set<string>> {
    if (ids.length === 0) return new Set();
    const rows = await withTenant(this.db, tenantContext, (trx) =>
      trx
        .selectFrom("proposals")
        .select(["id", "opportunity_id as opportunityId"])
        .where("id", "in", ids)
        .execute(),
    );
    const opportunities = await this.opportunities.visibleIds(tenantContext, viewerEmail, [
      ...new Set(rows.map((row) => row.opportunityId)),
    ]);
    return new Set(rows.filter((row) => opportunities.has(row.opportunityId)).map((row) => row.id));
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
    return { ...proposal, items, presales: await this.selectProvenance(tenantContext, id) };
  }

  /**
   * A origem da proposta, quando ela veio do Pre-Sales (F4 do doc 16).
   *
   * Consulta separada, e só no detalhe: numa listagem ela seria um join que devolve nulo em toda
   * proposta nascida aqui, que é a maioria. O que a tela faz com isso é dizer, em voz alta, que a
   * aprovação já aconteceu do outro lado e que a alçada do CRM não a reabre (D24) — sem isso, um
   * desconto de 40% apareceria como se ninguém tivesse decidido nada.
   */
  private async selectProvenance(tenantContext: TenantContext, proposalId: string) {
    const linha = await withTenant(this.db, tenantContext, (trx) =>
      trx
        .selectFrom("presales_proposal_provenance")
        .leftJoin(
          "presales_demands",
          "presales_demands.id",
          "presales_proposal_provenance.demand_id",
        )
        .select([
          "presales_proposal_provenance.demand_id as demandId",
          "presales_proposal_provenance.presales_proposal_id as presalesProposalId",
          "presales_proposal_provenance.presales_version as presalesVersion",
          "presales_proposal_provenance.presales_status as presalesStatus",
          "presales_proposal_provenance.proposal_type as proposalType",
          "presales_proposal_provenance.payment_terms as paymentTerms",
          "presales_proposal_provenance.delivery_terms as deliveryTerms",
          "presales_proposal_provenance.link",
          "presales_proposal_provenance.approved_by_name as approvedByName",
          "presales_proposal_provenance.approved_at as approvedAt",
          "presales_proposal_provenance.approval_max_discount_percent as approvalMaxDiscountPercent",
          "presales_proposal_provenance.document_filename as documentFilename",
          "presales_proposal_provenance.document_mime_type as documentMimeType",
          "presales_proposal_provenance.document_size_bytes as documentSizeBytes",
          "presales_proposal_provenance.document_sha256 as documentSha256",
          "presales_proposal_provenance.document_uploaded_at as documentUploadedAt",
          "presales_proposal_provenance.items_matched as itemsMatched",
          "presales_proposal_provenance.items_unmatched as itemsUnmatched",
          "presales_proposal_provenance.received_at as receivedAt",
          // CRM-ENT2 (migration 0151): opcionais da raiz; nulos quando não vieram.
          "presales_proposal_provenance.tax_included as taxIncluded",
          "presales_proposal_provenance.delivery_days as deliveryDays",
          "presales_proposal_provenance.commercial_assumptions as commercialAssumptions",
          "presales_proposal_provenance.exclusions",
          "presales_proposal_provenance.bom_source as bomSource",
          "presales_demands.demand_ref as demandRef",
        ])
        .where("presales_proposal_provenance.proposal_id", "=", proposalId)
        .executeTakeFirst(),
    );
    if (!linha) return null;
    const { demandId, ...origem } = linha;
    // CRM-ENT: a aprovação de TODAS as etapas do fluxo do Pre-Sales. Cada etapa concluída chega
    // como o evento `proposal_step_approved` (etapa, total, quem, quando) — antes só o aprovador
    // final aparecia na tela e as etapas anteriores só existiam na API da linha do tempo.
    const eventos = await withTenant(this.db, tenantContext, (trx) =>
      trx
        .selectFrom("presales_demand_events")
        .select(["actor_name as approvedByName", "occurred_at as approvedAt", "details"])
        .where("demand_id", "=", demandId)
        .where("event", "=", "proposal_step_approved")
        .orderBy("occurred_at", "asc")
        .execute(),
    );
    const approvals = etapasAprovadasDaVersao(eventos, Number(linha.presalesVersion));
    return {
      ...origem,
      link: linkDoPar(origem.link),
      approvals,
      approvalMaxDiscountPercent:
        linha.approvalMaxDiscountPercent === null ? null : Number(linha.approvalMaxDiscountPercent),
      documentSizeBytes: linha.documentSizeBytes === null ? null : Number(linha.documentSizeBytes),
      // Declarado e ainda não recebido: é o meio do caminho da regra 2 do §4 do plano ("o binário
      // sobe separado do registro"), e a tela precisa poder dizer isso em vez de oferecer um
      // download que dá 404.
      documentPendente: linha.documentSha256 !== null && linha.documentUploadedAt === null,
    };
  }

  /**
   * Baixa o binário real do documento da proposta (achado do dono, 23/09/2026): o arquivo é
   * recebido, validado (sha256) e guardado por `PresalesInboundService.guardarDocumentoDaProposta`
   * sob `presales_proposal_provenance.document_storage_key` — e até esta fase nada o lia de
   * volta. Reusa `findById` para o MESMO recorte de acesso (404 se a proposta não existe ou a
   * oportunidade dona está fora do escopo do viewer, sem diferenciar) antes de tocar em
   * storage — nunca lê o arquivo primeiro e decide visibilidade depois.
   *
   * Serve o arquivo a partir da própria chave de storage do CMCRM, não de
   * `presales.link` (decisão do dono): funciona com o Pre-Sales fora do ar, e não pressupõe
   * que quem usa o CRM tenha acesso ao outro produto.
   */
  async downloadDocument(tenantContext: TenantContext, viewerEmail: string, id: string) {
    const proposal = await this.findById(tenantContext, viewerEmail, id);
    if (!proposal.presales?.documentUploadedAt) {
      throw new NotFoundException(
        "esta proposta não tem documento disponível para download (não veio do CMPCP, ou o arquivo ainda não foi recebido)",
      );
    }

    const row = await withTenant(this.db, tenantContext, (trx) =>
      trx
        .selectFrom("presales_proposal_provenance")
        .select([
          "document_storage_key as documentStorageKey",
          "document_filename as documentFilename",
          "document_mime_type as documentMimeType",
        ])
        .where("proposal_id", "=", id)
        .executeTakeFirst(),
    );
    if (!row?.documentStorageKey) {
      throw new NotFoundException("esta proposta não tem documento disponível para download");
    }

    const data = await readStoredObject(
      getStorageRoot(),
      tenantContext.organizationId,
      row.documentStorageKey,
    );
    // Este arquivo chega do CMPCP sem passar pelo processamento de documentos: a varredura é
    // feita aqui, sobre os mesmos bytes que saem, e a falta de resposta do antivírus recusa.
    const scan = await scanWithClamav(
      process.env.CLAMAV_HOST || "clamav",
      Number(process.env.CLAMAV_PORT) || 3310,
      data,
    ).catch(() => null);
    if (scan?.verdict === "infected")
      throw new ForbiddenException("download bloqueado — o arquivo foi reprovado no scan de vírus");
    if (scan?.verdict !== "clean")
      throw new ServiceUnavailableException(
        "a verificação de segurança não respondeu: tente baixar de novo em instantes",
      );
    return {
      fileName: row.documentFilename ?? "proposta.pdf",
      contentType: row.documentMimeType ?? "application/octet-stream",
      data,
    };
  }

  /**
   * D24 do doc 16 — **a alçada do CRM não reabre o que o Pre-Sales aprovou**.
   *
   * A proposta nascida do outro lado já passou por um fluxo de aprovação lá, com carimbo de quem
   * aprovou e o teto que valia. Submetê-la ao fluxo daqui criaria uma SEGUNDA aprovação para o
   * mesmo compromisso comercial — e uma proposta que o cliente já viu poderia ser "recusada" no
   * CRM depois de aprovada e enviada, o que não é uma alçada, é uma contradição.
   *
   * Editar também não: o dono do conteúdo é o Pre-Sales, e uma edição aqui divergiria em silêncio
   * do documento que o cliente recebeu. O caminho de mudar uma proposta do Pre-Sales é gerar
   * versão nova lá, que chega aqui como registro novo (D22).
   *
   * O teto do CRM continua valendo INTEIRO para as propostas nascidas no CRM — e há teste disso,
   * porque "não reabre" e "deixou de existir" se parecem muito quando ninguém mede.
   */
  private assertNaoEhDoPresales(proposta: { origin: string }, acao: string): void {
    if (proposta.origin === "presales") {
      throw new BadRequestException(
        `esta proposta veio do CMPCP e não ${acao} no CRM — a aprovação dela já aconteceu lá. Para mudá-la, gere uma versão nova no CMPCP.`,
      );
    }
  }

  private assertNaoDescartada(proposta: { presalesDiscardedAt?: string | Date | null }): void {
    if (proposta.presalesDiscardedAt) {
      throw new ConflictException("esta proposta foi descartada e não é mais editada nem enviada");
    }
  }

  private buildLatestProposalSummary(
    version: number,
    status: string,
    currency: string,
    totalValue: number,
  ): string {
    return buildLatestProposalSummary(version, status, currency, totalValue);
  }

  /**
   * Cria proposta real vinculada a uma oportunidade (doc 10 §3, critério central desta fase).
   * Cada item referencia um produto do catálogo (`ProductsService.findById`), mas grava uma
   * CÓPIA de `name`/`referencePrice` no momento da criação (`description`/`unit_price` em
   * `proposal_items`) — a proposta é uma fotografia no tempo, não um espelho ao vivo do
   * catálogo (mesmo racional do `on delete set null` da migration 0010).
   */
  async create(
    tenantContext: TenantContext,
    viewerEmail: string,
    dto: CreateProposalDto,
    // Roda na mesma transação que cria a versão: quem promove itens os toma aqui ou nada nasce.
    aoCriar?: (trx: Transaction<Database>, proposalId: string) => Promise<void>,
  ) {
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

      await aoCriar?.(trx, insertedProposal.id);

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
    this.assertNaoEhDoPresales(existing, "é editada");
    this.assertNaoDescartada(existing);

    /**
     * S-CRM-01 (SEGINFO, dono 06/12/2026) — máquina de estados NO SERVIÇO, valendo para qualquer
     * caminho que chegue aqui (não só a rota). Única mudança de status permitida por PATCH:
     * `enviada -> aceita|recusada` (o cliente respondeu). Todo o resto é recusado com 409:
     * `aguardando_aprovacao -> *` deixaria a aprovação pendente órfã; `rascunho -> aceita|recusada`
     * pularia o envio e a alçada; `* -> rascunho` reabriria proposta já enviada/decidida. Reenviar
     * é sempre `submitForSending`. Mesmo status que o atual é no-op e passa.
     */
    if (dto.status !== undefined && dto.status !== existing.status) {
      const permitida =
        existing.status === "enviada" && (dto.status === "aceita" || dto.status === "recusada");
      if (!permitida) {
        throw new ConflictException(
          `a proposta está '${existing.status}' e não pode ir para '${dto.status}' por edição: ` +
            `só uma proposta enviada pode ser marcada como aceita ou recusada; o envio e a ` +
            `aprovação de desconto seguem o fluxo de aprovações.`,
        );
      }
    }

    await withTenant(this.db, tenantContext, async (trx) => {
      if (dto.responsibleUserId) await this.assertUserInOrg(trx, dto.responsibleUserId);

      /**
       * D-ARQUIVAR (decisão do dono, 09/11/2026) — proposta não tem a regra de 409 (só
       * companies/people); desarquivar é restrito ao Administrador da Organização.
       */
      if (dto.archived === false && existing.archivedAt) {
        await assertOrgAdminForUnarchive(trx, viewerEmail);
      }
      // CRM-RES-B (R2): arquivar é ação de gestão; o Executivo não arquiva (também por aqui).
      if (dto.archived === true) await this.assertGestaoDePropostas(trx, viewerEmail);

      const editada = await trx
        .updateTable("proposals")
        .set({
          ...(dto.status !== undefined ? { status: dto.status } : {}),
          ...(dto.conditions !== undefined ? { conditions: dto.conditions } : {}),
          ...(dto.validUntil !== undefined ? { valid_until: dto.validUntil } : {}),
          ...(dto.responsibleUserId !== undefined
            ? { responsible_user_id: dto.responsibleUserId }
            : {}),
          ...(dto.archived !== undefined
            ? { archived_at: dto.archived ? new Date().toISOString() : null }
            : {}),
        })
        .where("id", "=", id)
        .$if(dto.status !== undefined, (q) => q.where("status", "=", existing.status))
        .executeTakeFirst();
      if (editada.numUpdatedRows === 0n) throw new ConflictException(MUDOU_DE_SITUACAO);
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

  /** CRM-RES-B (R2): quem gerencia propostas — Administrador, Gestor e Diretor Comercial. */
  private async assertGestaoDePropostas(trx: Transaction<Database>, viewerEmail: string) {
    const viewer = await this.resolveViewerScope(trx, viewerEmail);
    if (!perfilComercialPodeTrocarDono(viewer.role, viewer.profileSlug)) {
      throw new ForbiddenException(
        "arquivar proposta é restrito à gestão (Administrador, Gestor ou Diretor Comercial)",
      );
    }
  }

  /**
   * CRM-RES-B (R2): "Arquivar proposta" — ação de gestão que tira a proposta (em QUALQUER estado,
   * inclusive enviada e entregue pelo Pre-Sales) das listas e painéis padrão. Só grava
   * `archived_at` (a auditoria da tabela registra a linha); não altera conteúdo, valor da
   * oportunidade, trilha de valor nem manda evento ao Pre-Sales. Desarquivar segue só org_admin
   * (PATCH `archived:false`). Idempotente.
   */
  async archive(tenantContext: TenantContext, viewerEmail: string, id: string) {
    await withTenant(this.db, tenantContext, (trx) =>
      this.assertGestaoDePropostas(trx, viewerEmail),
    );
    const existing = await this.findById(tenantContext, viewerEmail, id);
    await withTenant(this.db, tenantContext, async (trx) => {
      if (existing.archivedAt) return;
      await trx
        .updateTable("proposals")
        .set({ archived_at: new Date().toISOString() })
        .where("id", "=", id)
        .where("archived_at", "is", null)
        .execute();
    });
    return this.findById(tenantContext, viewerEmail, id);
  }

  /**
   * CRM-L10 (HML70): descarta a versão LOCAL (nascida no CRM, p.ex. "Promover a Proposta").
   *
   * Mesma regra do `proposal_discarded` do Pre-Sales: só RASCUNHO se descarta (enviada, aceita,
   * recusada ou aguardando aprovação = 409; a que veio do Pre-Sales = 400, ela é descartada lá).
   * Reusa `descartarVersao`: marca `presales_discarded_at` (a coluna é a marca única que BOM,
   * whitespace e estado já respeitam), devolve a rascunho os itens que viraram esta versão, e
   * reajusta o resumo da oportunidade. Nada é apagado; a auditoria é o gatilho da tabela.
   */
  async discard(tenantContext: TenantContext, viewerEmail: string, id: string) {
    const existing = await this.findById(tenantContext, viewerEmail, id);
    this.assertNaoEhDoPresales(existing, "é descartada aqui");
    this.assertNaoDescartada(existing);
    if (existing.status !== "rascunho") {
      throw new ConflictException(
        `a proposta está '${existing.status}'; o descarte vale só para rascunho.`,
      );
    }
    await withTenant(this.db, tenantContext, async (trx) => {
      // A trava é a mesma de `descartarVersao` (oportunidade); depois dela, confere de novo.
      await trx
        .selectFrom("opportunities")
        .select("id")
        .where("id", "=", existing.opportunityId)
        .forUpdate()
        .execute();
      const atual = await trx
        .selectFrom("proposals")
        .select(["status", "presales_discarded_at as descartadaEm"])
        .where("id", "=", id)
        .forUpdate()
        .executeTakeFirst();
      if (atual?.status !== "rascunho" || atual.descartadaEm) {
        throw new ConflictException(MUDOU_DE_SITUACAO);
      }
      await descartarVersao(trx, this.valueTrail, {
        organizationId: tenantContext.organizationId,
        demandId: null,
        alvo: {
          proposalId: existing.id,
          opportunityId: existing.opportunityId,
          presalesStatus: "",
          proposalType: null,
          presalesProposalId: "",
          version: existing.version,
          jaDescartada: false,
        },
        // Proposta local nunca decide o valor da oportunidade (só a do Pre-Sales entra na trilha).
        valeComoValor: () => false,
      });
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
    this.assertNaoEhDoPresales(existing, "passa pela alçada de desconto");
    this.assertNaoDescartada(existing);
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
      await this.mudarSituacao(tenantContext, id, existing.status, {
        status: "enviada",
        sent_at: new Date().toISOString(),
      });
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
      await this.mudarSituacao(tenantContext, id, existing.status, {
        status: "aguardando_aprovacao",
      });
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

  /** Grava a situação nova só sobre a que foi lida: de dois cliques, um passa. */
  private async mudarSituacao(
    tenantContext: TenantContext,
    id: string,
    de: string,
    para: { status: "rascunho" | "aguardando_aprovacao" | "enviada"; sent_at?: string },
  ) {
    const gravada = await withTenant(this.db, tenantContext, (trx) =>
      trx
        .updateTable("proposals")
        .set(para)
        .where("id", "=", id)
        .where("status", "=", de as never)
        .executeTakeFirst(),
    );
    if (gravada.numUpdatedRows === 0n) throw new ConflictException(MUDOU_DE_SITUACAO);
  }

  /**
   * Decisão do dono (06/12/2026, S-CRM-03): quando TODOS os itens em aprovação são rejeitados a
   * proposta NÃO vai ao cliente — volta a 'rascunho' (com os descontos já capados) para o
   * vendedor decidir o que fazer. Chamado só por `ApprovalsService.decideItem`.
   */
  async returnToDraft(tenantContext: TenantContext, viewerEmail: string, id: string) {
    const existing = await this.findById(tenantContext, viewerEmail, id);
    if (existing.status !== "aguardando_aprovacao") {
      throw new ConflictException("só uma proposta aguardando aprovação volta a rascunho");
    }
    await this.mudarSituacao(tenantContext, id, existing.status, { status: "rascunho" });
    await this.opportunities.update(tenantContext, viewerEmail, existing.opportunityId, {
      latestProposalSummary: this.buildLatestProposalSummary(
        existing.version,
        "rascunho",
        existing.currency,
        Number(existing.totalValue),
      ),
    });
    return this.findById(tenantContext, viewerEmail, id);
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

    // Devolve a gravação: quem decide a roda na própria transação, sem segunda conexão.
    return (trx: Transaction<Database>) =>
      trx
        .updateTable("proposal_items")
        .set({ discount_approved: true })
        .where("id", "=", itemId)
        .where("proposal_id", "=", proposalId)
        .execute();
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

    return async (trx: Transaction<Database>) => {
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
    };
  }
}
