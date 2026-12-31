import { BadRequestException, Inject, Injectable, NotFoundException } from "@nestjs/common";
import type { Kysely, Transaction } from "kysely";
import { sql } from "kysely";
import { withTenant, type Database, type TenantContext } from "db";
import { KYSELY_DB } from "../../db/db.module.js";
import { ActivitiesService } from "../activities/activities.service.js";
import { CompaniesService } from "../companies/companies.service.js";
import { DocumentsService } from "../documents/documents.service.js";
import { contarEmRisco } from "../analytics/risk-assessment.js";
import { diaDaOrganizacao } from "db";
import { OpportunitiesService } from "../opportunities/opportunities.service.js";
import { PeopleService } from "../people/people.service.js";
import { UsersTeamsService } from "../users-teams/users-teams.service.js";
import type { CreateCompanyWithGroupDto } from "./dto/create-company-with-group.dto.js";
import type { CreateEconomicGroupDto } from "./dto/create-economic-group.dto.js";
import type { LinkKeyPersonDto } from "./dto/link-key-person.dto.js";
import type { UpdateEconomicGroupDto } from "./dto/update-economic-group.dto.js";
import {
  isOwnRowsProfile,
  resolveOwnerRowCondition,
  resolveOwnRowsViewer,
} from "../permissions/row-scope.js";
import { groupVisibleTo } from "./group-visibility.js";
import { assertNotArchived, assertOrgAdminForUnarchive } from "../permissions/archive.js";
import { somaNaMoedaBase, totaisPorMoeda } from "../shared/moeda.js";
import { contemPalavras } from "../shared/contem-palavras.js";

const DETAIL_COLUMNS = [
  "economic_groups.id",
  "economic_groups.name",
  "economic_groups.controlling_company_id as controllingCompanyId",
  "controlling.name as controllingCompanyName",
  "economic_groups.sector",
  "economic_groups.regions",
  "economic_groups.estimated_revenue as estimatedRevenue",
  "economic_groups.potential",
  "economic_groups.classification",
  "economic_groups.responsible_user_id as responsibleUserId",
  "economic_groups.summary",
  "economic_groups.risks",
  "economic_groups.notes",
  "economic_groups.tags",
  "economic_groups.last_reviewed_at as lastReviewedAt",
  "economic_groups.created_at as createdAt",
  "economic_groups.updated_at as updatedAt",
  "economic_groups.archived_at as archivedAt",
] as const;

/**
 * Dono de `economic_groups`/`economic_group_key_people` (doc 12 Fase 1, migration 0016).
 * Compõe dado de módulos alheios (empresas do grupo, oportunidades, atividades, documentos)
 * chamando o `list()` público de cada módulo dono e filtrando em memória pelas empresas do
 * grupo — mesmo padrão de `AnalyticsService` (Fase 11 do Gate F), nunca um SELECT direto
 * numa tabela de outro módulo (doc 10 §2 item 3, regra absoluta). Escrita em `companies` (ao
 * vincular/desvincular uma empresa do grupo) sempre via `CompaniesService.update()`, nunca
 * UPDATE direto aqui.
 */
/** Só os dígitos — o CNPJ chega da tela formatado (`46.294.688/0001-60`) tanto quanto cru. */
function normalizeCnpjDigits(raw: string): string {
  return raw.replace(/\D/g, "");
}

/** Nome e id da controladora que a pessoa não alcança não saem na resposta. */
function hideForeignController(
  group: { controllingCompanyId: string | null },
  visibleCompanyIds: ReadonlySet<string>,
) {
  return group.controllingCompanyId && !visibleCompanyIds.has(group.controllingCompanyId)
    ? { controllingCompanyId: null, controllingCompanyName: null }
    : {};
}

@Injectable()
export class EconomicGroupsService {
  constructor(
    @Inject(KYSELY_DB) private readonly db: Kysely<Database>,
    @Inject(CompaniesService) private readonly companies: CompaniesService,
    @Inject(PeopleService) private readonly people: PeopleService,
    @Inject(OpportunitiesService) private readonly opportunities: OpportunitiesService,
    @Inject(ActivitiesService) private readonly activities: ActivitiesService,
    @Inject(DocumentsService) private readonly documents: DocumentsService,
    @Inject(UsersTeamsService) private readonly usersTeams: UsersTeamsService,
  ) {}

