import {
  BadRequestException,
  ForbiddenException,
  Inject,
  Injectable,
  NotFoundException,
} from "@nestjs/common";
import type { Kysely, Transaction } from "kysely";
import { sql } from "kysely";
import {
  diaDaOrganizacao,
  fimDoPeriodo,
  fusoDaOrganizacao,
  inicioDoPeriodo,
  situacaoDoPrazo,
  somarDias,
  withTenant,
  type Database,
  type TenantContext,
} from "db";
import { KYSELY_DB } from "../../db/db.module.js";
import { AiRunsService } from "../ai-runs/ai-runs.service.js";
import { CompaniesService } from "../companies/companies.service.js";
import { OpportunitiesService } from "../opportunities/opportunities.service.js";
import { PeopleService } from "../people/people.service.js";
import { minutosUteis, resumir, type Expediente, type LinhaDeDesempenho } from "./desempenho.js";
import type { CreateTaskDto } from "./dto/create-task.dto.js";
import type { UpdateTaskDto } from "./dto/update-task.dto.js";
import type { BulkTaskActionDto } from "./dto/bulk-task-action.dto.js";
import { assertNotArchived, assertOrgAdminForUnarchive } from "../permissions/archive.js";
import { isOwnRowsProfile } from "../permissions/row-scope.js";
import { tarefaForaDeArquivado } from "../permissions/fora-de-arquivado.js";
import { pelaCarteiraAtual } from "db";

/**
 * Fase 7 do doc 14 — quando o chamador SABE que a criação está ligada a uma execução real de
 * IA (o listener de aprovação, `ai-approval-decision.listener.ts`), passa o `aiRunId`/
 * `approvalId` reais aqui para a entrada de `ai_action_undo_log` carregar a proveniência
 * completa. Omitido (ex. `AccountIntelligencePanel.tsx` → `POST /tasks` direto, sem passar por
 * aprovação) → gravado com `null` nos dois, mesmo assim (ver `dto.origin` abaixo).
 */
export interface CreateTaskAiContext {
  aiRunId: string | null;
  approvalId: string | null;
  /** Sobrescreve o `action_type` gravado em `ai_action_undo_log` (default: derivado de `dto.origin`) — ex. `sync_meeting_to_crm`, que também cria tarefas com `origin: 'reuniao'` mas não é `create_meeting_action_items`. */
  actionType?: string;
  /**
   * Fase 1 do doc 20 — quem AUTORIZOU o efeito, gravado em
   * `ai_action_undo_log.performed_by_user_id`. Presente e `null` significa "ninguém autorizou",
   * que é o caso do caminho automático: a ação aconteceu sem aprovação humana, e a trilha
   * precisa dizer isso.
   *
   * A chave AUSENTE (não `null`) mantém o comportamento anterior — o ator resolvido do
   * `viewerEmail`, que no caminho de aprovação é exatamente quem clicou em aprovar. A distinção
   * entre ausente e nulo é deliberada: sem ela, o caminho automático gravaria o responsável
   * pelo registro como se ele tivesse aprovado, e essa é uma mentira plausível o bastante para
   * ninguém notar.
   */
  performedByUserId?: string | null;
}

export interface BulkTaskActionResult {
  updated: number;
  /** Ids que vieram no pedido mas ficaram fora do escopo de visibilidade do viewer — nunca tocados (doc 14 Fase 7: id fora do escopo é ignorado silenciosamente, nunca 403 — mesma filosofia de `list`/`findById`, que já excluem em vez de recusar). */
  skipped: string[];
}

interface ViewerScope {
  userId: string;
  role: string;
  profileSlug: string | null;
  /** Migration 0122: `legacy` vê a organização; `own` (e sem perfil) só o próprio. */
  dataScope: "legacy" | "own";
  teamId: string | null;
}

const DETAIL_COLUMNS = [
  "tasks.id",
  "tasks.title",
  "tasks.description",
  "tasks.assignee_user_id as assigneeUserId",
  "assignee.name as assigneeUserName",
  "tasks.priority",
  "tasks.due_at as dueAt",
  "tasks.status",
  "tasks.company_id as companyId",
  "company.name as companyName",
  "tasks.opportunity_id as opportunityId",
  "opportunity.name as opportunityName",
  "tasks.person_id as personId",
  "person.name as personName",
  "tasks.origin",
  "tasks.created_by_user_id as createdByUserId",
  "tasks.completed_at as completedAt",
  "tasks.first_response_at as firstResponseAt",
  "tasks.created_at as createdAt",
  "tasks.updated_at as updatedAt",
  "tasks.archived_at as archivedAt",
] as const;

