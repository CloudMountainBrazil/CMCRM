import { createHash } from "node:crypto";
import {
  BadRequestException,
  ConflictException,
  UnprocessableEntityException,
} from "@nestjs/common";
import { isUUID } from "class-validator";
import type { Transaction } from "kysely";
import type { Database } from "db";
import type { ProjectSheet } from "./presales-sheet.js";

/**
 * R2-05: cada envio ao CMPCP nasce de UMA confirmação. A mesma confirmação repetida (dois
 * cliques, resposta perdida, segunda aba) devolve a demanda já criada; um envio novo exige uma
 * prévia aberta depois do último.
 */
export interface Confirmacao {
  sheet: ProjectSheet;
  objective?: string;
  marginPercent?: number;
  documentIds?: string[];
  documentHashes?: Record<string, string>;
  /** Gerada pela tela ao abrir a prévia. */
  clientRequestId?: string;
  /** A sequência da última demanda que a prévia mostrava (0 = nenhuma). */
  baseSequence?: number;
}

export function validarConfirmacao(corpo: Confirmacao): {
  requestId: string;
  baseSequence: number;
  digest: string;
} {
  const { clientRequestId, baseSequence } = corpo;
  if (
    typeof clientRequestId !== "string" ||
    !isUUID(clientRequestId) ||
    !Number.isInteger(baseSequence)
  ) {
    throw new BadRequestException(
      "o pedido veio sem a confirmação: abra o envio de novo, confira e confirme",
    );
  }
  if (!Array.isArray(corpo.documentIds)) {
    throw new UnprocessableEntityException(
      "a escolha dos arquivos não veio no pedido: marque o que vai (ou nenhum) e envie de novo",
    );
  }
  const dados = [
    Object.entries(corpo.sheet)
      .filter(([, v]) => v !== undefined)
      .sort(([a], [b]) => a.localeCompare(b)),
    corpo.objective ?? null,
    corpo.marginPercent ?? null,
    [...corpo.documentIds].sort().map((id) => [id, corpo.documentHashes?.[id] ?? null]),
  ];
  return {
    requestId: clientRequestId,
    baseSequence: baseSequence as number,
    digest: createHash("sha256").update(JSON.stringify(dados)).digest("hex"),
  };
}

export interface DemandaJaConfirmada {
  id: string;
  demandRef: string;
  sequence: number;
  pendente: boolean;
}

/**
 * Procura a demanda que esta confirmação já criou. `ultima` é a sequência mais alta da
 * oportunidade, para quem vai criar a próxima. Para valer contra concorrência, quem cria chama
 * isto com a linha da oportunidade travada (`for update`).
 */
export async function procurarConfirmacao(
  trx: Transaction<Database>,
  viewerEmail: string,
  opportunityId: string,
  confirmacao: { requestId: string; baseSequence: number; digest: string },
): Promise<{ existente: DemandaJaConfirmada | null; ultima: number }> {
  const autor = await trx
    .selectFrom("users")
    .select("id")
    .where("email", "=", viewerEmail)
    .executeTakeFirst();
  const demandas = await trx
    .selectFrom("presales_demands")
    .select([
      "id",
      "demand_ref",
      "sequence",
      "delivery_status",
      "discarded_at",
      "sent_by_user_id",
      "client_request_id",
      "confirmation_digest",
    ])
    .where("opportunity_id", "=", opportunityId)
    .orderBy("sequence", "desc")
    .execute();
  const ultima = demandas[0]?.sequence ?? 0;
  const mesmaChave = demandas.find(
    (d) => d.sent_by_user_id === autor?.id && d.client_request_id === confirmacao.requestId,
  );
  if (mesmaChave && mesmaChave.confirmation_digest !== confirmacao.digest) {
    throw new ConflictException(
      "esta confirmação já foi usada com outros dados: abra o envio de novo e confira",
    );
  }
  // Outra aba (chave diferente), aberta antes do envio, com o mesmo conteúdo.
  const achada =
    mesmaChave ??
    (ultima !== confirmacao.baseSequence && demandas[0]?.confirmation_digest === confirmacao.digest
      ? demandas[0]
      : undefined);
  if (achada && !achada.discarded_at) {
    return {
      ultima,
      existente: {
        id: achada.id,
        demandRef: achada.demand_ref,
        sequence: achada.sequence,
        pendente: achada.delivery_status === "pendente",
      },
    };
  }
  if (achada || ultima !== confirmacao.baseSequence) {
    throw new ConflictException(
      "houve outro envio nesta oportunidade depois que você abriu a prévia: abra o envio de novo e confira",
    );
  }
  return { existente: null, ultima };
}
