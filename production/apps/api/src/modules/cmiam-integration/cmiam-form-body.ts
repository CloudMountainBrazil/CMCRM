import type { FastifyInstance } from "fastify";

/**
 * F3 do CMIaM, M3-2 — a recusa de JSON no `POST /auth/cmiam/backchannel-logout`.
 *
 * O CMIaM entrega o `logout_token` como `application/x-www-form-urlencoded` (OIDC Back-Channel
 * Logout 1.0 §2.5) e o contrato do produto recusa tudo o mais, JSON incluso, com 415. O formulário
 * NÃO precisa de parser novo: o `FastifyAdapter` do Nest já registra o de `x-www-form-urlencoded`
 * em `init()` (e, com `rawBody: true`, guarda os bytes crus em `request.rawBody`).
 *
 * O que o Nest não faz sozinho é recusar ANTES do parse: JSON malformado nessa rota viraria 400 do
 * parser de JSON antes de qualquer handler, e JSON bem formado chegaria ao handler. O hook
 * `onRequest` recusa com 415 o que não é o formulário, na borda, antes de qualquer corpo ser lido.
 *
 * Registrar depois de `NestFactory.create` e antes de `listen()` (os testes: depois de `init()` e
 * antes de `ready()`) — hook adicionado com o servidor já pronto é recusado pelo Fastify.
 */
const FORM = "application/x-www-form-urlencoded";
export const CMIAM_BACKCHANNEL_PATH = /\/auth\/cmiam\/backchannel-logout\/?(\?.*)?$/;

export function registerCmiamBackchannelMediaType(fastify: FastifyInstance): void {
  fastify.addHook("onRequest", async (request, reply) => {
    if (request.method !== "POST" || !CMIAM_BACKCHANNEL_PATH.test(request.url)) return undefined;
    const type = (request.headers["content-type"] ?? "").split(";")[0]?.trim().toLowerCase();
    if (type === FORM) return undefined;
    return reply
      .code(415)
      .header("Cache-Control", "no-store")
      .send({ error: "unsupported_media_type" });
  });
}
