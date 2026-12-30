import type { Kysely, Transaction } from "kysely";
import { sql } from "kysely";
import { whereOpportunityNotDeleted, withTenant, type Database, diaNoFuso, fimDoPeriodo, fusoDaOrganizacao, inicioDoPeriodo, mesNoFuso, isOwnRowsProfile, pelaCarteiraAtual, resolveDocumentRowCondition } from "db";
import { searchProductHelp } from "./product-help-articles.js";

/**
 * Fase 20 (copiloto flutuante) — tools novas do agente `copiloto`, PREFIXADAS `copilot_` de
 * propósito (nunca reaproveitar as tools de agregação já existentes deste runtime —
 * `query_seller_activity`/`query_pipeline_snapshot`/`query_win_rate_series`/
 * `query_lead_origin_performance`/`list_open_opportunities_summary` — são org-wide SEM
 * recorte por viewer, decisão já tomada para os agentes que já têm acesso amplo por design,
 * ex. Gestor Comercial, comentário perto de `query_seller_activity` em `agent-runtime.ts`. O
 * copiloto é usado por QUALQUER perfil, inclusive um Gestor Comercial que só deve ver o
 * próprio time, então precisa de recorte real).
 *
 * `resolveCopilotViewer`/`resolveOpportunityScopeCondition` são cópia DELIBERADA de
 * `resolveViewer`/`resolveScopeCondition` de `apps/api/src/modules/opportunities/
 * opportunities.service.ts` — mesmo motivo de duplicação já documentado no topo de
 * `agent-catalog.ts` (2 processos independentemente deployáveis, `apps/api`/`infra/temporal`,
 * sem pacote de workspace compartilhado). MANTENHA EM SINCRONIA se a lógica de escopo de
 * `opportunities` mudar — inclusive o fallback final: `data_scope` `legacy` vê a organização
 * (`return null`); `own` e usuário sem `permission_profile_id` só veem o próprio (migration 0122,
 * CMIaM F1) —
 * comportamento já real via `opportunities.service.ts`, só replicado aqui, não inventado.
 */
interface CopilotViewerScope {
  userId: string;
  role: string;
  profileSlug: string | null;
  /** Migration 0122: `legacy` vê a organização; `own` (e sem perfil) só o próprio. */
  dataScope: "legacy" | "own";
  teamId: string | null;
}

export async function resolveCopilotViewer(trx: Transaction<Database>, actorUserId: string): Promise<CopilotViewerScope> {
  const user = await trx
    .selectFrom("users")
    .leftJoin("permission_profiles", "permission_profiles.id", "users.permission_profile_id")
    .select(["users.id", "users.role", "users.team_id as teamId", "permission_profiles.slug as profileSlug", "permission_profiles.data_scope as dataScope"])
    .where("users.id", "=", actorUserId)
    .executeTakeFirst();
  if (!user) return { userId: actorUserId, role: "member", profileSlug: null, dataScope: "own", teamId: null };
  return { userId: user.id, role: user.role, profileSlug: user.profileSlug ?? null, dataScope: user.dataScope ?? "own", teamId: user.teamId };
}

/** Retorna a condição SQL de escopo a aplicar num `.where()` contra `opportunities`, ou `null` se o perfil vê tudo — mesma semântica de `OpportunitiesService.resolveScopeCondition`. */
async function resolveOpportunityScopeCondition(trx: Transaction<Database>, viewer: CopilotViewerScope) {
  if (viewer.role === "org_admin") {
    return null;
  }
  if (viewer.profileSlug === "gestor-comercial") {
    const managedTeams = await trx.selectFrom("teams").select("id").where("manager_user_id", "=", viewer.userId).execute();
    const teamIds = managedTeams.map((t) => t.id);
    if (teamIds.length === 0) return sql<boolean>`false`;
    return sql<boolean>`opportunities.owner_user_id in (select id from users where team_id in (${sql.join(teamIds)}))`;
  }
  if (viewer.profileSlug === "pre-vendas") {
    return sql<boolean>`(opportunities.owner_user_id = ${viewer.userId} or opportunities.presales_user_id = ${viewer.userId})`;
  }
  // `data_scope` legacy mantém a organização; `own` e usuário sem perfil só enxergam o que é seu (CMIaM F1).
  if (viewer.dataScope === "legacy" && !isOwnRowsProfile(viewer)) return null;
  return sql<boolean>`opportunities.owner_user_id = ${viewer.userId}`;
}

