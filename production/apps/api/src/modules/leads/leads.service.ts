import {
  BadGatewayException,
  BadRequestException,
  ForbiddenException,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
} from "@nestjs/common";
import { randomUUID } from "node:crypto";
import { ConfigService } from "@nestjs/config";
import type { Kysely, Transaction } from "kysely";
import { sql } from "kysely";
import { gerarTextoViaGateway } from "ai-gateway";
import {
  resolveCmsaasApiKey,
  withTenant,
  type Database,
  type TenantContext,
  reservadorDeSaldoDeIa,
} from "db";
import { KYSELY_DB } from "../../db/db.module.js";
import { requireEnv } from "../../config/require-env.js";
import { OpportunitiesService } from "../opportunities/opportunities.service.js";
import { vincularLeadAoCertame } from "./bid-link.js";
import { sincronizarPrevisao } from "../radar/lembretes.js";
import type { ConvertLeadDto } from "./dto/convert-lead.dto.js";
import type { CreateLeadDto } from "./dto/create-lead.dto.js";
import type { UpdateLeadDto } from "./dto/update-lead.dto.js";
import { assertOrgAdminForUnarchive } from "../permissions/archive.js";
import {
  computeLeadScore,
  type LeadScoreFactor,
  type LeadScoreInput,
  type LeadScoreSeverity,
} from "./lead-score.js";
import {
  enqueueAutomationRuns,
  enqueueFieldChangeRuns,
} from "../automations/automation-enqueue.js";
import {
  buildAutomationSnapshot,
  readNativeFields,
  diffNativeFields,
  isEntityArchivedForAutomation,
} from "../automations/automation-snapshot.js";
import {
  loadCustomFieldListColumns,
  setManyCustomFieldsOnCreate,
} from "../custom-fields/custom-field-write.js";
import { resolveCustomFieldListFilterIds } from "../custom-fields/custom-field-filter.js";
import { isOwnRowsProfile } from "../permissions/row-scope.js";
import { licitacaoDoLead } from "../radar/origens.js";

/**
 * U-CRMB-22 onda 4 (GANCHOS reais, dono 09/11/2026). Campos nativos elegíveis a disparar
 * `mudanca_campo` — chave igual ao nome da COLUNA, mesma convenção de
 * `AUTOMATION_NATIVE_FIELDS` em `automation-snapshot.ts`.
 */
interface ViewerScope {
  userId: string;
  role: string;
  profileSlug: string | null;
  /** Migration 0122: `legacy` vê a organização; `own` (e sem perfil) só o próprio. */
  dataScope: "legacy" | "own";
}

/** `ai_runs.agent_key` desta tarefa (Fase 4, K-E2) — mesma chave declarada no catálogo do heartbeat (`infra/temporal/src/platform/catalogo-de-tarefas.ts`). */
const SCORE_EXPLANATION_TASK_TYPE = "sistema:explicacao-pontuacao-lead";

export interface LeadScoreExplanationDto {
  explanation: string;
  cached: boolean;
  generatedAt: string;
}

/**
 * Função pura (doc 05, mesma disciplina de `lead-score.ts`): monta o prompt só a partir dos
 * `scoreFactors` REAIS que `computeLeadScore()` devolveu — nunca inventa um fator que não esteja
 * na lista (ordem do dono, 19/10/2026: "a explicação não pode prometer o que o dado não
 * sustenta"). Fica aqui, não em `lead-score.ts`, porque aquele arquivo é explicitamente sem I/O
 * e este texto só existe para alimentar uma chamada de rede.
 */
function buildScoreExplanationPrompt(
  score: number,
  severity: LeadScoreSeverity,
  factors: LeadScoreFactor[],
): string {
  const fatores =
    factors.length > 0
      ? factors.map((f) => `- ${f.label} (peso ${f.weight > 0 ? "+" : ""}${f.weight})`).join("\n")
      : "- Nenhum fator com peso diferente de zero foi identificado para este lead.";
  return (
    `Você explica, em português do Brasil e em até 3 frases curtas, por que este lead de CRM ` +
    `recebeu a pontuação ${score} (classificação "${severity}"), para o vendedor que vai ler na ` +
    `ficha do lead.\n\n` +
    `Baseie-se EXCLUSIVAMENTE nos fatores reais abaixo — nunca invente um fator que não esteja ` +
    `nesta lista:\n${fatores}\n\n` +
    `A pontuação parte de uma base neutra de 50 e cada fator soma ou subtrai pontos a partir ` +
    `dela. Fale só do lead, nunca do modelo de IA, do provedor ou de custo. Não prometa ` +
    `precisão que estes poucos fatores não sustentam.`
  );
}