const OPEN_STATUSES = ["aberta", "em-andamento", "aguardando"] as const;

/**
 * Conclusão pelo relógio do banco: não muda ao reconcluir e some ao reabrir. O `case` lê a linha
 * como está no banco na hora da escrita, então vale também para conclusões simultâneas.
 */
function mudancaDeStatus(status: UpdateTaskDto["status"]) {
  if (status === undefined) return {};
  if (status !== "concluida") return { status, completed_at: null };
  return {
    status,
    completed_at: sql<string>`case when status = 'concluida'
      then coalesce(completed_at, statement_timestamp()) else statement_timestamp() end`,
  };
}

/**
 * Dona de `tasks` (doc 10 §2 item 3). Vínculos com empresa/oportunidade/pessoa validados
 * chamando o SERVIÇO do módulo dono, nunca SELECT direto na tabela de outro módulo — mesma
 * disciplina de `ActivitiesService` (regra reforçada nesta fase, doc 10 §2 item 3).
 */
@Injectable()
export class TasksService {
  constructor(
    @Inject(KYSELY_DB) private readonly db: Kysely<Database>,
    @Inject(CompaniesService) private readonly companies: CompaniesService,
    @Inject(OpportunitiesService) private readonly opportunities: OpportunitiesService,
    @Inject(PeopleService) private readonly people: PeopleService,
    @Inject(AiRunsService) private readonly aiRuns: AiRunsService,
  ) {}

  /** Acrescenta `overdue` pela regra única (`situacaoDoPrazo`), no fuso da empresa. */
  private async comAtraso<T extends { dueAt: Date | string | null; status: string }>(
    trx: Transaction<Database>,
    organizationId: string,
    tasks: T[],
  ) {
    const fuso = await this.fusoDaEmpresa(trx, organizationId);
    const agora = new Date();
    return tasks.map((task) => ({
      ...task,
      overdue:
        (OPEN_STATUSES as readonly string[]).includes(task.status) &&
        situacaoDoPrazo(task.dueAt, fuso, agora).atrasada,
    }));
  }

  private async fusoDaEmpresa(trx: Transaction<Database>, organizationId: string) {
    const organization = await trx
      .selectFrom("organizations")
      .select("timezone")
      .where("id", "=", organizationId)
      .executeTakeFirst();
    return organization?.timezone;
  }

  private async detalhe(trx: Transaction<Database>, organizationId: string, id: string) {
    const task = await this.selectDetail(trx, id).executeTakeFirstOrThrow();
    const [comAtraso] = await this.comAtraso(trx, organizationId, [task]);
    return comAtraso!;
  }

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
   * U-CRMB-20 (QA F3, 09/11/2026, CMCRM-047): mesma classificação que decide a condição SQL
   * abaixo, extraída para esta função PURA (sem acesso a `trx`) — único motivo de existir é
   * `describeScope` precisar do mesmo veredito sem reimplementar os três `if`, o que faria o
   * rótulo da UI e o filtro real divergirem com o tempo.
   */
  private classifyScopeKind(viewer: ViewerScope): "organizacao" | "equipe" | "carteira" {
    if (viewer.role === "org_admin") return "organizacao";
    // CRM-B (dono, 06/12/2026): Executivo e Visualizador só a própria carteira (responsável OU criador).
    if (isOwnRowsProfile(viewer)) return "carteira";
    if (viewer.profileSlug === "gestor-comercial") return "equipe";
    if (viewer.profileSlug === "pre-vendas") return "carteira";
    // `data_scope` legacy mantém a organização; `own` e usuário sem perfil: só a carteira
    // (responsável OU criador), o predicado final de `resolveScopeCondition`.
    return viewer.dataScope === "legacy" ? "organizacao" : "carteira";
  }

  /**
   * Recorte análogo ao de `opportunities` (doc 01 §13.3/§13.5), aplicado por
   * `assignee_user_id` — o campo de tasks equivalente a `owner_user_id` em oportunidades.
   * `gestor-comercial`: tarefas cujo responsável pertence a uma equipe que gerencia, OU
   * atribuídas a ele mesmo. `pre-vendas`: só as próprias (responsável OU quem criou).
   */
  private async resolveScopeCondition(trx: Transaction<Database>, viewer: ViewerScope) {
    const autor = await this.recorteDeAutoria(trx, viewer);
    return autor && pelaCarteiraAtual(trx, viewer, "tasks", autor);
  }