  private selectDetail(trx: Transaction<Database>, id?: string) {
    let builder = trx
      .selectFrom("economic_groups")
      .leftJoin(
        "companies as controlling",
        "controlling.id",
        "economic_groups.controlling_company_id",
      )
      .select(DETAIL_COLUMNS);
    if (id) builder = builder.where("economic_groups.id", "=", id);
    return builder;
  }

  /** D-ARQUIVAR (decisão do dono, 09/11/2026) — `includeArchived` default `false`. */
  async list(
    tenantContext: TenantContext,
    viewerEmail: string,
    query?: string,
    includeArchived?: boolean,
  ) {
    const [groups, allCompanies, allOpportunities, users] = await Promise.all([
      withTenant(this.db, tenantContext, async (trx) => {
        let builder = trx
          .selectFrom("economic_groups")
          .leftJoin(
            "companies as controlling",
            "controlling.id",
            "economic_groups.controlling_company_id",
          )
          .select(DETAIL_COLUMNS);
        if (!includeArchived) builder = builder.where("economic_groups.archived_at", "is", null);
        const trimmed = query?.trim();
        if (trimmed) {
          const trechoDoNome = contemPalavras(trimmed, sql`economic_groups.name`);
          builder = builder.where(
            sql<boolean>`((economic_groups.search_vector @@ websearch_to_tsquery('portuguese', ${trimmed})) or (f_unaccent(economic_groups.name) % f_unaccent(${trimmed})) or ${trechoDoNome})`,
          );
        } else {
          builder = builder.orderBy("economic_groups.created_at", "desc");
        }
        return builder.limit(500).execute();
      }),
      this.companies.list(tenantContext, undefined, undefined, viewerEmail),
      this.opportunities.list(tenantContext, viewerEmail),
      this.usersTeams.listUsers(tenantContext),
    ]);

    // Carteira: quem só vê o seu recebe os grupos com empresa VISÍVEL (a lista de Empresas).
    const ownRows = await this.seesOnlyOwnRows(tenantContext, viewerEmail);
    const visibleCompanyIds = new Set(allCompanies.map((company) => company.id));
    const visibleGroups = ownRows
      ? await withTenant(this.db, tenantContext, async (trx) => {
          const visible: typeof groups = [];
          for (const group of groups) {
            if (await groupVisibleTo(trx, viewerEmail, group.id)) visible.push(group);
          }
          return visible;
        })
      : groups;

    return visibleGroups.map((group) => {
      const memberCompanies = allCompanies.filter(
        (company) => company.economicGroupId === group.id,
      );
      const memberCompanyIds = new Set(memberCompanies.map((company) => company.id));
      const openMembers = allOpportunities.filter(
        (opportunity) =>
          opportunity.status === "aberta" && memberCompanyIds.has(opportunity.companyId),
      );
      const openPipelineValue = somaNaMoedaBase(openMembers);
      return {
        ...group,
        ...(ownRows ? hideForeignController(group, visibleCompanyIds) : {}),
        responsibleName: users.find((user) => user.id === group.responsibleUserId)?.name ?? null,
        companyCount: memberCompanies.length,
        openPipelineValue,
        openPipelineValueByCurrency: totaisPorMoeda(openMembers),
      };
    });
  }