const DETAIL_COLUMNS = [
  "leads.id",
  "leads.contact_name as contactName",
  "leads.origin",
  "leads.status",
  "leads.status_reason as statusReason",
  "leads.channel_handle as channelHandle",
  "leads.message",
  "leads.owner_user_id as ownerUserId",
  "owner.name as ownerName",
  "leads.converted_company_id as convertedCompanyId",
  // doc 12 Fase 4: "Convertido em" nunca apareceu na lista de produção — o dado
  // (`convertedCompanyId`) já era real desde a Fase 3 do Gate F, só faltava o nome
  // legível (join com `companies`, mesmo padrão já usado por `CompaniesService` para
  // `economicGroupName`).
  "convertedCompany.name as convertedCompanyName",
  "leads.converted_opportunity_id as convertedOpportunityId",
  "leads.ambiguous_matches as ambiguousMatches",
  "leads.ai_suggestion_pending as aiSuggestionPending",
  "leads.created_at as createdAt",
  "leads.updated_at as updatedAt",
  "leads.archived_at as archivedAt",
] as const;

/**
 * Dona de `leads` (doc 10 §2 item 3). `convert()` é a única integração real com o módulo
 * `opportunities` — via `OpportunitiesService.create()` (chamada de serviço do módulo dono,
 * doc 06 §3.1), nunca um INSERT direto em `opportunities` a partir daqui.
 */
@Injectable()
export class LeadsService {
  private readonly logger = new Logger(LeadsService.name);

  constructor(
    @Inject(KYSELY_DB) private readonly db: Kysely<Database>,
    @Inject(OpportunitiesService) private readonly opportunities: OpportunitiesService,
    @Inject(ConfigService) private readonly config: ConfigService,
  ) {}

  private async resolveViewer(trx: Transaction<Database>, email: string): Promise<ViewerScope> {
    const user = await trx
      .selectFrom("users")
      .leftJoin("permission_profiles", "permission_profiles.id", "users.permission_profile_id")
      .select([
        "users.id",
        "users.role",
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
    };
  }

  /** Mesmo recorte de `OpportunitiesService`: Gestor (equipe)/Pré-vendas (vinculados) — ver doc 01 §13.3/§13.5. */
  private async resolveScopeCondition(trx: Transaction<Database>, viewer: ViewerScope) {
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
      return sql<boolean>`leads.owner_user_id in (select id from users where team_id in (${sql.join(teamIds)}))`;
    }
    if (viewer.profileSlug === "pre-vendas") {
      return sql<boolean>`leads.owner_user_id = ${viewer.userId}`;
    }
    // `data_scope` legacy (perfil de antes da migration 0122) mantém a visão da organização;
    // `own`, e usuário sem perfil, só enxergam o que é seu (decisão do dono, 18/11/2026).
    if (viewer.dataScope === "legacy" && !isOwnRowsProfile(viewer)) return null;
    return sql<boolean>`leads.owner_user_id = ${viewer.userId}`;
  }

  /**
   * Pontuação (doc 13/10/2026, decisão do dono): calculada em memória sobre as colunas que
   * `DETAIL_COLUMNS` já traz, sem consulta extra — obrigatório para `list()`, que devolve até
   * 500 linhas por chamada. Ver `lead-score.ts` para os pesos e a classificação MEDIDO/
   * EMPRESTADO/ZERO de cada fator.
   */
  private withScore<T extends LeadScoreInput>(
    row: T,
  ): T & { score: number; scoreSeverity: LeadScoreSeverity; scoreFactors: LeadScoreFactor[] } {
    const { score, severity, factors } = computeLeadScore(row);
    return { ...row, score, scoreSeverity: severity, scoreFactors: factors };
  }

