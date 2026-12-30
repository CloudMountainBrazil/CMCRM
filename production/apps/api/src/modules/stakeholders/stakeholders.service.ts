import {
  BadRequestException,
  ConflictException,
  Inject,
  Injectable,
  NotFoundException,
} from "@nestjs/common";
import type { Kysely, Transaction } from "kysely";
import { withTenant, type Database, type TenantContext } from "db";
import { KYSELY_DB } from "../../db/db.module.js";
import { resolveOwnerRowCondition } from "../permissions/row-scope.js";
import { OpportunitiesService } from "../opportunities/opportunities.service.js";
import type { ConfirmStakeholderDto } from "./dto/confirm-stakeholder.dto.js";
import type { UpdateStakeholderDto } from "./dto/update-stakeholder.dto.js";

const STAKEHOLDER_COLUMNS = [
  "opportunity_stakeholders.id",
  "opportunity_stakeholders.opportunity_id as opportunityId",
  "opportunity_stakeholders.person_id as personId",
  "people.name as personName",
  "people.title as personTitle",
  "opportunity_stakeholders.role",
  "opportunity_stakeholders.influence",
  "opportunity_stakeholders.interest",
  "opportunity_stakeholders.stance",
  "opportunity_stakeholders.reports_to_person_id as reportsToPersonId",
  "reports_to.name as reportsToPersonName",
  "opportunity_stakeholders.confirmed_by_user_id as confirmedByUserId",
  "confirmer.name as confirmedByUserName",
  "opportunity_stakeholders.created_at as createdAt",
  "opportunity_stakeholders.updated_at as updatedAt",
] as const;

/**
 * CMCRM-046 (QA E2E 08/11/2026): mesmo subconjunto de `PERSON_DECISION_ROLES`
 * (`people/dto/create-person.dto.ts`) que conta como "decisor" — econômico e técnico, não
 * qualquer papel (comprador/usuário/influenciador/etc. não decidem a compra).
 */
const DECISION_MAKER_STAKEHOLDER_ROLES = ["decisor-economico", "decisor-tecnico"] as const;

function selectStakeholders(trx: Transaction<Database>) {
  return trx
    .selectFrom("opportunity_stakeholders")
    .innerJoin("people", "people.id", "opportunity_stakeholders.person_id")
    .leftJoin(
      "people as reports_to",
      "reports_to.id",
      "opportunity_stakeholders.reports_to_person_id",
    )
    .leftJoin("users as confirmer", "confirmer.id", "opportunity_stakeholders.confirmed_by_user_id")
    .select(STAKEHOLDER_COLUMNS);
}

/**
 * Dona de `opportunity_stakeholders` (F2 do programa CMCRM, migration 0079). `opportunityId` é
 * sempre validado chamando `OpportunitiesService.findById` — mesmo padrão de
 * `ProposalsService.assertOpportunityReadAccess` (404 honesto, nunca confirma existência
 * cross-tenant/fora de escopo) — e é dali que vem `companyId`, usado para listar candidatos.
 */
@Injectable()
export class StakeholdersService {
  constructor(
    @Inject(KYSELY_DB) private readonly db: Kysely<Database>,
    @Inject(OpportunitiesService) private readonly opportunities: OpportunitiesService,
  ) {}

  private async assertOpportunityReadAccess(
    tenantContext: TenantContext,
    viewerEmail: string,
    opportunityId: string | undefined,
  ): Promise<{ companyId: string }> {
    if (!opportunityId) throw new BadRequestException("opportunityId é obrigatório");
    try {
      return await this.opportunities.findById(tenantContext, viewerEmail, opportunityId);
    } catch {
      throw new NotFoundException("oportunidade não encontrada");
    }
  }

