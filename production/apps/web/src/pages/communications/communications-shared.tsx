import { useEffect, useState } from "react";
import { sanitizeHtml } from "../../shared/sanitizeHtml.js";
import { SkeletonStack, type BadgeVariant } from "./ui.js";
import { ApiError } from "../../api/client.js";
import { formatFileSize } from "../../shared/number.js";
import { formatEventDateTime } from "../../shared/datetime.js";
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
  return formatFileSize(bytes);
}

/**
 * doc 19 Fase 3: `limpo` deixou de ser o rótulo VAZIO. O anexo passava pelo ClamAV real, o
 * resultado ficava gravado — e a tela mostrava só o tamanho do arquivo, então a única
 * verificação que aparecia era a que dava errado. Quem baixa um anexo de origem externa
 * precisa ver que ele foi conferido, não deduzir isso da ausência de aviso.
 */
export const ATTACHMENT_SCAN_LABEL: Record<
  CommunicationMessageAttachmentDto["scanStatus"],
  string
> = {
  pendente: "verificando…",
  limpo: "verificado",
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

/**
 * doc 19 Fase 3, achado: esta era a 13ª chamada a `toLocaleString("pt-BR")` SEM `timeZone` —
 * a mesma família que a Fase 0 corrigiu em 12 pontos e que o doc 18 §2 já tinha corrigido nos
 * `format.ts` de página. Sobreviveu aqui porque nasceu depois, num arquivo novo. O efeito é
 * real: mensagem perto da meia-noite troca de dia conforme a máquina de quem está olhando.
 */
export const formatTimestamp = formatEventDateTime;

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

const BLOCKED_REMOTE_IMAGE_SRC =
  "data:image/svg+xml;utf8," +
  encodeURIComponent(
    '<svg xmlns="http://www.w3.org/2000/svg" width="140" height="90" viewBox="0 0 140 90">' +
      '<rect width="140" height="90" fill="#e5e7eb"/>' +
      '<text x="70" y="49" font-size="11" text-anchor="middle" fill="#6b7280" font-family="sans-serif">Imagem bloqueada</text>' +
      "</svg>",
  );

/**
 * CSP (`img-src \'self\' data:`, `vite.config.ts`) é intencional — nunca deixar o corpo de um
 * e-mail pedir recurso a terceiro a partir do HTML renderizado. O HTML de origem, porém,
 * chega com `<img>` remotas intactas (assinatura, rastreador de abertura etc.): o navegador
 * tenta, a CSP bloqueia, e cada uma loga um erro de console (achado QA, CMCRM-015/U-CRMA-15).
 * Troca o `src` por um placeholder local ANTES do navegador tentar qualquer coisa — nenhum
 * pedido de rede chega a sair, a CSP não muda. `srcset` é removido de qualquer `<img>` (não
 * só a remota): é o mesmo vetor de rede que `src`, e as imagens que ESTE componente resolve
 * (`cid:` → blob local) nunca precisam dele.
 */
function blockRemoteEmailImages(html: string): { html: string; blocked: boolean } {
  const doc = new DOMParser().parseFromString(html, "text/html");
  let blocked = false;
  for (const img of Array.from(doc.querySelectorAll("img"))) {
    const src = img.getAttribute("src") ?? "";
    if (/^(https?:)?\/\//i.test(src)) {
      img.setAttribute("src", BLOCKED_REMOTE_IMAGE_SRC);
      img.setAttribute("alt", "Imagem bloqueada por segurança");
      blocked = true;
    }
    img.removeAttribute("srcset");
  }
  return { html: doc.body.innerHTML, blocked };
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
  const [imagesBlocked, setImagesBlocked] = useState(false);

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
      if (!cancelled) {
        const { html: safeHtml, blocked } = blockRemoteEmailImages(sanitizeHtml(working));
        setResolvedHtml(safeHtml);
        setImagesBlocked(blocked);
      }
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
    <>
      {imagesBlocked ? (
        <p className="type-aux text-text-soft mb-1" data-testid="email-images-blocked-warning">
          Imagens bloqueadas por segurança.
        </p>
      ) : null}
      <div
        className="email-html-body max-w-full overflow-x-auto break-words"
        dangerouslySetInnerHTML={{ __html: resolvedHtml }}
      />
    </>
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
            className={`flex items-center justify-between gap-2 rounded-md px-2 py-1 text-left font-sans text-xs ${
              downloadable ? "cursor-pointer hover:bg-black/5" : "cursor-not-allowed opacity-60"
            }`}
            title={downloadable ? "Baixar anexo" : ATTACHMENT_SCAN_LABEL[attachment.scanStatus]}
          >
            <span className="truncate">📎 {attachment.fileName}</span>
            <span className="flex-shrink-0 opacity-70">
              {formatBytes(attachment.sizeBytes)} · {ATTACHMENT_SCAN_LABEL[attachment.scanStatus]}
            </span>
          </button>
        );
      })}
    </div>
  );
}
