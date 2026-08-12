import { trace } from "@opentelemetry/api";

/**
 * Fase 6, item 2/4 (doc 10 §3): `trace_id` do span HTTP ativo no momento da chamada
 * (auto-instrumentação Fastify/http do OTel SDK, `tracing.ts`, já cria esse span ANTES do
 * pipeline do Nest — Guards incluídos — então está disponível já em `JwtAuthGuard`, de
 * onde `TenantContext.traceId` é propagado para o resto da pilha). Retorna `undefined` sem
 * erro se `OTEL_SDK_DISABLED=true` (nenhum span real registrado).
 */
export function getCurrentTraceId(): string | undefined {
  return trace.getActiveSpan()?.spanContext().traceId;
}