  async findById(tenantContext: TenantContext, viewerEmail: string, id: string) {
    const group = await withTenant(this.db, tenantContext, (trx) =>
      this.selectDetail(trx, id).executeTakeFirst(),
    );
    if (!group) throw new NotFoundException("grupo econômico não encontrado");
    const ownRows = await this.seesOnlyOwnRows(tenantContext, viewerEmail);
    await this.assertGroupVisible(tenantContext, id, viewerEmail);

    const [allCompanies, keyPeopleLinks, allOpportunities, allActivities, allDocuments, users] =
      await Promise.all([
        this.companies.list(tenantContext, undefined, undefined, viewerEmail),
        withTenant(this.db, tenantContext, async (trx) => {
          const personScope = await resolveOwnerRowCondition(trx, viewerEmail, "people");
          return trx
            .selectFrom("economic_group_key_people")
            .innerJoin("people", "people.id", "economic_group_key_people.person_id")
            .select([
              "economic_group_key_people.id",
              "economic_group_key_people.person_id as personId",
              "people.name as personName",
              "people.title as personTitle",
              "economic_group_key_people.note",
              "economic_group_key_people.created_at as createdAt",
            ])
            .where("economic_group_key_people.economic_group_id", "=", id)
            .$if(personScope !== null, (qb) => qb.where(personScope!))
            .orderBy("economic_group_key_people.created_at", "asc")
            .execute();
        }),
        this.opportunities.list(tenantContext, viewerEmail),
        this.activities.list(tenantContext, viewerEmail, {}),
        this.documents.list(tenantContext, viewerEmail, {}),
        this.usersTeams.listUsers(tenantContext),
      ]);

    const memberCompanies = allCompanies.filter((company) => company.economicGroupId === id);
    const memberCompanyIds = new Set(memberCompanies.map((company) => company.id));

    const compareOpportunitiesForGroupSummary = (
      a: (typeof allOpportunities)[number],
      b: (typeof allOpportunities)[number],
    ) => {
      if (a.status !== b.status) return a.status === "aberta" ? -1 : 1;
      return Number(b.value) - Number(a.value);
    };
    const groupOpportunities = allOpportunities
      .filter((opportunity) => memberCompanyIds.has(opportunity.companyId))
      .sort(compareOpportunitiesForGroupSummary)
      .slice(0, 50);
    const groupActivities = allActivities
      .filter((activity) => activity.companyId && memberCompanyIds.has(activity.companyId))
      .slice(0, 30);
    const groupDocuments = allDocuments
      .filter((document) => document.companyId && memberCompanyIds.has(document.companyId))
      .slice(0, 30);

    const openOpportunities = groupOpportunities.filter(
      (opportunity) => opportunity.status === "aberta",
    );
    const openPipelineValue = somaNaMoedaBase(openOpportunities);
    const wonOpportunities = groupOpportunities.filter(
      (opportunity) => opportunity.status === "ganha",
    );
    const wonPipelineValue = somaNaMoedaBase(wonOpportunities);
    const riskyOpportunitiesCount = contarEmRisco(
      openOpportunities,
      await this.opportunities.listStageTransitions(tenantContext, viewerEmail),
      new Date(),
      diaDaOrganizacao(await this.opportunities.fusoDaOrganizacao(tenantContext)),
    );
    const lastActivityAt = groupActivities[0]?.occurredAt ?? null;

    return {
      ...group,
      ...(ownRows
        ? hideForeignController(group, new Set(allCompanies.map((company) => company.id)))
        : {}),
      responsibleName: users.find((user) => user.id === group.responsibleUserId)?.name ?? null,
      companies: memberCompanies.map((company) => ({
        id: company.id,
        name: company.name,
        segment: company.segment,
        sector: company.sector,
        type: company.type,
        relationshipStatus: company.relationshipStatus,
        openPipelineValue: somaNaMoedaBase(
          openOpportunities.filter((opportunity) => opportunity.companyId === company.id),
        ),
        openPipelineValueByCurrency: totaisPorMoeda(
          openOpportunities.filter((opportunity) => opportunity.companyId === company.id),
        ),
      })),
      keyPeople: keyPeopleLinks,
      opportunities: groupOpportunities,
      recentActivities: groupActivities,
      recentDocuments: groupDocuments,
      intelligence: {
        companiesCount: memberCompanies.length,
        keyPeopleCount: keyPeopleLinks.length,
        openPipelineValue,
        openPipelineValueByCurrency: totaisPorMoeda(openOpportunities),
        wonPipelineValue,
        wonPipelineValueByCurrency: totaisPorMoeda(wonOpportunities),
        riskyOpportunitiesCount,
        lastActivityAt,
      },
    };
  }

  async create(tenantContext: TenantContext, dto: CreateEconomicGroupDto, viewerEmail?: string) {
    // A resposta traz o nome da controladora: só empresa que a pessoa alcança.
    if (viewerEmail && dto.controllingCompanyId) {
      await this.companies.findById(tenantContext, dto.controllingCompanyId, viewerEmail);
    }
    const inserted = await withTenant(this.db, tenantContext, async (trx) => {
      if (dto.controllingCompanyId) {
        await assertNotArchived(trx, "companies", dto.controllingCompanyId, "a empresa");
      }
      return trx
        .insertInto("economic_groups")
        .values({
          organization_id: tenantContext.organizationId,
          name: dto.name,
          controlling_company_id: dto.controllingCompanyId ?? null,
          sector: dto.sector ?? "",
          regions: dto.regions ?? [],
          estimated_revenue: dto.estimatedRevenue ?? null,
          potential: dto.potential ?? null,
          classification: dto.classification ?? null,
          responsible_user_id: dto.responsibleUserId ?? null,
          summary: dto.summary ?? null,
          risks: dto.risks ?? [],
          notes: dto.notes ?? null,
          tags: dto.tags ?? [],
          last_reviewed_at: dto.lastReviewedAt ?? null,
        })
        .returning(["id"])
        .executeTakeFirstOrThrow();
    });
    return withTenant(this.db, tenantContext, (trx) =>
      this.selectDetail(trx, inserted.id).executeTakeFirstOrThrow(),
    );
  }