/**
 * Escopo de vendedores para ranking de desempenho (`copilot_seller_performance`) — regra
 * PRÓPRIA do copiloto (não existe precedente real para "quais vendedores um perfil pode ver
 * no ranking" antes desta fase, diferente do recorte de oportunidades acima que já é real em
 * produção): org_admin vê a organização inteira (`null`) — CRM-B: executivo-comercial/visualizador agora só a si mesmos;
 * gestor-comercial vê só membros reais das equipes que ele gerencia (`teams.manager_user_id`);
 * qualquer outro perfil (vendedor comum, pré-vendas, ou sem perfil) vê só a si mesmo — nunca
 * cai no fallback org-wide usado por `resolveOpportunityScopeCondition` acima, de propósito
 * (ranking de desempenho é mais sensível que visibilidade de uma oportunidade específica).
 */
async function resolveSellerScopeUserIds(trx: Transaction<Database>, viewer: CopilotViewerScope): Promise<string[] | null> {
  if (viewer.role === "org_admin") {
    return null;
  }
  if (viewer.profileSlug === "gestor-comercial") {
    const managedTeams = await trx.selectFrom("teams").select("id").where("manager_user_id", "=", viewer.userId).execute();
    const teamIds = managedTeams.map((t) => t.id);
    if (teamIds.length === 0) return [];
    const members = await trx.selectFrom("users").select("id").where("team_id", "in", teamIds).execute();
    return members.map((m) => m.id);
  }
  return [viewer.userId];
}

/**
 * Achado de revisão (pós-implementação, mesma Fase 20): `TasksService`/`MeetingsService`/
 * `CommunicationsService` (`apps/api`) JÁ TÊM `resolveScopeCondition` própria, real e em
 * produção, no MESMO formato de `OpportunitiesService` — não é o caso de "sem recorte de
 * equipe explícito, aplique pelo menos filtro por dono" (premissa do spec original não se
 * confirmou lendo o código real); as 3 tools abaixo foram implementadas antes com um filtro
 * simplificado "só o que é meu", que sub-entrega dado real para org_admin/gestor-comercial
 * (perfis que na produção real veem toda a organização/equipe, não só o próprio usuário).
 * Corrigido replicando EXATAMENTE a condição real de cada service dono (mesmos nomes de
 * coluna/perfil, mesmo fallback `return null` para qualquer perfil fora da lista explícita —
 * comportamento já real hoje, não inventado aqui).
 */
async function autoriaTask(trx: Transaction<Database>, viewer: CopilotViewerScope) {
  if (viewer.role === "org_admin") return null;
  if (viewer.profileSlug === "gestor-comercial") {
    const managedTeams = await trx.selectFrom("teams").select("id").where("manager_user_id", "=", viewer.userId).execute();
    const teamIds = managedTeams.map((t) => t.id);
    if (teamIds.length === 0) return sql<boolean>`false`;
    return sql<boolean>`tasks.assignee_user_id in (select id from users where team_id in (${sql.join(teamIds)}))`;
  }
  if (viewer.profileSlug === "pre-vendas") {
    return sql<boolean>`(tasks.assignee_user_id = ${viewer.userId} or tasks.created_by_user_id = ${viewer.userId})`;
  }
  // `data_scope` legacy mantém a organização; `own` e usuário sem perfil só enxergam o que é seu (CMIaM F1).
  if (viewer.dataScope === "legacy" && !isOwnRowsProfile(viewer)) return null;
  return sql<boolean>`(tasks.assignee_user_id = ${viewer.userId} or tasks.created_by_user_id = ${viewer.userId})`;
}

/** R5-02: a mesma regra de carteira atual da API. */
async function resolveTaskScopeCondition(trx: Transaction<Database>, viewer: CopilotViewerScope) {
  const autor = await autoriaTask(trx, viewer);
  return autor && pelaCarteiraAtual(trx, viewer, "tasks", autor);
}

