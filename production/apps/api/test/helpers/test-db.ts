import { randomUUID } from "node:crypto";
import { createDb, createPool, withTenant, type Database, type TenantContext } from "db";
import type { Kysely } from "kysely";
import { SYSTEM_PROFILE_SEEDS } from "../../src/modules/permissions/permission-profiles.service.js";

/**
 * Duas conexões deliberadamente distintas, espelhando exatamente o que a aplicação real usa
 * (`apps/api/src/db/db.module.ts`):
 * - `migratorDb`: role `cmcrm_migrator`, dona dos objetos, ignora RLS — só para setup/
 *   teardown de fixtures de teste (mesmo padrão de `scripts/seed-dev-tenant.ts`). NUNCA usado
 *   para as asserções em si — usar isto para verificar isolamento provaria só que RLS existe
 *   na definição da tabela, não que o caminho real da aplicação a respeita.
 * - `appDb`: role `cmcrm_app`, RLS-forçado, o MESMO caminho que `apps/api` usa em produção
 *   via `withTenant()`. Toda asserção de isolamento cross-tenant deve passar por aqui.
 */
let migratorDb: Kysely<Database> | undefined;
let appDb: Kysely<Database> | undefined;

export function getMigratorDb(): Kysely<Database> {
  if (!migratorDb) {
    const url = process.env.MIGRATOR_DATABASE_URL;
    if (!url) throw new Error("MIGRATOR_DATABASE_URL ausente — test/setup.ts não rodou?");
    migratorDb = createDb(createPool(url, 3));
  }
  return migratorDb;
}

export function getAppDb(): Kysely<Database> {
  if (!appDb) {
    const url = process.env.APP_DATABASE_URL;
    if (!url) throw new Error("APP_DATABASE_URL ausente — test/setup.ts não rodou?");
    appDb = createDb(createPool(url, 5));
  }
  return appDb;
}

export async function closeTestDbConnections(): Promise<void> {
  await migratorDb?.destroy();
  await appDb?.destroy();
  migratorDb = undefined;
  appDb = undefined;
}

export interface SyntheticOrg {
  id: string;
  slug: string;
  name: string;
}

export interface SyntheticUser {
  id: string;
  email: string;
  role: string;
}

/**
 * Cria organização sintética via `cmcrm_migrator` (bypassa RLS por necessidade — não há
 * tenant de contexto antes da organização existir, mesmo motivo de `cmcrm_bootstrap` em
 * produção). Prefixo `test-` + UUID garante que fixtures de teste nunca colidem com dado
 * real nem entre execuções concorrentes do mesmo arquivo de spec.
 */
export async function createSyntheticOrg(namePrefix: string): Promise<SyntheticOrg> {
  const id = randomUUID();
  const slug = `${namePrefix}-${id.slice(0, 8)}`;
  const db = getMigratorDb();
  await db
    .insertInto("organizations")
    .values({ id, name: `${namePrefix} (teste Fase 2)`, slug })
    .execute();

  /**
   * Fase 3 (doc 14 §2, escopo 5): uma organização sintética é inserida direto, sem passar pelo
   * bootstrap real — então ela não recebe as faixas de alçada nem as taxonomias que
   * `insertApprovalTierSeeds`/`insertTaxonomySeeds` semeiam em `POST /organizations/bootstrap`.
   * Sem isto, todo spec que exercita desconto quebra em `beforeAll` com "no result" ao procurar
   * a faixa automática, e specs que criam empresa/lead/tarefa passariam a depender de uma lista
   * de escolha vazia. Semear aqui mantém a organização de teste equivalente a uma real nas
   * tabelas de configuração — que é a premissa de todos estes testes de integração.
   *
   * Escada idêntica à do bootstrap (0-15 automático / 15-30 Gestor / 30-50 Diretor). Specs que
   * precisam de outro teto usam `setOrgDiscountThreshold`/`setOrgTopTierCeiling`.
   */
  await db
    .insertInto("approval_tiers")
    .values([
      {
        organization_id: id,
        level: 1,
        min_percent: 0,
        max_percent: 15,
        auto_approve: true,
        required_capability: null,
        deadline_hours: null,
      },
      {
        organization_id: id,
        level: 2,
        min_percent: 15,
        max_percent: 30,
        auto_approve: false,
        required_capability: "approvals.decide",
        deadline_hours: 24,
      },
      {
        organization_id: id,
        level: 3,
        min_percent: 30,
        max_percent: 50,
        auto_approve: false,
        required_capability: "approvals.decide.exception",
        deadline_hours: 48,
      },
    ])
    .execute();

  return { id, slug, name: namePrefix };
}

