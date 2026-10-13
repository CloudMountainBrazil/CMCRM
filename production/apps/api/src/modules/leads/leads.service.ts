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
import type { ConvertLeadDto } from "./dto/convert-lead.dto.js";
import type { CreateLeadDto } from "./dto/create-lead.dto.js";
import type { UpdateLeadDto } from "./dto/update-lead.dto.js";
import {
  computeLeadScore,
  type LeadScoreFactor,
  type LeadScoreInput,
  type LeadScoreSeverity,
} from "./lead-score.js";

interface ViewerScope {
  userId: string;
  role: string;
  profileSlug: string | null;
}

const DETAIL_COLUMNS = [
  "leads.id",
  "leads.contact_name as contactName",
  "leads.origin",
  "leads.status",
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
] as const;

/**
 * Dona de `leads` (doc 10 §2 item 3). `convert()` é a única integração real com o módulo
 * `opportunities` — via `OpportunitiesService.create()` (chamada de serviço do módulo dono,
 * doc 06 §3.1), nunca um INSERT direto em `opportunities` a partir daqui.
 */
@Injectable()
export class LeadsService {
  constructor(
    @Inject(KYSELY_DB) private readonly db: Kysely<Database>,
    @Inject(OpportunitiesService) private readonly opportunities: OpportunitiesService,
  ) {}

  private async resolveViewer(trx: Transaction<Database>, email: string): Promise<ViewerScope> {
    const user = await trx
      .selectFrom("users")
      .leftJoin("permission_profiles", "permission_profiles.id", "users.permission_profile_id")
      .select(["users.id", "users.role", "permission_profiles.slug as profileSlug"])
      .where("users.email", "=", email)
      .executeTakeFirst();
    if (!user) throw new ForbiddenException("usuário autenticado não encontrado na organização");
    return { userId: user.id, role: user.role, profileSlug: user.profileSlug ?? null };
  }

  /** Mesmo recorte de `OpportunitiesService`: Gestor (equipe)/Pré-vendas (vinculados) — ver doc 01 §13.3/§13.5. */
  private async resolveScopeCondition(trx: Transaction<Database>, viewer: ViewerScope) {
    if (
      viewer.role === "org_admin" ||
      viewer.profileSlug === "executivo-comercial" ||
      viewer.profileSlug === "visualizador"
    ) {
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
    return null;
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

  async list(tenantContext: TenantContext, viewerEmail: string) {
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
      const scopeCondition = await this.resolveScopeCondition(trx, viewer);
      if (scopeCondition) builder = builder.where(scopeCondition);
      const rows = await builder.orderBy("leads.created_at", "desc").limit(500).execute();
      return rows.map((row) => this.withScore(row));
    });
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

  async findById(tenantContext: TenantContext, viewerEmail: string, id: string) {
    return withTenant(this.db, tenantContext, async (trx) => {
      const viewer = await this.resolveViewer(trx, viewerEmail);
      let builder = this.selectDetail(trx, id);
      const scopeCondition = await this.resolveScopeCondition(trx, viewer);
      if (scopeCondition) builder = builder.where(scopeCondition);
      const lead = await builder.executeTakeFirst();
      if (!lead) throw new NotFoundException("lead não encontrado");
      return this.withScore(lead);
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

  async create(tenantContext: TenantContext, dto: CreateLeadDto) {
    return withTenant(this.db, tenantContext, async (trx) => {
      if (dto.ownerUserId) await this.assertUserInOrg(trx, dto.ownerUserId);
      const inserted = await trx
        .insertInto("leads")
        .values({
          organization_id: tenantContext.organizationId,
          contact_name: dto.contactName ?? null,
          origin: dto.origin,
          channel_handle: dto.channelHandle,
          message: dto.message ?? null,
          owner_user_id: dto.ownerUserId ?? null,
        })
        .returning(["id"])
        .executeTakeFirstOrThrow();
      return this.selectDetail(trx, inserted.id).executeTakeFirstOrThrow();
    });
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
      let existingBuilder = trx.selectFrom("leads").select(["id"]).where("id", "=", id);
      const scopeCondition = await this.resolveScopeCondition(trx, viewer);
      if (scopeCondition) existingBuilder = existingBuilder.where(scopeCondition);
      const existing = await existingBuilder.executeTakeFirst();
      if (!existing) throw new NotFoundException("lead não encontrado");
      if (dto.ownerUserId) await this.assertUserInOrg(trx, dto.ownerUserId);

      await trx
        .updateTable("leads")
        .set({
          ...(dto.contactName !== undefined ? { contact_name: dto.contactName } : {}),
          ...(dto.origin !== undefined ? { origin: dto.origin } : {}),
          ...(dto.channelHandle !== undefined ? { channel_handle: dto.channelHandle } : {}),
          ...(dto.message !== undefined ? { message: dto.message } : {}),
          ...(dto.ownerUserId !== undefined ? { owner_user_id: dto.ownerUserId } : {}),
          ...(dto.status !== undefined ? { status: dto.status } : {}),
        })
        .where("id", "=", id)
        .execute();

      return this.selectDetail(trx, id).executeTakeFirstOrThrow();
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
      let leadBuilder = trx.selectFrom("leads").select(["id", "status"]).where("id", "=", id);
      const scopeCondition = await this.resolveScopeCondition(trx, viewer);
      if (scopeCondition) leadBuilder = leadBuilder.where(scopeCondition);
      const lead = await leadBuilder.executeTakeFirst();
      if (!lead) throw new NotFoundException("lead não encontrado");
      if (lead.status === "convertido") throw new BadRequestException("lead já convertido");

      const opportunity = await this.opportunities.create(tenantContext, viewerEmail, {
        name: dto.opportunityName,
        companyId: dto.companyId,
        value: dto.value,
        ownerUserId: dto.ownerUserId,
        origin: "lead-convertido",
      });

      await trx
        .updateTable("leads")
        .set({
          status: "convertido",
          converted_company_id: dto.companyId,
          converted_opportunity_id: opportunity.id as string,
        })
        .where("id", "=", id)
        .execute();

      return this.selectDetail(trx, id).executeTakeFirstOrThrow();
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
}
