/**
 * Gancho de invalidação do JWKS do CMIaM, chamado por R18 `jwks_changed` (doc 03 §8, R18).
 *
 * Quem implementa é o `CmiamOidcService` (módulo `cmiam-login`), que fornece este token com
 * `useExisting`. O aviso nunca carrega chave: ignorá-lo só atrasaria a busca do JWKS, não mudaria
 * dado algum.
 */
export const CMIAM_JWKS_INVALIDATION = Symbol("CMIAM_JWKS_INVALIDATION");

export interface CmiamJwksInvalidation {
  /** Descarta o JWKS em cache da organização. Roda em segundo plano; falha não muda a resposta de R18. */
  invalidate(organizationId: string): void | Promise<void>;
}
