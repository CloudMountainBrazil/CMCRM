import { Inject, Injectable } from "@nestjs/common";
import { sql, type Kysely } from "kysely";
import {
  withTenant,
  type Database,
  type TenantContext,
  diaDaOrganizacao,
  fusoDaOrganizacao,
} from "db";
import { KYSELY_DB } from "../../db/db.module.js";
import { AiAgentsService } from "../ai-agents/ai-agents.service.js";
import { AiRunsService } from "../ai-runs/ai-runs.service.js";

const AGENT_KEY = "assistente-comercial";

export interface DailyBriefingDto {
  /** As 3 linhas do dia. Vazio quando ainda não foi gerado hoje. */
  lines: string[];
  status: "sem_briefing" | "em_execucao" | "concluido" | "falha";
  generatedAt: string | null;
  runId: string | null;
  errorMessage: string | null;
}

/**
 * Briefing do dia (doc 14 §2 Fase 6, escopo 2): "3 linhas, 1 chamada/dia/usuário em cache".
 *
 * ⚠ **O "1 por dia" é garantido pelo BANCO**, não pela intenção: o índice único
 * `(organization_id, user_id, briefing_date)` da migration 0054 faz a segunda tentativa do
 * mesmo dia falhar no insert — duas abas abertas ao mesmo tempo não viram duas chamadas pagas.
 *
 * ⚠ **Não gera sozinho ao abrir a tela.** D16: a IA sugere, o usuário confirma. O bloco aparece
 * com o botão "Gerar briefing"; quem não clicar, não paga.
 */
@Injectable()
export class TodayBriefingService {
  constructor(
    @Inject(KYSELY_DB) private readonly db: Kysely<Database>,
    @Inject(AiAgentsService) private readonly agents: AiAgentsService,
    @Inject(AiRunsService) private readonly aiRuns: AiRunsService,
  ) {}

  /** Mesma sessão de tenant; existe só para deixar a intenção explícita na reserva. */
  private dbContext(tenantContext: TenantContext): TenantContext {
    return tenantContext;
  }

  /** O "hoje" do resumo é o dia da organização, o mesmo que a varredura e o worker usam. */
  private async today(tenantContext: TenantContext): Promise<string> {
    return diaDaOrganizacao(
      await withTenant(this.db, tenantContext, (trx) =>
        fusoDaOrganizacao(trx, tenantContext.organizationId),
      ),
    );
  }

  async get(tenantContext: TenantContext, userId: string): Promise<DailyBriefingDto> {
    const hoje = await this.today(tenantContext);
    const row = await withTenant(this.db, tenantContext, async (trx) =>
      trx
        .selectFrom("daily_briefings")
        .select(["id", "lines", "status", "ai_run_id as aiRunId", "updated_at as updatedAt"])
        .where("user_id", "=", userId)
        .where(sql<boolean>`briefing_date = ${hoje}::date`)
        .executeTakeFirst(),
    );
    if (!row) {
      return {
        lines: [],
        status: "sem_briefing",
        generatedAt: null,
        runId: null,
        errorMessage: null,
      };
    }

    // Ainda rodando: consolida a partir do run real antes de responder (o texto só existe lá).
    if (row.status === "em_execucao" && row.aiRunId) {
      const run = await this.aiRuns.findById(tenantContext, row.aiRunId).catch(() => null);
      if (run && run.status !== "em_execucao") {
        const lines = extractLines(run.output);
        const status = run.status === "concluido" && lines.length > 0 ? "concluido" : "falha";
        await withTenant(this.db, tenantContext, async (trx) => {
          await trx
            .updateTable("daily_briefings")
            .set({ lines: JSON.stringify(lines), status })
            .where("id", "=", row.id)
            .execute();
        });
        return {
          lines,
          status: status as DailyBriefingDto["status"],
          generatedAt: new Date(row.updatedAt).toISOString(),
          runId: row.aiRunId,
          errorMessage: run.errorMessage ?? null,
        };
      }
    }

    return {
      lines: (row.lines as string[]) ?? [],
      status: row.status as DailyBriefingDto["status"],
      generatedAt: new Date(row.updatedAt).toISOString(),
      runId: row.aiRunId,
      errorMessage: null,
    };
  }