  /** D-ARQUIVAR (decisão do dono, 09/11/2026) — `includeArchived` default `false`. */
  async list(
    tenantContext: TenantContext,
    viewerEmail: string,
    includeArchived?: boolean,
    /** U-CRMB-22 onda 4 — filtro de lista por campo personalizado (os dois sempre juntos). */
    customFieldId?: string,
    customFieldValue?: string,
  ) {
    return withTenant(this.db, tenantContext, async (trx) => {
      const viewer = await this.resolveViewer(trx, viewerEmail);
      let builder = trx
        .selectFrom("leads")
        .leftJoin("users as owner", "owner.id", "leads.owner_user_id")
        .leftJoin(
          "companies as convertedCompany",
          "convertedCompany.id",
          "leads.converted_company_id",
        )
        .select(DETAIL_COLUMNS);
      if (!includeArchived) builder = builder.where("leads.archived_at", "is", null);
      // CRM-R1b (dono, 11/12/2026): lead anonimizado (LGPD) sai da lista de ativos, com ou sem
      // arquivados. A linha e a trilha ficam; o detalhe por id e a exportação LGPD continuam.
      builder = builder.where("leads.anonymized_at", "is", null);
      if (customFieldId) {
        if (!customFieldValue) {
          throw new BadRequestException("informe o valor do campo personalizado escolhido");
        }
        const ids = await resolveCustomFieldListFilterIds(
          trx,
          tenantContext.organizationId,
          "lead",
          customFieldId,
          customFieldValue,
        );
        builder =
          ids.length > 0
            ? builder.where("leads.id", "in", ids)
            : builder.where(sql<boolean>`false`);
      }
      const scopeCondition = await this.resolveScopeCondition(trx, viewer);
      if (scopeCondition) builder = builder.where(scopeCondition);
      const rows = await builder.orderBy("leads.created_at", "desc").limit(500).execute();
      // U-CRMB-22-LISTA (dono 09/11/2026) — coluna de campo personalizado (`show_in_list`),
      // uma consulta em lote na MESMA trx para a página inteira (nunca N por linha).
      const customFieldsByEntityId = await loadCustomFieldListColumns(
        trx,
        "lead",
        rows.map((row) => row.id),
      );
      return rows.map((row) => ({
        ...this.withScore(row),
        customFields: customFieldsByEntityId.get(row.id) ?? {},
      }));
    });
  }

  /** Lê só os campos nativos elegíveis a gancho de automação, com a chave igual ao nome da coluna. */
  private async readAutomationNativeFields(
    trx: Transaction<Database>,
    id: string,
  ): Promise<Record<string, unknown>> {
    return (await readNativeFields(trx, "lead", id))!;
  }

  /**
   * U-CRMB-22 onda 4 (GANCHOS reais, dono 09/11/2026). Mesma disciplina de
   * `CompaniesService.triggerFieldChangeAutomation`.
   */
  private async triggerFieldChangeAutomation(
    trx: Transaction<Database>,
    organizationId: string,
    leadId: string,
    before: Record<string, unknown>,
  ): Promise<void> {
    if (await isEntityArchivedForAutomation(trx, "lead", leadId)) return;
    const after = await this.readAutomationNativeFields(trx, leadId);
    const changed = diffNativeFields(before, after);
    if (changed.length === 0) return;
    const snapshot = await buildAutomationSnapshot(trx, "lead", leadId, after);
    await enqueueFieldChangeRuns(
      trx,
      organizationId,
      "lead",
      leadId,
      changed,
      snapshot,
      `${leadId}:${new Date().toISOString()}`,
    );
  }

  private selectDetail(trx: Transaction<Database>, id: string) {
    return trx
      .selectFrom("leads")
      .leftJoin("users as owner", "owner.id", "leads.owner_user_id")
      .leftJoin(
        "companies as convertedCompany",
        "convertedCompany.id",
        "leads.converted_company_id",
      )
      .select(DETAIL_COLUMNS)
      .where("leads.id", "=", id);
  }

  /** Dos `ids`, os que `findById` entregaria a este viewer — mesmo recorte, numa transação só. */
  async visibleIds(
    tenantContext: TenantContext,
    viewerEmail: string,
    ids: string[],
  ): Promise<Set<string>> {
    if (ids.length === 0) return new Set();
    return withTenant(this.db, tenantContext, async (trx) => {
      const viewer = await this.resolveViewer(trx, viewerEmail);
      let builder = trx.selectFrom("leads").select("leads.id").where("leads.id", "in", ids);
      const scopeCondition = await this.resolveScopeCondition(trx, viewer);
      if (scopeCondition) builder = builder.where(scopeCondition);
      return new Set((await builder.execute()).map((row) => row.id));
    });
  }

  async findById(tenantContext: TenantContext, viewerEmail: string, id: string) {
    return withTenant(this.db, tenantContext, async (trx) => {
      const viewer = await this.resolveViewer(trx, viewerEmail);
      let builder = this.selectDetail(trx, id);
      const scopeCondition = await this.resolveScopeCondition(trx, viewer);
      if (scopeCondition) builder = builder.where(scopeCondition);
      const lead = await builder.executeTakeFirst();
      if (!lead) throw new NotFoundException("lead não encontrado");
      // Só depois do recorte de visibilidade: origem, itens e edital da licitação do lead.
      return { ...this.withScore(lead), licitacao: await licitacaoDoLead(trx, id) };
    });
  }

