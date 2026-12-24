import { BadRequestException, Inject, Injectable, NotFoundException } from "@nestjs/common";
import type { Kysely, Transaction } from "kysely";
import { sql } from "kysely";
import { isOwnRowsProfile, resolveOwnRowsViewer } from "../permissions/row-scope.js";
import { withTenant, type Database, type TenantContext } from "db";
import { KYSELY_DB } from "../../db/db.module.js";

export type MergeEntityTable = "companies" | "people";

export interface DedupCandidateDto {
  a: Record<string, unknown>;
  b: Record<string, unknown>;
  reason: "cnpj_igual" | "nome_similar" | "email_igual";
  score: number | null;
}

export interface FieldChangeDto {
  field: string;
  winnerValue: unknown;
  loserValue: unknown;
  willChange: boolean;
}

export interface RefCountDto {
  table: string;
  column: string;
  count: number;
  sample: string[];
}

export interface MergePreviewDto {
  rule: string;
  fieldChanges: FieldChangeDto[];
  refCounts: RefCountDto[];
}

interface FkRef {
  table: string;
  column: string;
}

interface ConflictFkRef extends FkRef {
  /** Coluna extra que também compõe a unique constraint (junto de `column`), ou `null` quando a constraint é só `(organization_id, column)` — vencedor só pode ter UMA linha. */
  extraColumn: string | null;
  /**
   * `false` quando `cmcrm_app` só tem `select, insert, update` na tabela (séries históricas
   * append-only — `account_health_snapshots`/`account_visits`, migration 0054, GRANT real
   * conferido em teste: achado real do próprio teste desta fase, "permission denied for table
   * account_health_snapshots" — não deletamos explicitamente; a linha conflitante do perdedor
   * fica como está e é removida pelo `on delete cascade` quando o perdedor é apagado no fim do
   * merge). Default `true`.
   */
  canDelete?: boolean;
  /**
   * `false` quando `cmcrm_app` não tem UPDATE na tabela — tabelas de vínculo N:N como
   * `economic_group_key_people` (migration 0016: só `select, insert, delete`, mesmo achado
   * real do teste desta fase que já valeu para `company_people`). A remoção de conflito
   * (`canDelete`) continua via DELETE normalmente; só o passo final de reatribuição troca de
   * UPDATE para INSERT+DELETE. Default `true`.
   */
  updateGrant?: boolean;
}

interface ReassignedRef {
  table: string;
  column: string;
  /** Coluna que identifica as linhas tocadas, para o `undo` reverter só essas — "id" na maioria das tabelas; "person_id"/"company_id" no caso de `company_people`, que não tem coluna `id` própria (PK composta). */
  idColumn: string;
  ids: string[];
}

/**
 * FKs reais para `companies.id`/`people.id`, levantadas linha a linha no schema real
 * (`grep -rn "references(\"companies.id\")"`/`"references(\"people.id\")"` em TODAS as
 * migrations — doc 14 Fase 7, princípio inegociável "uma FK esquecida vira dado órfão").
 * `company_people` (N:N, sem coluna `id`) fica FORA destas listas — tem tratamento dedicado
 * (`reassignCompanyPeople*`) porque reatribuir colidiria com a PK composta.
 */
const COMPANY_SIMPLE_REFS: FkRef[] = [
  { table: "opportunities", column: "company_id" },
  { table: "leads", column: "converted_company_id" },
  { table: "activities", column: "company_id" },
  { table: "tasks", column: "company_id" },
  { table: "communications", column: "company_id" },
  { table: "documents", column: "company_id" },
  { table: "meetings", column: "company_id" },
  { table: "economic_groups", column: "controlling_company_id" },
  { table: "approvals", column: "related_company_id" },
  { table: "enrichment_runs", column: "company_id" },
  { table: "readai_meetings", column: "company_id" },
  { table: "account_objections", column: "company_id" },
];

/** Tabelas com `unique(organization_id, company_id[, coluna extra])` — reatribuição direta colidiria com a constraint quando o vencedor já tem a mesma combinação. */
const COMPANY_CONFLICT_REFS: ConflictFkRef[] = [
  { table: "company_enrichment_fields", column: "company_id", extraColumn: "field_key" },
  { table: "account_intelligence_snapshots", column: "company_id", extraColumn: null },
  {
    table: "account_health_snapshots",
    column: "company_id",
    extraColumn: "captured_on",
    canDelete: false,
  },
  { table: "account_visits", column: "company_id", extraColumn: "user_id", canDelete: false },
];