/** Mesmo princípio de `resolveTaskScopeCondition`, réplica exata de `MeetingsService.resolveScopeCondition` (posse direta via `created_by_user_id`, sem `assignee` em `meetings`). */
async function autoriaMeeting(trx: Transaction<Database>, viewer: CopilotViewerScope) {
  if (viewer.role === "org_admin") return null;
  if (viewer.profileSlug === "gestor-comercial") {
    const managedTeams = await trx.selectFrom("teams").select("id").where("manager_user_id", "=", viewer.userId).execute();
    const teamIds = managedTeams.map((t) => t.id);
    if (teamIds.length === 0) return sql<boolean>`false`;
    return sql<boolean>`meetings.created_by_user_id in (select id from users where team_id in (${sql.join(teamIds)}))`;
  }
  if (viewer.profileSlug === "pre-vendas") {
    return sql<boolean>`meetings.created_by_user_id = ${viewer.userId}`;
  }
  // `data_scope` legacy mantém a organização; `own` e usuário sem perfil só enxergam o que é seu (CMIaM F1).
  if (viewer.dataScope === "legacy" && !isOwnRowsProfile(viewer)) return null;
  return sql<boolean>`meetings.created_by_user_id = ${viewer.userId}`;
}

/** R5-02: a mesma regra de carteira atual da API. */
async function resolveMeetingScopeCondition(trx: Transaction<Database>, viewer: CopilotViewerScope) {
  const autor = await autoriaMeeting(trx, viewer);
  return autor && pelaCarteiraAtual(trx, viewer, "meetings", autor);
}

/** Mesmo princípio, réplica exata de `CommunicationsService.resolveScopeCondition`. */
async function autoriaCommunication(trx: Transaction<Database>, viewer: CopilotViewerScope) {
  if (viewer.role === "org_admin") return null;
  if (viewer.profileSlug === "gestor-comercial") {
    const managedTeams = await trx.selectFrom("teams").select("id").where("manager_user_id", "=", viewer.userId).execute();
    const teamIds = managedTeams.map((t) => t.id);
    if (teamIds.length === 0) return sql<boolean>`false`;
    return sql<boolean>`communications.assignee_user_id in (select id from users where team_id in (${sql.join(teamIds)}))`;
  }
  if (viewer.profileSlug === "pre-vendas") {
    return sql<boolean>`(communications.assignee_user_id = ${viewer.userId} or communications.created_by_user_id = ${viewer.userId})`;
  }
  // `data_scope` legacy mantém a organização; `own` e usuário sem perfil só enxergam o que é seu (CMIaM F1).
  if (viewer.dataScope === "legacy" && !isOwnRowsProfile(viewer)) return null;
  return sql<boolean>`(communications.assignee_user_id = ${viewer.userId} or communications.created_by_user_id = ${viewer.userId})`;
}

/** R5-02: a mesma regra de carteira atual da API. */
async function resolveCommunicationScopeCondition(trx: Transaction<Database>, viewer: CopilotViewerScope) {
  const autor = await autoriaCommunication(trx, viewer);
  return autor && pelaCarteiraAtual(trx, viewer, "communications", autor);
}

export async function copilotListOpportunities(
  db: Kysely<Database>,
  orgId: string,
  actorUserId: string,
  args: { companyName?: string; opportunityName?: string; status?: string },
): Promise<unknown> {
  return withTenant(db, { organizationId: orgId }, async (trx) => {
    const viewer = await resolveCopilotViewer(trx, actorUserId);
    let builder = trx
      .selectFrom("opportunities")
      .innerJoin("companies", "companies.id", "opportunities.company_id")
      .select([
        "opportunities.id",
        "opportunities.name",
        "companies.name as companyName",
        "opportunities.status",
        "opportunities.value",
        "opportunities.owner_user_id as ownerUserId",
        "opportunities.last_contact_at as lastContactAt",
      ])
      // D-ARQUIVAR (decisão do dono, 09/11/2026) — agente de IA nunca age sobre empresa arquivada sem pedido explícito.
      .where("companies.archived_at", "is", null)
      .$call(whereOpportunityNotDeleted);

    const scopeCondition = await resolveOpportunityScopeCondition(trx, viewer);
    if (scopeCondition) builder = builder.where(scopeCondition);
    if (args.companyName) builder = builder.where(sql<boolean>`f_unaccent(companies.name) ilike f_unaccent(${"%" + args.companyName + "%"})`);
    // CRM-VIDEO1 D1: a pergunta do usuário costuma citar o NOME DA OPORTUNIDADE ("Centro Integrado
    // de Operações"), que não é o nome da empresa; sem este filtro o modelo só tinha `companyName`
    // e a oportunidade recém-criada do próprio dono "não existia".
    if (args.opportunityName) builder = builder.where(sql<boolean>`f_unaccent(opportunities.name) ilike f_unaccent(${"%" + args.opportunityName + "%"})`);
    if (args.status) builder = builder.where("opportunities.status", "=", args.status);

    const rows = await builder.orderBy("opportunities.last_contact_at", "desc").limit(20).execute();
    if (rows.length === 0) return { note: "nenhuma oportunidade real encontrada dentro do seu escopo de visibilidade para este filtro" };
    return rows.map((r) => ({ ...r, route: `/app/opportunities/${r.id}` }));
  });
}

