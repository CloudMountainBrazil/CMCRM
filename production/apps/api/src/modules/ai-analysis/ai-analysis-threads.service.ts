import { BadRequestException, Inject, Injectable, NotFoundException } from "@nestjs/common";
import type { Kysely } from "kysely";
import { withTenant, type Database, type TenantContext } from "db";
import { KYSELY_DB } from "../../db/db.module.js";
import { AiAgentsService } from "../ai-agents/ai-agents.service.js";
import { AiRunsService } from "../ai-runs/ai-runs.service.js";
import { leituraPelaCarteira } from "../permissions/texto-da-carteira.js";

const AGENT_KEY = "analise-ia";

/** Mesma janela do copiloto — o mecanismo é o dele, reusado (§2 escopo 3). */
const HISTORY_WINDOW = 12;
const MESSAGE_MAX_CHARS = 12_000;

export interface AnalysisTurnDto {
  id: string;
  role: "user" | "assistant";
  content: string;
  output: unknown;
  aiRunId: string | null;
  createdAt: string;
}

export interface AnalysisThreadDto {
  id: string;
  title: string | null;
  createdAt: string;
  updatedAt: string;
  turns: AnalysisTurnDto[];
}

/**
 * Refinamento conversacional da Análise de IA (doc 14 §2 Fase 6, escopo 3: "refinamento
 * conversacional — reusar o mecanismo do copiloto").
 *
 * ⚠ **Reuso literal**: `AiAgentsService.run()` já aceita `history` (turnos anteriores semeados
 * antes do turno novo, dentro de `runAgentToolLoop`) e isso nunca foi específico do copiloto.
 * O que faltava era onde guardar os turnos — `ai_analysis_threads`/`ai_analysis_turns`
 * (migration 0055).
 *
 * ⚠ **Diferença deliberada em relação ao copiloto**: lá, o turno do assistente é gravado pela
 * Activity do Temporal; aqui ele é consolidado pelo backend quando o run é lido já concluído.
 * O índice único parcial em `ai_run_id` torna isso idempotente — dois polls simultâneos não
 * criam dois turnos —, e a regra de negócio fica no serviço, não dentro do worker.
 */
@Injectable()
export class AiAnalysisThreadsService {
  constructor(
    @Inject(KYSELY_DB) private readonly db: Kysely<Database>,
    @Inject(AiAgentsService) private readonly aiAgents: AiAgentsService,
    @Inject(AiRunsService) private readonly aiRuns: AiRunsService,
  ) {}

  private async resolveViewerId(tenantContext: TenantContext, email: string) {
    return withTenant(this.db, tenantContext, async (trx) => {
      const user = await trx
        .selectFrom("users")
        .select("id")
        .where("email", "=", email)
        .executeTakeFirst();
      return user?.id ?? null;
    });
  }

  /** Inicia uma análise nova (turno 1) ou refina uma existente (turno N). */
  async ask(
    tenantContext: TenantContext,
    viewerEmail: string,
    input: { threadId?: string; prompt: string; title?: string },
  ): Promise<{ threadId: string; runId: string }> {
    const prompt = input.prompt.trim();
    if (prompt.length < 3) throw new BadRequestException("pedido muito curto");
    const userId = await this.resolveViewerId(tenantContext, viewerEmail);

    // A1: refinar exige ser dono da conversa.
    const existingThreadId = input.threadId
      ? await this.assertOwnThread(tenantContext, input.threadId, userId)
      : null;

    const history = existingThreadId
      ? await this.readHistory(tenantContext, existingThreadId, viewerEmail)
      : [];

    /**
     * **Achado MÉDIO da revisão (M4)**: a versão anterior criava a thread ANTES de disparar o
     * agente. Quem recebia 403 do controle de permissão do agente deixava a linha criada — com
     * título de até 120 caracteres escolhidos por ele. Agora o run vem primeiro: se a permissão
     * negar, nada é gravado.
     */
    const run = await this.aiAgents.run(tenantContext, viewerEmail, AGENT_KEY, {
      prompt,
      mode: "real",
      history,
    });

    const threadId =
      existingThreadId ??
      (await withTenant(this.db, tenantContext, async (trx) => {
        const inserted = await trx
          .insertInto("ai_analysis_threads")
          .values({
            organization_id: tenantContext.organizationId,
            created_by_user_id: userId,
            title: (input.title ?? prompt).slice(0, 120),
          })
          .returning("id")
          .executeTakeFirstOrThrow();
        return inserted.id;
      }));

    await withTenant(this.db, tenantContext, async (trx) => {
      await trx
        .insertInto("ai_analysis_turns")
        .values({
          organization_id: tenantContext.organizationId,
          thread_id: threadId,
          role: "user",
          content: prompt,
          ai_run_id: null,
          output: null,
        })
        .execute();
      /**
       * **Achado ALTO (A2)**: a consolidação antiga varria `ai_runs` por `agentKey` e colava na
       * conversa a primeira execução não consolidada da ORGANIZAÇÃO — na prática, a resposta
       * paga de outro usuário aparecia dentro da sua conversa (provado ao vivo). O run esperado
       * passa a ficar registrado na própria thread: consolida-se aquele, e mais nenhum.
       */
      await trx
        .updateTable("ai_analysis_threads")
        .set({ pending_ai_run_id: run.runId })
        .where("id", "=", threadId)
        .execute();
    });

    return { threadId, runId: run.runId };
  }