/** `people.reports_to_person_id` (self-FK) fica FORA desta lista — tratamento dedicado (`reassignReportsTo`): reatribuir genericamente poderia fazer o VENCEDOR passar a "reportar a si mesmo" quando ele reportava ao perdedor, violando `people_reports_to_not_self`. */
const PERSON_SIMPLE_REFS: FkRef[] = [
  { table: "activities", column: "person_id" },
  { table: "tasks", column: "person_id" },
  { table: "communications", column: "person_id" },
];

const PERSON_CONFLICT_REFS: ConflictFkRef[] = [
  {
    table: "economic_group_key_people",
    column: "person_id",
    extraColumn: "economic_group_id",
    updateGrant: false,
  },
];

/** Só para contagem no preview (honestidade sobre o impacto real) — o merge em si reatribui via `reassignReportsTo`, dedicado. */
const PERSON_DISPLAY_ONLY_REFS: FkRef[] = [{ table: "people", column: "reports_to_person_id" }];

/** Colunas jsonb de `companies` que exigem `JSON.stringify` antes de ir para `sql` — mesmo padrão de `CompaniesService.create` (`address: JSON.stringify(...)`). `people` não tem coluna jsonb elegível para merge (só `text[]`, que o driver serializa nativamente). */
const COMPANY_JSONB_FIELDS = new Set(["address", "cnae_secondary"]);

const EXCLUDED_MERGE_FIELDS = new Set([
  "id",
  "organization_id",
  "search_vector",
  "created_at",
  "updated_at",
]);

const MERGE_RULE =
  "Campo vazio (null, string vazia, array vazio ou objeto vazio) no vencedor recebe o valor do perdedor. Campo preenchido nos dois mantém o valor do vencedor — o perdedor nunca sobrescreve um valor que o vencedor já tinha.";

function isEmptyValue(value: unknown): boolean {
  if (value === null || value === undefined) return true;
  if (typeof value === "string") return value.trim().length === 0;
  if (Array.isArray(value)) return value.length === 0;
  if (typeof value === "object") return Object.keys(value as object).length === 0;
  return false;
}

/**
 * Deduplicação assistida de `companies`/`people` (doc 14 Fase 7) — a frente mais sensível
 * desta fase. Heurística determinística (sem IA), preview obrigatório antes de qualquer
 * merge, e merge reversível via `entity_merges` (migration 0061): snapshot completo do
 * perdedor + lista exaustiva de toda FK reatribuída, para `undo` recriar o registro e
 * reverter só as referências que ESTE merge tocou (nunca "tudo que hoje aponta pro
 * vencedor" — ele pode ter ganhado referências novas depois do merge, que não voltam).
 *
 * `companies`/`people` são org-wide (mesmo escopo de `CompaniesService`/`PeopleService` —
 * nenhum recorte por perfil além de RLS), então nenhum `resolveScopeCondition` aqui.
 *
 * CRM-B (dono, 06/12/2026): quem só enxerga os próprios registros (Executivo, Visualizador) só
 * recebe candidatos, preview e merge entre registros DELE; outro dono = 404, como o inexistente.
 */
@Injectable()
export class DedupService {
  constructor(@Inject(KYSELY_DB) private readonly db: Kysely<Database>) {}

  /** `users.id` do viewer quando ele só enxerga os próprios registros (CRM-B); senão `null`. */
  private async ownRowsUserId(
    trx: Transaction<Database>,
    viewerEmail?: string,
  ): Promise<string | null> {
    if (!viewerEmail) return null;
    const viewer = await resolveOwnRowsViewer(trx, viewerEmail);
    if (!viewer) return "00000000-0000-0000-0000-000000000000";
    return isOwnRowsProfile(viewer) ? viewer.userId : null;
  }

  private async resolveActorUserId(
    trx: Transaction<Database>,
    email: string,
  ): Promise<string | null> {
    const user = await trx
      .selectFrom("users")
      .select("id")
      .where("email", "=", email)
      .executeTakeFirst();
    return user?.id ?? null;
  }

  // =============================================================================================
  // Candidatos
  // =============================================================================================