  /**
   * Valida contra a taxonomia da organização (`taxonomy_terms`), mesmo padrão de
   * `PeopleService.assertTaxonomyTerm` — duplicado aqui (não importado do módulo `people`)
   * porque `taxonomy_terms` é tabela de plataforma, consultada direto por vários módulos
   * (mesmo precedente de `search`/`dedup`/`privacy` lendo `people`/`company_people` direto).
   */
  private async assertTaxonomyTerm(
    trx: Transaction<Database>,
    kind: string,
    slug: string | null | undefined,
  ): Promise<void> {
    if (!slug) return;
    const term = await trx
      .selectFrom("taxonomy_terms")
      .select(["slug"])
      .where("kind", "=", kind)
      .where("slug", "=", slug)
      .where("is_active", "=", true)
      .executeTakeFirst();
    if (!term) {
      const available = await trx
        .selectFrom("taxonomy_terms")
        .select(["slug"])
        .where("kind", "=", kind)
        .where("is_active", "=", true)
        .orderBy("sort_order")
        .execute();
      throw new BadRequestException(
        `valor inválido para ${kind}: "${slug}" (aceitos: ${available.map((row) => row.slug).join(", ") || "nenhum termo ativo"})`,
      );
    }
  }

  /**
   * Candidatos reais (doc 10 §3, prompt F2): TODO contato já vinculado (`company_people`) à
   * empresa da oportunidade, que AINDA não foi confirmado como stakeholder desta oportunidade
   * específica. `suggested*` é sugestão herdada de `people` — nunca grava nada, só leitura; o
   * vendedor decide o que confirmar ao chamar `confirm()`.
   */
  async listCandidates(tenantContext: TenantContext, viewerEmail: string, opportunityId?: string) {
    const { companyId } = await this.assertOpportunityReadAccess(
      tenantContext,
      viewerEmail,
      opportunityId,
    );
    return withTenant(this.db, tenantContext, async (trx) => {
      // R4-9G: listar usa o MESMO recorte de `confirm()`; ninguém vê quem não pode confirmar.
      const personScope = await resolveOwnerRowCondition(trx, viewerEmail, "people");
      return trx
        .selectFrom("company_people")
        .innerJoin("people", "people.id", "company_people.person_id")
        .leftJoin("opportunity_stakeholders", (join) =>
          join
            .onRef("opportunity_stakeholders.person_id", "=", "people.id")
            .on("opportunity_stakeholders.opportunity_id", "=", opportunityId!),
        )
        .where("company_people.company_id", "=", companyId)
        .where("opportunity_stakeholders.id", "is", null)
        .where("people.anonymized_at", "is", null)
        .where("people.archived_at", "is", null)
        .$if(personScope !== null, (qb) => qb.where(personScope!))
        .select([
          "people.id as personId",
          "people.name as personName",
          "people.title as personTitle",
          "company_people.department as companyDepartment",
          "people.influence as suggestedInfluence",
          "people.decision_role as suggestedRole",
          "people.stance as suggestedStance",
          "company_people.partner_qualification as partnerQualification",
          "company_people.partner_qualification_source as partnerQualificationSource",
          "company_people.partner_qualification_at as partnerQualificationAt",
        ])
        .orderBy("people.name")
        .execute();
    });
  }

  async list(tenantContext: TenantContext, viewerEmail: string, opportunityId?: string) {
    await this.assertOpportunityReadAccess(tenantContext, viewerEmail, opportunityId);
    return withTenant(this.db, tenantContext, (trx) =>
      selectStakeholders(trx)
        .where("opportunity_stakeholders.opportunity_id", "=", opportunityId!)
        .orderBy("people.name")
        .execute(),
    );
  }

