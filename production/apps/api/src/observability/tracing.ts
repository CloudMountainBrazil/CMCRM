// Fase 6, item 2 (doc 10 §3): OpenTelemetry SDK -- traces HTTP/Fastify + queries de
// banco (driver `pg`, usado pelo dialect Postgres do Kysely em `packages/db`) + métricas,
// exportados via OTLP para o Collector (`production/infra/observability`, item 3).
//
// ADITIVO E DESATIVÁVEL sem novo deploy (decisão do programa, D5): `OTEL_SDK_DISABLED=true`
// pula o `sdk.start()` inteiro -- zero overhead, zero tentativa de rede, mesmo processo
// sobe normalmente sem nenhum outro código precisar saber que o SDK está desligado (o
// próprio `@opentelemetry/api` já se comporta como no-op quando nenhum SDK real está
// registrado, então `trace.getActiveSpan()` em `logger.module.ts`/`trace-propagation.ts`
// simplesmente não encontra span nenhum e o campo `trace_id` some do log, sem erro).
import { getNodeAutoInstrumentations } from "@opentelemetry/auto-instrumentations-node";
import { OTLPMetricExporter } from "@opentelemetry/exporter-metrics-otlp-http";
import { OTLPTraceExporter } from "@opentelemetry/exporter-trace-otlp-http";
import { resourceFromAttributes } from "@opentelemetry/resources";
import { NodeSDK } from "@opentelemetry/sdk-node";
import { PeriodicExportingMetricReader } from "@opentelemetry/sdk-metrics";
import { ATTR_SERVICE_NAME, ATTR_SERVICE_VERSION } from "@opentelemetry/semantic-conventions";
import { redactingSpanExporter } from "integrations-security/redaction";

const SERVICE_NAME = "cmcrm-api";

function startSdk(): NodeSDK | undefined {
  if (process.env.OTEL_SDK_DISABLED === "true") return undefined;

  // Endpoint do OTel Collector (item 3) -- default bate com a porta OTLP/HTTP exposta em
  // `infra/observability/docker-compose.yml`. Nunca hardcoded incondicionalmente: um
  // ambiente sem o collector no ar simplesmente falha exports silenciosamente em segundo
  // plano (comportamento padrão do exporter OTLP -- não derruba o processo da API).
  const endpoint = process.env.OTEL_EXPORTER_OTLP_ENDPOINT ?? "http://127.0.0.1:4318";

  const sdk = new NodeSDK({
    resource: resourceFromAttributes({
      [ATTR_SERVICE_NAME]: SERVICE_NAME,
      [ATTR_SERVICE_VERSION]: process.env.GIT_COMMIT_SHA ?? "unknown",
      "deployment.environment": process.env.NODE_ENV ?? "development",
    }),
    traceExporter: redactingSpanExporter(new OTLPTraceExporter({ url: `${endpoint}/v1/traces` })),
    metricReader: new PeriodicExportingMetricReader({
      exporter: new OTLPMetricExporter({ url: `${endpoint}/v1/metrics` }),
      exportIntervalMillis: 15_000,
    }),
    instrumentations: [
      getNodeAutoInstrumentations({
        // Ruído altíssimo (toda leitura de arquivo do runtime) sem valor de negócio.
        "@opentelemetry/instrumentation-fs": { enabled: false },
      }),
    ],
  });

  sdk.start();
  return sdk;
}

const sdk = startSdk();

// Desligamento gracioso -- garante que o último lote de spans/métricas em buffer seja
// exportado antes do processo morrer (achado comum: sem isso, o último request antes de um
// restart do processo nunca aparece no Tempo).
for (const signal of ["SIGTERM", "SIGINT"] as const) {
  process.on(signal, () => {
    void sdk
      ?.shutdown()
      .catch((err) => console.error("[tracing] erro ao desligar OTel SDK", err))
      .finally(() => process.exit(0));
  });
}
