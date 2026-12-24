import * as Sentry from "@sentry/node";
import { redactErrorEvent } from "integrations-security/redaction";

/**
 * Fase 6, item 5 (doc 10 §3): error tracking via GlitchTip (backend self-hostado, item 5
 * do docker compose de observabilidade) usando o SDK oficial do Sentry -- GlitchTip é
 * compatível por design com o protocolo de ingestão do Sentry (mesmo DSN/formato de
 * evento), então nenhum SDK proprietário é necessário (D5: sem lock-in).
 *
 * ADITIVO E DESATIVÁVEL: `GLITCHTIP_DSN` vazio/ausente = `Sentry.init()` nunca é chamado,
 * então toda chamada subsequente de `Sentry.captureException()`/o hook do Fastify em
 * `main.ts` vira no-op real do próprio SDK (comportamento documentado do Sentry JS quando
 * usado sem `init()`) -- não precisa de nenhum `if` espalhado pelo resto do código.
 */
export function initSentry(): void {
  const dsn = process.env.GLITCHTIP_DSN;
  if (!dsn) return;

  Sentry.init({
    dsn,
    environment: process.env.NODE_ENV ?? "development",
    // Fase 5 (doc 10 §3, D5): identifica exatamente qual commit gerou o erro -- crucial
    // para agrupamento/fingerprint por release, não só por mensagem de exceção.
    release: process.env.GIT_COMMIT_SHA ?? "unknown",
    // Tracing de performance já é feito pelo OTel SDK (item 2, backend Tempo) -- o Sentry
    // aqui é usado só como error tracker (evita dois sistemas de trace concorrentes
    // reportando a mesma requisição com semânticas diferentes).
    tracesSampleRate: 0,
    // O SDK anexa cabeçalhos, cookie, corpo e query ao evento: nada disso sai.
    beforeSend: (event) => redactErrorEvent(event),
  });
}
