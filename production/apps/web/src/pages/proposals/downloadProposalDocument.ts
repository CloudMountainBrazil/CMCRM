import { ApiError } from "../../api/client.js";
import { downloadProposalDocument } from "../../api/proposals.js";

/**
 * Baixa o PDF real recebido do Pre-Sales (achado do dono, 23/09/2026 — o arquivo era
 * armazenado e nunca oferecido para download). Mesmo padrão de
 * `handleDownloadAttachment`/`OpportunityMessagingPanel.tsx`.
 */
export async function handleDownloadProposalDocument(proposalId: string): Promise<void> {
  try {
    const { blob, fileName } = await downloadProposalDocument(proposalId);
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = fileName;
    link.click();
    URL.revokeObjectURL(url);
  } catch (err) {
    window.alert(err instanceof ApiError ? err.message : "Não foi possível baixar o documento.");
  }
}
