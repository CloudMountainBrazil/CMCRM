import { Kysely, sql } from "kysely";

/**
 * Fase 12 (doc 12), achado real reportado pelo proprietário do produto validando um e-mail de
 * teste real: imagens embutidas na assinatura (`<img src="cid:...">`, referenciadas pelo
 * `Content-ID` do anexo, comum em assinaturas de e-mail com logo/ícones inline) apareciam
 * como ícone de imagem quebrada + texto alternativo cru (às vezes uma URL longa sem espaço,
 * quebrando letra por letra na tela) — o HTML sanitizado permitia o `src="cid:..."` passar
 * (scheme liberado em `email-sanitize.ts`), mas nenhum navegador sabe resolver um `cid:`
 * sozinho; o anexo com aquele Content-ID já era gravado e escaneado (`related: true` do
 * mailparser), só nunca era religado de volta ao HTML.
 *
 * `content_id` guarda o `Content-ID` do anexo (sem os `<>` que o cabeçalho MIME usa) — o
 * frontend troca `cid:<esse valor>` no HTML sanitizado pelo blob real do anexo (buscado
 * autenticado) antes de renderizar.
 */
export async function up(db: Kysely<unknown>): Promise<void> {
  await db.schema
    .alterTable("communication_message_attachments")
    .addColumn("content_id", "text")
    .execute();
  await db.schema
    .createIndex("communication_message_attachments_content_id_idx")
    .on("communication_message_attachments")
    .columns(["communication_message_id", "content_id"])
    .where("content_id", "is not", null)
    .execute();
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await sql`drop index if exists communication_message_attachments_content_id_idx`.execute(db);
  await db.schema
    .alterTable("communication_message_attachments")
    .dropColumn("content_id")
    .execute();
}
