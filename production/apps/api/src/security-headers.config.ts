import type { FastifyHelmetOptions } from "@fastify/helmet";

/**
 * CMCRM-P3-004 (Fase 3, segurança — Alto): extraído para arquivo próprio (achado da
 * revisão adversarial independente) para que `main.ts` (bootstrap real) e o teste de
 * regressão (`security-headers.spec.ts`) usem literalmente A MESMA configuração — antes,
 * o teste registrava sua própria cópia do objeto de opções, então uma edição futura em
 * `main.ts` que removesse/alterasse o helmet não seria pega pelo teste.
 */
export const SECURITY_HEADERS_OPTIONS: FastifyHelmetOptions = {
  contentSecurityPolicy: false,
  crossOriginResourcePolicy: { policy: "same-site" },
};