/** Trecho duvidoso chega ao modelo marcado, para a resposta não o apresentar como certo. */
export function avisoDeLeitura(nota: string | null): { aviso?: string } {
  return nota?.includes("baixa confiança")
    ? { aviso: "Leitura com baixa confiança: diga que o dado precisa ser conferido no arquivo, não o afirme como certo." }
    : {};
}

/**
 * CRM-VIDEO1 D1 — documentos ANEXADOS À OPORTUNIDADE (edital, termo de referência). O Copiloto não
 * tinha nenhuma ferramenta de documento: `search_company_documents` é do agente de conta e só olha
 * `documents.company_id`. Aqui o recorte é o MESMO de `copilotListOpportunities` (a oportunidade
 * precisa estar visível ao viewer); documento arquivado/infectado nunca entra. Busca LEXICAL.
 */
export async function copilotSearchOpportunityDocuments(
  db: Kysely<Database>,
  orgId: string,
  actorUserId: string,
  args: { opportunityId?: string; opportunityName?: string; query?: string },
): Promise<unknown> {
  return withTenant(db, { organizationId: orgId }, async (trx) => {
    const viewer = await resolveCopilotViewer(trx, actorUserId);
    let oppBuilder = trx
      .selectFrom("opportunities")
      .innerJoin("companies", "companies.id", "opportunities.company_id")
      .select(["opportunities.id", "opportunities.name", "companies.name as companyName"])
      .where("companies.archived_at", "is", null)
      .$call(whereOpportunityNotDeleted);
    const scopeCondition = await resolveOpportunityScopeCondition(trx, viewer);
    if (scopeCondition) oppBuilder = oppBuilder.where(scopeCondition);
    if (args.opportunityId) oppBuilder = oppBuilder.where("opportunities.id", "=", args.opportunityId);
    const oppName = args.opportunityName?.trim();
    if (oppName) {
      const like = "%" + oppName + "%";
      oppBuilder = oppBuilder.where(sql<boolean>`(f_unaccent(opportunities.name) ilike f_unaccent(${like}) or f_unaccent(companies.name) ilike f_unaccent(${like}))`);
    }
    const opportunities = await oppBuilder.limit(10).execute();
    if (opportunities.length === 0) return { note: "nenhuma oportunidade real encontrada dentro do seu escopo de visibilidade para este filtro" };
    const byId = new Map(opportunities.map((o) => [o.id, o]));

    const docs = await trx
      .selectFrom("documents")
      .select(["id", "opportunity_id as opportunityId", "file_name as fileName", "status"])
      .where("opportunity_id", "in", opportunities.map((o) => o.id))
      .where(await resolveDocumentRowCondition(trx, viewer))
      .where("archived_at", "is", null)
      // R4-3-005: arquivo de reunião segue o acesso da reunião e fica fora do copiloto.
      .where("meeting_id", "is", null)
      .where("status", "<>", "infectado")
      .execute();
    if (docs.length === 0) return { note: "a oportunidade foi encontrada, mas não tem documento anexado", opportunities: opportunities.map((o) => ({ ...o, route: `/app/opportunities/${o.id}` })) };

    const term = (args.query ?? "").trim();
    let chunkQuery = trx
      .selectFrom("document_chunks")
      .innerJoin("documents", "documents.id", "document_chunks.document_id")
      .select(["documents.opportunity_id as opportunityId", "documents.file_name as fileName", "documents.error_message as nota", "document_chunks.page", "document_chunks.text"])
      .where("documents.id", "in", docs.map((d) => d.id))
      .where("documents.status", "=", "processado")
      .limit(8);
    // `%`/`_` vindos do modelo viram curinga: escapados, o termo é procurado literalmente.
    const escapedTerm = term.replace(/([%_\\])/g, "\\$1");
    chunkQuery = term.length > 0 ? chunkQuery.where(sql`document_chunks.text`, "ilike", `%${escapedTerm}%`) : chunkQuery.orderBy("document_chunks.chunk_index", "asc");
    const chunks = await chunkQuery.execute();
    if (chunks.length === 0) {
      const pendentes = docs.some((d) => d.status !== "processado");
      return {
        note: term.length > 0 ? `nenhum trecho real com "${term}" nos documentos anexados` : pendentes ? "há documento anexado, mas a leitura do texto ainda não terminou" : "nenhum trecho processado nos documentos anexados",
        documents: docs.map((d) => ({ fileName: d.fileName, status: d.status, opportunityName: byId.get(d.opportunityId as string)?.name ?? null })),
      };
    }
    return chunks.map((c) => {
      const opp = byId.get(c.opportunityId as string);
      return { opportunityName: opp?.name ?? null, companyName: opp?.companyName ?? null, fileName: c.fileName, page: c.page, excerpt: c.text.slice(0, 600), route: `/app/opportunities/${c.opportunityId}`, ...avisoDeLeitura(c.nota) };
    });
  });
}