  /**
   * D-ARQUIVAR (decisão do dono, 09/11/2026) — duplicidade INCLUI empresa arquivada de
   * propósito (nunca filtra `archived_at`): o objetivo é não deixar recriar o que já foi
   * arquivado, ao contrário de `list()`, que esconde.
   */
  async companyDedupCandidates(
    tenantContext: TenantContext,
    viewerEmail?: string,
  ): Promise<DedupCandidateDto[]> {
    return withTenant(this.db, tenantContext, async (trx) => {
      const ownerOnly = await this.ownRowsUserId(trx, viewerEmail);
      const ownerFilter = ownerOnly
        ? sql`and a.owner_user_id = ${ownerOnly} and b.owner_user_id = ${ownerOnly}`
        : sql``;
      const pairs = await sql<{ aId: string; bId: string; reason: string; score: number | null }>`
        select a.id as "aId", b.id as "bId",
          case
            when a.tax_id is not null and b.tax_id is not null
             and regexp_replace(a.tax_id, '\\D', '', 'g') <> ''
             and regexp_replace(a.tax_id, '\\D', '', 'g') = regexp_replace(b.tax_id, '\\D', '', 'g')
            then 'cnpj_igual'
            else 'nome_similar'
          end as reason,
          case
            when a.tax_id is not null and b.tax_id is not null
             and regexp_replace(a.tax_id, '\\D', '', 'g') <> ''
             and regexp_replace(a.tax_id, '\\D', '', 'g') = regexp_replace(b.tax_id, '\\D', '', 'g')
            then null
            else similarity(f_unaccent(a.name), f_unaccent(b.name))
          end as score
        from companies a
        join companies b on b.id > a.id
        where ((
          a.tax_id is not null and b.tax_id is not null
          and regexp_replace(a.tax_id, '\\D', '', 'g') <> ''
          and regexp_replace(a.tax_id, '\\D', '', 'g') = regexp_replace(b.tax_id, '\\D', '', 'g')
        ) or similarity(f_unaccent(a.name), f_unaccent(b.name)) > 0.6)
        ${ownerFilter}
        order by score desc nulls first
        limit 50
      `.execute(trx);

      const results: DedupCandidateDto[] = [];
      for (const pair of pairs.rows) {
        const [a, b] = await Promise.all([
          trx.selectFrom("companies").selectAll().where("id", "=", pair.aId).executeTakeFirst(),
          trx.selectFrom("companies").selectAll().where("id", "=", pair.bId).executeTakeFirst(),
        ]);
        if (a && b) {
          results.push({
            a: a as Record<string, unknown>,
            b: b as Record<string, unknown>,
            reason: pair.reason as DedupCandidateDto["reason"],
            score: pair.score,
          });
        }
      }
      return results;
    });
  }

  /** D-ARQUIVAR (decisão do dono, 09/11/2026) — mesma regra de `companyDedupCandidates`: INCLUI pessoa arquivada. */
  async personDedupCandidates(
    tenantContext: TenantContext,
    viewerEmail?: string,
  ): Promise<DedupCandidateDto[]> {
    return withTenant(this.db, tenantContext, async (trx) => {
      const ownerOnly = await this.ownRowsUserId(trx, viewerEmail);
      const ownerFilter = ownerOnly
        ? sql`and a.owner_user_id = ${ownerOnly} and b.owner_user_id = ${ownerOnly}`
        : sql``;
      const pairs = await sql<{ aId: string; bId: string; reason: string; score: number | null }>`
        select a.id as "aId", b.id as "bId",
          case
            when exists (
              select 1 from unnest(a.emails) ea, unnest(b.emails) eb
              where lower(ea) = lower(eb)
            ) then 'email_igual'
            else 'nome_similar'
          end as reason,
          case
            when exists (
              select 1 from unnest(a.emails) ea, unnest(b.emails) eb
              where lower(ea) = lower(eb)
            ) then null
            else similarity(f_unaccent(a.name), f_unaccent(b.name))
          end as score
        from people a
        join people b on b.id > a.id
        where (exists (
          select 1 from unnest(a.emails) ea, unnest(b.emails) eb
          where lower(ea) = lower(eb)
        ) or (
          similarity(f_unaccent(a.name), f_unaccent(b.name)) > 0.6
          -- nunca sugere merge de pessoas de empresas diferentes: exige empresa em comum via company_people
          and exists (
            select 1 from company_people cpa, company_people cpb
            where cpa.person_id = a.id and cpb.person_id = b.id
              and cpa.company_id = cpb.company_id
          )
        ))
        ${ownerFilter}
        order by score desc nulls first
        limit 50
      `.execute(trx);

      const results: DedupCandidateDto[] = [];
      for (const pair of pairs.rows) {
        const [a, b] = await Promise.all([
          trx.selectFrom("people").selectAll().where("id", "=", pair.aId).executeTakeFirst(),
          trx.selectFrom("people").selectAll().where("id", "=", pair.bId).executeTakeFirst(),
        ]);
        if (a && b) {
          results.push({
            a: a as Record<string, unknown>,
            b: b as Record<string, unknown>,
            reason: pair.reason as DedupCandidateDto["reason"],
            score: pair.score,
          });
        }
      }
      return results;
    });
  }

