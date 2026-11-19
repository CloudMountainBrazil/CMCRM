import { Injectable, Logger } from "@nestjs/common";

/**
 * Gancho de invalidação do JWKS do CMIaM, chamado por R18 `jwks_changed` (doc 03 §8, R18).
 *
 * O cache e a busca do JWKS (P02) entram com o login único (M3-1), que registra aqui a sua
 * implementação no lugar do no-op. Até lá o aviso é aceito, a chamada fica REGISTRADA no log
 * (organização, nunca o corpo) e nada mais acontece: o aviso nunca carrega chave, então ignorá-lo
 * só atrasa a busca do JWKS, não muda dado algum.
 */
export const CMIAM_JWKS_INVALIDATION = Symbol("CMIAM_JWKS_INVALIDATION");

export interface CmiamJwksInvalidation {
  /** Descarta o JWKS em cache da organização. Roda em segundo plano; falha não muda a resposta de R18. */
  invalidate(organizationId: string): void | Promise<void>;
}

@Injectable()
export class NoopCmiamJwksInvalidation implements CmiamJwksInvalidation {
  private readonly logger = new Logger("CmiamJwksInvalidation");

  invalidate(organizationId: string): void {
    this.logger.log(
      `jwks_changed aceito para a organização ${organizationId}; gancho de invalidação ainda não ligado (M3-1), nada a fazer`,
    );
  }
}