  /**
   * Lê a thread, consolidando antes qualquer execução já concluída que ainda não virou turno
   * do assistente. Consolidar na LEITURA (e não no disparo) é o que torna a tela resiliente:
   * fechar o navegador no meio não perde a resposta paga.
   */
  async get(
    tenantContext: TenantContext,
    viewerEmail: string,
    threadId: string,
  ): Promise<AnalysisThreadDto> {
    const userId = await this.resolveViewerId(tenantContext, viewerEmail);
    await this.assertOwnThread(tenantContext, threadId, userId);
    await this.consolidatePending(tenantContext, threadId);
    return withTenant(this.db, tenantContext, async (trx) => {
      const thread = await trx
        .selectFrom("ai_analysis_threads")
        .select(["id", "title", "created_at as createdAt", "updated_at as updatedAt"])
        .where("id", "=", threadId)
        .executeTakeFirstOrThrow();
      const turns = await trx
        .selectFrom("ai_analysis_turns")
        .select([
          "id",
          "role",
          "content",
          "output",
          "ai_run_id as aiRunId",
          "created_at as createdAt",
        ])
        .where("thread_id", "=", threadId)
        .orderBy("created_at", "asc")
        .execute();
      const pode = await leituraPelaCarteira(trx, viewerEmail);
      const oculto = "[oculto: cita conta que saiu da sua carteira]";
      return {
        id: thread.id,
        title: pode(thread.title ?? "", thread.createdAt, false) ? thread.title : oculto,
        createdAt: new Date(thread.createdAt).toISOString(),
        updatedAt: new Date(thread.updatedAt).toISOString(),
        turns: turns.map((turn) => {
          const texto = JSON.stringify([turn.content, turn.output]);
          const visivel = pode(texto, turn.createdAt, turn.role === "assistant");
          return {
            id: turn.id,
            role: turn.role as "user" | "assistant",
            content: visivel ? turn.content : oculto,
            output: visivel ? turn.output : null,
            aiRunId: visivel ? turn.aiRunId : null,
            createdAt: new Date(turn.createdAt).toISOString(),
          };
        }),
      };
    });
  }

  /** Consolida UM run concluído nesta thread (chamado pelo polling da tela). */
  async consolidateRun(
    tenantContext: TenantContext,
    viewerEmail: string,
    threadId: string,
    runId: string,
  ) {
    const userId = await this.resolveViewerId(tenantContext, viewerEmail);
    await this.assertOwnThread(tenantContext, threadId, userId);
    const run = await this.aiRuns.findById(tenantContext, runId);
    if (run.agentKey !== AGENT_KEY) throw new NotFoundException("execução não encontrada");
    if (run.status === "em_execucao") return { status: run.status, consolidated: false as const };

    await this.writeAssistantTurn(tenantContext, threadId, run);
    return { status: run.status, consolidated: true as const };
  }

  /** Escrita idempotente do turno do assistente (índice único parcial em `ai_run_id`). */
  private async writeAssistantTurn(
    tenantContext: TenantContext,
    threadId: string,
    run: { id: string; output: unknown; errorMessage: string | null },
  ) {
    const output = (run.output ?? {}) as { summary?: unknown };
    const content =
      typeof output.summary === "string" && output.summary.length > 0
        ? output.summary
        : (run.errorMessage ?? "a execução terminou sem resposta");

    await withTenant(this.db, tenantContext, async (trx) => {
      await trx
        .insertInto("ai_analysis_turns")
        .values({
          organization_id: tenantContext.organizationId,
          thread_id: threadId,
          role: "assistant",
          content,
          ai_run_id: run.id,
          output: JSON.stringify(run.output ?? {}),
        })
        .onConflict((oc) => oc.column("ai_run_id").where("ai_run_id", "is not", null).doNothing())
        .execute();
      await trx
        .updateTable("ai_analysis_threads")
        .set({ pending_ai_run_id: null, updated_at: new Date().toISOString() })
        .where("id", "=", threadId)
        .execute();
    });
  }

