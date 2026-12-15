import { createHash } from "node:crypto";
import { sql, type Transaction } from "kysely";
import type { Database } from "db";

/**
 * F3 do doc 16 — a idempotência das escritas da porta de entrada.
 *
 * O contrato declara `Idempotency-Key` **obrigatória** nos dois caminhos de escrita, e sem esta
 * camada a declaração seria decorativa: o PreSales tem fila e retentativa próprias, como a nossa
 * tem, e uma reentrega duplicaria evento na timeline do vendedor.
 *
 * O desenho é o mesmo que a F1 acabou tendo do outro lado, e pelo mesmo motivo — inclusive a
 * quarta correção que a revisão dela forçou: a reserva é gravada numa transação e a execução roda
 * noutra, então um processo que morresse entre as duas deixaria a chave **enterrada**, e toda
 * retentativa receberia 409 "em execução" para sempre. Passados 90 segundos, a reserva é tratada
 * como abandonada e assumida por quem chegar.
 */

export const RESERVA_ABANDONADA_MS = 90_000;

export function hashDoCorpo(corpo: unknown): string {
  // Chave por chave, na ordem em que vieram: o corpo é comparado como o outro lado o mandou. Não
  // é canonicalização — é a mesma serialização repetida, que é o que a retentativa reenvia.
  return createHash("sha256")
    .update(JSON.stringify(corpo ?? null))
    .digest("hex");
}

export type ResultadoDaReserva =
  | { tipo: "reservada" }
  | { tipo: "repetida"; status: number; corpo: unknown }
  | { tipo: "em_execucao" }
  | { tipo: "conflito" };

/**
 * Tenta reservar a chave para este corpo.
 *
 * Quatro respostas, e cada uma vira um comportamento diferente na porta:
 * - `reservada`: é a primeira vez, execute;
 * - `repetida`: mesma chave, mesmo corpo, já respondido — devolva a MESMA resposta;
 * - `em_execucao`: mesma chave, mesmo corpo, ainda rodando — 409, tente de novo;
 * - `conflito`: mesma chave, corpo diferente — 409, e este é erro de integração de verdade.
 */
export async function reservarIdempotencia(
  trx: Transaction<Database>,
  organizationId: string,
  scope: string,
  chave: string,
  hash: string,
): Promise<ResultadoDaReserva> {
  // INSERT ... ON CONFLICT DO NOTHING em vez de SELECT-depois-INSERT: duas primeiras chamadas
  // simultâneas passavam as duas pelo SELECT vazio e a segunda estourava a unique
  // (SQLSTATE 23505), que ABORTA a transação do `withTenant` — não dá para capturar e reler.
  // Com DO NOTHING a transação segue sã: a perdedora espera o commit da vencedora, não recebe
  // linha, e relê (READ COMMITTED enxerga a linha já commitada) caindo nos ramos de baixo.
  // A releitura vazia só ocorre se a linha foi solta entre os dois passos; tenta de novo.
  let existente:
    | {
        id: string;
        request_hash: string;
        state: string;
        status_code: number | null;
        response: unknown;
        created_at: unknown;
      }
    | undefined;
  for (let tentativa = 0; tentativa < 3 && !existente; tentativa++) {
    const inserida = await trx
      .insertInto("presales_inbound_idempotency")
      .values({
        organization_id: organizationId,
        scope,
        idempotency_key: chave,
        request_hash: hash,
        state: "em_execucao",
      })
      .onConflict((oc) => oc.doNothing())
      .returning("id")
      .executeTakeFirst();
    if (inserida) return { tipo: "reservada" };

    existente = await trx
      .selectFrom("presales_inbound_idempotency")
      .select(["id", "request_hash", "state", "status_code", "response", "created_at"])
      .where("organization_id", "=", organizationId)
      .where("scope", "=", scope)
      .where("idempotency_key", "=", chave)
      .executeTakeFirst();
  }
  if (!existente) return { tipo: "em_execucao" };

  if (existente.request_hash !== hash) return { tipo: "conflito" };

  if (existente.state === "concluida") {
    return {
      tipo: "repetida",
      status: existente.status_code ?? 200,
      corpo: existente.response ?? null,
    };
  }

  const idadeMs = Date.now() - new Date(existente.created_at as unknown as string).getTime();
  if (idadeMs < RESERVA_ABANDONADA_MS) return { tipo: "em_execucao" };

  // Abandonada: quem a reservou não voltou. Reassumida com o carimbo de agora, para que a
  // próxima retentativa tenha a mesma janela de 90 segundos e não uma herdada.
  // Atômica (piloto cloudflare, 15/12/2026): a condição de idade vai no próprio UPDATE. Duas
  // retentativas simultâneas sobre a mesma reserva abandonada disputam a mesma linha; a segunda
  // enxerga o carimbo novo da primeira, atualiza zero linhas e responde "em execução".
  const reassumida = await trx
    .updateTable("presales_inbound_idempotency")
    .set({ created_at: new Date().toISOString(), state: "em_execucao" })
    .where("id", "=", existente.id)
    .where("state", "=", "em_execucao")
    .where(sql<boolean>`created_at < now() - (${RESERVA_ABANDONADA_MS} * interval '1 millisecond')`)
    .returning("id")
    .executeTakeFirst();
  if (!reassumida) return { tipo: "em_execucao" };
  return { tipo: "reservada" };
}

export async function concluirIdempotencia(
  trx: Transaction<Database>,
  organizationId: string,
  scope: string,
  chave: string,
  status: number,
  corpo: unknown,
): Promise<void> {
  await trx
    .updateTable("presales_inbound_idempotency")
    .set({
      state: "concluida",
      status_code: status,
      response: JSON.stringify(corpo ?? null),
      completed_at: new Date().toISOString(),
    })
    .where("organization_id", "=", organizationId)
    .where("scope", "=", scope)
    .where("idempotency_key", "=", chave)
    .execute();
}

/**
 * Solta a reserva de uma execução que falhou por erro do servidor.
 *
 * Sem isto, um 500 transitório prenderia a chave por 90 segundos e o outro lado receberia 409 em
 * vez de poder tentar de novo na hora — transformando uma falha momentânea em minuto e meio de
 * porta fechada para aquela mensagem.
 */
export async function soltarIdempotencia(
  trx: Transaction<Database>,
  organizationId: string,
  scope: string,
  chave: string,
): Promise<void> {
  await trx
    .deleteFrom("presales_inbound_idempotency")
    .where("organization_id", "=", organizationId)
    .where("scope", "=", scope)
    .where("idempotency_key", "=", chave)
    .where("state", "=", "em_execucao")
    .execute();
}
