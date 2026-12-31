import { aniversariosProximos, colunasDoNascimento } from "./birthday.js";
import {
  BadRequestException,
  ConflictException,
  Inject,
  Injectable,
  NotFoundException,
} from "@nestjs/common";
import type { Kysely, RawBuilder, Transaction } from "kysely";
import { sql } from "kysely";
import { withTenant, type Database, type TenantContext } from "db";
import { TREND_WINDOW_DAYS } from "../../common/trend-window.js";
import { assertSemConflitoDeEdicao } from "../shared/conflito-de-edicao.js";
import { KYSELY_DB } from "../../db/db.module.js";
import {
  completenessTrend,
  countTrend,
  notaDaSerie,
  type CompletenessTrendDto,
  type CountTrendDto,
} from "../analytics/registry-summary.js";
import { HealthSeriesService } from "../shared/health-series.service.js";
/**
 * Import de função PURA (`enrichment-fields.ts` não fala com banco nem com rede), não do módulo
 * Nest — `EnrichmentModule` importa `PeopleModule`, então importar o módulo aqui fecharia um
 * ciclo. Mesmo raciocínio já aplicado em `AccountIntelligenceModule` (doc 12 Fase 16).
 */
import { decisionLevelRank } from "../enrichment/enrichment-fields.js";
import type { CreatePersonDto } from "./dto/create-person.dto.js";
import type { LinkCompanyDto } from "./dto/link-company.dto.js";
import type { UpdatePersonDto } from "./dto/update-person.dto.js";
import { assertNotArchived, assertOrgAdminForUnarchive } from "../permissions/archive.js";
import { assertOwnerAssignable } from "../companies/owner-assignable.js";
import { sociosAcompanhamAConta } from "../companies/socios-candidatos.js";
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
import {
  isOwnRowsProfile,
  resolveOwnerRowCondition,
  resolveOwnRowsViewer,
} from "../permissions/row-scope.js";
import { contemPalavras } from "../shared/contem-palavras.js";

/**
 * U-CRMB-22 onda 4 (GANCHOS reais, dono 09/11/2026). Campos nativos elegíveis a disparar
 * `mudanca_campo` — chave igual ao nome da COLUNA, mesma convenção de
 * `AUTOMATION_NATIVE_FIELDS` em `automation-snapshot.ts`.
 */
/**
 * Fase 4 do doc 14 (escopos 5 e 6) — os campos que a API de enriquecimento **já devolvia** e a
 * tela descartava, mais os campos novos (postura, assistente, canal preferido, hierarquia).
 *
 * Declarados uma vez e reusados em `list`/`selectListRow`/`findById` porque a divergência entre
 * essas três seleções já causou bug real antes (o comentário de `selectListRow` conta a
 * história: `.returningAll()` devolvia um shape diferente e a UI quebrava em silêncio).
 */
const PERSON_ENRICHED_COLUMNS = [
  "people.relationship_strength as relationshipStrength",
  "people.stance",
  "people.decision_level as decisionLevel",
  "people.linkedin_url as linkedinUrl",
  "people.photo_url as photoUrl",
  "people.preferred_channel as preferredChannel",
  "people.reports_to_person_id as reportsToPersonId",
  "people.enrichment_source as enrichmentSource",
  "people.enrichment_observed_at as enrichmentObservedAt",
] as const;

/**
 * Teto de pessoas no organograma de uma empresa. Ver a nota em `getCompanyHierarchy`: a sugestão
 * de gestor é O(n²) e roda no event loop.
 */
const HIERARCHY_MAX_PEOPLE = 500;

/** Campos que só a ficha individual precisa — não entram na lista para não inchar o payload. */
const PERSON_DETAIL_COLUMNS = [
  "people.birth_date as birthDate",
  sql<number | null>`coalesce(people.birth_day, extract(day from people.birth_date))::int`.as(
    "birthDay",
  ),
  sql<number | null>`coalesce(people.birth_month, extract(month from people.birth_date))::int`.as(
    "birthMonth",
  ),
  sql<number | null>`extract(year from people.birth_date)::int`.as("birthYear"),
  "people.birthday_reminder as birthdayReminder",
  "people.social_links as socialLinks",
  "people.joined_company_at as joinedCompanyAt",
  "people.language",
  "people.timezone",
  "people.notes",
  "people.assistant_name as assistantName",
  "people.assistant_phone as assistantPhone",
  "people.assistant_email as assistantEmail",
] as const;

/**
 * Normalização para o dedup por nome do enriquecimento: sem acento, sem pontuação, espaços
 * colapsados, minúsculo. A Econodata devolve tudo em CAIXA ALTA ("LUIZ BARSI") e o CRM guarda
 * como a pessoa digitou — sem isto, o mesmo contato entraria duas vezes.
 */
function normalizePersonName(name: string): string {
  return name
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-zA-Z0-9\s]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase();
}

/** Dona de `people`/`company_people` (doc 10 §2 item 3) — nenhum outro módulo consulta estas tabelas direto. */
/** "AAAA-MM-DD..." -> partes. */
function partesDaData(iso: string) {
  return {
    year: Number(iso.slice(0, 4)),
    month: Number(iso.slice(5, 7)),
    day: Number(iso.slice(8, 10)),
  };
}

@Injectable()
export class PeopleService {
  constructor(
    @Inject(KYSELY_DB) private readonly db: Kysely<Database>,
    @Inject(HealthSeriesService) private readonly healthSeries: HealthSeriesService,
  ) {}

  /**
   * Mesmos aliases camelCase de `list()` — achado real desta fase (mesmo de
   * `CompaniesService`): `.returningAll()` num INSERT/UPDATE devolve colunas cruas
   * (`decision_role`, sem `ownerName` via join), formato diferente do que o frontend
   * (`PersonListItemDto`) espera. Reusar esta seleção depois do insert/update evita a UI
   * quebrar silenciosamente.
   */
  /** Lê só os campos nativos elegíveis a gancho de automação, com a chave igual ao nome da coluna. */
  private async readAutomationNativeFields(
    trx: Transaction<Database>,
    id: string,
  ): Promise<Record<string, unknown>> {
    return (await readNativeFields(trx, "person", id))!;
  }