  /**
   * Achado real de revisão de segurança (Fase 3, doc 10 §6, severidade média): FK de
   * `leads.owner_user_id` para `users.id` é checada pelo Postgres ignorando RLS — sem esta
   * validação, um `ownerUserId` de OUTRO tenant era aceito silenciosamente pela FK (mesmo
   * achado corrigido em `OpportunitiesService.assertUserInOrg`). A query roda sob
   * `withTenant()`, RLS já filtra fora do tenant.
   */
  private async assertUserInOrg(trx: Transaction<Database>, userId: string) {
    const row = await trx
      .selectFrom("users")
      .select("id")
      .where("id", "=", userId)
      .executeTakeFirst();
    if (!row) throw new BadRequestException("usuário inválido");
  }

  async create(tenantContext: TenantContext, dto: CreateLeadDto, viewerEmail?: string) {
    return withTenant(this.db, tenantContext, (trx) =>
      this.createInTransaction(trx, tenantContext, dto, viewerEmail),
    );
  }

  /** Quem cria o lead a partir de outro registro (certame, fornecedor) usa o mesmo commit. */
  async createInTransaction(
    trx: Transaction<Database>,
    tenantContext: TenantContext,
    dto: Omit<CreateLeadDto, "origin"> & { origin: CreateLeadDto["origin"] | "licitacao" },
    viewerEmail?: string,
  ) {
    if (dto.ownerUserId) await this.assertUserInOrg(trx, dto.ownerUserId);
    // CRM-B: quem só enxerga o próprio registro não cria um lead que some da sua lista.
    const creator = viewerEmail ? await this.resolveViewer(trx, viewerEmail) : null;
    const defaultOwnerUserId = creator && isOwnRowsProfile(creator) ? creator.userId : null;
    const inserted = await trx
      .insertInto("leads")
      .values({
        organization_id: tenantContext.organizationId,
        contact_name: dto.contactName ?? null,
        origin: dto.origin,
        channel_handle: dto.channelHandle,
        message: dto.message ?? null,
        owner_user_id: dto.ownerUserId ?? defaultOwnerUserId,
      })
      .returning(["id"])
      .executeTakeFirstOrThrow();

    // Lead à mão que é uma licitação: a recusa desfaz o lead junto (mesma transação).
    if (dto.bid)
      await vincularLeadAoCertame(
        trx,
        tenantContext.organizationId,
        tenantContext.actorUserId ?? null,
        inserted.id,
        {
          ...dto.bid,
          distinctFrom: dto.distinctFrom,
        },
      );

    await setManyCustomFieldsOnCreate(
      trx,
      tenantContext.organizationId,
      "lead",
      inserted.id,
      dto.customFields,
    );

    const nativeFields = await this.readAutomationNativeFields(trx, inserted.id);
    const snapshot = await buildAutomationSnapshot(trx, "lead", inserted.id, nativeFields);
    await enqueueAutomationRuns(trx, tenantContext.organizationId, {
      entityType: "lead",
      entityId: inserted.id,
      triggerType: "registro_criado",
      snapshot,
      dedupeToken: inserted.id,
      triggerEvent: "lead.created",
    });

    return this.withScore(await this.selectDetail(trx, inserted.id).executeTakeFirstOrThrow());
  }