export async function copilotGetProposal(db: Kysely<Database>, orgId: string, actorUserId: string, args: { companyName: string }): Promise<unknown> {
  return withTenant(db, { organizationId: orgId }, async (trx) => {
    const viewer = await resolveCopilotViewer(trx, actorUserId);
    let opportunityBuilder = trx
      .selectFrom("opportunities")
      .innerJoin("companies", "companies.id", "opportunities.company_id")
      .select(["opportunities.id as opportunityId", "companies.name as companyName"])
      .where(sql<boolean>`f_unaccent(companies.name) ilike f_unaccent(${"%" + (args.companyName ?? "") + "%"})`)
      // D-ARQUIVAR (decisão do dono, 09/11/2026) — agente de IA nunca age sobre empresa arquivada sem pedido explícito.
      .where("companies.archived_at", "is", null)
      .$call(whereOpportunityNotDeleted);

    const scopeCondition = await resolveOpportunityScopeCondition(trx, viewer);
    if (scopeCondition) opportunityBuilder = opportunityBuilder.where(scopeCondition);

    const opportunities = await opportunityBuilder.execute();
    if (opportunities.length === 0) {
      return { error: "nenhuma oportunidade real encontrada para esta empresa dentro do seu escopo de visibilidade" };
    }
    const opportunityIds = opportunities.map((o) => o.opportunityId);
    const companyNameByOpportunityId = new Map(opportunities.map((o) => [o.opportunityId, o.companyName]));

    const proposals = await trx
      .selectFrom("proposals")
      .select(["id", "opportunity_id as opportunityId", "version", "status", "currency", "total_value as totalValue", "valid_until as validUntil", "created_at as createdAt"])
      .where("opportunity_id", "in", opportunityIds)
      // D-ARQUIVAR (decisão do dono, 09/11/2026) — agente de IA nunca lista proposta arquivada sem pedido explícito.
      .where("archived_at", "is", null)
      .orderBy("created_at", "desc")
      .limit(5)
      .execute();

    if (proposals.length === 0) {
      return { note: "empresa real encontrada, mas sem proposta real registrada ainda", opportunities: opportunities.map((o) => ({ ...o, route: `/app/opportunities/${o.opportunityId}` })) };
    }

    return proposals.map((p) => ({
      ...p,
      companyName: companyNameByOpportunityId.get(p.opportunityId) ?? null,
      route: `/app/opportunities/${p.opportunityId}`,
    }));
  });
}

