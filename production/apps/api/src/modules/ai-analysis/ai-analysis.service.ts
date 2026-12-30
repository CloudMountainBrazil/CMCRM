import {
  BadRequestException,
  ForbiddenException,
  Inject,
  Injectable,
  NotFoundException,
} from "@nestjs/common";
import type { Kysely } from "kysely";
import { withTenant, type Database, type TenantContext } from "db";
import { KYSELY_DB } from "../../db/db.module.js";
import { resolveOrgWideViewer } from "../permissions/org-wide-viewer.js";
import { isOwnRowsProfile } from "../permissions/row-scope.js";
import { AiAgentsService } from "../ai-agents/ai-agents.service.js";
import { AiRunsService } from "../ai-runs/ai-runs.service.js";
import type { SaveAiAnalysisDto } from "./dto/save-ai-analysis.dto.js";
import { leituraPelaCarteira } from "../permissions/texto-da-carteira.js";

const AGENT_KEY = "analise-ia";

export interface AiReportSlice {
  key: string;
  label: string;
  value: number;
}

export interface AiReportSeries {
  key: string;
  label: string;
  points: { x: string; y: number }[];
}

export interface AiReportTable {
  columns: string[];
  rows: string[][];
}

export interface AiReportBlock {
  type: "barra" | "linha" | "pizza" | "funil" | "tabela";
  title: string;
  slices?: AiReportSlice[];
  series?: AiReportSeries[];
  table?: AiReportTable;
}

interface AiReportOutput {
  title?: string;
  summary: string;
  blocks: AiReportBlock[];
}

const SAVED_COLUMNS = [
  "ai_saved_analyses.id",
  "ai_saved_analyses.name",
  "ai_saved_analyses.prompt",
  "ai_saved_analyses.summary",
  "ai_saved_analyses.blocks",
  "ai_saved_analyses.evidence",
  "ai_saved_analyses.confidence",
  "ai_saved_analyses.ai_run_id as aiRunId",
  "ai_saved_analyses.created_by_user_id as createdByUserId",
  "creator.name as createdByName",
  "ai_saved_analyses.created_at as createdAt",
] as const;

/**
 * Dona de `ai_saved_analyses` (doc 12 §3 Fase 19, Parte B — "Inteligência - Análise de IA").
 * SISTEMA SEPARADO do motor de relatórios manual (`ReportDefinitionsService`, decisão real
 * já tomada na Fase 14 Tema 6). Reaproveita `AiAgentsService.run()` tal qual (mesmo pipeline
 * já usado pelos 8 outros agentes) para disparar o agente `analise-ia` — isso reaproveita, de
 * graça, TODO o controle de orçamento/governança de IA já real (`ai_enabled`,
 * `ai_monthly_budget_usd`/`ai_current_month_usage_usd`, checados em `runAiAgentActivity`
 * ANTES de qualquer chamada de modelo — `infra/temporal/src/activities.ts`) — nenhum
 * mecanismo novo paralelo. Leitura do resultado é via `AiRunsService.findById` diretamente
 * (não via `GET /ai-runs/:id`, que é gated por `AiGovernanceGuard` — governança de trace
 * técnico, restrita a org_admin/gestor-comercial) porque qualquer usuário que disparou uma
 * análise precisa poder acompanhá-la, mesmo padrão já usado por `AccountIntelligenceService`
 * (Fase 16) para o mesmo problema.
 */
@Injectable()
export class AiAnalysisService {
  constructor(
    @Inject(KYSELY_DB) private readonly db: Kysely<Database>,
    @Inject(AiAgentsService) private readonly aiAgents: AiAgentsService,
    @Inject(AiRunsService) private readonly aiRuns: AiRunsService,
  ) {}

  async trigger(tenantContext: TenantContext, viewerEmail: string, prompt: string) {
    return this.aiAgents.run(tenantContext, viewerEmail, AGENT_KEY, { prompt, mode: "real" });
  }