  // =============================================================================================
  // Preview
  // =============================================================================================

  private refsFor(entityTable: MergeEntityTable): {
    simple: FkRef[];
    conflict: ConflictFkRef[];
    companyPeopleColumn: "company_id" | "person_id";
  } {
    return entityTable === "companies"
      ? {
          simple: COMPANY_SIMPLE_REFS,
          conflict: COMPANY_CONFLICT_REFS,
          companyPeopleColumn: "company_id",
        }
      : {
          simple: PERSON_SIMPLE_REFS,
          conflict: PERSON_CONFLICT_REFS,
          companyPeopleColumn: "person_id",
        };
  }

  private async fetchRow(
    trx: Transaction<Database>,
    entityTable: MergeEntityTable,
    id: string,
    ownerOnly: string | null = null,
  ): Promise<Record<string, unknown> | undefined> {
    if (entityTable === "companies") {
      let builder = trx.selectFrom("companies").selectAll().where("id", "=", id);
      if (ownerOnly) builder = builder.where("owner_user_id", "=", ownerOnly);
      return (await builder.executeTakeFirst()) as Record<string, unknown> | undefined;
    }
    let builder = trx.selectFrom("people").selectAll().where("id", "=", id);
    if (ownerOnly) builder = builder.where("owner_user_id", "=", ownerOnly);
    return (await builder.executeTakeFirst()) as Record<string, unknown> | undefined;
  }

  private computeFieldChanges(
    winnerRow: Record<string, unknown>,
    loserRow: Record<string, unknown>,
  ): FieldChangeDto[] {
    const changes: FieldChangeDto[] = [];
    for (const field of Object.keys(loserRow)) {
      if (EXCLUDED_MERGE_FIELDS.has(field)) continue;
      const winnerValue = winnerRow[field];
      const loserValue = loserRow[field];
      changes.push({
        field,
        winnerValue,
        loserValue,
        willChange: isEmptyValue(winnerValue) && !isEmptyValue(loserValue),
      });
    }
    return changes;
  }

  /** "id" na maioria das tabelas; para `company_people` (sem coluna `id`, PK composta) é o outro lado do vínculo — mesma convenção de `idColumn` em `ReassignedRef`. */
  private sampleIdColumn(ref: FkRef): string {
    if (ref.table !== "company_people") return "id";
    return ref.column === "company_id" ? "person_id" : "company_id";
  }

  private async computeRefCounts(
    trx: Transaction<Database>,
    entityTable: MergeEntityTable,
    loserId: string,
  ): Promise<RefCountDto[]> {
    const { simple, conflict, companyPeopleColumn } = this.refsFor(entityTable);
    const allRefs: FkRef[] = [
      ...simple,
      ...conflict,
      { table: "company_people", column: companyPeopleColumn },
      ...(entityTable === "people" ? PERSON_DISPLAY_ONLY_REFS : []),
    ];
    const counts: RefCountDto[] = [];
    for (const ref of allRefs) {
      const idColumn = this.sampleIdColumn(ref);
      const rows = await sql<{ id: string }>`
        select ${sql.ref(idColumn)} as id
        from ${sql.table(ref.table)}
        where ${sql.ref(ref.column)} = ${loserId}
        limit 3
      `.execute(trx);
      const countRow = await sql<{ count: string }>`
        select count(*) as count from ${sql.table(ref.table)} where ${sql.ref(ref.column)} = ${loserId}
      `.execute(trx);
      const count = Number(countRow.rows[0]?.count ?? 0);
      if (count > 0) {
        counts.push({
          table: ref.table,
          column: ref.column,
          count,
          sample: rows.rows.map((r) => r.id),
        });
      }
    }
    return counts;
  }