  /**
   * Achado real de revisão de segurança (Fase 3, doc 10 §6, severidade alta) — mesmo
   * problema de `OpportunitiesService.update()`: sem o filtro de escopo, um perfil
   * escopado (Gestor/Pré-vendas) conseguia editar um lead fora do seu escopo de
   * visibilidade só sabendo o UUID.
   */
  async update(tenantContext: TenantContext, viewerEmail: string, id: string, dto: UpdateLeadDto) {
    return withTenant(this.db, tenantContext, async (trx) => {
      const viewer = await this.resolveViewer(trx, viewerEmail);
      let existingBuilder = trx
        .selectFrom("leads")
        .select(["id", "status", "archived_at as archivedAt"])
        .where("id", "=", id);
      const scopeCondition = await this.resolveScopeCondition(trx, viewer);
      if (scopeCondition) existingBuilder = existingBuilder.where(scopeCondition);
      // Travado: descartar não passa por cima de uma conversão em andamento.
      const existing = await existingBuilder.forUpdate().executeTakeFirst();
      if (!existing) throw new NotFoundException("lead não encontrado");
      const beforeNativeFields = await this.readAutomationNativeFields(trx, id);
      const mudaSituacao = dto.status !== undefined && dto.status !== existing.status;
      const motivo = dto.statusReason?.trim() || null;
      if (mudaSituacao && existing.status === "convertido") {
        throw new BadRequestException("lead já convertido não muda de situação");
      }
      if (mudaSituacao && dto.status === "convertido") {
        throw new BadRequestException("para converter o lead, use Converter em oportunidade");
      }
      if (mudaSituacao && dto.status === "descartado" && !motivo) {
        throw new BadRequestException("informe o motivo do descarte");
      }
      if (dto.ownerUserId) await this.assertUserInOrg(trx, dto.ownerUserId);

      /** D-ARQUIVAR (decisão do dono, 09/11/2026) — desarquivar é restrito ao org_admin. */
      if (dto.archived === false && existing.archivedAt) {
        await assertOrgAdminForUnarchive(trx, viewerEmail);
      }

      await trx
        .updateTable("leads")
        .set({
          ...(dto.contactName !== undefined ? { contact_name: dto.contactName } : {}),
          ...(dto.origin !== undefined ? { origin: dto.origin } : {}),
          ...(dto.channelHandle !== undefined ? { channel_handle: dto.channelHandle } : {}),
          ...(dto.message !== undefined ? { message: dto.message } : {}),
          ...(dto.ownerUserId !== undefined ? { owner_user_id: dto.ownerUserId } : {}),
          ...(dto.status !== undefined ? { status: dto.status } : {}),
          // O motivo é o da situação atual: muda junto com ela.
          ...(mudaSituacao ? { status_reason: motivo } : {}),
          ...(dto.archived !== undefined
            ? { archived_at: dto.archived ? new Date().toISOString() : null }
            : {}),
        })
        .where("id", "=", id)
        .execute();

      await this.triggerFieldChangeAutomation(
        trx,
        tenantContext.organizationId,
        id,
        beforeNativeFields,
      );

      return this.withScore(await this.selectDetail(trx, id).executeTakeFirstOrThrow());
    });
  }

  /**
   * Conversão real (doc 05 §10, Roteiro C): cria a Opportunity de verdade via
   * `OpportunitiesService.create()` (chamada de serviço, não INSERT cruzado) dentro da MESMA
   * transação/tenant, marca o lead `convertido` e grava a FK de volta — mesmo par
   * bidirecional que `Lead.convertedOpportunityId`/`Lead.convertedCompanyId` já modelava no
   * protótipo (`o pacote de dados mockados do Gate E/src/fixtures/leads.ts`).
   */
  async convert(
    tenantContext: TenantContext,
    viewerEmail: string,
    id: string,
    dto: ConvertLeadDto,
  ) {
    return withTenant(this.db, tenantContext, async (trx) => {
      const viewer = await this.resolveViewer(trx, viewerEmail);
      let leadBuilder = trx
        .selectFrom("leads")
        .select(["id", "status", "owner_user_id as ownerUserId"])
        .where("id", "=", id)
        // Dois cliques ao mesmo tempo passam um de cada vez.
        .forUpdate();
      const scopeCondition = await this.resolveScopeCondition(trx, viewer);
      if (scopeCondition) leadBuilder = leadBuilder.where(scopeCondition);
      const lead = await leadBuilder.executeTakeFirst();
      if (!lead) throw new NotFoundException("lead não encontrado");
      if (lead.status === "convertido") throw new BadRequestException("lead já convertido");

      // CMCRM-039 (QA E2E 08/11/2026): sem `dto.ownerUserId`, a oportunidade nascia sem
      // responsável — o diálogo de conversão não tinha o campo, chegava `undefined`, e
      // `OpportunitiesService.create()` grava `owner_user_id: null` quando ausente. Default:
      // o dono do LEAD (se tiver), senão quem está convertendo — nunca fica sem dono por
      // omissão de UI.
      const ownerUserId = dto.ownerUserId ?? lead.ownerUserId ?? viewer.userId;

      const lotes = await this.lotesDaConversao(trx, id, dto.lots);

      const opportunity = await this.opportunities.createInTransaction(
        trx,
        tenantContext,
        viewerEmail,
        {
          name: dto.opportunityName,
          companyId: dto.companyId,
          // Com lotes, o valor é a soma deles: nada é contado duas vezes.
          value: lotes ? lotes.total : dto.value,
          ownerUserId,
          origin: "lead-convertido",
        },
      );

      if (lotes) {
        await trx
          .insertInto("bid_lot_values")
          .values(
            lotes.itens.map((l) => ({
              organization_id: tenantContext.organizationId,
              bid_id: lotes.bidId,
              item: l.item,
              opportunity_id: opportunity.id as string,
              value: l.value,
            })),
          )
          .execute();
      }

      await trx
        .updateTable("leads")
        .set({
          status: "convertido",
          converted_company_id: dto.companyId,
          converted_opportunity_id: opportunity.id as string,
        })
        .where("id", "=", id)
        .execute();

      // R3-9C-A05: a previsão nasce da sessão confirmada, sem passar por cima da data digitada.
      const certame = await trx
        .selectFrom("bid_leads")
        .select("bid_id")
        .where("lead_id", "=", id)
        .executeTakeFirst();
      if (certame) await sincronizarPrevisao(trx, tenantContext.organizationId, certame.bid_id);

      // R4-3-008: os anexos do lead passam à oportunidade, sem novo envio.
      await trx
        .updateTable("documents")
        .set({ company_id: dto.companyId, opportunity_id: opportunity.id as string })
        .where("lead_id", "=", id)
        .where("opportunity_id", "is", null)
        .execute();

      return this.withScore(await this.selectDetail(trx, id).executeTakeFirstOrThrow());
    });
  }

