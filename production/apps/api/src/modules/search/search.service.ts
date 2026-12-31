import { ForbiddenException, Inject, Injectable } from "@nestjs/common";
import type { Kysely, RawBuilder, Transaction } from "kysely";
import { sql } from "kysely";
import { withTenant, type Database, type TenantContext } from "db";
import { KYSELY_DB } from "../../db/db.module.js";
import { isOwnRowsProfile, resolveOwnerRowCondition } from "../permissions/row-scope.js";
import { opportunityTextMatch, todasAsPalavras } from "../opportunities/opportunity-text-search.js";
import { contemPalavras } from "../shared/contem-palavras.js";

interface ViewerScope {
  userId: string;
  role: string;
  profileSlug: string | null;
  /** Migration 0122: `legacy` vê a organização; `own` (e sem perfil) só o próprio. */
  dataScope: "legacy" | "own";
  teamId: string | null;
}

export type SearchResultType = "company" | "person" | "opportunity" | "lead";

export interface SearchResultDto {
  type: SearchResultType;
  id: string;
  title: string;
  subtitle: string | null;
  route: string;
}

const DEFAULT_LIMIT_PER_TYPE = 5;
const MAX_LIMIT_PER_TYPE = 10;

/**
 * Busca global do ⌘K (doc 14 Fase 7). Agrega, em paralelo, resultado real de 4 entidades —
 * `companies`/`people`/`opportunities` via `search_vector` (FTS) + `pg_trgm`, mesmo padrão
 * exato de `CompaniesService.list`/`PeopleService.list`/`OpportunitiesService.list` (ADR 0002
 * §3.7, copiado tal qual, não reinventado — doc 10 §2 item 4); `leads` via trigram simples
 * (migration 0060 — decisão registrada lá: leads não ganhou `search_vector` nesta fase).
 *
 * **Recorte de visibilidade**: `companies`/`people` são org-wide (mesmo escopo de
 * `CompaniesService`/`PeopleService`, que não recebem `viewerEmail` — só RLS por
 * organização). `opportunities`/`leads` reaplicam o MESMO `resolveScopeCondition` privado de
 * `OpportunitiesService`/`LeadsService` (copiado, não importado — os dois são `private` na
 * classe dona, mesmo padrão já usado por `TasksService`/`LeadsService` entre si). Sem isso a
 * busca global vazaria oportunidade/lead que a tela normal do usuário não mostraria — exatamente
 * a classe de bug que a Fase 5 encontrou e corrigiu em `list_open_opportunities_summary`/
 * `health-trend` (doc 14 §5, achado M-series).
 *
 * Rate limit: nenhum mecanismo novo — `GlobalRateLimitGuard` (`APP_GUARD`, migration 0041/
 * `platform_settings`) já cobre toda rota, incluindo esta.
 */
const ORIGEM_DO_LEAD: Record<string, string> = {
  whatsapp: "WhatsApp",
  formulario: "Formulário",
  email: "E-mail",
  evento: "Evento",
  indicacao: "Indicação",
  importacao: "Importação",
  api: "API",
  integracao: "Integração",
  licitacao: "Licitação",
  manual: "Manual",
};
const SITUACAO_DO_LEAD: Record<string, string> = {
  novo: "Novo",
  "em-qualificacao": "Em qualificação",
  qualificado: "Qualificado",
  convertido: "Convertido",
  descartado: "Descartado",
};

@Injectable()
export class SearchService {
  constructor(@Inject(KYSELY_DB) private readonly db: Kysely<Database>) {}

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

  /** Cópia exata de `OpportunitiesService.resolveScopeCondition` (private na classe dona). */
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

