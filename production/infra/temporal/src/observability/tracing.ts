// Fase 6, item 2 (doc 10 §3): OpenTelemetry SDK do worker Temporal -- processo SEPARADO
// de `apps/api` (mesmo host, PID diferente, sem hot-reload -- restart manual é
// obrigatório depois de qualquer mudança neste arquivo/no worker, mesmo procedimento
// documentado no prompt da fase). Cobre principalmente as chamadas HTTP de saída reais
// das integrações externas (`google-adapter.ts`/`microsoft-adapter.ts`/
// `openai-whisper.ts`/WhatsApp Cloud API) via a mesma auto-instrumentação HTTP do
// `apps/api` -- cada chamada de saída vira um span próprio, exportado ao mesmo OTel
// Collector (item 3). `service.name` diferente (`cmcrm-temporal-worker`) distingue as
// duas origens no mesmo backend Tempo/Grafana.
//
// ADITIVO E DESATIVÁVEL, mesmo princípio de `apps/api/src/observability/tracing.ts`:
// `OTEL_SDK_DISABLED=true` pula o `sdk.start()` inteiro.
import { getNodeAutoInstrumentations } from "@opentelemetry/auto-instrumentations-node";
import { OTLPMetricExporter } from "@opentelemetry/exporter-metrics-otlp-http";
import { OTLPTraceExporter } from "@opentelemetry/exporter-trace-otlp-http";
import { resourceFromAttributes } from "@opentelemetry/resources";
import { NodeSDK } from "@opentelemetry/sdk-node";
import { PeriodicExportingMetricReader } from "@opentelemetry/sdk-metrics";
import { ATTR_SERVICE_NAME, ATTR_SERVICE_VERSION } from "@opentelemetry/semantic-conventions";
import { redactingSpanExporter } from "integrations-security/redaction";

const SERVICE_NAME = "cmcrm-temporal-worker";

function startSdk(): NodeSDK | undefined {
  if (process.env.OTEL_SDK_DISABLED === "true") return undefined;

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
        "@opentelemetry/instrumentation-fs": { enabled: false },
      }),
    ],
  });

  sdk.start();
  return sdk;
}

const sdk = startSdk();

for (const signal of ["SIGTERM", "SIGINT"] as const) {
  process.on(signal, () => {
    void sdk
      ?.shutdown()
      .catch((err) => console.error("[tracing] erro ao desligar OTel SDK", err))
      .finally(() => process.exit(0));
  });
}