  /**
   * Achado ALTO da revisão de segurança independente (Fase 19): sem esta checagem, qualquer
   * usuário autenticado do tenant conseguia ler `output`/`evidence`/`inputSnapshot` de
   * QUALQUER execução de QUALQUER um dos 9 agentes (adivinhando/sabendo um `ai_runs.id`) —
   * `GET /ai-runs/:id` (a rota irmã, para os outros agentes) é restrita a
   * `org_admin`/`gestor-comercial` via `AiGovernanceGuard` de propósito; esta rota só existe
   * sem esse guard porque qualquer usuário que disparou uma Análise de IA precisa acompanhar
   * a PRÓPRIA execução — nunca a de outro agente. Mesma checagem que `save()` já fazia (não
   * era um padrão novo, era uma omissão real neste método).
   */
  async getRun(tenantContext: TenantContext, viewerEmail: string, id: string) {
    const run = await this.aiRuns.findById(tenantContext, id);
    if (run.agentKey !== AGENT_KEY) throw new NotFoundException("execução não encontrada");
    /**
     * **Achado MÉDIO da revisão desta fase (M1)**: a checagem parava no `agentKey`, então
     * qualquer usuário do tenant lia o `inputSnapshot` (o prompt escrito por outra pessoa), a
     * saída e o custo de qualquer análise. Era pré-existente, mas esta fase o ampliou de duas
     * formas — os ids passaram a ser fáceis de descobrir, e `provider`/`model` entraram na
     * leitura. Agora só o dono da execução (ou quem tem governança de IA) enxerga.
     */
    const viewer = await withTenant(this.db, tenantContext, async (trx) =>
      trx
        .selectFrom("users")
        .leftJoin("permission_profiles", "permission_profiles.id", "users.permission_profile_id")
        .select(["users.id", "users.role", "permission_profiles.capabilities as capabilities"])
        .where("users.email", "=", viewerEmail)
        .executeTakeFirst(),
    );
    const capabilities = Array.isArray(viewer?.capabilities)
      ? (viewer!.capabilities as string[])
      : [];
    const isOwner = run.createdByUserId !== null && run.createdByUserId === viewer?.id;
    const hasGovernance = viewer?.role === "org_admin" || capabilities.includes("ai.governance");
    if (!isOwner && !hasGovernance) throw new NotFoundException("execução não encontrada");
    const pode = await withTenant(this.db, tenantContext, (trx) =>
      leituraPelaCarteira(trx, viewerEmail),
    );
    const texto = JSON.stringify([run.inputSnapshot, run.output, run.evidence, run.errorMessage]);
    if (!pode(texto, run.createdAt, run.output !== null)) {
      throw new NotFoundException("execução não encontrada");
    }
    return run;
  }

  async save(tenantContext: TenantContext, viewerEmail: string, dto: SaveAiAnalysisDto) {
    const run = await this.aiRuns.findById(tenantContext, dto.runId);
    if (run.agentKey !== AGENT_KEY)
      throw new BadRequestException("execução informada não é da Análise de IA");
    // Salvar copia o conteúdo: mesma regra de leitura da execução (dono ou governança de IA).
    await this.getRun(tenantContext, viewerEmail, dto.runId);
    if (run.status !== "concluido")
      throw new BadRequestException(`análise ainda não concluída (status atual: ${run.status})`);

    const output = run.output as AiReportOutput | null;
    if (!output || !Array.isArray(output.blocks) || output.blocks.length === 0) {
      throw new BadRequestException("execução concluída sem blocos de análise reais");
    }
    const prompt = (run.inputSnapshot as { prompt?: string } | null)?.prompt ?? "";

    return withTenant(this.db, tenantContext, async (trx) => {
      const actor = await trx
        .selectFrom("users")
        .select(["id"])
        .where("email", "=", viewerEmail)
        .executeTakeFirst();
      const inserted = await trx
        .insertInto("ai_saved_analyses")
        .values({
          organization_id: tenantContext.organizationId,
          created_by_user_id: actor?.id ?? null,
          ai_run_id: run.id,
          name: dto.name,
          prompt,
          summary: output.summary,
          blocks: JSON.stringify(output.blocks),
          evidence: run.evidence ?? null,
          confidence: run.confidence ?? null,
        })
        .returning(["id"])
        .executeTakeFirstOrThrow();

      return trx
        .selectFrom("ai_saved_analyses")
        .leftJoin("users as creator", "creator.id", "ai_saved_analyses.created_by_user_id")
        .select(SAVED_COLUMNS)
        .where("ai_saved_analyses.id", "=", inserted.id)
        .executeTakeFirstOrThrow();
    });
  }

