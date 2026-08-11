import { Inject, Injectable, NotFoundException } from "@nestjs/common";
import type { Kysely, Transaction } from "kysely";
import { sql } from "kysely";
import { withTenant, type Database, type TenantContext } from "db";
import { KYSELY_DB } from "../../db/db.module.js";
import type { CreatePersonDto } from "./dto/create-person.dto.js";
import type { LinkCompanyDto } from "./dto/link-company.dto.js";
import type { UpdatePersonDto } from "./dto/update-person.dto.js";

/** Dona de `people`/`company_people` (doc 10 §2 item 3) — nenhum outro módulo consulta estas tabelas direto. */
@Injectable()
export class PeopleService {
  constructor(@Inject(KYSELY_DB) private readonly db: Kysely<Database>) {}

  /**
   * Mesmos aliases camelCase de `list()` — achado real desta fase (mesmo de
   * `CompaniesService`): `.returningAll()` num INSERT/UPDATE devolve colunas cruas
   * (`decision_role`, sem `ownerName` via join), formato diferente do que o frontend
   * (`PersonListItemDto`) espera. Reusar esta seleção depois do insert/update evita a UI
   * quebrar silenciosamente.
   */
  private selectListRow(trx: Transaction<Database>, id: string) {
    return trx
      .selectFrom("people")
      .leftJoin("users", "users.id", "people.owner_user_id")
      .select([
        "people.id",
        "people.name",
        "people.title",
        "people.department",
        "people.emails",
        "people.phones",
        "people.influence",
        "people.decision_role as decisionRole",
        "people.owner_user_id as ownerUserId",
        "users.name as ownerName",
        "people.last_interaction_at as lastInteractionAt",
        "people.status",
        "people.created_at as createdAt",
      ])
      .where("people.id", "=", id);
  }

  async list(tenantContext: TenantContext, query?: string, companyId?: string) {
    return withTenant(this.db, tenantContext, async (trx) => {
      let builder = trx
        .selectFrom("people")
        .leftJoin("users", "users.id", "people.owner_user_id")
        .select([
          "people.id",
          "people.name",
          "people.title",
          "people.department",
          "people.emails",
          "people.phones",
          "people.influence",
          "people.decision_role as decisionRole",
          "people.owner_user_id as ownerUserId",
          "users.name as ownerName",
          "people.last_interaction_at as lastInteractionAt",
          "people.status",
          "people.created_at as createdAt",
          // doc 12 Fase 4: empresa vinculada não aparecia na lista (só no detalhe, via
          // `companyLinks`) — subquery escalar (não join) porque `company_people` é N:N e a
          // lista precisa de no máximo 1 nome por linha; vínculo atual primeiro, depois o
          // mais antigo, mesmo critério de prioridade que `is_current` já expressa no schema.
          sql<string | null>`(
            select companies.name from company_people
            inner join companies on companies.id = company_people.company_id
            where company_people.person_id = people.id
            order by company_people.is_current desc, company_people.created_at asc
            limit 1
          )`.as("companyName"),
        ])
        .$if(Boolean(companyId), (qb) =>
          qb.where((eb) =>
            eb.exists(
              eb
                .selectFrom("company_people")
                .select("company_people.person_id")
                .whereRef("company_people.person_id", "=", "people.id")
                .where("company_people.company_id", "=", companyId!),
            ),
          ),
        );

      const trimmed = query?.trim();
      if (trimmed) {
        // Mesmo padrão de FTS real + pg_trgm de `CompaniesService.list` (ADR 0002 §3.7).
        builder = builder
          .where(
            sql<boolean>`(people.search_vector @@ websearch_to_tsquery('portuguese', ${trimmed})) or (f_unaccent(people.name) % f_unaccent(${trimmed}))`,
          )
          .orderBy(
            sql`ts_rank(people.search_vector, websearch_to_tsquery('portuguese', ${trimmed}))`,
            "desc",
          );
      } else {
        builder = builder.orderBy("people.created_at", "desc");
      }

      return builder.limit(500).execute();
    });
  }

  async findById(tenantContext: TenantContext, id: string) {
    const person = await withTenant(this.db, tenantContext, (trx) =>
      trx
        .selectFrom("people")
        .leftJoin("users", "users.id", "people.owner_user_id")
        .select([
          "people.id",
          "people.name",
          "people.title",
          "people.department",
          "people.emails",
          "people.phones",
          "people.influence",
          "people.decision_role as decisionRole",
          "people.relationship_strength as relationshipStrength",
          "people.owner_user_id as ownerUserId",
          "users.name as ownerName",
          "people.last_interaction_at as lastInteractionAt",
          "people.status",
          "people.created_at as createdAt",
          "people.updated_at as updatedAt",
        ])
        .where("people.id", "=", id)
        .executeTakeFirst(),
    );
    if (!person) throw new NotFoundException("pessoa não encontrada");

    const companyLinks = await withTenant(this.db, tenantContext, (trx) =>
      trx
        .selectFrom("company_people")
        .innerJoin("companies", "companies.id", "company_people.company_id")
        .select([
          "companies.id as companyId",
          "companies.name as companyName",
          "company_people.title",
          "company_people.department",
          "company_people.is_current as isCurrent",
          "company_people.link_type as linkType",
        ])
        .where("company_people.person_id", "=", id)
        .execute(),
    );

    return { ...person, companyLinks };
  }