/**
 * Fase 1 do doc 14: a permissão virou DADO (`permission_profiles.capabilities`, migration
 * 0036) e um `member` sem perfil atribuído não tem capacidade nenhuma — recebe 403 real nos
 * guards de escrita. Isso é o comportamento correto (o modelo antigo comparava
 * `slug !== "visualizador"`, então "sem perfil" passava por acidente do `!==`), e não afeta
 * dado real: no banco de dev, todos os usuários sem perfil são `org_admin`, que é papel
 * estrutural e passa sempre.
 *
 * Um `member` de teste, porém, precisa refletir o usuário real — que sempre nasce com perfil,
 * porque o convite (`POST /users/invite`) exige um. Este helper passa a garantir o perfil
 * padrão de escrita comercial da organização sintética, para que specs de OUTROS assuntos
 * (IDOR, aprovações) não fiquem testando permissão sem querer.
 */
async function ensureBusinessWriteProfile(org: SyntheticOrg): Promise<string> {
  const existing = await getMigratorDb()
    .selectFrom("permission_profiles")
    .select("id")
    .where("organization_id", "=", org.id)
    .where("slug", "=", "executivo-comercial")
    .executeTakeFirst();
  if (existing) return existing.id;

  // Achado real da Fase 1 do doc 18 (item 1 — testes de integração de billing/users-teams):
  // este fixture tinha "approvals.decide"/"ai.governance" hardcoded, capacidades que o
  // seed REAL de "executivo-comercial" (SYSTEM_PROFILE_SEEDS) nunca concedeu — um teste de
  // autorização escrito contra o "member" genérico via este helper media uma cota maior que
  // qualquer usuário real desse perfil jamais tem. Deriva de SYSTEM_PROFILE_SEEDS, a MESMA
  // fonte de verdade que `assignProfileBySlug` já usa, para nunca mais divergir do real.
  const seed = SYSTEM_PROFILE_SEEDS.find((candidate) => candidate.slug === "executivo-comercial");
  if (!seed) {
    throw new Error(
      'slug "executivo-comercial" ausente de SYSTEM_PROFILE_SEEDS — fixture desatualizado',
    );
  }

  const created = await getMigratorDb()
    .insertInto("permission_profiles")
    .values({
      organization_id: org.id,
      slug: seed.slug,
      name: seed.name,
      job_role: seed.job_role,
      capabilities: JSON.stringify(seed.capabilities),
      is_system: true,
      data_scope: "legacy",
    })
    .returning("id")
    .executeTakeFirstOrThrow();
  return created.id;
}

export async function createSyntheticUser(
  org: SyntheticOrg,
  email: string,
  role: "org_admin" | "member" = "member",
): Promise<SyntheticUser> {
  const permissionProfileId = role === "member" ? await ensureBusinessWriteProfile(org) : null;
  const row = await getMigratorDb()
    .insertInto("users")
    .values({
      organization_id: org.id,
      email,
      name: email,
      role,
      is_master_email: false,
      ...(permissionProfileId ? { permission_profile_id: permissionProfileId } : {}),
    })
    .returning(["id", "email", "role"])
    .executeTakeFirstOrThrow();
  return row;
}

export async function deleteSyntheticOrg(orgId: string): Promise<void> {
  // `on delete cascade` cobre a maioria das tabelas filhas (migrations 0002+) — deixamos o
  // banco fazer o trabalho em vez de listar tabela por tabela aqui (acopla o teste ao schema
  // além do necessário).
  await getMigratorDb().deleteFrom("organizations").where("id", "=", orgId).execute();
}

export function tenantOf(org: SyntheticOrg, user?: SyntheticUser): TenantContext {
  return { organizationId: org.id, userId: user?.id, actorUserId: user?.id };
}

export interface SyntheticPipelineStage {
  pipelineId: string;
  stageId: string;
}