  /**
   * U-CRMB-22 onda 4 (GANCHOS reais, dono 09/11/2026). Mesma disciplina de
   * `CompaniesService.triggerFieldChangeAutomation`: checado DEPOIS da escrita, dentro da
   * MESMA transação — "registro arquivado não dispara regra" (D-AUTOMACOES) cobre também o
   * próprio `update()` que acabou de arquivar.
   */
  private async triggerFieldChangeAutomation(
    trx: Transaction<Database>,
    organizationId: string,
    personId: string,
    before: Record<string, unknown>,
  ): Promise<void> {
    if (await isEntityArchivedForAutomation(trx, "person", personId)) return;
    const after = await this.readAutomationNativeFields(trx, personId);
    const changed = diffNativeFields(before, after);
    if (changed.length === 0) return;
    const snapshot = await buildAutomationSnapshot(trx, "person", personId, after);
    await enqueueFieldChangeRuns(
      trx,
      organizationId,
      "person",
      personId,
      changed,
      snapshot,
      `${personId}:${new Date().toISOString()}`,
    );
  }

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
        "people.archived_at as archivedAt",
        ...PERSON_ENRICHED_COLUMNS,
      ])
      .where("people.id", "=", id);
  }

  async list(
    tenantContext: TenantContext,
    query?: string,
    companyId?: string,
    /** D-ARQUIVAR (decisão do dono, 09/11/2026) — default esconde pessoa arquivada. */
    includeArchived?: boolean,
    /** U-CRMB-22 onda 4 — filtro de lista por campo personalizado (os dois sempre juntos). */
    customFieldId?: string,
    customFieldValue?: string,
    /** CRM-B (dono, 06/12/2026): quem só enxerga os próprios registros recebe só as próprias pessoas. */
    viewerEmail?: string,
  ) {
    return withTenant(this.db, tenantContext, async (trx) => {
      const ownerScope = viewerEmail
        ? await resolveOwnerRowCondition(trx, viewerEmail, "people")
        : null;
      let customFieldIds: string[] | null = null;
      if (customFieldId) {
        if (!customFieldValue) {
          throw new BadRequestException("informe o valor do campo personalizado escolhido");
        }
        customFieldIds = await resolveCustomFieldListFilterIds(
          trx,
          tenantContext.organizationId,
          "person",
          customFieldId,
          customFieldValue,
        );
      }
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
          "people.archived_at as archivedAt",
          ...PERSON_ENRICHED_COLUMNS,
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
        .$if(ownerScope !== null, (qb) => qb.where(ownerScope!))
        .$if(!includeArchived, (qb) => qb.where("people.archived_at", "is", null))
        // CRM-RES-A: titular anonimizado (LGPD) não é pessoa ativa — fora da lista padrão.
        .where("people.anonymized_at", "is", null)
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
        )
        .$if(customFieldIds !== null, (qb) =>
          customFieldIds!.length > 0
            ? qb.where("people.id", "in", customFieldIds!)
            : qb.where(sql<boolean>`false`),
        );

      const trimmed = query?.trim();
      if (trimmed) {
        // Mesmo padrão de FTS real + pg_trgm de `CompaniesService.list` (ADR 0002 §3.7).
        const trechoDoNome = contemPalavras(trimmed, sql`people.name`);
        builder = builder
          .where(
            sql<boolean>`((people.search_vector @@ websearch_to_tsquery('portuguese', ${trimmed})) or (f_unaccent(people.name) % f_unaccent(${trimmed})) or ${trechoDoNome})`,
          )
          .orderBy(
            sql`ts_rank(people.search_vector, websearch_to_tsquery('portuguese', ${trimmed}))`,
            "desc",
          );
      } else {
        builder = builder.orderBy("people.created_at", "desc");
      }

      const listRows = await builder.limit(500).execute();
      // U-CRMB-22-LISTA (dono 09/11/2026) — coluna de campo personalizado (`show_in_list`),
      // uma consulta em lote na MESMA trx para a página inteira (nunca N por linha).
      const customFieldsByEntityId = await loadCustomFieldListColumns(
        trx,
        "person",
        listRows.map((row) => row.id),
      );
      return listRows.map((row) => ({
        ...row,
        customFields: customFieldsByEntityId.get(row.id) ?? {},
      }));
    });
  }

  /**
   * **O cadastro contado NO BANCO** (doc 21 Fase 2) — mesma correção de `countPortfolio` em
   * `CompaniesService`, pelo mesmo motivo: `list()` corta em 500 e a faixa somava sobre a
   * lista já carregada, então acima de 500 contatos o denominador do cartão virava "de 500".
   *
   * Predicados iguais aos da tela e aos da varredura diária: papel e postura contam como
   * preenchidos quando não são nulos NEM vazios; e-mail conta pela cardinalidade do array,
   * que é o que `person.emails.length > 0` media em memória.
   */
  async countRegistry(tenantContext: TenantContext, viewerEmail?: string) {
    return withTenant(this.db, tenantContext, async (trx) => {
      const ownerScope = viewerEmail
        ? await resolveOwnerRowCondition(trx, viewerEmail, "people")
        : null;
      const result = await sql<{
        total: string;
        with_role: string;
        with_stance: string;
        with_email: string;
      }>`
        select
          count(*) as total,
          count(*) filter (where decision_role is not null and decision_role <> '') as with_role,
          count(*) filter (where stance is not null and stance <> '') as with_stance,
          count(*) filter (where emails is not null and cardinality(emails) > 0) as with_email
        from people
        ${ownerScope ? sql`where ${ownerScope}` : sql``}
      `.execute(trx);
      const row = result.rows[0];
      return {
        total: Number(row?.total ?? 0),
        withRole: Number(row?.with_role ?? 0),
        withStance: Number(row?.with_stance ?? 0),
        withEmail: Number(row?.with_email ?? 0),
      };
    });
  }

  /**
   * `GET /people/summary` — a faixa de Contatos com variação e série (doc 21 Fase 2). Mesma
   * forma e mesmas regras de `CompaniesService.portfolioSummary`: pontos percentuais para os
   * três indicadores de completude, variação relativa só para a contagem, e o recorte de
   * perfil aplicado à série pelo `HealthSeriesService`.
   */
  async registrySummary(
    tenantContext: TenantContext,
    viewerEmail: string,
  ): Promise<{
    total: CountTrendDto;
    withRole: CompletenessTrendDto;
    withStance: CompletenessTrendDto;
    withEmail: CompletenessTrendDto;
    seriesAvailable: boolean;
    note: string | null;
    generatedAt: string;
  }> {
    const [atual, serie] = await Promise.all([
      this.countRegistry(tenantContext, viewerEmail),
      this.healthSeries.read(tenantContext, viewerEmail, TREND_WINDOW_DAYS, {
        somenteAteOntem: true,
      }),
    ]);
    const pts = serie.points;
    const total = countTrend(atual.total, pts, (m) => m.peopleTotal, "maior-e-melhor");
    return {
      total,
      withRole: completenessTrend(
        atual.withRole,
        atual.total,
        pts,
        (m) => m.peopleWithRole,
        (m) => m.peopleTotal,
      ),
      withStance: completenessTrend(
        atual.withStance,
        atual.total,
        pts,
        (m) => m.peopleWithStance,
        (m) => m.peopleTotal,
      ),
      withEmail: completenessTrend(
        atual.withEmail,
        atual.total,
        pts,
        (m) => m.peopleWithEmail,
        (m) => m.peopleTotal,
      ),
      seriesAvailable: !serie.restricted && total.sparkline.length > 0,
      note: notaDaSerie(pts.length, TREND_WINDOW_DAYS, serie.restricted),
      generatedAt: new Date().toISOString(),
    };
  }

  birthdayReminders(tenantContext: TenantContext) {
    return aniversariosProximos(this.db, tenantContext);
  }

  async findById(tenantContext: TenantContext, id: string, viewerEmail?: string) {
    const person = await withTenant(this.db, tenantContext, async (trx) => {
      const ownerScope = viewerEmail
        ? await resolveOwnerRowCondition(trx, viewerEmail, "people")
        : null;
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
          "people.anonymized_at as anonymizedAt",
          "people.influence",
          "people.decision_role as decisionRole",
          "people.owner_user_id as ownerUserId",
          "users.name as ownerName",
          "people.last_interaction_at as lastInteractionAt",
          "people.status",
          "people.created_at as createdAt",
          "people.updated_at as updatedAt",
          "people.archived_at as archivedAt",
          ...PERSON_ENRICHED_COLUMNS,
          ...PERSON_DETAIL_COLUMNS,
        ])
        .where("people.id", "=", id)
        .$if(ownerScope !== null, (qb) => qb.where(ownerScope!))
        .executeTakeFirst();
    });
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
          "company_people.partner_qualification as partnerQualification",
          "company_people.partner_qualification_source as partnerQualificationSource",
          "company_people.partner_qualification_at as partnerQualificationAt",
        ])
        .where("company_people.person_id", "=", id)
        .execute(),
    );

    return { ...person, companyLinks };
  }

  /**
   * Valida um valor contra a **taxonomia** da organização (`taxonomy_terms`), em vez de contra
   * um `as const` no DTO.
   *
   * Isto liga, para os `kind` criados nesta fase (`contact_stance`, `contact_influence`), o
   * §4.3 item 20a do doc 14: a taxonomia existia como dado desde a migration 0043 e **não
   * governava validação nenhuma** — os DTOs continuavam decidindo pelos enums antigos. Aqui a
   * lista do banco passa a ser a autoridade: desativar um termo tira-o das escolhas novas sem
   * invalidar o histórico (por isso o filtro é `is_active`, não a existência da linha).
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

  private async assertPersonTaxonomies(
    trx: Transaction<Database>,
    dto: CreatePersonDto | UpdatePersonDto,
  ): Promise<void> {
    await this.assertTaxonomyTerm(trx, "contact_stance", dto.stance);
    await this.assertTaxonomyTerm(trx, "contact_influence", dto.influence);
  }

  async create(tenantContext: TenantContext, dto: CreatePersonDto, viewerEmail?: string) {
    return withTenant(this.db, tenantContext, async (trx) => {
      // CRM-B: quem só enxerga o próprio registro não cria uma pessoa que some da sua lista.
      const creator = viewerEmail ? await resolveOwnRowsViewer(trx, viewerEmail) : null;
      const defaultOwnerUserId = creator && isOwnRowsProfile(creator) ? creator.userId : null;
      await this.assertPersonTaxonomies(trx, dto);
      if (dto.companyId) await assertNotArchived(trx, "companies", dto.companyId, "a empresa");
      // D7 (17/11/2026): o responsável da pessoa segue a regra das contas — usuário ativo do tenant.
      if (dto.ownerUserId) await assertOwnerAssignable(trx, dto.ownerUserId);
      const inserted = await trx
        .insertInto("people")
        .values({
          organization_id: tenantContext.organizationId,
          name: dto.name,
          title: dto.title ?? null,
          title_reviewed_at: dto.title ? new Date().toISOString() : null,
          department: dto.department ?? null,
          emails: dto.emails ?? [],
          phones: dto.phones ?? [],
          influence: dto.influence ?? null,
          decision_role: dto.decisionRole ?? null,
          owner_user_id: dto.ownerUserId ?? defaultOwnerUserId,
          last_interaction_at: dto.lastInteractionAt ?? null,
          status: dto.status ?? "ativo",
          ...this.enrichedColumnsFromDto(dto),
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

      await setManyCustomFieldsOnCreate(
        trx,
        tenantContext.organizationId,
        "person",
        inserted.id,
        dto.customFields,
      );

      const nativeFields = await this.readAutomationNativeFields(trx, inserted.id);
      const snapshot = await buildAutomationSnapshot(trx, "person", inserted.id, nativeFields);
      await enqueueAutomationRuns(trx, tenantContext.organizationId, {
        entityType: "person",
        entityId: inserted.id,
        triggerType: "registro_criado",
        snapshot,
        dedupeToken: inserted.id,
        triggerEvent: "person.created",
      });

      return this.selectListRow(trx, inserted.id).executeTakeFirstOrThrow();
    });
  }

  /**
   * Campos da Fase 4 que vêm do formulário, mapeados coluna a coluna. Extraído para os dois
   * caminhos (`create`/`update`) nunca divergirem sobre o que é gravável — divergência entre
   * caminhos de escrita do MESMO dado já foi bug real aqui
   * (`feedback_precedencia_dado_nao_confiavel_criacao_execucao`).
   */
  private enrichedColumnsFromDto(dto: CreatePersonDto | UpdatePersonDto) {
    return {
      ...(dto.relationshipStrength !== undefined
        ? { relationship_strength: dto.relationshipStrength ?? null }
        : {}),
      ...(dto.stance !== undefined ? { stance: dto.stance ?? null } : {}),
      // R4-3-007: `birthDate` (formato antigo) e `birth` gravam as mesmas colunas.
      ...(dto.birthDate !== undefined
        ? colunasDoNascimento(dto.birthDate ? partesDaData(dto.birthDate) : null)
        : {}),
      ...(dto.birth !== undefined ? colunasDoNascimento(dto.birth) : {}),
      ...(dto.birthdayReminder !== undefined
        ? { birthday_reminder: dto.birth === null ? false : dto.birthdayReminder }
        : {}),
      ...(dto.socialLinks !== undefined ? { social_links: dto.socialLinks } : {}),
      ...(dto.joinedCompanyAt !== undefined
        ? { joined_company_at: dto.joinedCompanyAt ?? null }
        : {}),
      ...(dto.linkedinUrl !== undefined ? { linkedin_url: dto.linkedinUrl ?? null } : {}),
      ...(dto.photoUrl !== undefined ? { photo_url: dto.photoUrl ?? null } : {}),
      ...(dto.language !== undefined ? { language: dto.language ?? null } : {}),
      ...(dto.timezone !== undefined ? { timezone: dto.timezone ?? null } : {}),
      ...(dto.preferredChannel !== undefined
        ? { preferred_channel: dto.preferredChannel ?? null }
        : {}),
      ...(dto.notes !== undefined ? { notes: dto.notes ?? null } : {}),
      ...(dto.assistantName !== undefined ? { assistant_name: dto.assistantName ?? null } : {}),
      ...(dto.assistantPhone !== undefined ? { assistant_phone: dto.assistantPhone ?? null } : {}),
      ...(dto.assistantEmail !== undefined ? { assistant_email: dto.assistantEmail ?? null } : {}),
    };
  }

  async update(
    tenantContext: TenantContext,
    id: string,
    dto: UpdatePersonDto,
    viewerEmail?: string,
  ) {
    return withTenant(this.db, tenantContext, async (trx) => {
      /**
       * U-CRMB-04-RESSALVA-UPDATE (QA F3, 09/11/2026): comentário corrigido — a versão
       * anterior dizia que este `.forUpdate()` também fechava a corrida com
       * `PeopleService.linkCompany()`, o que é falso: `linkCompany()` valida o arquivamento
       * via `assertNotArchived()`, que faz um `SELECT` comum (sem `FOR UPDATE`), e um
       * `SELECT` comum nunca espera o lock de outra transação — ele lê o último snapshot
       * committed e segue. `.forUpdate()` só quando `dto.archived` está em jogo (mesma
       * ressalva de `CompaniesService.update`, doc 10 §6 item 4): trava a linha da pessoa
       * pelo resto desta transação, fechando a corrida apenas com quem também trava a
       * mesma linha antes de escrever — hoje só `StakeholdersService.confirm()`. Com
       * `linkCompany()` a corrida permanece aberta (vínculo novo pode ser criado entre o
       * `SELECT` sem lock e o commit deste `update()` arquivando a pessoa); não é fechada
       * por este lock. Edição comum (telefone, cargo, etc.) não paga esse lock.
       */
      let existingBuilder = trx
        .selectFrom("people")
        .select([
          "id",
          "archived_at as archivedAt",
          "owner_user_id as ownerUserId",
          "anonymized_at as anonymizedAt",
          "updated_at as updatedAt",
          "title",
          "department",
        ])
        .where("id", "=", id);
      // CRM-B (A-NEW-03): escrever só na pessoa que é sua; outro dono = 404, como o inexistente.
      const ownerScope = viewerEmail
        ? await resolveOwnerRowCondition(trx, viewerEmail, "people")
        : null;
      if (ownerScope) existingBuilder = existingBuilder.where(ownerScope);
      if (dto.archived !== undefined || dto.expectedUpdatedAt !== undefined) {
        existingBuilder = existingBuilder.forUpdate();
      }
      const existing = await existingBuilder.executeTakeFirst();
      if (!existing) throw new NotFoundException("pessoa não encontrada");
      assertSemConflitoDeEdicao(existing.updatedAt, dto.expectedUpdatedAt);
      // LGPD: titular anonimizado não recebe dado pessoal de volta.
      if (
        existing.anonymizedAt &&
        [dto.name, dto.title, dto.department, dto.emails, dto.phones].some((v) => v !== undefined)
      ) {
        throw new ConflictException("pessoa anonimizada não é editada");
      }
      // D7: só valida quando o responsável MUDA — reenviar o mesmo (talvez já inativo) não bloqueia
      // uma edição de outro campo, igual a `CompaniesService.update`.
      if (dto.ownerUserId && dto.ownerUserId !== existing.ownerUserId) {
        await assertOwnerAssignable(trx, dto.ownerUserId);
      }
      const beforeNativeFields = await this.readAutomationNativeFields(trx, id);
      await this.assertPersonTaxonomies(trx, dto);

      /**
       * D-ARQUIVAR (decisão do dono, 09/11/2026) — mesma regra de `CompaniesService.update`:
       * arquivar pessoa com oportunidade ABERTA onde ela é stakeholder é RECUSADO (409 com a
       * lista); desarquivar é restrito ao Administrador da Organização.
       */
      if (dto.archived === true && !existing.archivedAt) {
        const openOpportunities = await trx
          .selectFrom("opportunity_stakeholders")
          .innerJoin("opportunities", "opportunities.id", "opportunity_stakeholders.opportunity_id")
          .select(["opportunities.id", "opportunities.name"])
          .where("opportunity_stakeholders.person_id", "=", id)
          .where("opportunities.status", "=", "aberta")
          .where("opportunities.deleted_at", "is", null)
          .execute();
        if (openOpportunities.length > 0) {
          throw new ConflictException({
            message: "pessoa é stakeholder de oportunidade aberta — resolva antes de arquivar",
            openOpportunities,
          });
        }
      } else if (dto.archived === false && existing.archivedAt) {
        await assertOrgAdminForUnarchive(trx, viewerEmail);
      }

      const changes = {
        ...(dto.name !== undefined ? { name: dto.name } : {}),
        ...(dto.title !== undefined ? { title: dto.title } : {}),
        ...(dto.title !== undefined && dto.title !== existing.title
          ? { title_reviewed_at: new Date().toISOString() }
          : {}),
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
        ...(dto.archived !== undefined
          ? { archived_at: dto.archived ? new Date().toISOString() : null }
          : {}),
        ...this.enrichedColumnsFromDto(dto),
      };
      // Salvar sem mudar nada: `update` sem coluna é erro de SQL.
      if (Object.keys(changes).length > 0) {
        await trx.updateTable("people").set(changes).where("id", "=", id).execute();
      }

      /**
       * Cargo e departamento são copiados para o vínculo com a empresa na criação
       * (`company_people`), e a ficha mostra o do vínculo. Acompanha a edição só o vínculo atual
       * que ainda repetia o valor antigo; cargo diferente em outra empresa fica como está.
       */
      for (const campo of ["title", "department"] as const) {
        const novo = dto[campo];
        if (novo === undefined || novo === existing[campo]) continue;
        await trx
          .updateTable("company_people")
          .set({ [campo]: novo })
          .where("person_id", "=", id)
          .where("is_current", "=", true)
          .where(sql<boolean>`${sql.ref(campo)} is not distinct from ${existing[campo]}`)
          .execute();
      }

      await this.triggerFieldChangeAutomation(
        trx,
        tenantContext.organizationId,
        id,
        beforeNativeFields,
      );

      return this.selectListRow(trx, id).executeTakeFirstOrThrow();
    });
  }

  // --- Hierarquia (escopo 7 do doc 14 §2 Fase 4) -------------------------------------------

  /**
   * Confirma que a pessoa existe **neste tenant** antes de referenciá-la em
   * `reports_to_person_id`.
   *
   * ⚠ Não é redundante com a FK. `people.reports_to_person_id` referencia `people.id` sem
   * compor `organization_id`, e o check de integridade referencial do Postgres roda como dono
   * da tabela, **sem RLS** — um id de pessoa de OUTRO tenant seria aceito pelo banco, criando
   * um oráculo de existência cross-tenant e uma referência pendurada no organograma. Mesmo
   * achado e mesmo remédio de `CompaniesService.assertEconomicGroupInTenant` (doc 12 Fase 1).
   */
  private async assertPersonInTenant(
    trx: Transaction<Database>,
    personId: string,
    ownerScope: RawBuilder<boolean> | null = null,
  ): Promise<void> {
    const person = await trx
      .selectFrom("people")
      .select(["id"])
      .where("id", "=", personId)
      .$if(ownerScope !== null, (qb) => qb.where(ownerScope!))
      .executeTakeFirst();
    if (!person) throw new NotFoundException("pessoa não encontrada");
  }

  /**
   * Guarda de ciclo (A→B→A). Sobe a cadeia a partir do gestor pretendido: se `personId`
   * aparecer nela, o vínculo fecharia um laço e o organograma deixaria de ter raiz.
   *
   * CTE recursiva, não laço em memória: a checagem precisa ser feita dentro da MESMA transação
   * da escrita, senão duas requisições concorrentes cada uma vendo um estado válido poderiam
   * fechar o ciclo juntas. O `cycle` do Postgres corta a recursão caso o banco já contenha um
   * laço (não deveria, mas uma varredura que trava em produção é pior que um erro).
   */
  private async assertNoReportingCycle(
    trx: Transaction<Database>,
    personId: string,
    managerId: string,
  ): Promise<void> {
    if (personId === managerId) {
      throw new BadRequestException("uma pessoa não pode reportar a si mesma");
    }
    const result = await sql<{ id: string }>`
      with recursive chain(id) as (
        select p.reports_to_person_id from people p where p.id = ${managerId}
        union
        select p.reports_to_person_id from people p join chain c on p.id = c.id
        where p.reports_to_person_id is not null
      ) cycle id set is_cycle using path
      select id from chain where id = ${personId} limit 1
    `.execute(trx);
    if (result.rows.length > 0) {
      throw new BadRequestException(
        "este vínculo criaria um ciclo no organograma (a pessoa escolhida já reporta, direta ou indiretamente, a quem você está editando)",
      );
    }
  }

  /**
   * Define (ou remove, com `managerId: null`) a quem uma pessoa reporta.
   *
   * As duas guardas do escopo 7 acontecem aqui, e só aqui — é o único caminho de escrita de
   * `reports_to_person_id`. `UpdatePersonDto` deliberadamente **não** aceita o campo: se
   * aceitasse, o `PATCH /people/:id` genérico gravaria sem passar por estas validações, que é
   * exatamente a classe de falha registrada em
   * `feedback_precedencia_dado_nao_confiavel_criacao_execucao`.
   */
  async setReportsTo(
    tenantContext: TenantContext,
    personId: string,
    managerId: string | null,
    viewerEmail?: string,
  ) {
    return withTenant(this.db, tenantContext, async (trx) => {
      const ownerScope = viewerEmail
        ? await resolveOwnerRowCondition(trx, viewerEmail, "people")
        : null;
      await this.assertPersonInTenant(trx, personId, ownerScope);
      if (managerId) {
        await this.assertPersonInTenant(trx, managerId, ownerScope);
        /**
         * **Médio M2 da revisão de segurança da Fase 4.** Estar na mesma transação NÃO basta em
         * READ COMMITTED: `setReportsTo(A,B)` e `setReportsTo(B,A)` concorrentes leem cada um o
         * estado pré-commit do outro, ambos passam na CTE, ambos atualizam linhas DIFERENTES e
         * ambos commitam — ciclo formado. E o estrago é pior do que parece: na árvore do
         * frontend quem tem pai nunca vira raiz, então as duas pessoas somem da tela e o vínculo
         * fica irrecuperável pela única UI que o escreve.
         *
         * O lock é tomado nas duas linhas, **ordenado por id**, que é o que impede o deadlock
         * quando as duas requisições chegam invertidas: ambas pedem os mesmos dois locks na mesma
         * ordem, então uma espera em vez de as duas travarem.
         */
        await sql`select id from people where id in (${personId}, ${managerId}) order by id for update`.execute(
          trx,
        );
        await this.assertNoReportingCycle(trx, personId, managerId);
      }
      await trx
        .updateTable("people")
        .set({ reports_to_person_id: managerId })
        .where("id", "=", personId)
        .execute();
      return this.selectListRow(trx, personId).executeTakeFirstOrThrow();
    });
  }

  /**
   * Organograma de uma empresa: as pessoas vinculadas a ela, cada uma com o gestor atual e
   * **uma sugestão** de gestor quando não há vínculo.
   *
   * A sugestão é determinística e barata (doc 14 §1.2 princípio 4: o que dá para calcular no
   * banco não vira chamada de LLM): cada pessoa é ligada à pessoa de nível de decisão
   * imediatamente superior na mesma empresa — o `nivelDecisao` que a Econodata já devolve
   * (`C-LEVEL` › `DIREÇÃO` › `GERÊNCIA` › `COORDENAÇÃO E SUPERVISÃO` › `OPERACIONAIS`). Havendo
   * mais de um candidato no nível de cima, escolhe-se o de mesma área
   * (`department`/`classificacaoMacro`) quando existe; senão o primeiro por ordem alfabética,
   * para a sugestão ser estável entre execuções.
   *
   * **Nada é gravado.** D12 é explícito: manual + sugestão automática que o usuário confirma.
   */
  async getCompanyHierarchy(tenantContext: TenantContext, companyId: string, viewerEmail?: string) {
    return withTenant(this.db, tenantContext, async (trx) => {
      const ownerScope = viewerEmail
        ? await resolveOwnerRowCondition(trx, viewerEmail, "people")
        : null;
      const rows = await trx
        .selectFrom("people")
        .innerJoin("company_people", "company_people.person_id", "people.id")
        .where("people.anonymized_at", "is", null)
        .select([
          "people.id",
          "people.name",
          "people.title",
          "people.department",
          "people.decision_level as decisionLevel",
          "people.influence",
          "people.decision_role as decisionRole",
          "people.stance",
          "people.photo_url as photoUrl",
          "people.reports_to_person_id as reportsToPersonId",
        ])
        .where("company_people.company_id", "=", companyId)
        .$if(ownerScope !== null, (qb) => qb.where(ownerScope!))
        .orderBy("people.name")
        /**
         * Teto (Médio M3 da revisão de segurança da Fase 4). O organograma completo importa até
         * 250 pessoas por execução e é repetível; sem limite, o cálculo da sugestão abaixo — que
         * é O(n²) — passa a bloquear o event loop por requisição. Esta base já teve degradação
         * real do Temporal exatamente por bloqueio de event loop.
         */
        .limit(HIERARCHY_MAX_PEOPLE)
        .execute();

      const ranked = rows.map((row) => ({
        ...row,
        rank: decisionLevelRank(row.decisionLevel),
      }));

      const withSuggestions = ranked.map((person) => {
        if (person.reportsToPersonId || person.rank === null) {
          return { ...person, suggestedManagerId: null, suggestedManagerName: null };
        }
        const above = ranked.filter((other) => other.rank !== null && other.rank < person.rank!);
        if (above.length === 0) {
          return { ...person, suggestedManagerId: null, suggestedManagerName: null };
        }
        // Nível imediatamente superior que existe de fato nesta empresa — não o nível teórico.
        // `reduce` e não `Math.max(...array)`: o spread empilha o array inteiro na chamada e
        // lança `RangeError` acima de ~100k elementos (mesmo achado M3).
        const closestRank = above.reduce((best, other) => Math.max(best, other.rank!), -1);
        const candidates = above.filter((other) => other.rank === closestRank);
        const sameArea = candidates.find(
          (other) => person.department && other.department === person.department,
        );
        const chosen = sameArea ?? candidates[0]!;
        return {
          ...person,
          suggestedManagerId: chosen.id,
          suggestedManagerName: chosen.name,
        };
      });

      return withSuggestions.map(({ rank: _rank, ...person }) => person);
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
      /**
       * ⚠ Sempre vazio quando a origem é a Econodata: **o decisor não tem telefone no contrato
       * v4** (verificado ao vivo em 12/08/2026). O cliente antigo lia `d.telefone`, campo
       * inexistente, e gravava `[undefined]`. Telefone é da EMPRESA e vive em
       * `contatosBasicos.telefones` — gravado como campo enriquecido da empresa, não da pessoa.
       * O parâmetro continua existindo porque outras origens (assinatura de e-mail aprovada,
       * import) legitimamente trazem telefone.
       */
      phones: string[];
      source: string;
      /** `classificacaoMacro[0]` — a área funcional da pessoa ("Financeiro", "Compras"). */
      department?: string | null;
      /** `nivelDecisao` cru da fonte — insumo da sugestão automática de hierarquia. */
      decisionLevel?: string | null;
      linkedinUrl?: string | null;
      photoUrl?: string | null;
      /** `dataDado`: quando a FONTE observou. Não é a data da nossa consulta. */
      observedAt?: string | null;
      /**
       * Vínculo criado quando a pessoa é NOVA nesta empresa (`COMPANY_LINK_TYPES`). Default
       * `"funcionario"` preserva o comportamento anterior (Econodata). O quadro societário da
       * BrasilAPI usa `"socio"` — nunca sobrescreve o `link_type` de alguém já vinculado (ver
       * nota abaixo), então um sócio que também aparece como decisor Econodata mantém o
       * primeiro vínculo que ganhou.
       */
      linkType?: string;
      /** Qualificação do quadro societário: campo próprio do vínculo, nunca o cargo (R4-8.2). */
      partnerQualification?: string | null;
    },
  ) {
    return withTenant(this.db, tenantContext, async (trx) => {
      const email = contact.emails[0]?.toLowerCase() ?? null;
      const linked = await trx
        .selectFrom("company_people")
        .innerJoin("people", "people.id", "company_people.person_id")
        .select([
          "people.id",
          "people.emails",
          "people.name",
          "people.title",
          "people.title_reviewed_at as titleReviewedAt",
        ])
        .where("company_people.company_id", "=", companyId)
        .execute();

      let matchId: string | null = null;
      if (email) {
        matchId =
          linked.find((row) => row.emails.some((existing) => existing.toLowerCase() === email))
            ?.id ?? null;
      }
      /**
       * **Bug real corrigido na Fase 4 do doc 14.** O dedup era só por e-mail, e "sem e-mail
       * para casar, sempre cria um contato novo". Isso funcionava enquanto o enriquecimento
       * nunca rodava — mas a Econodata devolve `emails: null` para a **maioria** dos decisores
       * (verificado no contrato real: 5 de 5 no CNPJ de teste), e a fase que estamos fechando
       * introduz re-enriquecimento periódico. O resultado seria multiplicar os mesmos
       * decisores a cada execução: 5 pessoas novas por rodada, para sempre.
       *
       * O fallback casa por nome normalizado **dentro da mesma empresa** — escopo estreito o
       * bastante para homônimo ser improvável, e o custo de um falso positivo (dois "João
       * Silva" na mesma empresa virarem um) é muito menor que o de duplicar o organograma
       * inteiro toda semana.
       */
      if (!matchId) {
        const normalized = normalizePersonName(contact.name);
        matchId = linked.find((row) => normalizePersonName(row.name) === normalized)?.id ?? null;
      }

      const now = new Date().toISOString();
      /**
       * Fase 4: campos que só são gravados quando a fonte realmente os trouxe. Sobrescrever
       * com `null` o que a fonte não sabe apagaria dado bom — a Econodata devolve `emails:
       * null` para a maioria dos decisores, e um re-enriquecimento zeraria o e-mail que um
       * vendedor descobriu sozinho.
       */
      const enrichedFromSource = {
        ...(contact.department ? { department: contact.department } : {}),
        ...(contact.decisionLevel ? { decision_level: contact.decisionLevel } : {}),
        ...(contact.linkedinUrl ? { linkedin_url: contact.linkedinUrl } : {}),
        ...(contact.observedAt ? { enrichment_observed_at: contact.observedAt } : {}),
      };

      const qualificacao = contact.partnerQualification
        ? {
            partner_qualification: contact.partnerQualification,
            partner_qualification_source: contact.source,
            partner_qualification_at: now,
          }
        : null;

      if (matchId) {
        const atual = linked.find((row) => row.id === matchId)!;
        // A consulta só preenche cargo vazio que nenhuma pessoa escreveu ou apagou.
        const preencheCargo = !atual.title && !atual.titleReviewedAt && contact.title;
        if (qualificacao) {
          await trx
            .updateTable("company_people")
            .set(qualificacao)
            .where("company_id", "=", companyId)
            .where("person_id", "=", matchId)
            .execute();
        }
        await trx
          .updateTable("people")
          .set({
            ...(preencheCargo ? { title: contact.title } : {}),
            ...(contact.emails.length > 0 ? { emails: contact.emails } : {}),
            ...(contact.phones.length > 0 ? { phones: contact.phones } : {}),
            ...enrichedFromSource,
            enrichment_source: contact.source,
            enriched_at: now,
          })
          .where("id", "=", matchId)
          .execute();
        if (contact.linkType === "socio") await sociosAcompanhamAConta(trx, companyId);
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
          ...enrichedFromSource,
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
          link_type: contact.linkType ?? "funcionario",
          ...qualificacao,
        })
        .execute();
      if (contact.linkType === "socio") await sociosAcompanhamAConta(trx, companyId);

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
   *
   * --- Fase 1 do doc 20, entregável 3(a) -----------------------------------------------------
   * Este método passou a DEVOLVER o que fez, e não só a linha resultante. O motivo é o
   * desfazer: até aqui `ai_action_undo_log` guardava `{personId, field}` e `AiActionsService`
   * recusava reverter (409), porque de fato não havia como — e a recusa honesta ficou
   * registrada no catálogo de elegibilidade como `nao_reverte`. O que faltava era o dado, e ele
   * só existe AQUI, no instante anterior à escrita:
   * - `created`: a pessoa não existia e foi criada agora — reverter é apagá-la, não restaurar
   *   campo nenhum;
   * - `previousTitle`: o cargo anterior, que pode legitimamente ser `null`;
   * - `previousPhones`: o array INTEIRO como estava, porque `phone` é merge com dedup e não
   *   substituição — "o telefone anterior" não descreve o estado de quem tinha três.
   *
   * `email` e `phone` são alternativos e refletem o canal real da conversa: uma thread de
   * WhatsApp não tem `contact_email` (é sempre `null` em `communications`), e exigir e-mail
   * aqui era o que mantinha o merge de contato inacessível naquele canal. Quem confere que o
   * identificador bate com o remetente real continua sendo o chamador, antes de chegar aqui.
   */
  async applyApprovedContactField(
    tenantContext: TenantContext,
    companyId: string,
    contact: {
      email: string | null;
      phone?: string | null;
      name: string | null;
      field: "phone" | "title";
      value: string;
      /** Quem aprovou: responsável do contato, se ele precisar ser criado. */
      ownerUserId?: string | null;
    },
  ) {
    return withTenant(this.db, tenantContext, async (trx) => {
      const email = contact.email ? contact.email.toLowerCase() : null;
      const phoneDigits = contact.phone ? onlyDigits(contact.phone) : null;
      const linked = await trx
        .selectFrom("company_people")
        .innerJoin("people", "people.id", "company_people.person_id")
        .select(["people.id", "people.emails", "people.phones", "people.title"])
        .where("company_people.company_id", "=", companyId)
        .execute();
      const match = linked.find((row) => {
        if (email) return row.emails.some((existing) => existing.toLowerCase() === email);
        if (phoneDigits) return row.phones.some((existing) => onlyDigits(existing) === phoneDigits);
        return false;
      });

      if (match) {
        if (contact.field === "phone") {
          // Achado MÉDIO da revisão de segurança da Fase 14: substituir o array inteiro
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
            .set({ title: contact.value, title_reviewed_at: new Date().toISOString() })
            .where("id", "=", match.id)
            .execute();
        }
        return {
          person: await this.selectListRow(trx, match.id).executeTakeFirstOrThrow(),
          created: false,
          previousPhones: contact.field === "phone" ? [...match.phones] : null,
          previousTitle: contact.field === "title" ? (match.title ?? null) : null,
        };
      }

      // O telefone do contato novo é o aprovado quando o campo é `phone`; senão, o do próprio
      // identificador da conversa, quando ela é de WhatsApp.
      const initialPhones: string[] = [];
      if (contact.field === "phone") initialPhones.push(contact.value);
      else if (contact.phone) initialPhones.push(contact.phone);
      const inserted = await trx
        .insertInto("people")
        .values({
          organization_id: tenantContext.organizationId,
          name: contact.name ?? contact.email ?? contact.phone ?? "Contato sem nome",
          title: contact.field === "title" ? contact.value : null,
          title_reviewed_at: contact.field === "title" ? new Date().toISOString() : null,
          emails: contact.email ? [contact.email] : [],
          phones: initialPhones,
          status: "ativo",
          owner_user_id: contact.ownerUserId ?? null,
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

      return {
        person: await this.selectListRow(trx, inserted.id).executeTakeFirstOrThrow(),
        created: true,
        previousPhones: null,
        previousTitle: null,
      };
    });
  }

  /**
   * Fase 1 do doc 20, entregável 3(a) — a volta atrás de `applyApprovedContactField` sobre um
   * contato que JÁ existia. Desfaz SÓ o que a ação fez:
   * - pessoa anonimizada: recusa; o valor anterior é dado eliminado e não volta;
   * - telefone: tira o número que a ação somou e mantém os que vieram depois;
   * - cargo: volta ao anterior (`null` é limpeza legítima) só se ainda for o que a ação gravou;
   * - entrada antiga, sem o valor gravado: só desfaz se o contato não mudou depois dela.
   *
   * Usada pelo desfazer (`AiActionsService`) e pela reversão de emergência do contrato de ação
   * automática.
   */
  async restoreContactField(
    tenantContext: TenantContext,
    personId: string,
    previous: {
      field: "phone" | "title";
      previousPhones?: string[] | null;
      previousTitle?: string | null;
      appliedValue?: string | null;
      /** Quando a ação foi registrada (entradas sem `appliedValue`). */
      recordedAt?: Date;
    },
  ): Promise<void> {
    await withTenant(this.db, tenantContext, async (trx) => {
      const row = await trx
        .selectFrom("people")
        .select(["phones", "title", "anonymized_at", "updated_at"])
        .where("id", "=", personId)
        .forUpdate()
        .executeTakeFirst();
      if (!row) return;
      if (row.anonymized_at) {
        throw new ConflictException("este contato foi anonimizado; não há o que devolver");
      }
      const aplicado = previous.appliedValue ?? null;
      const mudouDepois = () =>
        new ConflictException(
          "este contato foi alterado depois da ação da IA; ajuste à mão o que for preciso",
        );
      if (
        aplicado === null &&
        previous.recordedAt &&
        row.updated_at.getTime() > previous.recordedAt.getTime()
      ) {
        throw mudouDepois();
      }
      if (previous.field === "phone") {
        const antes = previous.previousPhones ?? [];
        const phones =
          aplicado === null ? antes : row.phones.filter((p) => p !== aplicado || antes.includes(p));
        await trx.updateTable("people").set({ phones }).where("id", "=", personId).execute();
        return;
      }
      if (aplicado !== null && row.title !== aplicado) throw mudouDepois();
      await trx
        .updateTable("people")
        .set({ title: previous.previousTitle ?? null })
        .where("id", "=", personId)
        .execute();
    });
  }

  /**
   * D-ARQUIVAR (decisão do dono, 09/11/2026) — vínculo `company_people` novo é "referência
   * nova a arquivado": recusado com 400 em pt-BR se a pessoa OU a empresa já estiverem
   * arquivadas. Vínculo antigo que já existe não é reescrito por isso (mesma regra das
   * outras referências novas — ver `permissions/archive.ts`).
   */
  async linkCompany(
    tenantContext: TenantContext,
    personId: string,
    dto: LinkCompanyDto,
    viewerEmail?: string,
  ) {
    return withTenant(this.db, tenantContext, async (trx) => {
      const personScope = viewerEmail
        ? await resolveOwnerRowCondition(trx, viewerEmail, "people")
        : null;
      const companyScope = viewerEmail
        ? await resolveOwnerRowCondition(trx, viewerEmail, "companies")
        : null;
      const person = await trx
        .selectFrom("people")
        .select(["id"])
        .where("id", "=", personId)
        .$if(personScope !== null, (qb) => qb.where(personScope!))
        .executeTakeFirst();
      if (!person) throw new NotFoundException("pessoa não encontrada");
      const company = await trx
        .selectFrom("companies")
        .select(["id"])
        .where("id", "=", dto.companyId)
        .$if(companyScope !== null, (qb) => qb.where(companyScope!))
        .executeTakeFirst();
      if (!company) throw new NotFoundException("empresa não encontrada");
      await assertNotArchived(trx, "people", personId, "a pessoa");
      await assertNotArchived(trx, "companies", dto.companyId, "a empresa");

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

/** Só dígitos — o mesmo telefone chega com `+`, espaços e parênteses conforme a origem. */
function onlyDigits(value: string): string {
  return value.replace(/\D/g, "");
}