  async mergePreview(
    tenantContext: TenantContext,
    entityTable: MergeEntityTable,
    winnerId: string,
    loserId: string,
    viewerEmail?: string,
  ): Promise<MergePreviewDto> {
    if (winnerId === loserId) {
      throw new BadRequestException("vencedor e perdedor não podem ser o mesmo registro");
    }
    return withTenant(this.db, tenantContext, async (trx) => {
      const ownerOnly = await this.ownRowsUserId(trx, viewerEmail);
      const [winnerRow, loserRow] = await Promise.all([
        this.fetchRow(trx, entityTable, winnerId, ownerOnly),
        this.fetchRow(trx, entityTable, loserId, ownerOnly),
      ]);
      if (!winnerRow) throw new NotFoundException("registro vencedor não encontrado");
      if (!loserRow) throw new NotFoundException("registro perdedor não encontrado");

      const fieldChanges = this.computeFieldChanges(winnerRow, loserRow);
      const refCounts = await this.computeRefCounts(trx, entityTable, loserId);

      return { rule: MERGE_RULE, fieldChanges, refCounts };
    });
  }

  // =============================================================================================
  // Merge
  // =============================================================================================

  private async reassignSimpleRef(
    trx: Transaction<Database>,
    ref: FkRef,
    loserId: string,
    winnerId: string,
  ): Promise<ReassignedRef | null> {
    const updated = await sql<{ id: string }>`
      update ${sql.table(ref.table)}
         set ${sql.ref(ref.column)} = ${winnerId}
       where ${sql.ref(ref.column)} = ${loserId}
       returning id
    `.execute(trx);
    if (updated.rows.length === 0) return null;
    return {
      table: ref.table,
      column: ref.column,
      idColumn: "id",
      ids: updated.rows.map((r) => r.id),
    };
  }

  /**
   * Tabelas com `unique(..., column[, extraColumn])`: reatribuir direto colidiria quando o
   * vencedor já tem a mesma combinação. Descarta a linha do perdedor nesse caso (dado
   * redundante — o vencedor já tinha exatamente aquilo, não é órfão), senão reatribui.
   */
  private async reassignConflictRef(
    trx: Transaction<Database>,
    ref: ConflictFkRef,
    loserId: string,
    winnerId: string,
  ): Promise<ReassignedRef | null> {
    if (ref.canDelete === false) {
      // Sem DELETE grant (série histórica append-only). Reatribui só as linhas do perdedor que
      // NÃO colidem com uma linha já existente do vencedor; as conflitantes ficam com o
      // perdedor e somem via `on delete cascade` quando ele for apagado no fim do merge —
      // nunca ficam órfãs (a FK é `not null ... on delete cascade`), só não passam a valer
      // para o vencedor (mesmo raciocínio de "descarta dado redundante" do caminho com DELETE).
      const updated = await sql<{ id: string }>`
        update ${sql.table(ref.table)} as t
           set ${sql.ref(ref.column)} = ${winnerId}
         where t.${sql.ref(ref.column)} = ${loserId}
           and not exists (
             select 1 from ${sql.table(ref.table)} w
              where w.${sql.ref(ref.column)} = ${winnerId}
                and w.${sql.ref(ref.extraColumn!)} = t.${sql.ref(ref.extraColumn!)}
           )
         returning t.id
      `.execute(trx);
      if (updated.rows.length === 0) return null;
      return {
        table: ref.table,
        column: ref.column,
        idColumn: "id",
        ids: updated.rows.map((r) => r.id),
      };
    }

    if (ref.extraColumn) {
      await sql`
        delete from ${sql.table(ref.table)} as t
         using ${sql.table(ref.table)} as w
         where t.${sql.ref(ref.column)} = ${loserId}
           and w.${sql.ref(ref.column)} = ${winnerId}
           and t.${sql.ref(ref.extraColumn)} = w.${sql.ref(ref.extraColumn)}
      `.execute(trx);
    } else {
      await sql`
        delete from ${sql.table(ref.table)}
         where ${sql.ref(ref.column)} = ${loserId}
           and exists (select 1 from ${sql.table(ref.table)} w where w.${sql.ref(ref.column)} = ${winnerId})
      `.execute(trx);
    }

    if (ref.updateGrant === false) {
      // Sem UPDATE grant (`economic_group_key_people`, migration 0016: só select/insert/
      // delete) — reatribui o resto via INSERT (copiando as colunas próprias, `note`/
      // `created_at`) + DELETE do que sobrou do perdedor, nunca UPDATE.
      const inserted = await sql<{ id: string }>`
        insert into economic_group_key_people (organization_id, economic_group_id, person_id, note, created_at)
        select organization_id, economic_group_id, ${winnerId}, note, created_at
          from economic_group_key_people
         where person_id = ${loserId}
        returning id
      `.execute(trx);
      await sql`delete from economic_group_key_people where person_id = ${loserId}`.execute(trx);
      if (inserted.rows.length === 0) return null;
      return {
        table: ref.table,
        column: ref.column,
        idColumn: "id",
        ids: inserted.rows.map((r) => r.id),
      };
    }

    return this.reassignSimpleRef(trx, ref, loserId, winnerId);
  }

