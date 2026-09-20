/**
 * Fase 6, item 2 (doc 10 §3): propagação de trace ponta a ponta `apps/web` -> `apps/api`
 * via header W3C `traceparent` -- sem precisar do SDK completo do OpenTelemetry no
 * browser (custo/complexidade desproporcional só para gerar um header): a
 * auto-instrumentação HTTP/Fastify do OTel SDK do lado da API (`apps/api/src/
 * observability/tracing.ts`) já extrai `traceparent` de entrada via o propagador W3C
 * padrão e continua o trace como filho -- só precisamos gerar um `trace-id`/`parent-id`
 * válidos aqui.
 *
 * Formato: `00-<32 hex trace-id>-<16 hex parent-id>-01` (versão 00, flags 01 = sampled).
 */
export function generateTraceparent(): string {
  const traceId = randomHex(32);
  const spanId = randomHex(16);
  return `00-${traceId}-${spanId}-01`;
}

function randomHex(length: number): string {
  const bytes = new Uint8Array(length / 2);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
}

/**
 * `request_id` gerado no cliente -- eco pelo header `x-request-id` (mesmo campo lido por
 * `genReqId` em `apps/api/src/main.ts`, item 1/4). Reaproveitado pela API quando presente,
 * em vez de gerar um UUID novo -- permite ao usuário reportar um erro citando o mesmo id
 * que apareceria em qualquer log de rede do navegador.
 *
 * `crypto.randomUUID` só existe em contexto seguro (HTTPS ou `localhost`); medido numa
 * instalação real, servida por IP em HTTP puro, o método some e chamá-lo direto derruba a
 * tela inteira (chamada no `beforeLoad` de rota). Este id não precisa da garantia
 * criptográfica do UUID v4 -- só precisa ser único o bastante para correlacionar
 * requisições no log -- então quando o método não existe caímos para `randomHex`, que já
 * usamos acima e não depende de contexto seguro.
 */
export function generateRequestId(): string {
  if (typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  return randomHex(32);
}