  /**
   * Confirmação explícita (doc 10 §3, prompt F2, regra central desta fase): nenhum contato de
   * `company_people` vira stakeholder por inclusão automática — só por esta chamada, disparada
   * por um clique real do vendedor.
   */
  async confirm(
    tenantContext: TenantContext,
    viewerEmail: string,
    opportunityId: string | undefined,
    confirmedByUserId: string | null,
    dto: ConfirmStakeholderDto,
  ) {
    const { companyId } = await this.assertOpportunityReadAccess(
      tenantContext,
      viewerEmail,
      opportunityId,
    );
    return withTenant(this.db, tenantContext, async (trx) => {
      /**
       * D-ARQUIVAR (decisão do dono, 09/11/2026) — confirmar stakeholder novo é "referência
       * nova a arquivado": recusado com 400. O `.forUpdate()` trava a linha da pessoa pelo
       * resto desta transação, fechando a corrida com `PeopleService.update()` arquivando a
       * mesma pessoa ao mesmo tempo (ressalva de segurança item 4, equivalente de pessoa do
       * lock de `CompaniesService.update`/`OpportunitiesService.assertCompanyInOrg`).
       */
      // CRM-B2: Executivo/Visualizador só confirmam como stakeholder pessoa do próprio escopo.
      const personScope = await resolveOwnerRowCondition(trx, viewerEmail, "people");
      const person = await trx
        .selectFrom("people")
        .select(["id", "archived_at as archivedAt", "anonymized_at as anonymizedAt"])
        .where("id", "=", dto.personId)
        .$if(personScope !== null, (qb) => qb.where(personScope!))
        .forUpdate()
        .executeTakeFirst();
      if (!person) throw new BadRequestException("pessoa inválida");
      if (person.anonymizedAt) {
        throw new BadRequestException("pessoa anonimizada (LGPD) não pode ser stakeholder");
      }
      if (person.archivedAt) {
        throw new BadRequestException(
          "pessoa está arquivada — não é possível confirmá-la como stakeholder de uma oportunidade",
        );
      }

      const link = await trx
        .selectFrom("company_people")
        .select(["person_id"])
        .where("company_id", "=", companyId)
        .where("person_id", "=", dto.personId)
        .executeTakeFirst();
      if (!link) {
        throw new BadRequestException("pessoa não está vinculada à empresa desta oportunidade");
      }

      await this.assertTaxonomyTerm(trx, "contact_influence", dto.influence);
      await this.assertTaxonomyTerm(trx, "contact_stance", dto.stance);
      await this.assertReportsTo(trx, opportunityId!, dto.personId, dto.reportsToPersonId);

      const existing = await trx
        .selectFrom("opportunity_stakeholders")
        .select(["id"])
        .where("opportunity_id", "=", opportunityId!)
        .where("person_id", "=", dto.personId)
        .executeTakeFirst();
      if (existing) throw new ConflictException("esta pessoa já é stakeholder desta oportunidade");

      const inserted = await trx
        .insertInto("opportunity_stakeholders")
        .values({
          organization_id: tenantContext.organizationId,
          opportunity_id: opportunityId!,
          person_id: dto.personId,
          role: dto.role ?? null,
          influence: dto.influence ?? null,
          interest: dto.interest ?? null,
          stance: dto.stance ?? null,
          reports_to_person_id: dto.reportsToPersonId ?? null,
          confirmed_by_user_id: confirmedByUserId,
        })
        .returning(["id"])
        .executeTakeFirstOrThrow();

      return selectStakeholders(trx)
        .where("opportunity_stakeholders.id", "=", inserted.id)
        .executeTakeFirstOrThrow();
    });
  }

  async update(
    tenantContext: TenantContext,
    viewerEmail: string,
    opportunityId: string | undefined,
    id: string,
    dto: UpdateStakeholderDto,
  ) {
    await this.assertOpportunityReadAccess(tenantContext, viewerEmail, opportunityId);
    return withTenant(this.db, tenantContext, async (trx) => {
      const existing = await trx
        .selectFrom("opportunity_stakeholders")
        .select(["id", "person_id as personId"])
        .where("id", "=", id)
        .where("opportunity_id", "=", opportunityId!)
        .executeTakeFirst();
      if (!existing) throw new NotFoundException("stakeholder não encontrado");

      await this.assertTaxonomyTerm(trx, "contact_influence", dto.influence);
      await this.assertTaxonomyTerm(trx, "contact_stance", dto.stance);
      if (dto.reportsToPersonId !== undefined) {
        await this.assertReportsTo(trx, opportunityId!, existing.personId, dto.reportsToPersonId);
      }

      await trx
        .updateTable("opportunity_stakeholders")
        .set({
          ...(dto.role !== undefined ? { role: dto.role } : {}),
          ...(dto.influence !== undefined ? { influence: dto.influence } : {}),
          ...(dto.interest !== undefined ? { interest: dto.interest } : {}),
          ...(dto.stance !== undefined ? { stance: dto.stance } : {}),
          ...(dto.reportsToPersonId !== undefined
            ? { reports_to_person_id: dto.reportsToPersonId ?? null }
            : {}),
        })
        .where("id", "=", id)
        .execute();

      return selectStakeholders(trx)
        .where("opportunity_stakeholders.id", "=", id)
        .executeTakeFirstOrThrow();
    });
  }

