import type { Context as ActivityContext } from "@temporalio/activity";
import type {
  ActivityExecuteInput,
  ActivityInboundCallsInterceptor,
  ActivityInterceptorsFactory,
  Next,
} from "@temporalio/worker";
import { logger } from "./logger.js";

/**
 * Fase 6, item 1/6 (doc 10 §3): 1 interceptor genérico cobre TODA activity real do
 * worker (`infra/temporal/src/activities.ts`, ~25 funções) sem precisar tocar em cada
 * uma individualmente -- log estruturado de início/fim/erro + `duration_ms`, mesmos
 * campos mínimos do programa. Alimenta o painel "filas/jobs Temporal" do Grafana (item
 * 6) com dado real (nome da activity, duração, taxa de erro) sem esperar uma
 * instrumentação manual espalhada pelo arquivo inteiro de activities.
 *
 * NUNCA loga `input.args` (poderia conter dado de tenant/PII) -- só metadado
 * (nome da activity, workflow/run id, tentativa, duração), mesmo princípio de
 * allowlist do `apps/api`.
 */
class ActivityLoggingInterceptor implements ActivityInboundCallsInterceptor {
  constructor(private readonly ctx: ActivityContext) {}

  async execute(
    input: ActivityExecuteInput,
    next: Next<ActivityInboundCallsInterceptor, "execute">,
  ): Promise<unknown> {
    const info = this.ctx.info;
    const fields = {
      activity: info.activityType,
      workflow_id: info.workflowExecution?.workflowId,
      run_id: info.workflowExecution?.runId,
      attempt: info.attempt,
    };
    const startedAt = Date.now();
    logger.info(fields, "activity iniciada");
    try {
      const result = await next(input);
      logger.info({ ...fields, duration_ms: Date.now() - startedAt }, "activity concluída");
      return result;
    } catch (err) {
      logger.error(
        {
          ...fields,
          duration_ms: Date.now() - startedAt,
          err: err instanceof Error ? err.stack : String(err),
        },
        "activity falhou",
      );
      throw err;
    }
  }
}

export const activityLoggingInterceptor: ActivityInterceptorsFactory = (ctx) => ({
  inbound: new ActivityLoggingInterceptor(ctx),
});