  /** Cópia exata de `LeadsService.resolveScopeCondition` (private na classe dona). */
  private async resolveLeadScope(trx: Transaction<Database>, viewer: ViewerScope) {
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

  private async searchCompanies(
    trx: Transaction<Database>,
    q: string,
    limit: number,
    ownerScope: RawBuilder<boolean> | null,
  ): Promise<SearchResultDto[]> {
    const trechoDoNome = contemPalavras(
      q,
      sql`companies.name`,
      sql`companies.trade_name`,
      sql`companies.legal_name`,
    );
    const rows = await trx
      .selectFrom("companies")
      .select(["id", "name", "domain", "sector"])
      .$if(ownerScope !== null, (qb) => qb.where(ownerScope!))
      .where(
        sql<boolean>`((companies.search_vector @@ websearch_to_tsquery('portuguese', ${q})) or (f_unaccent(companies.name) % f_unaccent(${q})) or ${trechoDoNome})`,
      )
      // D-ARQUIVAR (decisão do dono, 09/11/2026): empresa arquivada some da busca global.
      .where("companies.archived_at", "is", null)
      .orderBy(
        sql`ts_rank(companies.search_vector, websearch_to_tsquery('portuguese', ${q}))`,
        "desc",
      )
      .limit(limit)
      .execute();
    return rows.map((row) => ({
      type: "company" as const,
      id: row.id,
      title: row.name,
      subtitle: row.domain ?? row.sector ?? null,
      route: `/app/companies/${row.id}`,
    }));
  }

  private async searchPeople(
    trx: Transaction<Database>,
    q: string,
    limit: number,
    ownerScope: RawBuilder<boolean> | null,
  ): Promise<SearchResultDto[]> {
    const trechoDoNome = contemPalavras(q, sql`people.name`);
    const rows = await trx
      .selectFrom("people")
      .select([
        "people.id",
        "people.name",
        "people.title",
        sql<string | null>`(
          select companies.name from company_people
          inner join companies on companies.id = company_people.company_id
          where company_people.person_id = people.id
          order by company_people.is_current desc, company_people.created_at asc
          limit 1
        )`.as("companyName"),
      ])
      .where(
        sql<boolean>`((people.search_vector @@ websearch_to_tsquery('portuguese', ${q})) or (f_unaccent(people.name) % f_unaccent(${q})) or ${trechoDoNome})`,
      )
      // D-ARQUIVAR (decisão do dono, 09/11/2026): pessoa arquivada some da busca global.
      .where("people.archived_at", "is", null)
      .where("people.anonymized_at", "is", null)
      .$if(ownerScope !== null, (qb) => qb.where(ownerScope!))
      .orderBy(sql`ts_rank(people.search_vector, websearch_to_tsquery('portuguese', ${q}))`, "desc")
      .limit(limit)
      .execute();
    return rows.map((row) => ({
      type: "person" as const,
      id: row.id,
      title: row.name,
      subtitle: [row.title, row.companyName].filter(Boolean).join(" — ") || null,
      route: `/app/people/${row.id}`,
    }));
  }

  private async searchOpportunities(
    trx: Transaction<Database>,
    viewer: ViewerScope,
    q: string,
    limit: number,
  ): Promise<SearchResultDto[]> {
    let builder = trx
      .selectFrom("opportunities")
      .innerJoin("companies", "companies.id", "opportunities.company_id")
      .select([
        "opportunities.id",
        "opportunities.name",
        "companies.name as companyName",
        "opportunities.value",
      ])
      .where(opportunityTextMatch(q))
      // D-EXCLUIR-OPORTUNIDADE (dono, 08/11/2026): excluída (lógica) some da busca global.
      .where("opportunities.deleted_at", "is", null);

    const scopeCondition = await this.resolveOpportunityScope(trx, viewer);
    if (scopeCondition) builder = builder.where(scopeCondition);

    const rows = await builder
      .orderBy(todasAsPalavras(q), "desc")
      .orderBy(
        sql`ts_rank(opportunities.search_vector, websearch_to_tsquery('portuguese', ${q}))`,
        "desc",
      )
      .limit(limit)
      .execute();
    return rows.map((row) => ({
      type: "opportunity" as const,
      id: row.id,
      title: row.name,
      subtitle: row.companyName,
      route: `/app/opportunities/${row.id}`,
    }));
  }

  private async searchLeads(
    trx: Transaction<Database>,
    viewer: ViewerScope,
    q: string,
    limit: number,
  ): Promise<SearchResultDto[]> {
    const trechoDoNome = contemPalavras(q, sql`leads.contact_name`, sql`leads.channel_handle`);
    let builder = trx
      .selectFrom("leads")
      .select(["id", "contact_name", "channel_handle", "origin", "status"])
      .where(
        sql<boolean>`((f_unaccent(coalesce(leads.contact_name, '')) % f_unaccent(${q})) or (f_unaccent(leads.channel_handle) % f_unaccent(${q})) or (f_unaccent(coalesce(leads.message, '')) % f_unaccent(${q})) or ${trechoDoNome})`,
      )
      // D-ARQUIVAR (decisão do dono, 09/11/2026): lead arquivado some da busca global.
      .where("leads.archived_at", "is", null)
      // CRM-R1b: lead anonimizado (LGPD) fora da busca global, como a pessoa (CRM-RES-A).
      .where("leads.anonymized_at", "is", null);

    const scopeCondition = await this.resolveLeadScope(trx, viewer);
    if (scopeCondition) builder = builder.where(scopeCondition);

    const rows = await builder
      .orderBy(
        sql`greatest(
          similarity(f_unaccent(coalesce(leads.contact_name, '')), f_unaccent(${q})),
          similarity(f_unaccent(leads.channel_handle), f_unaccent(${q})),
          similarity(f_unaccent(coalesce(leads.message, '')), f_unaccent(${q}))
        )`,
        "desc",
      )
      .limit(limit)
      .execute();
    return rows.map((row) => ({
      type: "lead" as const,
      id: row.id,
      title: row.contact_name ?? row.channel_handle,
      subtitle: [ORIGEM_DO_LEAD[row.origin], SITUACAO_DO_LEAD[row.status]]
        .filter(Boolean)
        .join(" — "),
      route: `/app/leads/${row.id}`,
    }));
  }

  async search(
    tenantContext: TenantContext,
    viewerEmail: string,
    q: string,
    limitPerType?: number,
  ): Promise<SearchResultDto[]> {
    const trimmed = q.trim();
    if (!trimmed) return [];
    const limit = Math.min(Math.max(limitPerType ?? DEFAULT_LIMIT_PER_TYPE, 1), MAX_LIMIT_PER_TYPE);

    return withTenant(this.db, tenantContext, async (trx) => {
      const viewer = await this.resolveViewer(trx, viewerEmail);
      // CRM-B: empresas e pessoas também têm dono; quem só vê o próprio recebe só as próprias.
      const companyScope = await resolveOwnerRowCondition(trx, viewerEmail, "companies");
      const personScope = await resolveOwnerRowCondition(trx, viewerEmail, "people");
      const [companies, people, opportunities, leads] = await Promise.all([
        this.searchCompanies(trx, trimmed, limit, companyScope),
        this.searchPeople(trx, trimmed, limit, personScope),
        this.searchOpportunities(trx, viewer, trimmed, limit),
        this.searchLeads(trx, viewer, trimmed, limit),
      ]);
      return [...companies, ...people, ...opportunities, ...leads];
    });
  }
}