  async create(tenantContext: TenantContext, dto: CreatePersonDto) {
    return withTenant(this.db, tenantContext, async (trx) => {
      const inserted = await trx
        .insertInto("people")
        .values({
          organization_id: tenantContext.organizationId,
          name: dto.name,
          title: dto.title ?? null,
          department: dto.department ?? null,
          emails: dto.emails ?? [],
          phones: dto.phones ?? [],
          influence: dto.influence ?? null,
          decision_role: dto.decisionRole ?? null,
          owner_user_id: dto.ownerUserId ?? null,
          last_interaction_at: dto.lastInteractionAt ?? null,
          status: dto.status ?? "ativo",
        })
        .returning(["id"])
        .executeTakeFirstOrThrow();

      if (dto.companyId) {
        await trx
          .insertInto("company_people")
          .values({
            organization_id: tenantContext.organizationId,
            company_id: dto.companyId,
            person_id: inserted.id,
            title: dto.title ?? null,
            department: dto.department ?? null,
          })
          .execute();
      }

      return this.selectListRow(trx, inserted.id).executeTakeFirstOrThrow();
    });
  }

  async update(tenantContext: TenantContext, id: string, dto: UpdatePersonDto) {
    return withTenant(this.db, tenantContext, async (trx) => {
      const existing = await trx
        .selectFrom("people")
        .select(["id"])
        .where("id", "=", id)
        .executeTakeFirst();
      if (!existing) throw new NotFoundException("pessoa não encontrada");

      await trx
        .updateTable("people")
        .set({
          ...(dto.name !== undefined ? { name: dto.name } : {}),
          ...(dto.title !== undefined ? { title: dto.title } : {}),
          ...(dto.department !== undefined ? { department: dto.department } : {}),
          ...(dto.emails !== undefined ? { emails: dto.emails } : {}),
          ...(dto.phones !== undefined ? { phones: dto.phones } : {}),
          ...(dto.influence !== undefined ? { influence: dto.influence } : {}),
          ...(dto.decisionRole !== undefined ? { decision_role: dto.decisionRole } : {}),
          ...(dto.ownerUserId !== undefined ? { owner_user_id: dto.ownerUserId } : {}),
          ...(dto.lastInteractionAt !== undefined
            ? { last_interaction_at: dto.lastInteractionAt }
            : {}),
          ...(dto.status !== undefined ? { status: dto.status } : {}),
        })
        .where("id", "=", id)
        .execute();

      return this.selectListRow(trx, id).executeTakeFirstOrThrow();
    });
  }

  /**
   * KPI "Cobertura de stakeholders" de Meu Dia (doc 12 §3 Fase 2) — único ponto real de
   * leitura deste agregado, reaproveitado por `TodayService`, nunca um SELECT direto em
   * `company_people`/`people` fora deste módulo. "Decisor mapeado" = pelo menos uma pessoa
   * vinculada à empresa com `decision_role` preenchido (mesmo campo real já usado em
   * `people.decisionRole`, não uma coluna nova inventada para este KPI).
   */
  async listCompanyIdsWithDecisionMaker(tenantContext: TenantContext): Promise<Set<string>> {
    return withTenant(this.db, tenantContext, async (trx) => {
      const rows = await trx
        .selectFrom("company_people")
        .innerJoin("people", "people.id", "company_people.person_id")
        .select("company_people.company_id as companyId")
        .where("people.decision_role", "is not", null)
        .distinct()
        .execute();
      return new Set(rows.map((row) => row.companyId));
    });
  }

  /**
   * Upsert real de contato trazido por enriquecimento externo (doc 12 §3 Fase 16,
   * `AccountIntelligenceService.refreshContacts`) — não passa pela `CreatePersonDto`/
   * `UpdatePersonDto` públicas (HTTP) porque `enrichmentSource`/`enrichedAt` são campos
   * internos, nunca preenchidos por um usuário via formulário. Dedup por e-mail (dentro da
   * mesma empresa): contato já vinculado com o mesmo e-mail é atualizado (título/telefones
   * atualizados de verdade, mesmo padrão "melhor esforço"), nunca duplicado; sem e-mail para
   * casar, sempre cria um contato novo.
   */
  async upsertEnrichedContact(
    tenantContext: TenantContext,
    companyId: string,
    contact: {
      name: string;
      title: string | null;
      emails: string[];
      phones: string[];
      source: string;
    },
  ) {
    return withTenant(this.db, tenantContext, async (trx) => {
      const email = contact.emails[0]?.toLowerCase() ?? null;
      let matchId: string | null = null;
      if (email) {
        const linked = await trx
          .selectFrom("company_people")
          .innerJoin("people", "people.id", "company_people.person_id")
          .select(["people.id", "people.emails"])
          .where("company_people.company_id", "=", companyId)
          .execute();
        matchId =
          linked.find((row) => row.emails.some((existing) => existing.toLowerCase() === email))
            ?.id ?? null;
      }

      const now = new Date().toISOString();
      if (matchId) {
        await trx
          .updateTable("people")
          .set({
            title: contact.title,
            emails: contact.emails,
            phones: contact.phones,
            enrichment_source: contact.source,
            enriched_at: now,
          })
          .where("id", "=", matchId)
          .execute();
        return this.selectListRow(trx, matchId).executeTakeFirstOrThrow();
      }

      const inserted = await trx
        .insertInto("people")
        .values({
          organization_id: tenantContext.organizationId,
          name: contact.name,
          title: contact.title,
          emails: contact.emails,
          phones: contact.phones,
          status: "ativo",
          enrichment_source: contact.source,
          enriched_at: now,
        })
        .returning(["id"])
        .executeTakeFirstOrThrow();

      await trx
        .insertInto("company_people")
        .values({
          organization_id: tenantContext.organizationId,
          company_id: companyId,
          person_id: inserted.id,
          is_current: true,
          link_type: "funcionario",
        })
        .execute();

      return this.selectListRow(trx, inserted.id).executeTakeFirstOrThrow();
    });
  }