/** Pipeline+stage mínimos (FK obrigatória de `opportunities`) — bootstrap real (organizations.service) semearia isto sozinho; fixture de teste insere direto porque a organização também foi criada direto (bypass de `cmcrm_bootstrap`). */
export async function createSyntheticPipelineStage(
  org: SyntheticOrg,
): Promise<SyntheticPipelineStage> {
  const db = getMigratorDb();
  const pipeline = await db
    .insertInto("pipelines")
    .values({ organization_id: org.id, name: "Pipeline de teste (Fase 2)", is_default: true })
    .returning(["id"])
    .executeTakeFirstOrThrow();
  const stage = await db
    .insertInto("stages")
    .values({
      organization_id: org.id,
      pipeline_id: pipeline.id,
      key: "negociacao",
      name: "Negociação",
      stage_order: 1,
      type: "aberta",
    })
    .returning(["id"])
    .executeTakeFirstOrThrow();
  return { pipelineId: pipeline.id, stageId: stage.id };
}

export async function createSyntheticCompany(
  org: SyntheticOrg,
  name: string,
  overrides: { taxId?: string; domain?: string; sector?: string } = {},
): Promise<string> {
  const row = await getMigratorDb()
    .insertInto("companies")
    .values({
      organization_id: org.id,
      name,
      ...(overrides.taxId !== undefined ? { tax_id: overrides.taxId } : {}),
      ...(overrides.domain !== undefined ? { domain: overrides.domain } : {}),
      ...(overrides.sector !== undefined ? { sector: overrides.sector } : {}),
    })
    .returning(["id"])
    .executeTakeFirstOrThrow();
  return row.id;
}

export async function createSyntheticOpportunity(
  org: SyntheticOrg,
  companyId: string,
  pipelineStage: SyntheticPipelineStage,
  name: string,
): Promise<string> {
  const row = await getMigratorDb()
    .insertInto("opportunities")
    .values({
      organization_id: org.id,
      name,
      company_id: companyId,
      pipeline_id: pipelineStage.pipelineId,
      stage_id: pipelineStage.stageId,
      value: "10000",
    })
    .returning(["id"])
    .executeTakeFirstOrThrow();
  return row.id;
}

export interface SyntheticProposalItemSpec {
  description: string;
  unitPrice: number;
  quantity?: number;
  discountPercent: number;
}

export interface SyntheticProposal {
  id: string;
  itemIds: string[];
}

/**
 * Proposta em 'rascunho' + itens, inserida direto (bypass de `ProposalsService.create`) — só o
 * suficiente para exercitar `submitForSending`/`markItemDiscountApproved`/`capItemDiscount` de
 * verdade a partir do estado gravado.
 *
 * Fase 8 (doc 14 §8.2): `createdByUserId` é opcional e, quando informado, é o que
 * `ApprovalTiersService.assertCanDecideDiscount` usa para resolver o gestor real do vendedor
 * (via `teams.manager_user_id`) — specs que testam a hierarquia real precisam dele; specs mais
 * antigos que decidem como `org_admin` não (org_admin passa sempre, independente de gestor).
 */
export async function createSyntheticProposal(
  org: SyntheticOrg,
  opportunityId: string,
  items: SyntheticProposalItemSpec[],
  createdByUserId?: string,
): Promise<SyntheticProposal> {
  const db = getMigratorDb();
  const totalValue = items.reduce(
    (sum, item) => sum + item.unitPrice * (item.quantity ?? 1) * (1 - item.discountPercent / 100),
    0,
  );
  const proposal = await db
    .insertInto("proposals")
    .values({
      organization_id: org.id,
      opportunity_id: opportunityId,
      status: "rascunho",
      total_value: totalValue.toFixed(2),
      created_by_user_id: createdByUserId ?? null,
    })
    .returning(["id"])
    .executeTakeFirstOrThrow();

  const itemIds: string[] = [];
  for (const item of items) {
    const quantity = item.quantity ?? 1;
    const lineTotal = item.unitPrice * quantity * (1 - item.discountPercent / 100);
    const row = await db
      .insertInto("proposal_items")
      .values({
        organization_id: org.id,
        proposal_id: proposal.id,
        description: item.description,
        quantity: String(quantity),
        unit_price: item.unitPrice.toFixed(2),
        discount_percent: String(item.discountPercent),
        line_total: lineTotal.toFixed(2),
      })
      .returning(["id"])
      .executeTakeFirstOrThrow();
    itemIds.push(row.id);
  }
  return { id: proposal.id, itemIds };
}

