import { ApiError } from "../../api/client.js";
import { downloadProposalDocument } from "../../api/proposals.js";

/**
 * Baixa o PDF real recebido do Pre-Sales (achado do dono, 23/09/2026 — o arquivo era
 * armazenado e nunca oferecido para download). Mesmo padrão de
 * `handleDownloadAttachment`/`OpportunityMessagingPanel.tsx`. Devolve a mensagem de erro (ou
 * `null`) para a tela mostrá-la no próprio painel — sem janela nativa do navegador (K-CRM-D).
 */
export async function handleDownloadProposalDocument(proposalId: string): Promise<string | null> {
  try {
    const { blob, fileName } = await downloadProposalDocument(proposalId);
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = fileName;
    link.click();
    URL.revokeObjectURL(url);
    return null;
  } catch (err) {
    return err instanceof ApiError ? err.message : "Não foi possível baixar o documento.";
  }
}