  /**
   * Dispara a geração de hoje. **Reserva antes de gastar** — achado ALTO da revisão de
   * segurança desta fase (A3): a ordem anterior era ler, chamar o modelo e só então gravar com
   * `on conflict do nothing`. O índice único protegia a LINHA, não a CHAMADA: seis requisições
   * simultâneas do mesmo usuário produziram seis execuções pagas e uma única linha (provado ao
   * vivo). Agora o insert vem primeiro; quem não conseguiu a linha não chama o modelo.
   *
   * É o mesmo padrão de reserva atômica que a Fase 4 adotou para a cota da Econodata.
   */
  async generate(
    tenantContext: TenantContext,
    viewerEmail: string,
    userId: string,
  ): Promise<DailyBriefingDto> {
    const existing = await this.get(tenantContext, userId);
    if (existing.status !== "sem_briefing") return existing;
    const hoje = await this.today(tenantContext);

    const reserved = await withTenant(this.db, this.dbContext(tenantContext), async (trx) => {
      const inserted = await trx
        .insertInto("daily_briefings")
        .values({
          organization_id: tenantContext.organizationId,
          user_id: userId,
          briefing_date: hoje,
          lines: JSON.stringify([]),
          ai_run_id: null,
          status: "em_execucao",
        })
        .onConflict((oc) => oc.columns(["organization_id", "user_id", "briefing_date"]).doNothing())
        .returning("id")
        .executeTakeFirst();
      return inserted ?? null;
    });

    // Outra requisição ganhou a corrida: devolve o estado dela, sem gastar nada.
    if (!reserved) return this.get(tenantContext, userId);

    try {
      const run = await this.agents.run(tenantContext, viewerEmail, AGENT_KEY, {
        mode: "real",
        prompt:
          "Gere o briefing do dia deste usuário em EXATAMENTE 3 linhas curtas, em português, cada uma começando com '- '. Use as ferramentas para ler as tarefas abertas, os leads e as oportunidades REAIS dele. Linha 1: a prioridade do dia e por quê. Linha 2: o maior risco aberto. Linha 3: uma ação concreta sugerida. Se não houver dado real, diga isso na linha correspondente em vez de inventar.",
      });
      await withTenant(this.db, tenantContext, async (trx) => {
        await trx
          .updateTable("daily_briefings")
          .set({ ai_run_id: run.runId })
          .where("id", "=", reserved.id)
          .execute();
      });
      return {
        lines: [],
        status: "em_execucao",
        generatedAt: null,
        runId: run.runId,
        errorMessage: null,
      };
    } catch (err) {
      /**
       * A reserva não pode virar uma prisão: se o disparo falhou (IA desligada, orçamento
       * estourado, Temporal fora), a linha do dia é marcada como falha e **liberada** — senão o
       * usuário ficaria sem briefing até amanhã por causa de um erro transitório.
       */
      await withTenant(this.db, tenantContext, async (trx) => {
        await trx.deleteFrom("daily_briefings").where("id", "=", reserved.id).execute();
      });
      throw err;
    }
  }
}

/**
 * O agente `assistente-comercial` não tem terminal estruturado (é informativo, doc 01 §11.2):
 * a saída real é texto em `output.summary`. Recortar em linhas aqui — e não pedir JSON ao
 * modelo — evita inventar um terminal novo só para três frases.
 */
function extractLines(output: unknown): string[] {
  const summary = (output as { summary?: unknown } | null)?.summary;
  if (typeof summary !== "string") return [];
  return summary
    .split("\n")
    .map((line) => line.replace(/^[-*•]\s*/, "").trim())
    .filter((line) => line.length > 0)
    .slice(0, 3);
}
