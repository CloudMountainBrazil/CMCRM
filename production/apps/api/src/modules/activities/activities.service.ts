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
import { CompaniesService } from "../companies/companies.service.js";
import { OpportunitiesService } from "../opportunities/opportunities.service.js";
import { PeopleService } from "../people/people.service.js";
import type { CreateActivityDto } from "./dto/create-activity.dto.js";
import type { UpdateActivityDto } from "./dto/update-activity.dto.js";
import { assertNotArchived, assertOrgAdminForUnarchive } from "../permissions/archive.js";
import { isOwnRowsProfile } from "../permissions/row-scope.js";
import { pelaCarteiraAtual } from "../permissions/carteira-atual.js";

interface ViewerScope {
  userId: string;
  role: string;
  profileSlug: string | null;
  /** Migration 0122: `legacy` vê a organização; `own` (e sem perfil) só o próprio. */
  dataScope: "legacy" | "own";
  teamId: string | null;
}

const DETAIL_COLUMNS = [
  "activities.id",
  "activities.kind",
  "activities.subject",
  "activities.notes",
  "activities.occurred_at as occurredAt",
  "activities.company_id as companyId",
  "company.name as companyName",
  "activities.opportunity_id as opportunityId",
  "opportunity.name as opportunityName",
  "activities.person_id as personId",
  "person.name as personName",
  "activities.created_by_user_id as createdByUserId",
  "creator.name as createdByUserName",
  "activities.created_at as createdAt",
  "activities.updated_at as updatedAt",
  "activities.archived_at as archivedAt",
] as const;

/**
 * Dona de `activities` (doc 10 §2 item 3). Log manual de interação — desenhada do zero na
 * Fase 4 (nenhum fixture equivalente no protótipo, a aba "Atividades" 360 era uma timeline
 * derivada de communications+meetings, ainda não reais). Vínculos com empresa/oportunidade/
 * pessoa são validados chamando o SERVIÇO do módulo dono (`CompaniesService`/
 * `OpportunitiesService`/`PeopleService`), nunca por SELECT direto na tabela de outro módulo
 * — regra reforçada explicitamente para esta fase (doc 10 §2 item 3).
 */
@Injectable()
export class ActivitiesService {
  constructor(
    @Inject(KYSELY_DB) private readonly db: Kysely<Database>,
    @Inject(CompaniesService) private readonly companies: CompaniesService,
    @Inject(OpportunitiesService) private readonly opportunities: OpportunitiesService,
    @Inject(PeopleService) private readonly people: PeopleService,
  ) {}

  private async resolveViewer(trx: Transaction<Database>, email: string): Promise<ViewerScope> {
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
   * Recorte análogo ao de `opportunities`/`leads` (doc 01 §13.3/§13.5), aplicado por posse
   * direta (`created_by_user_id`) — doc 01 não descreve, para "Atividades", um vínculo de
   * equipe via campo próprio como faz para oportunidades (`owner_user_id`); usar quem
   * registrou é a leitura mais direta do "Pode: ...tarefas" (§13.4/§13.5) sem fabricar regra
   * que o doc não descreve para este módulo.
   */
  private async resolveScopeCondition(trx: Transaction<Database>, viewer: ViewerScope) {
    const autor = await this.recorteDeAutoria(trx, viewer);
    return autor && pelaCarteiraAtual(trx, viewer, "activities", autor);
  }

  private async recorteDeAutoria(trx: Transaction<Database>, viewer: ViewerScope) {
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
      // CMCRM-F4 (QA F4, mesmo padrao do F4-001 em tasks.service.ts/8721a2bf):
      // manager_user_id nao implica team_id apontar de volta para a propria equipe
      // gerenciada, entao uma atividade registrada DIRETAMENTE pelo gestor (nao por um
      // subordinado) nunca batia no "in (select id from users where team_id in (...))"
      // abaixo.
      if (teamIds.length === 0)
        return sql<boolean>`activities.created_by_user_id = ${viewer.userId}`;
      return sql<boolean>`(activities.created_by_user_id = ${viewer.userId} or activities.created_by_user_id in (select id from users where team_id in (${sql.join(teamIds)})))`;
    }
    if (viewer.profileSlug === "pre-vendas") {
      return sql<boolean>`activities.created_by_user_id = ${viewer.userId}`;
    }
    // `data_scope` legacy (perfil de antes da migration 0122) mantém a visão da organização;
    // `own`, e usuário sem perfil, só enxergam o que é seu (decisão do dono, 18/11/2026).
    if (viewer.dataScope === "legacy" && !isOwnRowsProfile(viewer)) return null;
    return sql<boolean>`activities.created_by_user_id = ${viewer.userId}`;
  }