  /** Só o autor e quem vê a organização (mesmo critério do recorte de carteira). */
  async list(tenantContext: TenantContext, viewerEmail: string) {
    return withTenant(this.db, tenantContext, async (trx) => {
      const viewer = await resolveOrgWideViewer(trx, viewerEmail);
      const pode = await leituraPelaCarteira(trx, viewerEmail);
      const linhas = await trx
        .selectFrom("ai_saved_analyses")
        .leftJoin("users as creator", "creator.id", "ai_saved_analyses.created_by_user_id")
        .select(SAVED_COLUMNS)
        .orderBy("ai_saved_analyses.created_at", "desc")
        .$if(viewer.restricted, (qb) =>
          qb.where("ai_saved_analyses.created_by_user_id", "=", viewer.userId),
        )
        .execute();
      return linhas.filter((l) => pode(JSON.stringify(l), l.createdAt, true));
    });
  }

  async getSaved(tenantContext: TenantContext, viewerEmail: string, id: string) {
    const row = await withTenant(this.db, tenantContext, async (trx) => {
      const viewer = await resolveOrgWideViewer(trx, viewerEmail);
      return trx
        .selectFrom("ai_saved_analyses")
        .leftJoin("users as creator", "creator.id", "ai_saved_analyses.created_by_user_id")
        .select(SAVED_COLUMNS)
        .where("ai_saved_analyses.id", "=", id)
        .$if(viewer.restricted, (qb) =>
          qb.where("ai_saved_analyses.created_by_user_id", "=", viewer.userId),
        )
        .executeTakeFirst()
        .then(async (linha) => {
          if (!linha) return linha;
          const pode = await leituraPelaCarteira(trx, viewerEmail);
          return pode(JSON.stringify(linha), linha.createdAt, true) ? linha : undefined;
        });
    });
    if (!row) throw new NotFoundException("análise salva não encontrada");
    return row;
  }

  /**
   * Mesma correção de segurança aplicada a `ReportDefinitionsService.remove` (Fase 19,
   * revisão pós-implementação): remoção restrita a quem salvou a análise ou a
   * Administrador/Executivo Comercial — antes, qualquer usuário autenticado podia apagar a
   * análise salva por outro.
   */
  async removeSaved(tenantContext: TenantContext, viewerEmail: string, id: string) {
    return withTenant(this.db, tenantContext, async (trx) => {
      const saved = await trx
        .selectFrom("ai_saved_analyses")
        .select(["created_by_user_id as createdByUserId"])
        .where("id", "=", id)
        .executeTakeFirst();
      if (!saved) throw new NotFoundException("análise salva não encontrada");

      const actor = await trx
        .selectFrom("users")
        .leftJoin("permission_profiles", "permission_profiles.id", "users.permission_profile_id")
        .select(["users.id", "users.role", "permission_profiles.slug as profileSlug"])
        .where("users.email", "=", viewerEmail)
        .executeTakeFirst();
      const isOwner = actor?.id != null && saved.createdByUserId === actor.id;
      // CRM-B2: Executivo e Visualizador só mexem no PRÓPRIO; o alheio responde 404, igual ao inexistente.
      if (!isOwner && actor && isOwnRowsProfile(actor)) {
        throw new NotFoundException("análise salva não encontrada");
      }
      const isAdmin = actor?.role === "org_admin" || actor?.profileSlug === "executivo-comercial";
      if (!isOwner && !isAdmin) {
        throw new ForbiddenException(
          "remoção restrita a quem salvou a análise ou a Administrador/Executivo Comercial",
        );
      }

      const deleted = await trx
        .deleteFrom("ai_saved_analyses")
        .where("id", "=", id)
        .returning(["id"])
        .executeTakeFirst();
      if (!deleted) throw new NotFoundException("análise salva não encontrada");
    });
  }
}
