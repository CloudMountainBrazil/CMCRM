import type { FastifyInstance } from "fastify";
import type { PairKeyVerifierService } from "./pair-key-verifier.service.js";

/**
 * Achado do piloto cloudflare/security-audit (15/12/2026): o parser global de
 * `application/octet-stream` (25 MB, `main.ts`) lia o corpo ANTES de qualquer handler, e a rota do
 * documento da proposta só conferia a chave do par depois. Quem não tinha chave fazia o processo
 * bufferizar 25 MB por requisição.
 *
 * Este gancho roda em `onRequest`, antes do parse do corpo: requisição octet-stream sem chave de
 * par válida é recusada ali, com o MESMO corpo de erro do contrato (`{error, message}`) e o mesmo
 * status que `PresalesInboundController.autenticar` devolveria. Com chave válida nada muda.
 */
export function registrarPortaoOctetStream(
  fastify: FastifyInstance,
  verificador: Pick<PairKeyVerifierService, "verificar">,
): void {
  fastify.addHook("onRequest", async (request, reply) => {
    const tipo = String(request.headers["content-type"] ?? "").toLowerCase();
    if (!tipo.startsWith("application/octet-stream")) return;
    const cabecalho = request.headers["x-pair-key"];
    const chave = (Array.isArray(cabecalho) ? cabecalho[0] : cabecalho) ?? "";
    const veredito = await verificador.verificar(chave);
    if (veredito.ok) return;
    return reply
      .status(veredito.status)
      .type("application/json")
      .send({ error: veredito.error, message: veredito.message });
  });
}
