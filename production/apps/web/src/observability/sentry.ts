import {
  redactData,
  redactErrorEvent,
} from "../../../../packages/integrations-security/src/redaction";
import * as Sentry from "@sentry/react";

/**
 * Fase 6, item 5 (doc 10 §3): error tracking do frontend via GlitchTip (mesmo backend
 * self-hostado do `apps/api`, SDK compatível com Sentry). Aditivo e desativável:
 * `VITE_GLITCHTIP_DSN` vazio/ausente = `Sentry.init()` nunca é chamado.
 */
export function initSentry(): void {
  const dsn = import.meta.env.VITE_GLITCHTIP_DSN as string | undefined;
  if (!dsn) return;

  Sentry.init({
    dsn,
    environment: import.meta.env.MODE,
    release: (import.meta.env.VITE_GIT_COMMIT_SHA as string | undefined) ?? "unknown",
    // Tracing de performance do frontend fica fora de escopo desta fase (item 2 cobre
    // só o lado servidor); aqui é só error tracking com agrupamento/fingerprint.
    tracesSampleRate: 0,
    // Mesma máscara da API: o retorno do login traz `code` e `state` na URL.
    beforeSend: (event) => redactErrorEvent(event),
    beforeBreadcrumb: (breadcrumb) => redactData(breadcrumb),
  });
}
