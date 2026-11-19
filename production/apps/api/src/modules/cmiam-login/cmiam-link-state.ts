import { Injectable } from "@nestjs/common";

/**
 * O que o `start` precisa saber do estado da ligação com o CMIaM (doc 01 §4 passo 2; doc 02).
 *
 *   `available`   — fluxo normal: devolve `redirect`.
 *   `contingency` — `CONTINGENCY`, `DECLARED` ou `SERVICE_REFUSED`: devolve `contingency`.
 *   `anomaly`     — `ANOMALY`: devolve `unavailable`.
 *
 * A máquina de estados (`iam_link_state`, sondador, declaração manual) é a contingência do bloco C,
 * fora do corte da F3. Até ela existir o leitor padrão responde sempre `available`; quando entrar,
 * ela só troca o provider deste token e o `start` não muda.
 */
export const CMIAM_LINK_STATE = Symbol("CMIAM_LINK_STATE");

export type EstadoDaLigacao = "available" | "contingency" | "anomaly";

export interface CmiamLinkStateReader {
  ler(organizationId: string): Promise<EstadoDaLigacao>;
}

@Injectable()
export class LigacaoSempreDisponivel implements CmiamLinkStateReader {
  async ler(): Promise<EstadoDaLigacao> {
    return "available";
  }
}