/**
 * Fase 3 (doc 14 §2, escopo 5): o teto de auto-aprovação deixou de ser uma coluna
 * (`organizations.discount_approval_threshold_percent`) e passou a ser o `max_percent` da faixa
 * automática de `approval_tiers` (migration 0042). Este helper move esse teto — e empurra o
 * `min_percent` da faixa seguinte junto, para as faixas não ficarem sobrepostas, exatamente como
 * `OrganizationsService.updateApprovalSettings` faz na API real.
 */
export async function setOrgDiscountThreshold(
  org: SyntheticOrg,
  thresholdPercent: number,
): Promise<void> {
  const db = getMigratorDb();
  const auto = await db
    .selectFrom("approval_tiers")
    .select(["id", "level"])
    .where("organization_id", "=", org.id)
    .where("auto_approve", "=", true)
    .executeTakeFirstOrThrow();

  await db
    .updateTable("approval_tiers")
    .set({ max_percent: String(thresholdPercent) })
    .where("id", "=", auto.id)
    .execute();
  await db
    .updateTable("approval_tiers")
    .set({ min_percent: String(thresholdPercent) })
    .where("organization_id", "=", org.id)
    .where("level", "=", auto.level + 1)
    .execute();
}

/**
 * Fase 3: teto da ÚLTIMA faixa — o maior desconto que alguma alçada consegue aprovar. Acima
 * disto o envio da proposta é recusado, porque nenhuma alçada cobre o valor.
 */
export async function setOrgTopTierCeiling(
  org: SyntheticOrg,
  ceilingPercent: number,
): Promise<void> {
  const db = getMigratorDb();
  const top = await db
    .selectFrom("approval_tiers")
    .select(["id"])
    .where("organization_id", "=", org.id)
    .orderBy("level", "desc")
    .executeTakeFirstOrThrow();
  await db
    .updateTable("approval_tiers")
    .set({ max_percent: String(ceilingPercent) })
    .where("id", "=", top.id)
    .execute();
}

/**
 * Fase 3: atribui a um usuário sintético o perfil de sistema de um slug (ex. `gestor-comercial`,
 * `diretor-comercial`) — é assim que um teste consegue exercitar uma faixa de alçada que exige
 * uma capability específica, em vez de depender de `org_admin` (que passa sempre por ser papel
 * estrutural e por isso não prova nada sobre a alçada).
 */
export async function assignProfileBySlug(
  org: SyntheticOrg,
  userId: string,
  slug: string,
): Promise<void> {
  const db = getMigratorDb();
  let profile = await db
    .selectFrom("permission_profiles")
    .select(["id"])
    .where("organization_id", "=", org.id)
    .where("slug", "=", slug)
    .executeTakeFirst();

  if (!profile) {
    // Organização sintética não passa pelo bootstrap, então só tem os perfis que algum helper
    // criou. Cria sob demanda a partir de `SYSTEM_PROFILE_SEEDS` — a MESMA fonte de verdade que
    // o bootstrap usa, para o teste não afirmar sobre capacidades inventadas aqui.
    const seed = SYSTEM_PROFILE_SEEDS.find((candidate) => candidate.slug === slug);
    if (!seed) {
      throw new Error(
        `slug de perfil desconhecido em teste: ${slug} (não está em SYSTEM_PROFILE_SEEDS)`,
      );
    }
    profile = await db
      .insertInto("permission_profiles")
      .values({
        organization_id: org.id,
        slug: seed.slug,
        name: seed.name,
        job_role: seed.job_role,
        capabilities: JSON.stringify(seed.capabilities),
        is_system: true,
        data_scope: "legacy",
      })
      .returning("id")
      .executeTakeFirstOrThrow();
  }

  await db
    .updateTable("users")
    .set({ permission_profile_id: profile.id, role: "member" })
    .where("id", "=", userId)
    .execute();
}