  /**
   * Fase 4 do doc 19 — **a empresa nasce junto com o grupo**, quando o dado público prova o
   * vínculo (sócio pessoa jurídica nacional: a holding é a cabeça).
   *
   * Mora neste módulo, e não em `CompaniesService`, por uma razão de arquitetura e não de
   * gosto: `EconomicGroupsModule` já importa `CompaniesModule` (é ele quem escreve
   * `companies.economic_group_id`, via `CompaniesService`), e a dependência inversa criaria
   * o ciclo que o doc 10 §2 item 3 evita em todo o projeto. Aqui a direção continua sendo
   * uma só.
   *
   * A sequência é a que uma pessoa faria à mão, e cada passo **reaproveita** o que já existe
   * em vez de duplicar: a holding só é cadastrada se ainda não for empresa deste tenant, e o
   * grupo só é criado se ainda não houver um com essa cabeça.
   */
  async createCompanyWithHoldingGroup(
    tenantContext: TenantContext,
    viewerEmail: string,
    dto: CreateCompanyWithGroupDto,
  ) {
    const company = await this.companies.create(tenantContext, viewerEmail, dto.company);

    const holdingRoot = normalizeCnpjDigits(dto.holdingCnpj).slice(0, 8);
    const existingHolding = await this.companies.findByCnpjRoot(tenantContext, holdingRoot);
    // O CNPJ da holding vem do cliente: empresa que a pessoa não alcança não é tocada nem
    // revelada. A filha fica cadastrada, sem grupo.
    if (
      existingHolding &&
      !(await this.canWriteCompany(tenantContext, viewerEmail, existingHolding.id))
    ) {
      return { company, group: null, holdingCompanyId: null, holdingAlreadyExisted: false };
    }
    const holding =
      existingHolding ??
      (await this.companies.create(tenantContext, viewerEmail, {
        // Sem `name`: a razão social real vem do enriquecimento (entregável 4). O fallback
        // só existe para o caso de a consulta da holding falhar no momento do cadastro.
        name: dto.holdingName ?? "",
        taxId: dto.holdingCnpj,
        type: "prospect",
      }));

    // Grupo que já existe e a pessoa não vê não recebe vínculo: a empresa fica sem grupo.
    const existingGroupId = await this.findGroupControlledBy(tenantContext, holding.id);
    if (
      existingGroupId &&
      !(await withTenant(this.db, tenantContext, (trx) =>
        groupVisibleTo(trx, viewerEmail, existingGroupId, { emptyAllowed: true }),
      ))
    ) {
      return {
        company,
        group: null,
        holdingCompanyId: holding.id,
        holdingAlreadyExisted: existingHolding !== undefined,
      };
    }

    const groupId =
      existingGroupId ??
      (
        await this.create(
          tenantContext,
          { name: dto.groupName, controllingCompanyId: holding.id },
          viewerEmail,
        )
      ).id;

    await this.linkCompany(tenantContext, groupId, holding.id, viewerEmail);
    // Sem `viewerEmail`: a filha nasceu neste pedido e pode ter sido entregue a outro responsável.
    const linkedCompany = await this.linkCompany(tenantContext, groupId, company.id);

    return {
      company: linkedCompany,
      group: await this.findById(tenantContext, viewerEmail, groupId),
      holdingCompanyId: holding.id,
      holdingAlreadyExisted: existingHolding !== undefined,
    };
  }

  /**
   * A mesma regra de escrita de `linkCompany`. Para quem só vê o seu, arquivada também fica de
   * fora: não sustenta grupo visível, e o vínculo falharia com a filha já gravada.
   */
  private async canWriteCompany(
    tenantContext: TenantContext,
    viewerEmail: string,
    companyId: string,
  ): Promise<boolean> {
    try {
      const company = await this.companies.findById(tenantContext, companyId, viewerEmail);
      return !company.archivedAt || !(await this.seesOnlyOwnRows(tenantContext, viewerEmail));
    } catch (error) {
      if (error instanceof NotFoundException) return false;
      throw error;
    }
  }