  /**
   * `people.reports_to_person_id` é self-FK: reatribuir genericamente (`reports_to_person_id
   * = loserId` → `winnerId`) faria o VENCEDOR passar a reportar a si mesmo se ele reportava ao
   * perdedor, violando `people_reports_to_not_self`. Reatribui todo MUNDO exceto o próprio
   * vencedor; se o vencedor reportava ao perdedor, o gestor deixou de existir — vira null, nunca
   * auto-referência.
   */
  private async reassignReportsTo(
    trx: Transaction<Database>,
    loserId: string,
    winnerId: string,
  ): Promise<ReassignedRef | null> {
    const updated = await sql<{ id: string }>`
      update people set reports_to_person_id = ${winnerId}
       where reports_to_person_id = ${loserId} and id <> ${winnerId}
       returning id
    `.execute(trx);
    await sql`
      update people set reports_to_person_id = null
       where id = ${winnerId} and reports_to_person_id = ${loserId}
    `.execute(trx);
    if (updated.rows.length === 0) return null;
    return {
      table: "people",
      column: "reports_to_person_id",
      idColumn: "id",
      ids: updated.rows.map((r) => r.id),
    };
  }

  /**
   * `company_people` (N:N, sem coluna `id`) — `cmcrm_app` só tem `select, insert, delete`
   * nesta tabela (migration 0004, achado real do teste desta fase: "permission denied" numa
   * primeira versão que tentava `UPDATE`). Por isso o vínculo migra via INSERT (linhas do
   * perdedor que o vencedor ainda não tem, mesmos `title`/`department`/`is_current`/
   * `link_type`/`created_at`) + DELETE de tudo que sobrou do perdedor (inclusive o que já
   * existia igual no vencedor — redundante, não órfão).
   */
  private async reassignCompanyPeople(
    trx: Transaction<Database>,
    column: "company_id" | "person_id",
    loserId: string,
    winnerId: string,
  ): Promise<ReassignedRef | null> {
    const otherColumn = column === "company_id" ? "person_id" : "company_id";
    const inserted =
      column === "company_id"
        ? await sql<{ otherId: string }>`
            insert into company_people (organization_id, company_id, person_id, title, department, is_current, link_type, created_at)
            select organization_id, ${winnerId}, person_id, title, department, is_current, link_type, created_at
              from company_people
             where company_id = ${loserId}
               and person_id not in (select person_id from company_people where company_id = ${winnerId})
            returning person_id as "otherId"
          `.execute(trx)
        : await sql<{ otherId: string }>`
            insert into company_people (organization_id, company_id, person_id, title, department, is_current, link_type, created_at)
            select organization_id, company_id, ${winnerId}, title, department, is_current, link_type, created_at
              from company_people
             where person_id = ${loserId}
               and company_id not in (select company_id from company_people where person_id = ${winnerId})
            returning company_id as "otherId"
          `.execute(trx);

    await sql`delete from company_people where ${sql.ref(column)} = ${loserId}`.execute(trx);

    if (inserted.rows.length === 0) return null;
    return {
      table: "company_people",
      column,
      idColumn: otherColumn,
      ids: inserted.rows.map((r) => r.otherId),
    };
  }