/**
 * Fase 8 (doc 14 §8.2, D30) — equipe sintética com gestor real, inserida direto (bypass de
 * `UsersTeamsService.createTeam`/`updateTeam`). É o que faz `teams.manager_user_id` existir
 * para `ApprovalTiersService.assertCanDecideDiscount` resolver.
 */
export async function createSyntheticTeam(
  org: SyntheticOrg,
  name: string,
  managerUserId?: string,
): Promise<string> {
  const row = await getMigratorDb()
    .insertInto("teams")
    .values({ organization_id: org.id, name, manager_user_id: managerUserId ?? null })
    .returning(["id"])
    .executeTakeFirstOrThrow();
  return row.id;
}

/** Fase 8 (doc 14 §8.2) — vincula um usuário sintético a uma equipe (`users.team_id`), mesmo efeito de `PATCH /users/:id` com `teamId`. */
export async function assignUserToTeam(userId: string, teamId: string): Promise<void> {
  await getMigratorDb()
    .updateTable("users")
    .set({ team_id: teamId })
    .where("id", "=", userId)
    .execute();
}

/** Fase 8 (doc 14 §8.2) — liga/desliga `organizations.discount_escalation_enabled` (migration 0063) direto no banco, sem passar pelo endpoint. */
export async function setOrgDiscountEscalationEnabled(
  org: SyntheticOrg,
  enabled: boolean,
): Promise<void> {
  await getMigratorDb()
    .updateTable("organizations")
    .set({ discount_escalation_enabled: enabled })
    .where("id", "=", org.id)
    .execute();
}

/** U-CRMB-14 (QA F2, 08/11/2026, CMCRM-033) — liga/desliga `organizations.discount_self_decision_allowed` (migration 0096) direto no banco, sem passar pelo endpoint. */
export async function setOrgDiscountSelfDecisionAllowed(
  org: SyntheticOrg,
  allowed: boolean,
): Promise<void> {
  await getMigratorDb()
    .updateTable("organizations")
    .set({ discount_self_decision_allowed: allowed })
    .where("id", "=", org.id)
    .execute();
}

export interface SyntheticCalendarEventSpec {
  ownerUserId: string;
  title?: string;
  startsAt?: Date;
  endsAt?: Date;
  /** Fase 10 (doc 14, D34) -- id do provedor (Google/Microsoft), o que o Read.ai manda como `calendarEventId`. Ausente = evento manual sem contraparte externa (comportamento antigo). */
  externalId?: string;
  /** Fase 10 (doc 14, D34) -- vinculo direto com o CRM, mesmo par que `CalendarEventsService.update()` grava via `opportunityId`. */
  companyId?: string;
  opportunityId?: string;
  /** CRM-V — participantes (usuários) que veem o evento junto com o dono. */
  attendeeUserIds?: string[];
}

/** Evento de calendário sintético, inserido direto (bypass de `CalendarEventsService.create`) — sempre `source: "manual"` para não exigir conexão OAuth real em teste (regressão de CMCRM-P3-001, Fase 3). */
export async function createSyntheticCalendarEvent(
  org: SyntheticOrg,
  spec: SyntheticCalendarEventSpec,
): Promise<string> {
  const startsAt = spec.startsAt ?? new Date();
  const endsAt = spec.endsAt ?? new Date(startsAt.getTime() + 60 * 60 * 1000);
  const row = await getMigratorDb()
    .insertInto("calendar_events")
    .values({
      organization_id: org.id,
      owner_user_id: spec.ownerUserId,
      source: "manual",
      title: spec.title ?? "Evento sintético (teste Fase 3)",
      starts_at: startsAt.toISOString(),
      ends_at: endsAt.toISOString(),
      timezone: "America/Sao_Paulo",
      ...(spec.externalId !== undefined ? { external_id: spec.externalId } : {}),
      ...(spec.companyId !== undefined ? { company_id: spec.companyId } : {}),
      ...(spec.opportunityId !== undefined ? { opportunity_id: spec.opportunityId } : {}),
      ...(spec.attendeeUserIds !== undefined ? { attendee_user_ids: spec.attendeeUserIds } : {}),
    })
    .returning(["id"])
    .executeTakeFirstOrThrow();
  return row.id;
}

