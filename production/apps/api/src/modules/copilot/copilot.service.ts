import { ForbiddenException, Inject, Injectable, NotFoundException } from "@nestjs/common";
import type { Kysely } from "kysely";
import { withTenant, type Database, type TenantContext } from "db";
import { KYSELY_DB } from "../../db/db.module.js";
import { AiAgentsService } from "../ai-agents/ai-agents.service.js";
import { AiRunsService } from "../ai-runs/ai-runs.service.js";
import type { CreateCopilotConversationDto } from "./dto/create-copilot-conversation.dto.js";

const AGENT_KEY = "copiloto";

const CONVERSATION_COLUMNS = [
  "copilot_conversations.id",
  "copilot_conversations.title",
  "copilot_conversations.created_at as createdAt",
  "copilot_conversations.updated_at as updatedAt",
] as const;

const MESSAGE_COLUMNS = [
  "copilot_messages.id",
  "copilot_messages.role",
  "copilot_messages.content",
  "copilot_messages.tool_trace as toolTrace",
  "copilot_messages.created_at as createdAt",
] as const;

/**
 * Dona de `copilot_conversations`/`copilot_messages` (Fase 20 — copiloto flutuante).
 * Histórico é SEMPRE pessoal — filtro `user_id = viewer.id` em toda leitura, nenhuma visão de
 * admin sobre conversa de outro usuário nesta fase (diferente de `ai_saved_analyses`, que é
 * org-wide por decisão da Fase 19). 404 (nunca 403) quando a conversa existe mas não é do
 * viewer — mesmo princípio de não vazar existência já usado em `opportunities`/`proposals`.
 * Dispara o turno do assistente pelo MESMO pipeline de orçamento/Temporal dos demais agentes
 * (`AiAgentsService.run()`, nunca um mecanismo de orçamento paralelo) — a mensagem REAL do
 * assistente (texto final + `tool_trace`) é inserida pela Activity do Temporal ao concluir
 * (`infra/temporal/src/activities.ts`, `runAiAgentActivity`), nunca por este service.
 */
@Injectable()
export class CopilotService {
  constructor(
    @Inject(KYSELY_DB) private readonly db: Kysely<Database>,
    @Inject(AiAgentsService) private readonly aiAgents: AiAgentsService,
    @Inject(AiRunsService) private readonly aiRuns: AiRunsService,
  ) {}

  private async resolveActor(
    tenantContext: TenantContext,
    email: string,
  ): Promise<{ userId: string }> {
    return withTenant(this.db, tenantContext, async (trx) => {
      const user = await trx
        .selectFrom("users")
        .select(["id"])
        .where("email", "=", email)
        .executeTakeFirst();
      if (!user) throw new ForbiddenException("usuário autenticado não encontrado na organização");
      return { userId: user.id };
    });
  }

  async createConversation(
    tenantContext: TenantContext,
    viewerEmail: string,
    dto: CreateCopilotConversationDto,
  ) {
    const actor = await this.resolveActor(tenantContext, viewerEmail);
    return withTenant(this.db, tenantContext, async (trx) => {
      const inserted = await trx
        .insertInto("copilot_conversations")
        .values({
          organization_id: tenantContext.organizationId,
          user_id: actor.userId,
          title: dto.title ?? null,
        })
        .returning(["id"])
        .executeTakeFirstOrThrow();
      return trx
        .selectFrom("copilot_conversations")
        .select(CONVERSATION_COLUMNS)
        .where("id", "=", inserted.id)
        .executeTakeFirstOrThrow();
    });
  }

  async listConversations(tenantContext: TenantContext, viewerEmail: string) {
    const actor = await this.resolveActor(tenantContext, viewerEmail);
    return withTenant(this.db, tenantContext, (trx) =>
      trx
        .selectFrom("copilot_conversations")
        .select(CONVERSATION_COLUMNS)
        .where("user_id", "=", actor.userId)
        .orderBy("updated_at", "desc")
        .limit(100)
        .execute(),
    );
  }