export async function copilotSellerPerformance(db: Kysely<Database>, orgId: string, actorUserId: string, args: { periodStart?: string; periodEnd?: string }): Promise<unknown> {
  return withTenant(db, { organizationId: orgId }, async (trx) => {
    const viewer = await resolveCopilotViewer(trx, actorUserId);
    const scopedUserIds = await resolveSellerScopeUserIds(trx, viewer);
    if (scopedUserIds && scopedUserIds.length === 0) {
      return { note: "você não gerencia nenhuma equipe cadastrada — nenhum vendedor no seu escopo de visibilidade" };
    }

    const now = new Date();
    const fuso = await fusoDaOrganizacao(trx, orgId);
    const mesCorrente = mesNoFuso(now, fuso);
    const start = inicioDoPeriodo(args.periodStart || mesCorrente.primeiroDia, fuso);
    const end = fimDoPeriodo(args.periodEnd || mesCorrente.ultimoDia, fuso);
    const inPeriod = (value: Date | string | null) => value !== null && new Date(value) >= start && new Date(value) <= end;
    const inScope = (userId: string | null) => userId !== null && (scopedUserIds === null || scopedUserIds.includes(userId));

    const [meetings, tasks, communications, users] = await Promise.all([
      // D-ARQUIVAR (decisão do dono, 09/11/2026) — reunião/tarefa arquivada não conta no ranking de desempenho.
      trx.selectFrom("meetings").select(["created_by_user_id as createdByUserId", "scheduled_at as scheduledAt"]).where("archived_at", "is", null).where("situation", "not in", ["cancelada", "nao_realizada"]).execute(),
      trx.selectFrom("tasks").select(["assignee_user_id as assigneeUserId", "status", "completed_at as completedAt"]).where("archived_at", "is", null).execute(),
      trx.selectFrom("communications").select(["assignee_user_id as assigneeUserId", "created_at as createdAt"]).execute(),
      trx.selectFrom("users").select(["id", "name"]).execute(),
    ]);
    const nameById = new Map(users.map((u) => [u.id, u.name]));

    const bySeller = new Map<string, { meetingsCount: number; tasksCompletedCount: number; communicationsCount: number }>();
    const bump = (userId: string | null, field: "meetingsCount" | "tasksCompletedCount" | "communicationsCount") => {
      if (!inScope(userId)) return;
      const entry = bySeller.get(userId as string) ?? { meetingsCount: 0, tasksCompletedCount: 0, communicationsCount: 0 };
      entry[field] += 1;
      bySeller.set(userId as string, entry);
    };
    for (const m of meetings) if (inPeriod(m.scheduledAt)) bump(m.createdByUserId, "meetingsCount");
    for (const t of tasks) if (t.status === "concluida" && inPeriod(t.completedAt)) bump(t.assigneeUserId, "tasksCompletedCount");
    for (const c of communications) if (inPeriod(c.createdAt)) bump(c.assigneeUserId, "communicationsCount");

    const ranking = [...bySeller.entries()]
      .map(([userId, counts]) => ({
        sellerId: userId,
        sellerName: nameById.get(userId) ?? "—",
        ...counts,
        totalActivity: counts.meetingsCount + counts.tasksCompletedCount + counts.communicationsCount,
      }))
      .sort((a, b) => b.totalActivity - a.totalActivity);

    return {
      periodStart: diaNoFuso(start, fuso),
      periodEnd: diaNoFuso(end, fuso),
      ranking,
      best: ranking[0] ?? null,
      worst: ranking.length > 0 ? ranking[ranking.length - 1] : null,
      route: "/app/reports",
    };
  });
}

export async function copilotListTasks(db: Kysely<Database>, orgId: string, actorUserId: string, args: { status?: string }): Promise<unknown> {
  return withTenant(db, { organizationId: orgId }, async (trx) => {
    const viewer = await resolveCopilotViewer(trx, actorUserId);
    let builder = trx
      .selectFrom("tasks")
      .select(["id", "title", "priority", "due_at as dueAt", "status", "company_id as companyId", "opportunity_id as opportunityId"])
      // D-ARQUIVAR (decisão do dono, 09/11/2026) — agente de IA nunca lista tarefa arquivada sem pedido explícito.
      .where("archived_at", "is", null);
    const scopeCondition = await resolveTaskScopeCondition(trx, viewer);
    if (scopeCondition) builder = builder.where(scopeCondition);
    if (args.status) builder = builder.where("status", "=", args.status);
    const rows = await builder.orderBy("due_at", "asc").limit(20).execute();
    if (rows.length === 0) return { note: "nenhuma tarefa real encontrada (dentro do seu escopo de visibilidade) para este filtro" };
    return rows.map((r) => ({ ...r, route: "/app/tasks" }));
  });
}