  /** Grupo cuja CABEÇA já é esta empresa, se houver — evita criar um segundo grupo da mesma holding. */
  private async findGroupControlledBy(tenantContext: TenantContext, companyId: string) {
    const row = await withTenant(this.db, tenantContext, (trx) =>
      trx
        .selectFrom("economic_groups")
        .select(["id"])
        .where("controlling_company_id", "=", companyId)
        .orderBy("created_at", "asc")
        .executeTakeFirst(),
    );
    return row?.id ?? null;
  }

  async update(
    tenantContext: TenantContext,
    id: string,
    dto: UpdateEconomicGroupDto,
    viewerEmail?: string,
  ) {
    await this.assertGroupVisible(tenantContext, id, viewerEmail);
    if (Object.values(dto).every((value) => value === undefined)) {
      throw new BadRequestException("nada a alterar");
    }
    const ownRows = viewerEmail ? await this.seesOnlyOwnRows(tenantContext, viewerEmail) : false;
    if (ownRows && dto.controllingCompanyId) {
      await this.companies.findById(tenantContext, dto.controllingCompanyId, viewerEmail);
    }
    const updated = await withTenant(this.db, tenantContext, async (trx) => {
      const existing = await trx
        .selectFrom("economic_groups")
        .select(["id", "archived_at as archivedAt"])
        .where("id", "=", id)
        .executeTakeFirst();
      if (!existing) throw new NotFoundException("grupo econômico não encontrado");
      if (dto.controllingCompanyId) {
        await assertNotArchived(trx, "companies", dto.controllingCompanyId, "a empresa");
      }

      /**
       * D-ARQUIVAR (decisão do dono, 09/11/2026) — grupo econômico não tem a regra de 409
       * (só companies/people, quando há oportunidade aberta); desarquivar é restrito ao
       * Administrador da Organização.
       */
      if (dto.archived === false && existing.archivedAt) {
        await assertOrgAdminForUnarchive(trx, viewerEmail);
      }

      await trx
        .updateTable("economic_groups")
        .set({
          ...(dto.name !== undefined ? { name: dto.name } : {}),
          ...(dto.controllingCompanyId !== undefined
            ? { controlling_company_id: dto.controllingCompanyId }
            : {}),
          ...(dto.sector !== undefined ? { sector: dto.sector } : {}),
          ...(dto.regions !== undefined ? { regions: dto.regions } : {}),
          ...(dto.estimatedRevenue !== undefined
            ? { estimated_revenue: dto.estimatedRevenue }
            : {}),
          ...(dto.potential !== undefined ? { potential: dto.potential } : {}),
          ...(dto.classification !== undefined ? { classification: dto.classification } : {}),
          ...(dto.responsibleUserId !== undefined
            ? { responsible_user_id: dto.responsibleUserId }
            : {}),
          ...(dto.summary !== undefined ? { summary: dto.summary } : {}),
          ...(dto.risks !== undefined ? { risks: dto.risks } : {}),
          ...(dto.notes !== undefined ? { notes: dto.notes } : {}),
          ...(dto.tags !== undefined ? { tags: dto.tags } : {}),
          ...(dto.lastReviewedAt !== undefined ? { last_reviewed_at: dto.lastReviewedAt } : {}),
          ...(dto.archived !== undefined
            ? { archived_at: dto.archived ? new Date().toISOString() : null }
            : {}),
        })
        .where("id", "=", id)
        .execute();

      return this.selectDetail(trx, id).executeTakeFirstOrThrow();
    });
    if (!ownRows) return updated;
    const visible = await this.companies.list(tenantContext, undefined, undefined, viewerEmail);
    return {
      ...updated,
      ...hideForeignController(updated, new Set(visible.map((company) => company.id))),
    };
  }

  private seesOnlyOwnRows(tenantContext: TenantContext, viewerEmail: string): Promise<boolean> {
    return withTenant(this.db, tenantContext, async (trx) => {
      const viewer = await resolveOwnRowsViewer(trx, viewerEmail);
      return !viewer || isOwnRowsProfile(viewer);
    });
  }

