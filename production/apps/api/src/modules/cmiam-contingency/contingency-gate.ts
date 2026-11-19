import { randomUUID } from "node:crypto";
import { Injectable } from "@nestjs/common";

/**
 * F3 do CMIaM, C-2a — o que o verificador de contingência precisa saber do ESTADO da ligação com o
 * CMIaM (CMIaM `docs/02-contingencia.md` §3.3, §5 e §11). A máquina de estados (`iam_link_state`,
 * sondador, feed P05, livro de recusas) é da C-1; este arquivo é só a INTERFACE que ela implementa,
 * trocando o provider de `CMIAM_CONTINGENCY_GATE` no módulo. O verificador não muda.
 *
 * Regra de ouro: na dúvida, FECHADO. O leitor padrão (`ContingenciaFechada`) nunca abre o
 * verificador e trata toda conta como recusada; só uma implementação real, lendo o estado durável,
 * abre alguma coisa.
 */
export const CMIAM_CONTINGENCY_GATE = Symbol("CMIAM_CONTINGENCY_GATE");

export interface CmiamContingencyGate {
  /**
   * O verificador aceita senha agora? `true` em `CONTINGENCY`, `DECLARED` e `SERVICE_REFUSED`
   * (e com a licença do CMIaM suspensa, doc 02 §3.3 D-1); `false` em `NORMAL`, `DEGRADING`,
   * `RECOVERING` e `ANOMALY`. Erro de leitura deve LANÇAR (o login falha fechado), nunca devolver `true`.
   */
  verifierOpen(organizationId: string): Promise<boolean>;

  /** Há recusa durável vigente (`iam_refusal_ledger`, sem `cleared_at`) para esta conta? */
  refusalActive(organizationId: string, localUserId: string): Promise<boolean>;

  /**
   * Registra o login de contingência bem-sucedido (evidência e `iam_contingency_event`, doc 02 §3.5
   * e §12) e devolve o `contingency_event_id`, que vira `user_sessions.contingency_event_id`.
   * `identityEpoch` é a época do verificador com que o login foi autorizado: é ela que P06 envia.
   */
  registerLogin(
    organizationId: string,
    localUserId: string,
    identityEpoch: string | number | bigint,
  ): Promise<string>;
}

/** Provider padrão enquanto a C-1 não liga o estado real: verificador fechado, toda conta recusada. */
@Injectable()
export class ContingenciaFechada implements CmiamContingencyGate {
  async verifierOpen(): Promise<boolean> {
    return false;
  }

  async refusalActive(): Promise<boolean> {
    return true;
  }

  /** Só é chamado com o verificador aberto; devolve um id novo sem persistir (a persistência é da C-1). */
  async registerLogin(): Promise<string> {
    return randomUUID();
  }
}