  private async recorteDeAutoria(trx: Transaction<Database>, viewer: ViewerScope) {
    const kind = this.classifyScopeKind(viewer);
    if (kind === "organizacao") return null;
    if (kind === "equipe") {
      const managedTeams = await trx
        .selectFrom("teams")
        .select("id")
        .where("manager_user_id", "=", viewer.userId)
        .execute();
      const teamIds = managedTeams.map((t) => t.id);
      // CMCRM-F4-001 (QA F4, 10/11/2026): `teams.manager_user_id` não implica
      // `users.team_id` apontar de volta para a própria equipe gerenciada (não há esse
      // vínculo automático em `UsersTeamsService`) — um gestor podia gerenciar uma equipe
      // sem ser "membro" dela no schema, e uma tarefa atribuída DIRETAMENTE a ele (não a um
      // subordinado) nunca batia no `in (select id from users where team_id in (...))`
      // abaixo. Faltava sempre ver a própria tarefa, igual já valia para `pre-vendas`.
      if (teamIds.length === 0) return sql<boolean>`tasks.assignee_user_id = ${viewer.userId}`;
      return sql<boolean>`(tasks.assignee_user_id = ${viewer.userId} or tasks.assignee_user_id in (select id from users where team_id in (${sql.join(teamIds)})))`;
    }
    return sql<boolean>`(tasks.assignee_user_id = ${viewer.userId} or tasks.created_by_user_id = ${viewer.userId})`;
  }

  /**
   * U-CRMB-20 (QA F3, 09/11/2026, CMCRM-047): o KPI "Tarefas" de `TasksPage.tsx` media o
   * recorte real (perfil de acesso) mas o rótulo era fixo "na sua carteira" — verdade só para
   * `pre-vendas`. Devolve QUAL recorte foi/seria aplicado, sem tocar na consulta de `list()` —
   * a tela usa isto só para escolher o texto certo, nunca para filtrar nada aqui.
   */
  async describeScope(
    tenantContext: TenantContext,
    viewerEmail: string,
  ): Promise<"organizacao" | "equipe" | "carteira"> {
    return withTenant(this.db, tenantContext, async (trx) => {
      const viewer = await this.resolveViewer(trx, viewerEmail);
      return this.classifyScopeKind(viewer);
    });
  }

  /**
   * Entrypoint público para OUTRO módulo aplicar o MESMO recorte de `tasks` sem reimplementar a
   * regra — `resolveViewer`/`resolveScopeCondition` continuam privados (encapsulamento normal
   * do módulo), só este método é exposto. Nasceu do achado Alto da revisão de segurança da Fase
   * 7 (doc 14): `AiActionsService` fazia SELECT/DELETE direto em `tasks` no caminho de "desfazer
   * ação de IA" sem nenhum recorte por perfil — `opportunities`/`leads` já delegavam
   * corretamente (`OpportunitiesService.findById`/`LeadsService.update`), só `tasks` ficou de
   * fora. `trx` é recebido de fora (não abre transação própria) para o chamador poder aplicar a
   * checagem de escopo DENTRO da mesma transação que faz a leitura/escrita real — sem esse
   * cuidado, a checagem viraria mais um passo TOCTOU.
   */
  async resolveTaskScopeCondition(trx: Transaction<Database>, viewerEmail: string) {
    const viewer = await this.resolveViewer(trx, viewerEmail);
    return this.resolveScopeCondition(trx, viewer);
  }

  private selectDetail(trx: Transaction<Database>, id?: string) {
    let builder = trx
      .selectFrom("tasks")
      .leftJoin("users as assignee", "assignee.id", "tasks.assignee_user_id")
      .leftJoin("companies as company", "company.id", "tasks.company_id")
      .leftJoin("opportunities as opportunity", "opportunity.id", "tasks.opportunity_id")
      .leftJoin("people as person", "person.id", "tasks.person_id")
      .select(DETAIL_COLUMNS);
    if (id) builder = builder.where("tasks.id", "=", id);
    return builder;
  }

  async list(
    tenantContext: TenantContext,
    viewerEmail: string,
    filter: {
      companyId?: string;
      opportunityId?: string;
      personId?: string;
      status?: string;
      /** D-ARQUIVAR (decisão do dono, 09/11/2026) — default esconde tarefa arquivada. */
      includeArchived?: boolean;
    },
  ) {
    return withTenant(this.db, tenantContext, async (trx) => {
      const viewer = await this.resolveViewer(trx, viewerEmail);
      let builder = this.selectDetail(trx);
      const scopeCondition = await this.resolveScopeCondition(trx, viewer);
      if (scopeCondition) builder = builder.where(scopeCondition);
      if (!filter.includeArchived) {
        builder = builder.where("tasks.archived_at", "is", null).where(tarefaForaDeArquivado);
      }
      if (filter.companyId) builder = builder.where("tasks.company_id", "=", filter.companyId);
      if (filter.opportunityId)
        builder = builder.where("tasks.opportunity_id", "=", filter.opportunityId);
      if (filter.personId) builder = builder.where("tasks.person_id", "=", filter.personId);
      if (filter.status) builder = builder.where("tasks.status", "=", filter.status);
      const tasks = await builder.orderBy("tasks.due_at", "asc").limit(500).execute();
      return this.comAtraso(trx, tenantContext.organizationId, tasks);
    });
  }