  /** Sem `viewerEmail` é chamada interna (cadastro com holding): não há de quem recortar. */
  private async assertGroupVisible(
    tenantContext: TenantContext,
    groupId: string,
    viewerEmail: string | undefined,
    options: { emptyAllowed?: boolean } = {},
  ): Promise<void> {
    if (!viewerEmail) return;
    const visible = await withTenant(this.db, tenantContext, (trx) =>
      groupVisibleTo(trx, viewerEmail, groupId, options),
    );
    if (visible) return;
    throw new NotFoundException("grupo econômico não encontrado");
  }

  /** Vincula empresa ao grupo — escrita real em `companies` só via `CompaniesService` (dono da tabela). */
  async linkCompany(
    tenantContext: TenantContext,
    groupId: string,
    companyId: string,
    viewerEmail?: string,
  ) {
    const group = await withTenant(this.db, tenantContext, (trx) =>
      trx.selectFrom("economic_groups").select(["id"]).where("id", "=", groupId).executeTakeFirst(),
    );
    if (!group) throw new NotFoundException("grupo econômico não encontrado");
    // Grupo ainda sem empresa nenhuma aceita a primeira: é o caminho de quem acabou de criá-lo.
    await this.assertGroupVisible(tenantContext, groupId, viewerEmail, { emptyAllowed: true });
    await this.companies.findById(tenantContext, companyId, viewerEmail); // 404 real se a empresa não existir/for de outro tenant (ou de outro dono, CRM-B)
    return this.companies.update(
      tenantContext,
      companyId,
      { economicGroupId: groupId },
      viewerEmail,
    );
  }

  /** Remove a empresa do grupo (não apaga a empresa) — mesma regra de escrita via `CompaniesService`. */
  async unlinkCompany(
    tenantContext: TenantContext,
    groupId: string,
    companyId: string,
    viewerEmail?: string,
  ) {
    const company = await this.companies.findById(tenantContext, companyId, viewerEmail);
    if (company.economicGroupId !== groupId)
      throw new NotFoundException("empresa não pertence a este grupo econômico");
    return this.companies.update(tenantContext, companyId, { economicGroupId: null }, viewerEmail);
  }

  async addKeyPerson(
    tenantContext: TenantContext,
    viewerEmail: string,
    groupId: string,
    dto: LinkKeyPersonDto,
  ) {
    const group = await withTenant(this.db, tenantContext, (trx) =>
      trx.selectFrom("economic_groups").select(["id"]).where("id", "=", groupId).executeTakeFirst(),
    );
    if (!group) throw new NotFoundException("grupo econômico não encontrado");
    await this.assertGroupVisible(tenantContext, groupId, viewerEmail);
    await this.people.findById(tenantContext, dto.personId, viewerEmail); // 404 real se a pessoa não existir/for de outro tenant

    return withTenant(this.db, tenantContext, async (trx) => {
      const existingLink = await trx
        .selectFrom("economic_group_key_people")
        .select(["id"])
        .where("economic_group_id", "=", groupId)
        .where("person_id", "=", dto.personId)
        .executeTakeFirst();
      if (existingLink) throw new BadRequestException("esta pessoa já é estratégica neste grupo");

      return trx
        .insertInto("economic_group_key_people")
        .values({
          organization_id: tenantContext.organizationId,
          economic_group_id: groupId,
          person_id: dto.personId,
          note: dto.note ?? null,
        })
        .returning(["id", "person_id as personId", "note", "created_at as createdAt"])
        .executeTakeFirstOrThrow();
    });
  }

  async removeKeyPerson(
    tenantContext: TenantContext,
    viewerEmail: string,
    groupId: string,
    personId: string,
  ) {
    await this.assertGroupVisible(tenantContext, groupId, viewerEmail);
    // Pessoa estratégica de outra carteira não aparece para quem só vê o seu; nem sai por ele.
    if (await this.seesOnlyOwnRows(tenantContext, viewerEmail)) {
      await this.people.findById(tenantContext, personId, viewerEmail);
    }
    return withTenant(this.db, tenantContext, async (trx) => {
      const deleted = await trx
        .deleteFrom("economic_group_key_people")
        .where("economic_group_id", "=", groupId)
        .where("person_id", "=", personId)
        .returning(["id"])
        .executeTakeFirst();
      if (!deleted) throw new NotFoundException("pessoa estratégica não encontrada neste grupo");
      return { removed: true };
    });
  }
}