  async merge(
    tenantContext: TenantContext,
    viewerEmail: string,
    entityTable: MergeEntityTable,
    winnerId: string,
    loserId: string,
  ): Promise<{ mergeId: string }> {
    if (winnerId === loserId) {
      throw new BadRequestException("vencedor e perdedor não podem ser o mesmo registro");
    }
    return withTenant(this.db, tenantContext, async (trx) => {
      const actorUserId = await this.resolveActorUserId(trx, viewerEmail);

      const ownerOnly = await this.ownRowsUserId(trx, viewerEmail);
      const [winnerRow, loserRow] = await Promise.all([
        this.fetchRow(trx, entityTable, winnerId, ownerOnly),
        this.fetchRow(trx, entityTable, loserId, ownerOnly),
      ]);
      if (!winnerRow) throw new NotFoundException("registro vencedor não encontrado");
      if (!loserRow) throw new NotFoundException("registro perdedor não encontrado");

      // --- (1) reatribuição de TODAS as FKs conhecidas, ANTES do delete -----------------------
      const { simple, conflict, companyPeopleColumn } = this.refsFor(entityTable);
      const reassignedRefs: ReassignedRef[] = [];
      for (const ref of simple) {
        const result = await this.reassignSimpleRef(trx, ref, loserId, winnerId);
        if (result) reassignedRefs.push(result);
      }
      for (const ref of conflict) {
        const result = await this.reassignConflictRef(trx, ref, loserId, winnerId);
        if (result) reassignedRefs.push(result);
      }
      const companyPeopleResult = await this.reassignCompanyPeople(
        trx,
        companyPeopleColumn,
        loserId,
        winnerId,
      );
      if (companyPeopleResult) reassignedRefs.push(companyPeopleResult);
      if (entityTable === "people") {
        const reportsToResult = await this.reassignReportsTo(trx, loserId, winnerId);
        if (reportsToResult) reassignedRefs.push(reportsToResult);
      }

      // --- (2) mescla campos vazios do vencedor com o valor do perdedor -----------------------
      const fieldChanges = this.computeFieldChanges(winnerRow, loserRow).filter(
        (c) => c.willChange,
      );
      if (fieldChanges.length > 0) {
        const setFragments = fieldChanges.map((change) => {
          const value =
            entityTable === "companies" && COMPANY_JSONB_FIELDS.has(change.field)
              ? JSON.stringify(change.loserValue)
              : change.loserValue;
          return sql`${sql.ref(change.field)} = ${value}`;
        });
        await sql`
          update ${sql.table(entityTable)} set ${sql.join(setFragments)} where id = ${winnerId}
        `.execute(trx);
      }

      // --- (3) snapshot do perdedor (linha inteira, ANTES do delete) + registro do merge ------
      const mergeRow = await sql<{ id: string }>`
        insert into entity_merges (
          organization_id, entity_table, winner_id, loser_id, loser_snapshot, reassigned_refs, performed_by_user_id
        )
        select ${tenantContext.organizationId}, ${entityTable}, ${winnerId}, ${loserId},
               to_jsonb(t.*), ${JSON.stringify(reassignedRefs)}::jsonb, ${actorUserId}
          from ${sql.table(entityTable)} t
         where t.id = ${loserId}
        returning id
      `.execute(trx);
      const mergeId = mergeRow.rows[0]?.id;
      if (!mergeId)
        throw new NotFoundException("registro perdedor não encontrado ao capturar snapshot");

      // --- (4) apaga o perdedor -----------------------------------------------------------------
      await sql`delete from ${sql.table(entityTable)} where id = ${loserId}`.execute(trx);

      return { mergeId };
    });
  }

  /** As últimas mesclagens ainda não desfeitas: o "Desfazer" não depende de ficar na tela. */
  async recentes(
    tenantContext: TenantContext,
    viewerEmail: string,
  ): Promise<
    Array<{ mergeId: string; entityTable: string; vencedora: string; perdedora: string; em: Date }>
  > {
    return withTenant(this.db, tenantContext, async (trx) => {
      const soOsMeus = await this.ownRowsUserId(trx, viewerEmail);
      const linhas = await sql<{
        mergeId: string;
        entityTable: string;
        vencedora: string | null;
        perdedora: string | null;
        em: Date;
      }>`
        select m.id as "mergeId", m.entity_table as "entityTable",
               coalesce(c.name, p.name) as vencedora,
               m.loser_snapshot->>'name' as perdedora, m.created_at as em
          from entity_merges m
          left join companies c on m.entity_table = 'companies' and c.id = m.winner_id
          left join people p on m.entity_table = 'people' and p.id = m.winner_id
         where m.undone_at is null
           and (${soOsMeus}::uuid is null or m.performed_by_user_id = ${soOsMeus}::uuid)
         order by m.created_at desc
         limit 20
      `.execute(trx);
      return linhas.rows.map((l) => ({
        ...l,
        vencedora: l.vencedora ?? "Registro removido",
        perdedora: l.perdedora ?? "Registro sem nome",
      }));
    });
  }

  // =============================================================================================
  // Undo
  // =============================================================================================

