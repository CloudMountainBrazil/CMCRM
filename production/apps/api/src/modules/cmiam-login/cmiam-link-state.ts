import { Inject, Injectable } from "@nestjs/common";
import type { Kysely } from "kysely";
import { LINK_STATES, startMode, verifierOpen, type LinkState } from "@cmiam/product-sdk";
import { withTenant, type Database } from "db";
import { KYSELY_DB } from "../../db/db.module.js";

/**
 * O que o `start` precisa saber do estado da ligação com o CMIaM (doc 01 §4 passo 2; doc 02 §3.3).
 *
 *   `available`   — `NORMAL`, `DEGRADING` ou `RECOVERING`: devolve `redirect`.
 *   `contingency` — `CONTINGENCY`, `DECLARED` ou `SERVICE_REFUSED`: devolve `contingency`.
 *   `anomaly`     — `ANOMALY`: devolve `unavailable`.
 *
 * O provider real é `CmiamLinkStateService`, que lê `iam_link_state` (migration 0128), mantido pelo
 * sondador do bloco C (`cmiam-contingency`). `LigacaoSempreDisponivel` ficou só para teste que não
 * quer o banco.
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

/** Tradução do `mode` do SDK (`startMode`) para o vocabulário do `start`. */
export function estadoDoStart(estado: LinkState): EstadoDaLigacao {
  const modo = startMode(estado);
  if (modo === "contingency") return "contingency";
  return modo === "unavailable" ? "anomaly" : "available";
}

/**
 * Lê o estado da ligação (`iam_link_state`). Linha ausente vale `NORMAL`; `state` fora do conjunto
 * do SDK é dado de fora do código e LANÇA (quem chama falha fechado).
 */
export async function lerEstadoDaLigacao(
  db: Kysely<Database>,
  organizationId: string,
): Promise<LinkState> {
  const linha = await withTenant(db, { organizationId }, (trx) =>
    trx
      .selectFrom("iam_link_state")
      .select("state")
      .where("organization_id", "=", organizationId)
      .executeTakeFirst(),
  );
  if (!linha) return "NORMAL";
  if (!(LINK_STATES as readonly string[]).includes(linha.state)) {
    throw new Error(`iam_link_state.state inválido: ${linha.state}`);
  }
  return linha.state as LinkState;
}

/**
 * Leitor de `iam_link_state`. Linha ausente vale `NORMAL` (organização nunca sondada). Valor de
 * `state` fora do conjunto do SDK é dado de fora do código: lança, e quem chama falha FECHADO (o
 * `start` vira 500, nunca `redirect` nem verificador aberto por engano).
 */
@Injectable()
export class CmiamLinkStateService implements CmiamLinkStateReader {
  constructor(@Inject(KYSELY_DB) private readonly db: Kysely<Database>) {}

  estado(organizationId: string): Promise<LinkState> {
    return lerEstadoDaLigacao(this.db, organizationId);
  }

  async ler(organizationId: string): Promise<EstadoDaLigacao> {
    return estadoDoStart(await this.estado(organizationId));
  }

  /**
   * O verificador (R17, login de contingência) só é aceito em `CONTINGENCY`, `DECLARED` e
   * `SERVICE_REFUSED` (doc 02 §3.3, I1). `ANOMALY` NUNCA abre: falha de integridade não mantém a
   * contingência aberta. É a ÚNICA pergunta que o login por verificador faz sobre o estado.
   */
  async verificadorAberto(organizationId: string): Promise<boolean> {
    return verifierOpen(await this.estado(organizationId));
  }
}
