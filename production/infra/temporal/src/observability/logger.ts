import { installConsoleRedaction, redactPinoArgs } from "integrations-security/redaction";
import pino from "pino";

/**
 * Fase 6, item 1/6 (doc 10 §3): logger estruturado leve do worker Temporal -- não é
 * `apps/api` (fora do escopo literal do item 1, que é sobre Nest/Fastify), mas os MESMOS
 * campos mínimos do programa fazem sentido aqui e alimentam o painel "filas/jobs
 * Temporal" do Grafana (item 6) com dado real: `service`/`level`/`timestamp` sempre,
 * `workflow`/`activity`/`organization_id`/`duration_ms` quando aplicável. Mesma
 * redaction por allowlist do `apps/api` (nunca token/segredo/corpo de payload de
 * integração inteiro).
 */
// O worker tem `console.*` espalhado (IMAP, agenda, purga): mesma máscara do pino.
installConsoleRedaction();

const isProd = process.env.NODE_ENV === "production";
const level = process.env.LOG_LEVEL ?? "info";
const logFilePath = process.env.LOG_FILE_PATH;

const targets = [
  isProd
    ? { target: "pino/file", options: { destination: 1 }, level }
    : { target: "pino-pretty", options: { singleLine: true, translateTime: "HH:MM:ss.l" }, level },
  ...(logFilePath
    ? [{ target: "pino/file", options: { destination: logFilePath, mkdir: true }, level }]
    : []),
];

export const logger = pino({
  level,
  base: { service: "cmcrm-temporal-worker" },
  hooks: { logMethod: redactPinoArgs },
  redact: {
    paths: [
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
  transport: { targets },
});
