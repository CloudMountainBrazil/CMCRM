import { Kysely, sql } from "kysely";

/**
 * `docs/CMCRM_12_PLANO_FIDELIDADE_INTERFACE_v1.0.md` Fase 12 ("escopo ampliado 09/08/2026") —
 * achado real confirmado no código antes desta migration: `communications`/
 * `communication_messages` nunca persistiam `subject` (`imap-sync.ts` só usava
 * `parsed.subject` como *fallback* de `body` quando o e-mail não tinha texto puro, nunca
 * gravava o assunto real em coluna própria) — por isso a tela de e-mail (que reaproveitava o
 * componente de bolha de chat do WhatsApp) nunca teve como mostrar "assunto: ...".
 *
 * `subject` fica em `communications` (nível de thread), não em `communication_messages`
 * (nível de mensagem): mesmo padrão já usado para `contact_name`/`status` nesta tabela —
 * propriedades da CONVERSA, não de uma mensagem individual. Decisão: o assunto é fixado na
 * criação da thread (1ª mensagem) e nunca sobrescrito por respostas seguintes — mesmo
 * comportamento de qualquer cliente de e-mail real (Gmail/Outlook mostram um único "assunto"
 * por thread, mesmo que replies tecnicamente variem `Re:`/`RE:`/etc. no header bruto).
 *
 * Nullable: threads antigas (criadas antes desta migration) e todo o canal 'whatsapp' (que
 * nunca teve conceito de assunto) ficam com `subject = null` — sem backfill sintético (não
 * inventar assunto para dado que nunca teve um).
 */
export async function up(db: Kysely<unknown>): Promise<void> {
  await db.schema.alterTable("communications").addColumn("subject", "text").execute();
  // Índice simples (não trigram) — volume real de comunicações por organização neste
  // produto é modesto (mesma disciplina de "não otimizar prematuramente" já usada em outras
  // fases); se a busca por `ILIKE` em produção real mostrar necessidade de índice trigram
  // (`pg_trgm`), é um follow-up dedicado, não parte deste fix.
  await db.schema
    .createIndex("communications_org_subject_idx")
    .on("communications")
    .columns(["organization_id", "subject"])
    .execute();
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await db.schema.dropIndex("communications_org_subject_idx").execute();
  await db.schema.alterTable("communications").dropColumn("subject").execute();
}
