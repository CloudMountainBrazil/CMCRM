/** Forma mínima e normalizada usada pelas funções puras de dedup/reconciliação/thread deste
 * spike — não é o schema de persistência do Gate F, só o suficiente para provar a lógica. */
export interface SyncedMessage {
  gmailMessageId: string;
  threadId: string;
  /** Header `Message-ID` (RFC 5322) — único por mensagem em teoria, mas alguns clientes de e-mail
   * o omitem ou o duplicam em encaminhamentos malformados; nunca usado como única chave. */
  internetMessageId?: string;
  internalDateMs: number;
  mailboxId: string;
}