  /**
   * Desconfirmar — o candidato volta a aparecer em `listCandidates`, nada é fabricado de volta.
   * Devolve `{ removed: true }`, mesmo contrato de `EconomicGroupsService.removeKeyPerson` —
   * achado real desta fase: nenhum `DELETE` do repo devolve corpo vazio/204, e o client
   * (`apps/web/src/api/client.ts`) sempre chama `response.json()` fora do caso 204 — um 200
   * com corpo vazio quebra o parse no frontend com erro genérico, mascarando o sucesso real.
   */
  async remove(
    tenantContext: TenantContext,
    viewerEmail: string,
    opportunityId: string | undefined,
    id: string,
  ): Promise<{ removed: true }> {
    await this.assertOpportunityReadAccess(tenantContext, viewerEmail, opportunityId);
    return withTenant(this.db, tenantContext, async (trx) => {
      const existing = await trx
        .selectFrom("opportunity_stakeholders")
        .select(["id"])
        .where("id", "=", id)
        .where("opportunity_id", "=", opportunityId!)
        .executeTakeFirst();
      if (!existing) throw new NotFoundException("stakeholder não encontrado");
      await trx.deleteFrom("opportunity_stakeholders").where("id", "=", id).execute();
      return { removed: true };
    });
  }

  /**
   * CMCRM-046 (QA E2E 08/11/2026) — KPI "Cobertura de stakeholders" de Meu Dia lia só
   * `PeopleService.listCompanyIdsWithDecisionMaker` (`people.decision_role`, por EMPRESA):
   * confirmar um stakeholder decisor NESTA oportunidade (aba Stakeholders, que grava em
   * `opportunity_stakeholders.role`/`.confirmed_by_user_id`) nunca tocava esse campo, então o
   * KPI continuava "0 de N" com um decisor já confirmado na própria oportunidade. Toda linha
   * de `opportunity_stakeholders` já é "confirmada" por definição (`confirm()` é a ÚNICA
   * escrita da tabela — nenhum candidato de `company_people` entra aqui sem o clique real do
   * vendedor) — `confirmed_by_user_id is not null` é defesa em profundidade, não o sinal
   * principal.
   */
  async listOpportunityIdsWithConfirmedDecisionMaker(
    tenantContext: TenantContext,
  ): Promise<Set<string>> {
    return withTenant(this.db, tenantContext, async (trx) => {
      const rows = await trx
        .selectFrom("opportunity_stakeholders")
        .select("opportunity_id as opportunityId")
        .where("role", "in", DECISION_MAKER_STAKEHOLDER_ROLES)
        .where("confirmed_by_user_id", "is not", null)
        .distinct()
        .execute();
      return new Set(rows.map((row) => row.opportunityId));
    });
  }

  /**
   * `reportsToPersonId` só pode apontar para outro stakeholder JÁ CONFIRMADO desta mesma
   * oportunidade (não um candidato ainda não confirmado, não alguém de outra oportunidade) —
   * e nunca para a própria pessoa (guarda redundante com o `check` de banco, mensagem melhor).
   */
  private async assertReportsTo(
    trx: Transaction<Database>,
    opportunityId: string,
    personId: string,
    reportsToPersonId: string | null | undefined,
  ): Promise<void> {
    if (!reportsToPersonId) return;
    if (reportsToPersonId === personId) {
      throw new BadRequestException("stakeholder não pode reportar a si mesmo");
    }
    const manager = await trx
      .selectFrom("opportunity_stakeholders")
      .select(["id"])
      .where("opportunity_id", "=", opportunityId)
      .where("person_id", "=", reportsToPersonId)
      .executeTakeFirst();
    if (!manager) {
      throw new BadRequestException(
        "reportsToPersonId precisa ser um stakeholder já confirmado desta oportunidade",
      );
    }
  }
}