  async list(tenantContext: TenantContext, viewerEmail: string) {
    const userId = await this.resolveViewerId(tenantContext, viewerEmail);
    return withTenant(this.db, tenantContext, async (trx) => {
      let builder = trx
        .selectFrom("ai_analysis_threads")
        .select(["id", "title", "created_at as createdAt", "updated_at as updatedAt"])
        .orderBy("updated_at", "desc")
        .limit(30);
      // Thread de análise é trabalho pessoal em andamento: só o dono vê a própria.
      if (userId) builder = builder.where("created_by_user_id", "=", userId);
      const linhas = await builder.execute();
      const pode = await leituraPelaCarteira(trx, viewerEmail);
      return linhas.map((l) =>
        pode(l.title ?? "", l.createdAt, false)
          ? l
          : { ...l, title: "[oculto: cita conta que saiu da sua carteira]" },
      );
    });
  }

  async remove(tenantContext: TenantContext, viewerEmail: string, threadId: string) {
    const userId = await this.resolveViewerId(tenantContext, viewerEmail);
    await withTenant(this.db, tenantContext, async (trx) => {
      const thread = await trx
        .selectFrom("ai_analysis_threads")
        .select(["id", "created_by_user_id as createdByUserId"])
        .where("id", "=", threadId)
        .executeTakeFirst();
      if (!thread) throw new NotFoundException("conversa de análise não encontrada");
      if (thread.createdByUserId !== null && thread.createdByUserId !== userId) {
        throw new NotFoundException("conversa de análise não encontrada");
      }
      await trx.deleteFrom("ai_analysis_threads").where("id", "=", threadId).execute();
    });
    return { deleted: true };
  }

  /**
   * **Achado ALTO da revisão de segurança desta fase (A1).** A primeira versão validava só a
   * organização: qualquer usuário do tenant lia a conversa de outro (`GET /threads/:id`), e —
   * pior — podia mandar um `ask` com o `threadId` alheio, o que reenviava o histórico da
   * VÍTIMA ao modelo na execução do atacante e ainda injetava um turno permanente na conversa
   * dela. `list()`/`remove()` já filtravam por dono; a omissão aqui era inconsistência, não
   * decisão — o comentário de `list()` diz, com todas as letras, que a thread é trabalho
   * pessoal.
   *
   * Thread órfã (dono removido, `created_by_user_id` vira `null` por `on delete set null`)
   * fica inacessível de propósito: sem dono, ninguém herda conversa alheia.
   */
  private async assertOwnThread(
    tenantContext: TenantContext,
    threadId: string,
    viewerUserId: string | null,
  ): Promise<string> {
    const thread = await withTenant(this.db, tenantContext, (trx) =>
      trx
        .selectFrom("ai_analysis_threads")
        .select(["id", "created_by_user_id as createdByUserId"])
        .where("id", "=", threadId)
        .executeTakeFirst(),
    );
    if (!thread || thread.createdByUserId === null || thread.createdByUserId !== viewerUserId) {
      throw new NotFoundException("conversa de análise não encontrada");
    }
    return thread.id;
  }

  /**
   * Consolida **apenas** a execução que esta thread está esperando (`pending_ai_run_id`). Não
   * existe mais varredura por agente: é o que fecha o A2.
   */
  private async consolidatePending(tenantContext: TenantContext, threadId: string) {
    const thread = await withTenant(this.db, tenantContext, (trx) =>
      trx
        .selectFrom("ai_analysis_threads")
        .select(["pending_ai_run_id as pendingAiRunId"])
        .where("id", "=", threadId)
        .executeTakeFirst(),
    );
    const pendingRunId = thread?.pendingAiRunId;
    if (!pendingRunId) return;

    const run = await this.aiRuns.findById(tenantContext, pendingRunId).catch(() => null);
    if (!run || run.agentKey !== AGENT_KEY || run.status === "em_execucao") return;

    await this.writeAssistantTurn(tenantContext, threadId, run);
  }

  private async readHistory(tenantContext: TenantContext, threadId: string, viewerEmail: string) {
    const turns = await withTenant(this.db, tenantContext, async (trx) => {
      const linhas = await trx
        .selectFrom("ai_analysis_turns")
        .select(["role", "content", "created_at as createdAt"])
        .where("thread_id", "=", threadId)
        .orderBy("created_at", "desc")
        .limit(HISTORY_WINDOW)
        .execute();
      const pode = await leituraPelaCarteira(trx, viewerEmail);
      return linhas.filter((l) => pode(l.content, l.createdAt, l.role === "assistant"));
    });
    return turns.reverse().map((turn) => ({
      role: turn.role as "user" | "assistant",
      content: turn.content.slice(0, MESSAGE_MAX_CHARS),
    }));
  }
}