  private async findOwnedConversation(
    tenantContext: TenantContext,
    actorUserId: string,
    id: string,
  ) {
    const conversation = await withTenant(this.db, tenantContext, (trx) =>
      trx
        .selectFrom("copilot_conversations")
        .select(CONVERSATION_COLUMNS)
        .where("id", "=", id)
        .where("user_id", "=", actorUserId)
        .executeTakeFirst(),
    );
    if (!conversation) throw new NotFoundException("conversa não encontrada");
    return conversation;
  }

  async getConversation(tenantContext: TenantContext, viewerEmail: string, id: string) {
    const actor = await this.resolveActor(tenantContext, viewerEmail);
    const conversation = await this.findOwnedConversation(tenantContext, actor.userId, id);
    const messages = await withTenant(this.db, tenantContext, (trx) =>
      trx
        .selectFrom("copilot_messages")
        .select(MESSAGE_COLUMNS)
        .where("conversation_id", "=", id)
        .orderBy("created_at", "asc")
        .execute(),
    );
    return { ...conversation, messages };
  }

  /**
   * Persiste o turno real do usuário, carrega o histórico REAL já persistido (antes deste
   * turno — nunca duplicando o texto que acabou de ser inserido, `agent-runtime.ts` semeia
   * `input.history` e só depois anexa `input.prompt` como o novo turno) e dispara o agente
   * `copiloto` pelo pipeline real de orçamento/Temporal. Sempre `mode: 'real'` — o copiloto
   * nunca roda em dry_run (não existe "teste-admin" para uma conversa pessoal).
   */
  async sendMessage(
    tenantContext: TenantContext,
    viewerEmail: string,
    id: string,
    content: string,
  ) {
    const actor = await this.resolveActor(tenantContext, viewerEmail);
    const conversation = await this.findOwnedConversation(tenantContext, actor.userId, id);

    const priorMessages = await withTenant(this.db, tenantContext, (trx) =>
      trx
        .selectFrom("copilot_messages")
        .select(["role", "content"])
        .where("conversation_id", "=", id)
        .orderBy("created_at", "asc")
        .execute(),
    );
    const history = priorMessages.map((m) => ({
      role: m.role as "user" | "assistant",
      content: m.content,
    }));

    await withTenant(this.db, tenantContext, async (trx) => {
      await trx
        .insertInto("copilot_messages")
        .values({
          conversation_id: id,
          organization_id: tenantContext.organizationId,
          role: "user",
          content,
        })
        .execute();

      await trx
        .updateTable("copilot_conversations")
        .set({ title: conversation.title ?? content.slice(0, 60) })
        .where("id", "=", id)
        .execute();
    });

    const { runId } = await this.aiAgents.run(tenantContext, viewerEmail, AGENT_KEY, {
      prompt: content,
      mode: "real",
      conversationId: id,
      history,
    });

    return { runId };
  }

  /**
   * Polling real de status (mesmo padrão de `AiAnalysisService.getRun`, adaptado): não expõe
   * `output`/`evidence` do run (o texto final já pousa em `copilot_messages` via Activity) —
   * só o suficiente para o frontend saber quando parar de esperar e reler a conversa. 404 se
   * o run não for do agente `copiloto` OU a conversa associada não for do viewer — mesmo
   * princípio de não vazar existência já usado no restante do módulo.
   */
  async getRunStatus(tenantContext: TenantContext, viewerEmail: string, runId: string) {
    const actor = await this.resolveActor(tenantContext, viewerEmail);
    const run = await this.aiRuns.findById(tenantContext, runId);
    if (run.agentKey !== AGENT_KEY) throw new NotFoundException("execução não encontrada");

    const conversationId = (run.inputSnapshot as { conversationId?: unknown } | null)
      ?.conversationId;
    if (typeof conversationId !== "string") throw new NotFoundException("execução não encontrada");
    await this.findOwnedConversation(tenantContext, actor.userId, conversationId);

    return { runId: run.id, status: run.status, errorMessage: run.errorMessage ?? null };
  }
}