  /**
   * doc 12 §3 Fase 13 (Tema 3 da Fase 14) — telefone/cargo real extraído da assinatura de um
   * e-mail, aprovado por um humano via a fila de Aprovações (`AiApprovalDecisionListener`,
   * mesma disciplina "gravação nunca direta" já usada por `update_lead_field`). Dedup por
   * e-mail dentro da empresa (mesmo padrão de `upsertEnrichedContact`, Fase 16) — contato já
   * vinculado é atualizado só no campo aprovado (nunca sobrescreve o outro campo/telefones
   * adicionais que já existiam); sem contato correspondente, cria um novo, mínimo, com o
   * campo aprovado preenchido.
   */
  async applyApprovedContactField(
    tenantContext: TenantContext,
    companyId: string,
    contact: { email: string; name: string | null; field: "phone" | "title"; value: string },
  ) {
    return withTenant(this.db, tenantContext, async (trx) => {
      const email = contact.email.toLowerCase();
      const linked = await trx
        .selectFrom("company_people")
        .innerJoin("people", "people.id", "company_people.person_id")
        .select(["people.id", "people.emails", "people.phones"])
        .where("company_people.company_id", "=", companyId)
        .execute();
      const match = linked.find((row) =>
        row.emails.some((existing) => existing.toLowerCase() === email),
      );

      if (match) {
        if (contact.field === "phone") {
          // Achado MÉDIO da revisão de segurança desta fase: substituir o array inteiro
          // descartava telefones reais já cadastrados (ex. de outra fonte/enriquecimento
          // anterior) — merge com dedup real, nunca perde dado já existente.
          const mergedPhones = Array.from(new Set([...match.phones, contact.value]));
          await trx
            .updateTable("people")
            .set({ phones: mergedPhones })
            .where("id", "=", match.id)
            .execute();
        } else {
          await trx
            .updateTable("people")
            .set({ title: contact.value })
            .where("id", "=", match.id)
            .execute();
        }
        return this.selectListRow(trx, match.id).executeTakeFirstOrThrow();
      }

      const inserted = await trx
        .insertInto("people")
        .values({
          organization_id: tenantContext.organizationId,
          name: contact.name ?? contact.email,
          title: contact.field === "title" ? contact.value : null,
          emails: [contact.email],
          phones: contact.field === "phone" ? [contact.value] : [],
          status: "ativo",
        })
        .returning(["id"])
        .executeTakeFirstOrThrow();

      await trx
        .insertInto("company_people")
        .values({
          organization_id: tenantContext.organizationId,
          company_id: companyId,
          person_id: inserted.id,
          is_current: true,
          link_type: "funcionario",
        })
        .execute();

      return this.selectListRow(trx, inserted.id).executeTakeFirstOrThrow();
    });
  }

  async linkCompany(tenantContext: TenantContext, personId: string, dto: LinkCompanyDto) {
    return withTenant(this.db, tenantContext, async (trx) => {
      const person = await trx
        .selectFrom("people")
        .select(["id"])
        .where("id", "=", personId)
        .executeTakeFirst();
      if (!person) throw new NotFoundException("pessoa não encontrada");
      const company = await trx
        .selectFrom("companies")
        .select(["id"])
        .where("id", "=", dto.companyId)
        .executeTakeFirst();
      if (!company) throw new NotFoundException("empresa não encontrada");

      await trx
        .insertInto("company_people")
        .values({
          organization_id: tenantContext.organizationId,
          company_id: dto.companyId,
          person_id: personId,
          title: dto.title ?? null,
          department: dto.department ?? null,
          is_current: dto.isCurrent ?? true,
          link_type: dto.linkType ?? "funcionario",
        })
        .onConflict((oc) =>
          oc.columns(["company_id", "person_id"]).doUpdateSet({
            title: dto.title ?? null,
            department: dto.department ?? null,
            is_current: dto.isCurrent ?? true,
            link_type: dto.linkType ?? "funcionario",
          }),
        )
        .execute();

      return { linked: true };
    });
  }
}