/** doc 14 Fase 7 (dedup/busca global) — pessoa sintética mínima, inserida direto (bypass de `PeopleService.create`). */
export async function createSyntheticPerson(
  org: SyntheticOrg,
  name: string,
  emails: string[] = [],
  overrides: { influence?: string; decisionRole?: string; stance?: string } = {},
): Promise<string> {
  const row = await getMigratorDb()
    .insertInto("people")
    .values({
      organization_id: org.id,
      name,
      emails,
      ...(overrides.influence !== undefined ? { influence: overrides.influence } : {}),
      ...(overrides.decisionRole !== undefined ? { decision_role: overrides.decisionRole } : {}),
      ...(overrides.stance !== undefined ? { stance: overrides.stance } : {}),
    })
    .returning(["id"])
    .executeTakeFirstOrThrow();
  return row.id;
}

/** doc 14 Fase 7 — vínculo N:N `company_people` sintético (mesma tabela usada pelo merge de duplicata). */
export async function linkSyntheticCompanyPerson(
  org: SyntheticOrg,
  companyId: string,
  personId: string,
): Promise<void> {
  await getMigratorDb()
    .insertInto("company_people")
    .values({ organization_id: org.id, company_id: companyId, person_id: personId })
    .execute();
}

/**
 * F2 do programa CMCRM — `createSyntheticOrg` NÃO semeia `taxonomy_terms` (só `approval_tiers`,
 * ver a nota no corpo daquela função): `contact_stance`/`contact_influence` só existem para
 * organizações reais, criadas via bootstrap. Specs de `StakeholdersService` que gravam
 * influence/stance precisam semear o termo usado, ou `assertTaxonomyTerm` rejeita qualquer
 * valor com 400 (achado real desta fase — não é bug do serviço, é o estado esperado de uma org
 * sintética sem taxonomia).
 */
export async function seedSyntheticTaxonomyTerm(
  org: SyntheticOrg,
  kind: string,
  slug: string,
  label: string = slug,
): Promise<void> {
  await getMigratorDb()
    .insertInto("taxonomy_terms")
    .values({ organization_id: org.id, kind, slug, label, sort_order: 0, is_system: false })
    .execute();
}

/** doc 14 Fase 7 (ações em massa/dedup) — tarefa sintética mínima, inserida direto (bypass de `TasksService.create`). */
export async function createSyntheticTask(
  org: SyntheticOrg,
  spec: {
    title: string;
    companyId?: string;
    personId?: string;
    assigneeUserId?: string;
    createdByUserId?: string;
    priority?: "alta" | "media" | "baixa";
  },
): Promise<string> {
  const row = await getMigratorDb()
    .insertInto("tasks")
    .values({
      organization_id: org.id,
      title: spec.title,
      company_id: spec.companyId ?? null,
      person_id: spec.personId ?? null,
      assignee_user_id: spec.assigneeUserId ?? null,
      created_by_user_id: spec.createdByUserId ?? null,
      priority: spec.priority ?? "media",
    })
    .returning(["id"])
    .executeTakeFirstOrThrow();
  return row.id;
}

/**
 * F3 do programa CMCRM — produto real do catálogo, inserido direto (bypass de
 * `ProductsService.create`). `referencePrice` como string (mesmo shape retornado pela API,
 * ver nota de `ProductDto.referencePrice`) para os testes fazerem a mesma conversão que o
 * frontend faz.
 */
export async function createSyntheticProduct(
  org: SyntheticOrg,
  name: string,
  referencePrice: string,
): Promise<string> {
  const row = await getMigratorDb()
    .insertInto("products")
    .values({
      organization_id: org.id,
      code: `SKU-${randomUUID().slice(0, 8).toUpperCase()}`,
      name,
      reference_price: referencePrice,
    })
    .returning(["id"])
    .executeTakeFirstOrThrow();
  return row.id;
}

export { withTenant };

/**
 * CRM-D: o limitador de FALHAS de login (5 por conta, 20 por IP em 15 min) vive no banco e o
 * supertest chega sempre do mesmo IP; specs que erram senha de propósito zeram o contador antes
 * de cada teste, senão uma falha de um teste bloquearia o seguinte.
 */
export async function limparContadoresDeLimite(): Promise<void> {
  await getMigratorDb().deleteFrom("rate_limit_counters").execute();
}