  private selectDetail(trx: Transaction<Database>, id?: string) {
    let builder = trx
      .selectFrom("activities")
      .leftJoin("companies as company", "company.id", "activities.company_id")
      .leftJoin("opportunities as opportunity", "opportunity.id", "activities.opportunity_id")
      .leftJoin("people as person", "person.id", "activities.person_id")
      .leftJoin("users as creator", "creator.id", "activities.created_by_user_id")
      .select(DETAIL_COLUMNS);
    if (id) builder = builder.where("activities.id", "=", id);
    return builder;
  }

  /** Timeline real de uma empresa/oportunidade/pessoa — usada pelas abas 360 (Fase 4). */
  async list(
    tenantContext: TenantContext,
    viewerEmail: string,
    filter: {
      companyId?: string;
      opportunityId?: string;
      personId?: string;
      /** D-ARQUIVAR (decisão do dono, 09/11/2026) — default esconde atividade arquivada. */
      includeArchived?: boolean;
    },
  ) {
    return withTenant(this.db, tenantContext, async (trx) => {
      const viewer = await this.resolveViewer(trx, viewerEmail);
      let builder = this.selectDetail(trx);
      const scopeCondition = await this.resolveScopeCondition(trx, viewer);
      if (scopeCondition) builder = builder.where(scopeCondition);
      if (!filter.includeArchived) builder = builder.where("activities.archived_at", "is", null);
      if (filter.companyId) builder = builder.where("activities.company_id", "=", filter.companyId);
      if (filter.opportunityId)
        builder = builder.where("activities.opportunity_id", "=", filter.opportunityId);
      if (filter.personId) builder = builder.where("activities.person_id", "=", filter.personId);
      return builder.orderBy("activities.occurred_at", "desc").limit(500).execute();
    });
  }

  async findById(tenantContext: TenantContext, viewerEmail: string, id: string) {
    return withTenant(this.db, tenantContext, async (trx) => {
      const viewer = await this.resolveViewer(trx, viewerEmail);
      let builder = this.selectDetail(trx, id);
      const scopeCondition = await this.resolveScopeCondition(trx, viewer);
      if (scopeCondition) builder = builder.where(scopeCondition);
      const activity = await builder.executeTakeFirst();
      if (!activity) throw new NotFoundException("atividade não encontrada");
      return activity;
    });
  }

  /**
   * Validação real de posse cross-módulo (doc 10 §2 item 3): chama o serviço DONO em vez de
   * consultar a tabela direto. `findById` do módulo dono já aplica RLS de tenant (e, no caso
   * de `opportunities`, escopo por perfil) — "não encontrado" cobre id inexistente, de outro
   * tenant, OU fora do escopo do viewer, sem diferenciar (mesmo princípio de não vazar
   * existência já usado em `opportunities.service.ts`).
   */
  private async assertCompanyRef(
    tenantContext: TenantContext,
    viewerEmail: string,
    companyId: string,
  ) {
    try {
      await this.companies.findById(tenantContext, companyId, viewerEmail);
    } catch {
      throw new BadRequestException("empresa inválida");
    }
    await withTenant(this.db, tenantContext, (trx) =>
      assertNotArchived(trx, "companies", companyId, "a empresa"),
    );
  }

  private async assertOpportunityRef(
    tenantContext: TenantContext,
    viewerEmail: string,
    opportunityId: string,
  ) {
    try {
      await this.opportunities.findById(tenantContext, viewerEmail, opportunityId);
    } catch {
      throw new BadRequestException("oportunidade inválida");
    }
  }

  private async assertPersonRef(
    tenantContext: TenantContext,
    viewerEmail: string,
    personId: string,
  ) {
    try {
      await this.people.findById(tenantContext, personId, viewerEmail);
    } catch {
      throw new BadRequestException("pessoa inválida");
    }
    await withTenant(this.db, tenantContext, (trx) =>
      assertNotArchived(trx, "people", personId, "a pessoa"),
    );
  }

