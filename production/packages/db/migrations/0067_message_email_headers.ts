import { Kysely } from "kysely";

/**
 * Fase 3 do doc 19 ("E-mail com anatomia de cliente") — migração **aditiva** (D08): colunas
 * novas POR MENSAGEM, nada removido, nada reescrito.
 *
 * O achado A05 é literal: `communications` tem um único `contact_email` para a thread inteira
 * e `communication_messages` não tem remetente, destinatário nem cópia. Quem lê um e-mail no
 * CRM não consegue responder à pergunta mais básica de qualquer cliente de e-mail — de quem
 * veio, para quem foi, quem estava em cópia. O dado sempre chegou (o `simpleParser` do
 * `imap-sync` já lê `from`/`to`/`cc`, e o envio já recebe `to`/`cc`/`bcc` no DTO): ele era
 * descartado na hora de persistir.
 *
 * Por que cada coluna existe:
 *
 * - `from_address` / `from_name` — o remetente REAL desta mensagem, não o contato da thread.
 *   A diferença aparece na primeira resposta: numa thread com `contact_email` do cliente, uma
 *   mensagem enviada por nós vinha rotulada com o contato do outro lado.
 * - `to_addresses` / `cc_addresses` / `bcc_addresses` — listas `jsonb` de
 *   `{ address, name }`, na ordem em que o e-mail as traz.
 * - `subject` — o assunto desta mensagem. `communications.subject` é fixado na criação da
 *   thread e nunca sobrescrito (Fase 12 ampliada, doc 12); o assunto de cada mensagem pode
 *   divergir dele (`Re:`, `Fwd:`, assunto trocado no meio da conversa) e é o que um cliente
 *   de e-mail mostra no cabeçalho da mensagem.
 *
 * **`null` não é lista vazia, e a distinção é o entregável.** Coluna nula significa
 * "não sabemos" — mensagem ingerida antes desta migration existir. Um array vazio (`[]`)
 * significa "sabemos, e não havia ninguém" (uma mensagem sem cópia, por exemplo). Sem essa
 * distinção a tela não teria como dizer a verdade sobre as 12 threads que já existem, e
 * mostraria "Cc: —" como se tivesse conferido. Por isso NÃO há `defaultTo('[]')` aqui, e por
 * isso não há backfill: D08 é explícita — as threads atuais ficam vazias até a próxima
 * sincronização, e a tela diz isso.
 */
export async function up(db: Kysely<unknown>): Promise<void> {
  await db.schema
    .alterTable("communication_messages")
    .addColumn("from_address", "text")
    .addColumn("from_name", "text")
    .addColumn("to_addresses", "jsonb")
    .addColumn("cc_addresses", "jsonb")
    .addColumn("bcc_addresses", "jsonb")
    .addColumn("subject", "text")
    .execute();
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await db.schema
    .alterTable("communication_messages")
    .dropColumn("from_address")
    .dropColumn("from_name")
    .dropColumn("to_addresses")
    .dropColumn("cc_addresses")
    .dropColumn("bcc_addresses")
    .dropColumn("subject")
    .execute();
}
