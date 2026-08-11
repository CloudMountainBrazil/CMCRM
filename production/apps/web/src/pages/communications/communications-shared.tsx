import { useEffect, useState } from "react";
import DOMPurify from "dompurify";
import { SkeletonStack, type BadgeVariant } from "design-system";
import { ApiError } from "../../api/client.js";
import {
  downloadCommunicationAttachment,
  type CommunicationMessageAttachmentDto,
  type CommunicationStatus,
} from "../../api/communications.js";

/**
 * Fase 12 ampliada (11/08/2026): extraído de `CommunicationsQueueView.tsx` (bolha de chat,
 * WhatsApp) para ser reaproveitado também por `EmailQueueView.tsx` (Outlook real) sem
 * duplicar a resolução de `cid:`/sanitização/download de anexo — mesmo comportamento, duas
 * apresentações visuais diferentes por canal.
 */

export function formatBytes(sizeBytesStr: string): string {
  const bytes = Number(sizeBytesStr);
  if (!Number.isFinite(bytes)) return "";
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export const ATTACHMENT_SCAN_LABEL: Record<
  CommunicationMessageAttachmentDto["scanStatus"],
  string
> = {
  pendente: "verificando…",
  limpo: "",
  infectado: "bloqueado (infectado)",
  erro: "bloqueado (falha no scan)",
};

export const STATUS_LABEL: Record<CommunicationStatus, string> = {
  aguardando_humano: "Aguardando humano",
  em_atendimento: "Em atendimento",
  resolvida: "Resolvida",
};

export const STATUS_VARIANT: Record<CommunicationStatus, BadgeVariant> = {
  aguardando_humano: "warning",
  em_atendimento: "success",
  resolvida: "inactive",
};

export function formatTimestamp(value: string): string {
  return new Date(value).toLocaleString("pt-BR", {
    day: "2-digit",
    month: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  });
}

export async function handleDownloadAttachment(
  messageId: string,
  attachment: CommunicationMessageAttachmentDto,
): Promise<void> {
  try {
    const { blob, fileName } = await downloadCommunicationAttachment(messageId, attachment.id);
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = fileName;
    link.click();
    URL.revokeObjectURL(url);
  } catch (err) {
    window.alert(err instanceof ApiError ? err.message : "Não foi possível baixar o anexo.");
  }
}

/**
 * Fase 12 (doc 12), achado real: imagens embutidas na assinatura (`<img src="cid:...">`)
 * apareciam quebradas — nenhum navegador resolve `cid:` sozinho. Troca `cid:<id>` pelo blob
 * real do anexo (buscado autenticado) ANTES de sanitizar/renderizar. Skeleton enquanto
 * resolve, nunca imagem quebrada.
 */
export function EmailBodyHtml({
  messageId,
  html,
  attachments,
}: {
  messageId: string;
  html: string;
  attachments: CommunicationMessageAttachmentDto[];
}) {
  const [resolvedHtml, setResolvedHtml] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    const blobUrls: string[] = [];

    async function resolve() {
      let working = html;
      const cidAttachments = attachments.filter((a) => a.contentId && a.scanStatus === "limpo");
      for (const attachment of cidAttachments) {
        const cidPattern = new RegExp(`cid:${attachment.contentId}`, "gi");
        if (!cidPattern.test(working)) continue;
        try {
          const { blob } = await downloadCommunicationAttachment(messageId, attachment.id);
          const blobUrl = URL.createObjectURL(blob);
          blobUrls.push(blobUrl);
          working = working.replace(new RegExp(`cid:${attachment.contentId}`, "gi"), blobUrl);
        } catch {
          // Anexo não resolvido — a referência `cid:` fica como está; imagem quebrada só
          // para ESSA imagem específica, nunca trava o resto da mensagem.
        }
      }
      if (!cancelled) setResolvedHtml(DOMPurify.sanitize(working, { ADD_ATTR: ["target"] }));
    }

    void resolve();
    return () => {
      cancelled = true;
      for (const url of blobUrls) URL.revokeObjectURL(url);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `attachments` é um array novo a cada render do pai; reagir só a messageId/html evita loop
  }, [messageId, html]);

  if (resolvedHtml === null) {
    return <SkeletonStack widths={["70%", "50%"]} />;
  }
  return (
    <div
      className="email-html-body max-w-full overflow-x-auto break-words"
      dangerouslySetInnerHTML={{ __html: resolvedHtml }}
    />
  );
}

export function MessageAttachments({
  messageId,
  attachments,
}: {
  messageId: string;
  attachments: CommunicationMessageAttachmentDto[];
}) {
  if (attachments.length === 0) return null;
  return (
    <div className="mt-2 flex flex-col gap-1 border-t border-black/10 pt-2">
      {attachments.map((attachment) => {
        const downloadable = attachment.scanStatus === "limpo";
        return (
          <button
            key={attachment.id}
            type="button"
            disabled={!downloadable}
            onClick={() => void handleDownloadAttachment(messageId, attachment)}
            className={`flex items-center justify-between gap-2 rounded-md px-2 py-1 text-left font-sans text-[11.5px] ${
              downloadable ? "cursor-pointer hover:bg-black/5" : "cursor-not-allowed opacity-60"
            }`}
            title={downloadable ? "Baixar anexo" : ATTACHMENT_SCAN_LABEL[attachment.scanStatus]}
          >
            <span className="truncate">📎 {attachment.fileName}</span>
            <span className="flex-shrink-0 opacity-70">
              {ATTACHMENT_SCAN_LABEL[attachment.scanStatus] || formatBytes(attachment.sizeBytes)}
            </span>
          </button>
        );
      })}
    </div>
  );
}