  /**
   * Reverte um merge, enquanto `undone_at is null`. Recria o perdedor a partir de
   * `loser_snapshot` (via `jsonb_populate_record`, MESMO `id` original — o trigger
   * `*_search_vector_trigger` recalcula `search_vector` sozinho, não precisa reconstruir);
   * reverte cada `reassigned_refs` SÓ para os ids salvos naquele merge (nunca "tudo que hoje
   * aponta pro vencedor" — ele pode ter ganhado referência nova depois, que fica com ele).
   *
   * ⚠ Limitação honesta, documentada aqui e não escondida: se um campo que veio do perdedor
   * no merge (ex. `domain`) foi editado no vencedor DEPOIS do merge, o undo não sabe — ele
   * só recria o perdedor; o vencedor não é tocado. O valor mesclado continua no vencedor
   * mesmo depois do undo (reversão de dado não é o mesmo que reversão de estado inteiro).
   */
  async undo(
    tenantContext: TenantContext,
    viewerEmail: string,
    mergeId: string,
  ): Promise<{ ok: true }> {
    return withTenant(this.db, tenantContext, async (trx) => {
      const actorUserId = await this.resolveActorUserId(trx, viewerEmail);

      const merge = await trx
        .selectFrom("entity_merges")
        .selectAll()
        .where("id", "=", mergeId)
        .executeTakeFirst();
      if (!merge) throw new NotFoundException("merge não encontrado");
      if (merge.undone_at) throw new BadRequestException("este merge já foi desfeito");

      const entityTable = merge.entity_table as MergeEntityTable;
      const reassignedRefs = merge.reassigned_refs as unknown as ReassignedRef[];

      // --- (1) recria o perdedor com o MESMO id, a partir do snapshot -------------------------
      await sql`
        insert into ${sql.table(entityTable)}
        select (jsonb_populate_record(null::${sql.table(entityTable)}, ${JSON.stringify(merge.loser_snapshot)}::jsonb)).*
      `.execute(trx);

      // --- (2) reverte cada FK reatribuída, só para os ids salvos ------------------------------
      for (const ref of reassignedRefs) {
        if (ref.table === "company_people") {
          // Mesma razão do merge: `cmcrm_app` não tem UPDATE em `company_people` (migration
          // 0004, só select/insert/delete) — reverte via DELETE do vencedor + INSERT de volta
          // pro perdedor. `title`/`department`/`is_current`/`link_type` voltam ao default da
          // tabela: só os ids foram salvos no merge, não a linha inteira (mesma disciplina de
          // `ai_action_undo_log` — undo por id, nunca por estado anterior completo).
          await sql`
            delete from company_people
             where ${sql.ref(ref.column)} = ${merge.winner_id}
               and ${sql.ref(ref.idColumn)} in (${sql.join(ref.ids)})
          `.execute(trx);
          for (const otherId of ref.ids) {
            const companyIdValue = ref.column === "company_id" ? merge.loser_id : otherId;
            const personIdValue = ref.column === "person_id" ? merge.loser_id : otherId;
            await sql`
              insert into company_people (organization_id, company_id, person_id)
              values (${merge.organization_id}, ${companyIdValue}, ${personIdValue})
              on conflict do nothing
            `.execute(trx);
          }
          continue;
        }
        if (ref.table === "economic_group_key_people") {
          // Mesma razão: sem UPDATE grant. Recupera `economic_group_id`/`note` das linhas do
          // vencedor ANTES de apagá-las, então insere de volta pro perdedor.
          const rows = await sql<{ economicGroupId: string; note: string | null }>`
            select economic_group_id as "economicGroupId", note
              from economic_group_key_people
             where id in (${sql.join(ref.ids)})
          `.execute(trx);
          await sql`delete from economic_group_key_people where id in (${sql.join(ref.ids)})`.execute(
            trx,
          );
          for (const row of rows.rows) {
            await sql`
              insert into economic_group_key_people (organization_id, economic_group_id, person_id, note)
              values (${merge.organization_id}, ${row.economicGroupId}, ${merge.loser_id}, ${row.note})
              on conflict do nothing
            `.execute(trx);
          }
          continue;
        }
        await sql`
          update ${sql.table(ref.table)}
             set ${sql.ref(ref.column)} = ${merge.loser_id}
           where ${sql.ref(ref.column)} = ${merge.winner_id}
             and ${sql.ref(ref.idColumn)} in (${sql.join(ref.ids)})
        `.execute(trx);
      }

      // --- (3) marca como desfeito --------------------------------------------------------------
      await trx
        .updateTable("entity_merges")
        .set({ undone_at: new Date().toISOString(), undone_by_user_id: actorUserId })
        .where("id", "=", mergeId)
        .execute();

      return { ok: true as const };
    });
  }
}