  /** Lotes só de lead de licitação; lote separado pertence ao lead dele. */
  private async lotesDaConversao(
    trx: Transaction<Database>,
    leadId: string,
    lots?: { item: number; value: number }[],
  ) {
    const vinculo = await trx
      .selectFrom("bid_leads")
      .leftJoin("bid_lots", "bid_lots.id", "bid_leads.lot_id")
      .select(["bid_leads.bid_id as bidId", "bid_lots.lot as lote"])
      .where("bid_leads.lead_id", "=", leadId)
      .executeTakeFirst();
    if (!lots?.length) return null;
    if (!vinculo) throw new BadRequestException("este lead não é de uma licitação");
    if (new Set(lots.map((l) => l.item)).size !== lots.length)
      throw new BadRequestException("lote repetido");
    await sql`select 1 from bids where id = ${vinculo.bidId} for no key update`.execute(trx);
    const separados = await trx
      .selectFrom("bid_leads")
      .innerJoin("bid_lots", "bid_lots.id", "bid_leads.lot_id")
      .select("bid_lots.lot")
      .where("bid_leads.bid_id", "=", vinculo.bidId)
      .execute();
    const alheio = lots.find((l) =>
      vinculo.lote
        ? String(l.item) !== vinculo.lote
        : separados.some((s) => s.lot === String(l.item)),
    );
    if (alheio)
      throw new BadRequestException(`o lote ${alheio.item} pertence a outro lead desta licitação`);
    const ja = await trx
      .selectFrom("bid_lot_values")
      .select("item")
      .where("bid_id", "=", vinculo.bidId)
      .where(
        "item",
        "in",
        lots.map((l) => l.item),
      )
      .executeTakeFirst();
    if (ja)
      throw new BadRequestException(`o lote ${ja.item} já está na previsão de outra oportunidade`);
    const total = Math.round(lots.reduce((s, l) => s + l.value, 0) * 100) / 100;
    return { bidId: vinculo.bidId, itens: lots, total };
  }

  /** Lotes da licitação que este lead pode levar para a oportunidade. */
  async bidOfLead(tenantContext: TenantContext, viewerEmail: string, id: string) {
    await this.findById(tenantContext, viewerEmail, id);
    return withTenant(this.db, tenantContext, async (trx) => {
      const v = await trx
        .selectFrom("bid_leads")
        .innerJoin("bids", "bids.id", "bid_leads.bid_id")
        .leftJoin("bid_lots", "bid_lots.id", "bid_leads.lot_id")
        .select([
          "bids.id as bidId",
          "bids.agency_name as orgao",
          "bids.process as processo",
          "bids.number as numero",
          "bids.year as ano",
          "bid_lots.lot as lote",
          "bid_lots.title as loteObjeto",
        ])
        .where("bid_leads.lead_id", "=", id)
        .executeTakeFirst();
      if (!v) return { bid: null };
      const entrada = await trx
        .selectFrom("radar_entries")
        .select(["id", "notice"])
        .where("bid_id", "=", v.bidId)
        .orderBy("changed_at", "desc")
        .limit(1)
        .executeTakeFirst();
      const fora = await sql<{ item: string }>`
        select t.lot as item from bid_leads l join bid_lots t on t.id = l.lot_id where l.bid_id = ${v.bidId} and l.lead_id <> ${id}
        union select item::text from bid_lot_values where bid_id = ${v.bidId}`.execute(trx);
      const itens = (
        (
          entrada?.notice as
            | {
                itens?: {
                  numero: number;
                  descricao: string;
                  orcamento: { valor: number | null };
                }[];
              }
            | undefined
        )?.itens ?? []
      )
        .filter(
          (i) =>
            (!v.lote || String(i.numero) === v.lote) &&
            !fora.rows.some((f) => f.item === String(i.numero)),
        )
        .map((i) => ({ item: i.numero, descricao: i.descricao, valorEstimado: i.orcamento.valor }));
      const duvida = await sql`select 1 from bid_doubts d
          join bids x on x.id = d.bid_id and x.merged_into is null
          join bids y on y.id = d.other_bid_id and y.merged_into is null
         where d.state = 'pendente' and ${v.bidId}::uuid in (d.bid_id, d.other_bid_id) limit 1`.execute(
        trx,
      );
      return {
        bid: {
          repetida: duvida.rows.length > 0,
          orgao: v.orgao,
          processo: v.processo,
          numero: v.numero,
          ano: v.ano,
          lote: v.lote,
          loteObjeto: v.loteObjeto,
          entradaId: entrada?.id ?? null,
          itens,
        },
      };
    });
  }

