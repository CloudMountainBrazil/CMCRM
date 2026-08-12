import { Module } from "@nestjs/common";
import { ConfigModule, ConfigService } from "@nestjs/config";
import { trace } from "@opentelemetry/api";
import { LoggerModule as PinoLoggerModule } from "nestjs-pino";

/**
 * Fase 6 (doc 10 §3): logs estruturados via pino, integração nativa com Fastify
 * (`nestjs-pino` usa `pino-http` internamente, plugado direto no request/response do
 * adapter Fastify — evita reescrever um interceptor manual de log por rota). Campos
 * mínimos do programa em toda linha de log de requisição: `time`(timestamp)/`level`/
 * `service`/`request_id`/`trace_id`(quando OTel ativo, item 2)/`route`/`method`/
 * `status_code`/`duration_ms`.
 *
 * Redaction OBRIGATÓRIA por padrão, não por exceção (decisão do programa, não uma
 * preferência desta fase): os serializers de `req`/`res` abaixo são uma ALLOWLIST — só os
 * campos explicitamente listados chegam ao log, nunca o objeto de request/response inteiro.
 * O bloco `redact` é uma segunda camada (defesa em profundidade) para o caso de algum
 * ponto do código chamar `logger.info({ algumObjeto })` com um campo sensível dentro —
 * nunca deve ser a ÚNICA proteção.
 */
@Module({
  imports: [
    ConfigModule,
    PinoLoggerModule.forRootAsync({
      imports: [ConfigModule],
      inject: [ConfigService],
      useFactory: (config: ConfigService) => {
        const isProd = config.get<string>("NODE_ENV") === "production";
        return {
          pinoHttp: {
            level: config.get<string>("LOG_LEVEL") ?? "info",
            // Constante do processo (nunca configurável por env) — distingue este serviço
            // de `cmcrm-temporal-worker` no mesmo backend Loki/Grafana (item 3/6).
            base: { service: "cmcrm-api" },
            // Achado real desta fase: sob o adapter Fastify, `genReqId` aqui NÃO tem
            // efeito -- quem gera `request.id` é a opção `genReqId` do próprio
            // `FastifyAdapter` (`main.ts`); `nestjs-pino` só herda o id já existente.
            // Mantido comentado como registro do achado (não removido silenciosamente).
            // Correlação com tracing (item 2): span ativo do OTel SDK durante o
            // request/response do Fastify — presente sempre que OTEL_SDK_DISABLED !=
            // "true". Ausente (SDK desligado) não quebra o log, só falta o campo.
            customProps: () => {
              const span = trace.getActiveSpan();
              const traceId = span?.spanContext().traceId;
              return traceId ? { trace_id: traceId } : {};
            },
            customAttributeKeys: {
              req: "request",
              res: "response",
              responseTime: "duration_ms",
              reqId: "request_id",
            },
            // Allowlist real (doc de decisões do programa: nenhum campo de request/
            // response BODY vai pro log; nem sequer os headers completos, que já
            // conteriam Authorization/Cookie). `route` usa o path de definição da rota
            // (`/companies/:id`), não a URL resolvida (evita alta cardinalidade em
            // dashboards de latência por rota).
            serializers: {
              req: (req) => ({
                method: req.method,
                route: req.routeOptions?.url ?? req.url,
              }),
              res: (res) => ({ status_code: res.statusCode }),
            },
            redact: {
              paths: [
                "request.headers",
                "response.headers",
                "*.password",
                "*.token",
                "*.accessToken",
                "*.access_token",
                "*.refreshToken",
                "*.refresh_token",
                "*.secret",
                "*.apiKey",
                "*.api_key",
                "*.clientSecret",
                "*.client_secret",
                "*.authorization",
                "*.cookie",
                "*.connectionString",
                "*.databaseUrl",
                "*.database_url",
              ],
              censor: "[REDACTED]",
            },
            // pino-pretty só em dev (nunca em produção — formato de linha única "bonito"
            // custa CPU e não é o formato que o collector/Loki espera; produção grava JSON
            // puro, igual ao resto do programa OSS/self-hostável, D5).
            transport: isProd
              ? undefined
              : {
                  target: "pino-pretty",
                  options: { singleLine: true, translateTime: "HH:MM:ss.l" },
                },
            // Rotas de infraestrutura não geram uma linha de log por poll (health check
            // de container/monitor bateria seria ruído puro em alto volume).
            autoLogging: {
              ignore: (req) => req.url === "/api/health",
            },
          },
        };
      },
    }),
  ],
  exports: [PinoLoggerModule],
})
export class ObservabilityLoggerModule {}