  async findById(tenantContext: TenantContext, viewerEmail: string, id: string) {
    return withTenant(this.db, tenantContext, async (trx) => {
      const viewer = await this.resolveViewer(trx, viewerEmail);
      let builder = this.selectDetail(trx, id);
      const scopeCondition = await this.resolveScopeCondition(trx, viewer);
      if (scopeCondition) builder = builder.where(scopeCondition);
      const task = await builder.executeTakeFirst();
      if (!task) throw new NotFoundException("tarefa não encontrada");
      const [comAtraso] = await this.comAtraso(trx, tenantContext.organizationId, [task]);
      return comAtraso!;
    });
  }

  /**
   * Validação real de posse cross-módulo (doc 10 §2 item 3): chama o serviço DONO em vez de
   * consultar a tabela direto — mesmo padrão de `ActivitiesService`.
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

  private async assertAssigneeInOrg(trx: Transaction<Database>, userId: string) {
    const row = await trx
      .selectFrom("users")
      .select("id")
      .where("id", "=", userId)
      .executeTakeFirst();
    if (!row) throw new BadRequestException("responsável inválido");
  }

  async create(
    tenantContext: TenantContext,
    viewerEmail: string,
    dto: CreateTaskDto,
    aiContext?: CreateTaskAiContext,
    /** R4-3-005: tarefa confirmada a partir da reunião; a chave impede a segunda. */
    meeting?: { id: string; key: string },
  ) {
    const actorScope = await withTenant(this.db, tenantContext, (trx) =>
      this.resolveViewer(trx, viewerEmail),
    );
    if (dto.companyId) await this.assertCompanyRef(tenantContext, viewerEmail, dto.companyId);
    if (dto.opportunityId)
      await this.assertOpportunityRef(tenantContext, viewerEmail, dto.opportunityId);
    if (dto.personId) await this.assertPersonRef(tenantContext, viewerEmail, dto.personId);

    let reaproveitada = false;
    const created = await withTenant(this.db, tenantContext, async (trx) => {
      if (dto.assigneeUserId) await this.assertAssigneeInOrg(trx, dto.assigneeUserId);

      const values = {
        organization_id: tenantContext.organizationId,
        title: dto.title,
        description: dto.description ?? null,
        assignee_user_id: dto.assigneeUserId ?? null,
        priority: dto.priority ?? "media",
        due_at: dto.dueAt ?? null,
        company_id: dto.companyId ?? null,
        opportunity_id: dto.opportunityId ?? null,
        person_id: dto.personId ?? null,
        origin: dto.origin ?? "manual",
        created_by_user_id: actorScope.userId,
        client_request_id: dto.clientRequestId ?? null,
        meeting_id: meeting?.id ?? null,
        meeting_action_key: meeting?.key ?? null,
      };
      if (meeting) {
        const criada = await trx
          .insertInto("tasks")
          .values(values)
          .onConflict((oc) =>
            oc
              .columns(["organization_id", "meeting_id", "meeting_action_key"])
              .where("meeting_action_key", "is not", null)
              .doNothing(),
          )
          .returning(["id"])
          .executeTakeFirst();
        if (criada) return this.detalhe(trx, tenantContext.organizationId, criada.id);
        reaproveitada = true;
        const antes = await trx
          .selectFrom("tasks")
          .select("id")
          .where("meeting_id", "=", meeting.id)
          .where("meeting_action_key", "=", meeting.key)
          .executeTakeFirstOrThrow();
        return this.detalhe(trx, tenantContext.organizationId, antes.id);
      }
      // CRM-L5: com chave de idempotência, o índice único (organização + autor + chave) decide.
      // O pedido repetido não insere nada e devolve a tarefa que o primeiro criou.
      const inserted = dto.clientRequestId
        ? await trx
            .insertInto("tasks")
            .values(values)
            .onConflict((oc) =>
              oc
                .columns(["organization_id", "created_by_user_id", "client_request_id"])
                .where("client_request_id", "is not", null)
                .doNothing(),
            )
            .returning(["id"])
            .executeTakeFirst()
        : await trx.insertInto("tasks").values(values).returning(["id"]).executeTakeFirstOrThrow();
      if (inserted) return this.detalhe(trx, tenantContext.organizationId, inserted.id);

      reaproveitada = true;
      const existente = await trx
        .selectFrom("tasks")
        .select("id")
        .where("organization_id", "=", tenantContext.organizationId)
        .where("created_by_user_id", "=", actorScope.userId)
        .where("client_request_id", "=", dto.clientRequestId!)
        .executeTakeFirstOrThrow();
      return this.detalhe(trx, tenantContext.organizationId, existente.id);
    });

    // Fase 7 do doc 14 — toda tarefa criada por IA (origin 'ia', ex. create_task/o botão direto
    // da aba Inteligência; ou 'reuniao', ex. create_meeting_action_items/sync_meeting_to_crm)
    // grava sua entrada de undo aqui, num único lugar — nunca duplicado no listener, que só
    // precisa passar `aiContext` quando tiver aiRunId/approvalId reais (o botão direto não tem,
    // e por isso grava com os dois `null`, limitação documentada em `CreateTaskAiContext`).
    if (!reaproveitada && (dto.origin === "ia" || dto.origin === "reuniao")) {
      await this.aiRuns.recordUndoLog(tenantContext, {
        aiRunId: aiContext?.aiRunId ?? null,
        approvalId: aiContext?.approvalId ?? null,
        actionType:
          aiContext?.actionType ??
          (dto.origin === "reuniao" ? "create_meeting_action_items" : "create_task"),
        entityTable: "tasks",
        entityId: created.id,
        undoPayload: { taskId: created.id },
        performedByUserId:
          aiContext && "performedByUserId" in aiContext
            ? (aiContext.performedByUserId ?? null)
            : actorScope.userId,
      });
    }

    return created;
  }

  async update(tenantContext: TenantContext, viewerEmail: string, id: string, dto: UpdateTaskDto) {
    if (dto.companyId) await this.assertCompanyRef(tenantContext, viewerEmail, dto.companyId);
    if (dto.opportunityId)
      await this.assertOpportunityRef(tenantContext, viewerEmail, dto.opportunityId);
    if (dto.personId) await this.assertPersonRef(tenantContext, viewerEmail, dto.personId);

    return withTenant(this.db, tenantContext, async (trx) => {
      const viewer = await this.resolveViewer(trx, viewerEmail);
      let existingBuilder = trx
        .selectFrom("tasks")
        .select(["id", "archived_at as archivedAt"])
        .where("id", "=", id);
      const scopeCondition = await this.resolveScopeCondition(trx, viewer);
      if (scopeCondition) existingBuilder = existingBuilder.where(scopeCondition);
      const existing = await existingBuilder.executeTakeFirst();
      if (!existing) throw new NotFoundException("tarefa não encontrada");

      if (dto.assigneeUserId) await this.assertAssigneeInOrg(trx, dto.assigneeUserId);

      /** D-ARQUIVAR (decisão do dono, 09/11/2026) — desarquivar é restrito ao org_admin. */
      if (dto.archived === false && existing.archivedAt) {
        await assertOrgAdminForUnarchive(trx, viewerEmail);
      }

      await trx
        .updateTable("tasks")
        .set({
          ...(dto.title !== undefined ? { title: dto.title } : {}),
          ...(dto.description !== undefined ? { description: dto.description } : {}),
          ...(dto.assigneeUserId !== undefined ? { assignee_user_id: dto.assigneeUserId } : {}),
          ...(dto.priority !== undefined ? { priority: dto.priority } : {}),
          ...(dto.dueAt !== undefined ? { due_at: dto.dueAt } : {}),
          ...mudancaDeStatus(dto.status),
          ...(dto.companyId !== undefined ? { company_id: dto.companyId } : {}),
          ...(dto.opportunityId !== undefined ? { opportunity_id: dto.opportunityId } : {}),
          ...(dto.personId !== undefined ? { person_id: dto.personId } : {}),
          ...(dto.origin !== undefined ? { origin: dto.origin } : {}),
          ...(dto.archived !== undefined
            ? { archived_at: dto.archived ? new Date().toISOString() : null }
            : {}),
        })
        .where("id", "=", id)
        .execute();

      return this.detalhe(trx, tenantContext.organizationId, id);
    });
  }

  /**
   * `PATCH /tasks/:id/complete` — atalho real do botão "Concluir" (`TasksPage`/painel
   * "Tarefas" de Meu Dia). Mesmo filtro de escopo de `update()` (achado de segurança da Fase
   * 3, doc 10 §6 v1.5 item 8, reaplicado aqui desde o início).
   */
  async complete(tenantContext: TenantContext, viewerEmail: string, id: string) {
    return withTenant(this.db, tenantContext, async (trx) => {
      const viewer = await this.resolveViewer(trx, viewerEmail);
      let existingBuilder = trx.selectFrom("tasks").select(["id"]).where("id", "=", id);
      const scopeCondition = await this.resolveScopeCondition(trx, viewer);
      if (scopeCondition) existingBuilder = existingBuilder.where(scopeCondition);
      const existing = await existingBuilder.executeTakeFirst();
      if (!existing) throw new NotFoundException("tarefa não encontrada");

      await trx
        .updateTable("tasks")
        .set(mudancaDeStatus("concluida"))
        .where("id", "=", id)
        .execute();

      return this.detalhe(trx, tenantContext.organizationId, id);
    });
  }

  /**
   * R4-3-004: o BDM confirma que respondeu ao cliente. Nada interno conta (status, comentário,
   * conclusão) e nenhum e-mail é lido. Vale a primeira confirmação; trocar o responsável zera.
   */
  async confirmClientResponse(
    tenantContext: TenantContext,
    viewerEmail: string,
    id: string,
    respondedAt?: string,
  ) {
    return withTenant(this.db, tenantContext, async (trx) => {
      const viewer = await this.resolveViewer(trx, viewerEmail);
      let builder = trx
        .selectFrom("tasks")
        .select([
          "company_id",
          "opportunity_id",
          "person_id",
          "assignment_started_at",
          "first_response_at",
          "archived_at",
        ])
        .where("id", "=", id);
      const scopeCondition = await this.resolveScopeCondition(trx, viewer);
      if (scopeCondition) builder = builder.where(scopeCondition);
      const task = await builder.forUpdate().executeTakeFirst();
      if (!task) throw new NotFoundException("tarefa não encontrada");
      if (task.archived_at) throw new BadRequestException("A tarefa está arquivada.");
      if (!task.company_id && !task.opportunity_id && !task.person_id)
        throw new BadRequestException("A tarefa não está ligada a um cliente.");
      if (!task.assignment_started_at)
        throw new BadRequestException(
          "Sem início de atribuição registrado: defina o responsável antes de confirmar.",
        );
      if (!task.first_response_at) {
        const quando = respondedAt ? new Date(respondedAt) : new Date();
        if (quando.getTime() > Date.now() + 60_000)
          throw new BadRequestException("A resposta não pode estar no futuro.");
        // Um minuto de folga: o campo da tela não tem segundos.
        if (quando.getTime() < task.assignment_started_at.getTime() - 60_000)
          throw new BadRequestException("A resposta não pode ser anterior à atribuição da tarefa.");
        await trx
          .updateTable("tasks")
          .set({
            first_response_at: new Date(
              Math.max(quando.getTime(), task.assignment_started_at.getTime()),
            ),
          })
          .where("id", "=", id)
          .execute();
      }
      return this.detalhe(trx, tenantContext.organizationId, id);
    });
  }

  /**
   * `GET /tasks/metrics/performance` — mesmo recorte da lista. Período: vencimentos (atraso) e
   * atribuições (resposta) entre `from` e `to`, no fuso da empresa; o padrão são 90 dias.
   */
  async performance(
    tenantContext: TenantContext,
    viewerEmail: string,
    filtro: { from?: string; to?: string; assigneeUserId?: string },
  ) {
    return withTenant(this.db, tenantContext, async (trx) => {
      const viewer = await this.resolveViewer(trx, viewerEmail);
      const organization = await trx
        .selectFrom("organizations")
        .select("business_hours as expediente")
        .where("id", "=", tenantContext.organizationId)
        .executeTakeFirstOrThrow();
      const fuso = await fusoDaOrganizacao(trx, tenantContext.organizationId);
      const agora = new Date();
      const hoje = diaDaOrganizacao(fuso, agora);
      const to = filtro.to ?? hoje;
      const from = filtro.from ?? (/^\d{4}-\d{2}-\d{2}$/.test(to) ? somarDias(to, -89) : to);
      const dia = /^\d{4}-\d{2}-\d{2}$/;
      const invalido = (d: string) => !dia.test(d) || Number.isNaN(Date.parse(`${d}T00:00:00Z`));
      if (invalido(from) || invalido(to) || from > to || from < somarDias(to, -731))
        throw new BadRequestException("Período inválido (AAAA-MM-DD, até dois anos).");
      const inicio = inicioDoPeriodo(from, fuso);
      const fim = fimDoPeriodo(to, fuso);

      const feriados = (
        await trx
          .selectFrom("organization_holidays")
          .select([
            sql<string>`to_char(holiday_date, 'YYYY-MM-DD')`.as("data"),
            "recurring_yearly as todoAno",
          ])
          .execute()
      ).map((f) => ({ data: f.data, todoAno: f.todoAno }));

      let builder = trx
        .selectFrom("tasks")
        .leftJoin("users as assignee", "assignee.id", "tasks.assignee_user_id")
        .leftJoin("companies as company", "company.id", "tasks.company_id")
        .leftJoin("opportunities as opportunity", "opportunity.id", "tasks.opportunity_id")
        .leftJoin("people as person", "person.id", "tasks.person_id")
        .select([
          "tasks.id",
          "tasks.title",
          "tasks.status",
          "tasks.due_at as dueAt",
          "tasks.completed_at as completedAt",
          "tasks.assignment_started_at as atribuidaEm",
          "tasks.first_response_at as respondidaEm",
          "tasks.assignee_user_id as responsavelId",
          "assignee.name as responsavel",
          sql<string | null>`coalesce(company.name, opportunity.name, person.name)`.as("cliente"),
        ])
        .where("tasks.archived_at", "is", null)
        .where(tarefaForaDeArquivado)
        .where("tasks.status", "!=", "cancelada")
        .where((eb) =>
          eb.or([
            eb.and([eb("tasks.due_at", ">=", inicio), eb("tasks.due_at", "<=", fim)]),
            eb.and([
              eb("tasks.assignment_started_at", ">=", inicio),
              eb("tasks.assignment_started_at", "<=", fim),
            ]),
          ]),
        );
      const scopeCondition = await this.resolveScopeCondition(trx, viewer);
      if (scopeCondition) builder = builder.where(scopeCondition);
      if (filtro.assigneeUserId)
        builder = builder.where("tasks.assignee_user_id", "=", filtro.assigneeUserId);
      const tarefas = await builder.orderBy("tasks.due_at", "asc").execute();

      const dentro = (d: Date | null) => !!d && d >= inicio && d <= fim;
      const linhas: LinhaDeDesempenho[] = tarefas.map((t) => {
        let vencimento: LinhaDeDesempenho["vencimento"] = null;
        if (t.dueAt && dentro(t.dueAt)) {
          const venceu = situacaoDoPrazo(t.dueAt, fuso, agora).atrasada;
          if (t.status !== "concluida") vencimento = venceu ? "em-atraso" : null;
          // Concluída antes de o prazo passar ainda não é um vencimento; sem data de conclusão,
          // não há o que afirmar.
          else if (venceu && t.completedAt)
            vencimento = situacaoDoPrazo(t.dueAt, fuso, t.completedAt).atrasada
              ? "com-atraso"
              : "no-prazo";
        }
        return {
          id: t.id,
          titulo: t.title,
          responsavelId: t.responsavelId,
          responsavel: t.responsavel,
          cliente: t.cliente,
          prazo: t.dueAt ? t.dueAt.toISOString() : null,
          vencimento,
          resposta:
            t.cliente && t.atribuidaEm && dentro(t.atribuidaEm)
              ? {
                  minutosUteis: t.respondidaEm
                    ? minutosUteis(
                        t.atribuidaEm,
                        t.respondidaEm,
                        fuso,
                        organization.expediente as Expediente,
                        feriados,
                      )
                    : null,
                }
              : null,
        };
      });
      const naBase = linhas.filter((l) => l.vencimento || l.resposta);
      const porResponsavel = new Map<string | null, LinhaDeDesempenho[]>();
      for (const l of naBase) {
        porResponsavel.set(l.responsavelId, [...(porResponsavel.get(l.responsavelId) ?? []), l]);
      }
      return {
        periodo: { from, to },
        ...resumir(naBase),
        porResponsavel: [...porResponsavel.values()].map((grupo) => ({
          responsavelId: grupo[0]!.responsavelId,
          responsavel: grupo[0]!.responsavel,
          ...resumir(grupo),
        })),
        detalhes: naBase.slice(0, 500),
        detalhesOmitidos: Math.max(0, naBase.length - 500),
      };
    });
  }

  /**
   * `PATCH /tasks/bulk` — ação em massa real da seleção múltipla de `TasksPage` (doc 14 Fase 7).
   * MESMO filtro de escopo de `update()`/`complete()`: nunca confia só nos ids recebidos — filtra
   * pelo escopo real do viewer primeiro, e um id fora do escopo (de outra equipe, de outro
   * responsável) é ignorado silenciosamente (relatado em `skipped`), nunca executa.
   */
  async bulkAction(
    tenantContext: TenantContext,
    viewerEmail: string,
    dto: BulkTaskActionDto,
  ): Promise<BulkTaskActionResult> {
    return withTenant(this.db, tenantContext, async (trx) => {
      const viewer = await this.resolveViewer(trx, viewerEmail);

      if (dto.action === "reassign") {
        if (!dto.assigneeUserId) throw new BadRequestException("informe o novo responsável");
        await this.assertAssigneeInOrg(trx, dto.assigneeUserId);
      }
      if (dto.action === "set-priority" && !dto.priority) {
        throw new BadRequestException("informe priority para mudar prioridade");
      }

      let visibleBuilder = trx.selectFrom("tasks").select("tasks.id").where("id", "in", dto.ids);
      const scopeCondition = await this.resolveScopeCondition(trx, viewer);
      if (scopeCondition) visibleBuilder = visibleBuilder.where(scopeCondition);
      const visibleRows = await visibleBuilder.orderBy("tasks.id").forUpdate().execute();
      const visibleIds = visibleRows.map((row) => row.id);
      const skipped = dto.ids.filter((id) => !visibleIds.includes(id));

      if (visibleIds.length === 0) return { updated: 0, skipped };

      if (dto.action === "complete") {
        await trx
          .updateTable("tasks")
          .set(mudancaDeStatus("concluida"))
          .where("id", "in", visibleIds)
          .execute();
      } else if (dto.action === "reassign") {
        await trx
          .updateTable("tasks")
          .set({ assignee_user_id: dto.assigneeUserId! })
          .where("id", "in", visibleIds)
          .execute();
      } else {
        await trx
          .updateTable("tasks")
          .set({ priority: dto.priority! })
          .where("id", "in", visibleIds)
          .execute();
      }

      return { updated: visibleIds.length, skipped };
    });
  }

  /**
   * `GET /tasks/me/day` — painel "Tarefas" de Meu Dia (doc 10 §3, Fase 4): tarefas
   * atrasadas e de hoje ATRIBUÍDAS ao próprio viewer (visão pessoal, não o recorte de perfil
   * de `list()` — Meu Dia é sempre "minhas tarefas", mesmo para quem vê a organização
   * inteira em `list()`). Comparação contra `new Date()` real (não a data fixa do fixture do
   * protótipo, `TODAY_START`/`TODAY_END` — convenção só de screenshot determinístico,
   * doc 10 §6, achado registrado nesta fase).
   */
  async listMyDay(tenantContext: TenantContext, viewerEmail: string) {
    return withTenant(this.db, tenantContext, async (trx) => {
      const viewer = await this.resolveViewer(trx, viewerEmail);
      const now = new Date();
      const fuso = await this.fusoDaEmpresa(trx, tenantContext.organizationId);
      // Folga de dois dias cobre qualquer fuso; quem decide o recorte é `situacaoDoPrazo`.
      const horizonte = new Date(now.getTime() + 48 * 60 * 60 * 1000);

      // R5-02: tarefa da conta que passou a outra carteira sai também do dia de quem a tinha.
      const carteira = await this.resolveScopeCondition(trx, viewer);
      const base = () =>
        this.selectDetail(trx)
          .$if(carteira !== null, (qb) => qb.where(carteira!))
          .where("tasks.assignee_user_id", "=", viewer.userId)
          .where("tasks.status", "in", OPEN_STATUSES)
          // D-ARQUIVAR (decisão do dono, 09/11/2026) — tarefa arquivada some de Meu Dia.
          .where("tasks.archived_at", "is", null)
          .where(tarefaForaDeArquivado);

      const candidatas = await base()
        .where("tasks.due_at", "is not", null)
        .where("tasks.due_at", "<", horizonte)
        .orderBy("tasks.due_at", "asc")
        .execute();
      const situadas = candidatas.map((task) => ({
        task,
        ...situacaoDoPrazo(task.dueAt, fuso, now),
      }));
      const overdue = situadas
        .filter((s) => s.atrasada)
        .map(({ task }) => ({ ...task, overdue: true }));
      const dueToday = situadas
        .filter((s) => s.venceHoje)
        .map(({ task }) => ({ ...task, overdue: false }));

      return { overdue, dueToday, generatedAt: now.toISOString() };
    });
  }
}