  /**
   * Vincular o lead a um negócio que já existe (R3-9C-A07): não cria outro, não muda valor nem
   * titular. Os anexos acompanham, no mesmo commit.
   */
  async linkOpportunity(
    tenantContext: TenantContext,
    viewerEmail: string,
    id: string,
    opportunityId: string,
  ) {
    await this.opportunities.findById(tenantContext, viewerEmail, opportunityId);
    return withTenant(this.db, tenantContext, async (trx) => {
      const viewer = await this.resolveViewer(trx, viewerEmail);
      let builder = trx
        .selectFrom("leads")
        .select(["id", "status", "converted_opportunity_id as vinculada"])
        .where("id", "=", id)
        .forUpdate();
      const scopeCondition = await this.resolveScopeCondition(trx, viewer);
      if (scopeCondition) builder = builder.where(scopeCondition);
      const lead = await builder.executeTakeFirst();
      if (!lead) throw new NotFoundException("lead não encontrado");
      // Segundo clique, ou outra pessoa na mesma oportunidade: o vínculo já é este.
      if (lead.vinculada === opportunityId)
        return this.withScore(await this.selectDetail(trx, id).executeTakeFirstOrThrow());
      if (lead.status === "convertido") throw new BadRequestException("lead já convertido");
      const opp = await trx
        .selectFrom("opportunities")
        .select(["company_id as companyId", "status"])
        .where("id", "=", opportunityId)
        .where("deleted_at", "is", null)
        .executeTakeFirst();
      if (!opp || opp.status !== "aberta")
        throw new BadRequestException("escolha uma oportunidade em aberto");
      await trx
        .updateTable("leads")
        .set({
          status: "convertido",
          converted_company_id: opp.companyId,
          converted_opportunity_id: opportunityId,
        })
        .where("id", "=", id)
        .execute();
      await trx
        .updateTable("documents")
        .set({ company_id: opp.companyId, opportunity_id: opportunityId })
        .where("lead_id", "=", id)
        .where("opportunity_id", "is", null)
        .execute();
      return this.withScore(await this.selectDetail(trx, id).executeTakeFirstOrThrow());
    });
  }

  /**
   * Fase 10 (doc 10 §3, padrão de flag neutra do prompt desta fase): único método que escreve
   * `ai_suggestion_pending` — chamado pelo módulo `ai-agents` (nunca um SELECT/UPDATE direto
   * na tabela `leads` a partir de lá, mesma disciplina de "validação de posse cross-módulo
   * chama o serviço do módulo dono"). `leads` não importa `ai-agents` — dependência
   * unidirecional preservada.
   */
  async setAiSuggestionPending(tenantContext: TenantContext, id: string, pending: boolean) {
    return withTenant(this.db, tenantContext, async (trx) => {
      await trx
        .updateTable("leads")
        .set({ ai_suggestion_pending: pending })
        .where("id", "=", id)
        .execute();
    });
  }