  async create(tenantContext: TenantContext, viewerEmail: string, dto: CreateActivityDto) {
    const actorScope = await withTenant(this.db, tenantContext, (trx) =>
      this.resolveViewer(trx, viewerEmail),
    );
    if (dto.companyId) await this.assertCompanyRef(tenantContext, viewerEmail, dto.companyId);
    if (dto.opportunityId)
      await this.assertOpportunityRef(tenantContext, viewerEmail, dto.opportunityId);
    if (dto.personId) await this.assertPersonRef(tenantContext, viewerEmail, dto.personId);

    return withTenant(this.db, tenantContext, async (trx) => {
      const inserted = await trx
        .insertInto("activities")
        .values({
          organization_id: tenantContext.organizationId,
          kind: dto.kind,
          subject: dto.subject,
          notes: dto.notes ?? null,
          occurred_at: dto.occurredAt ?? new Date().toISOString(),
          company_id: dto.companyId ?? null,
          opportunity_id: dto.opportunityId ?? null,
          person_id: dto.personId ?? null,
          created_by_user_id: actorScope.userId,
        })
        .returning(["id"])
        .executeTakeFirstOrThrow();
      if (dto.opportunityId) await this.contarComoContato(trx, inserted.id);
      return this.selectDetail(trx, inserted.id).executeTakeFirstOrThrow();
    });
  }

  /**
   * Atividade registrada numa oportunidade É contato: sem isto o "Foco do dia" seguia dizendo "sem
   * contato há N dias" depois da ligação. Nunca volta a data para trás nem a joga no futuro.
   */
  private async contarComoContato(trx: Transaction<Database>, atividadeId: string): Promise<void> {
    await sql`
      update opportunities o
         set last_contact_at = greatest(o.last_contact_at, least(a.occurred_at, now()))
        from activities a
       where a.id = ${atividadeId} and o.id = a.opportunity_id
    `.execute(trx);
  }

  async update(
    tenantContext: TenantContext,
    viewerEmail: string,
    id: string,
    dto: UpdateActivityDto,
  ) {
    if (dto.companyId) await this.assertCompanyRef(tenantContext, viewerEmail, dto.companyId);
    if (dto.opportunityId)
      await this.assertOpportunityRef(tenantContext, viewerEmail, dto.opportunityId);
    if (dto.personId) await this.assertPersonRef(tenantContext, viewerEmail, dto.personId);

    return withTenant(this.db, tenantContext, async (trx) => {
      const viewer = await this.resolveViewer(trx, viewerEmail);
      // Mesmo achado de segurança da Fase 3 (doc 10 §6 v1.5 item 8): todo método que busca
      // um registro por id precisa do filtro de escopo, não só os de leitura pública.
      let existingBuilder = trx
        .selectFrom("activities")
        .select(["id", "archived_at as archivedAt"])
        .where("id", "=", id);
      const scopeCondition = await this.resolveScopeCondition(trx, viewer);
      if (scopeCondition) existingBuilder = existingBuilder.where(scopeCondition);
      const existing = await existingBuilder.executeTakeFirst();
      if (!existing) throw new NotFoundException("atividade não encontrada");

      /** D-ARQUIVAR (decisão do dono, 09/11/2026) — desarquivar é restrito ao org_admin. */
      if (dto.archived === false && existing.archivedAt) {
        await assertOrgAdminForUnarchive(trx, viewerEmail);
      }

      await trx
        .updateTable("activities")
        .set({
          ...(dto.kind !== undefined ? { kind: dto.kind } : {}),
          ...(dto.subject !== undefined ? { subject: dto.subject } : {}),
          ...(dto.notes !== undefined ? { notes: dto.notes } : {}),
          ...(dto.occurredAt !== undefined ? { occurred_at: dto.occurredAt } : {}),
          ...(dto.companyId !== undefined ? { company_id: dto.companyId } : {}),
          ...(dto.opportunityId !== undefined ? { opportunity_id: dto.opportunityId } : {}),
          ...(dto.personId !== undefined ? { person_id: dto.personId } : {}),
          ...(dto.archived !== undefined
            ? { archived_at: dto.archived ? new Date().toISOString() : null }
            : {}),
        })
        .where("id", "=", id)
        .execute();
      if (dto.opportunityId !== undefined || dto.occurredAt !== undefined) {
        await this.contarComoContato(trx, id);
      }

      return this.selectDetail(trx, id).executeTakeFirstOrThrow();
    });
  }
}