export async function copilotListMeetings(db: Kysely<Database>, orgId: string, actorUserId: string, args: { status?: string }): Promise<unknown> {
  return withTenant(db, { organizationId: orgId }, async (trx) => {
    const viewer = await resolveCopilotViewer(trx, actorUserId);
    let builder = trx
      .selectFrom("meetings")
      .select(["id", "title", "status", "scheduled_at as scheduledAt", "opportunity_id as opportunityId"])
      // D-ARQUIVAR (decisão do dono, 09/11/2026) — agente de IA nunca lista reunião arquivada sem pedido explícito.
      .where("archived_at", "is", null);
    const scopeCondition = await resolveMeetingScopeCondition(trx, viewer);
    if (scopeCondition) builder = builder.where(scopeCondition);
    if (args.status) builder = builder.where("status", "=", args.status);
    const rows = await builder.orderBy("scheduled_at", "desc").limit(20).execute();
    if (rows.length === 0) return { note: "nenhuma reunião real encontrada (dentro do seu escopo de visibilidade) para este filtro" };
    return rows.map((r) => ({ ...r, route: `/app/meetings/${r.id}` }));
  });
}

export async function copilotListCommunications(db: Kysely<Database>, orgId: string, actorUserId: string, args: { status?: string }): Promise<unknown> {
  return withTenant(db, { organizationId: orgId }, async (trx) => {
    const viewer = await resolveCopilotViewer(trx, actorUserId);
    let builder = trx
      .selectFrom("communications")
      .select(["id", "channel", "status", "contact_name as contactName", "last_message_preview as lastMessagePreview", "last_message_at as lastMessageAt"]);
    const scopeCondition = await resolveCommunicationScopeCondition(trx, viewer);
    if (scopeCondition) builder = builder.where(scopeCondition);
    if (args.status) builder = builder.where("status", "=", args.status);
    const rows = await builder.orderBy("last_message_at", "desc").limit(20).execute();
    if (rows.length === 0) return { note: "nenhuma comunicação real encontrada (dentro do seu escopo de visibilidade) para este filtro" };
    return rows.map((r) => ({ ...r, route: r.channel === "whatsapp" ? "/app/messages" : "/app/communications" }));
  });
}

export function copilotSearchHelp(args: { query?: string }): unknown {
  const query = args.query ?? "";
  if (!query.trim()) return { note: "informe um termo de busca real" };
  const results = searchProductHelp(query);
  if (results.length === 0) return { note: "nenhum artigo de ajuda real encontrado para esta busca" };
  return results;
}

async function autoriaActivity(trx: Transaction<Database>, viewer: CopilotViewerScope) {
  if (viewer.role === "org_admin") return null;
  const meu = sql<boolean>`activities.created_by_user_id = ${viewer.userId}`;
  if (viewer.profileSlug === "gestor-comercial") {
    const teamIds = (await trx.selectFrom("teams").select("id").where("manager_user_id", "=", viewer.userId).execute()).map((t) => t.id);
    if (teamIds.length === 0) return meu;
    return sql<boolean>`(${meu} or activities.created_by_user_id in (select id from users where team_id in (${sql.join(teamIds)})))`;
  }
  if (viewer.profileSlug === "pre-vendas") return meu;
  if (viewer.dataScope === "legacy" && !isOwnRowsProfile(viewer)) return null;
  return meu;
}

/**
 * R5-02 — os recortes das telas para quem pediu a execução, para toda consulta da IA por empresa.
 * `null` no campo = o perfil vê tudo. Sem pessoa identificada não há recorte: quem chama não lê nada.
 */
export async function recortesDoPedido(trx: Transaction<Database>, actorUserId: string) {
  const viewer = await resolveCopilotViewer(trx, actorUserId);
  const atividades = await autoriaActivity(trx, viewer);
  return {
    viewer,
    oportunidades: await resolveOpportunityScopeCondition(trx, viewer),
    tarefas: await resolveTaskScopeCondition(trx, viewer),
    reunioes: await resolveMeetingScopeCondition(trx, viewer),
    conversas: await resolveCommunicationScopeCondition(trx, viewer),
    atividades: atividades && (await pelaCarteiraAtual(trx, viewer, "activities", atividades)),
  };
}