  /**
   * Fase 4, keytask K-E2 (ordem do dono, 19/10/2026) — explicação em texto da pontuação do
   * lead, SOB DEMANDA e COM CACHE: uma chamada paga por clique, nunca repetida nas aberturas
   * seguintes. O número (`computeLeadScore`) é determinístico e já existe; só a explicação em
   * linguagem natural passa por IA, e só quando ainda não existe uma gravada.
   *
   * Cache em `ai_runs` (não uma coluna nova em `leads`) — mesma tabela que já é o ledger local
   * de toda execução de IA por `target_type`/`target_id`, sem precisar de migration: uma linha
   * `status: "concluido"` com `agent_key = ${SCORE_EXPLANATION_TASK_TYPE}` e
   * `target_id = <leadId>` É o cache. Em falha, NENHUMA linha é gravada — o próximo clique tenta
   * de novo, exatamente a disciplina "não grava cache de erro" do desenho do dono.
   *
   * Vai por `generate-text`/`generate-json` (`gerarTextoViaGateway`), nunca pelo laço de
   * ferramentas do botão "Analisar com IA" (`runAgent`/`agent-runtime.ts`) — são caminhos de
   * faturamento DIFERENTES no CMSaaS, e reaproveitar aquele quebraria a cobrança deste. Nunca
   * manda `provider`/`model`: a curadoria do CMSaaS resolve o par a partir de
   * (instalação, task_type); mandar o par faria o CONSUMIDOR vencer, o que a premissa de
   * projeto ("a escolha do provedor não existe no CMCRM") proíbe.
   */
  async getScoreExplanation(
    tenantContext: TenantContext,
    viewerEmail: string,
    id: string,
  ): Promise<LeadScoreExplanationDto> {
    const { score, severity, factors } = await withTenant(this.db, tenantContext, async (trx) => {
      const viewer = await this.resolveViewer(trx, viewerEmail);
      let builder = this.selectDetail(trx, id);
      const scopeCondition = await this.resolveScopeCondition(trx, viewer);
      if (scopeCondition) builder = builder.where(scopeCondition);
      const lead = await builder.executeTakeFirst();
      if (!lead) throw new NotFoundException("lead não encontrado");
      return computeLeadScore(lead);
    });

    const cached = await withTenant(this.db, tenantContext, (trx) =>
      trx
        .selectFrom("ai_runs")
        .select(["output", "created_at as createdAt"])
        .where("agent_key", "=", SCORE_EXPLANATION_TASK_TYPE)
        .where("target_type", "=", "lead")
        .where("target_id", "=", id)
        .where("status", "=", "concluido")
        .orderBy("created_at", "desc")
        .limit(1)
        .executeTakeFirst(),
    );
    if (cached) {
      const output = cached.output as { explanation?: string } | null;
      if (output?.explanation) {
        this.logger.log(
          `explicação de pontuação do lead ${id}: cache hit, nenhuma chamada nova ao CMSaaS`,
        );
        return {
          explanation: output.explanation,
          cached: true,
          generatedAt: cached.createdAt.toISOString(),
        };
      }
    }

    const { apiKey } = await resolveCmsaasApiKey(this.db);
    if (!apiKey) {
      throw new BadGatewayException(
        "a explicação por IA está indisponível (a chave da instalação no CMSaaS não está configurada)",
      );
    }

    this.logger.log(`explicação de pontuação do lead ${id}: cache miss, chamando o CMSaaS`);
    const resultado = await gerarTextoViaGateway(
      {
        baseUrl: requireEnv(this.config, "CMSAAS_BASE_URL"),
        apiKey,
        // D16: há uma pessoa parada na ficha esperando o clique responder.
        natureza: "sincrono",
        reservarSaldo: reservadorDeSaldoDeIa(this.db, tenantContext.organizationId, {
          operacao: `explicacao:${id}`,
        }),
      },
      {
        taskType: SCORE_EXPLANATION_TASK_TYPE,
        prompt: buildScoreExplanationPrompt(score, severity, factors),
        json: false,
      },
      { agentKey: SCORE_EXPLANATION_TASK_TYPE, triggerType: "user" },
    );

    if (!resultado.ok) {
      // Inclui o estado esperado enquanto a curadoria do CMSaaS não grava um par
      // (provider, model) para esta tarefa nova: `pair_unresolved`, mensagem legível vinda de
      // `motivoLegivel` em `ai-gateway`. Nenhuma linha é gravada em `ai_runs` neste ramo.
      throw new BadGatewayException(resultado.motivo);
    }

    const explanation = resultado.dados.text.trim();
    const generatedAt = new Date();
    // r6f: grava o `billed_cost_usd` do proxy (antes nulo), marca `pricing_source = 'proxy'` (já
    // está no faturado do CMSaaS) e soma ao acumulador de orçamento do ciclo.
    await withTenant(this.db, tenantContext, async (trx) => {
      await trx
        .insertInto("ai_runs")
        .values({
          id: randomUUID(),
          organization_id: tenantContext.organizationId,
          agent_key: SCORE_EXPLANATION_TASK_TYPE,
          trigger_type: "manual",
          mode: "real",
          target_type: "lead",
          target_id: id,
          status: "concluido",
          output: JSON.stringify({ explanation }),
          cost_usd: String(resultado.custoCobradoUsd),
          pricing_source: "proxy",
          origin: "proxy",
          finished_at: generatedAt.toISOString(),
        })
        .execute();
    });

    return { explanation, cached: false, generatedAt: generatedAt.toISOString() };
  }
}
