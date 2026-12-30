import { InlineError } from "../../shared/InlineError.js";
import { AvisoDeCustoDeIa, useCustoDeIa } from "../../shared/AvisoDeCustoDeIa.js";
import { usePodeEscrever } from "../../shared/permissao.js";
import { useEffect, useState } from "react";
import { useShellData } from "../../shell/useSession.js";
import { formatFileSize } from "../../shared/number.js";
import { Badge, FileDropzone, type BadgeVariant } from "./ui.js";
import { handleDownloadProposalDocument } from "../proposals/downloadProposalDocument.js";
import { listProposalsByOpportunity, type ProposalListItemDto } from "../../api/proposals.js";
import { formatarMoeda, versaoExibida } from "../proposals/format.js";
import {
  listDocuments,
  updateDocument,
  uploadDocumentWithProgress,
  type DocumentDto,
  type DocumentStatus,
  downloadDocument,
} from "../../api/documents.js";
import {
  ArchiveConfirmDialog,
  ArchiveFilterToggle,
  ArchivedBadge,
  useArchiveAction,
} from "../../shared/ArchiveAction.js";

const POLL_INTERVAL_MS = 15_000;

const STATUS_LABEL: Record<DocumentStatus, string> = {
  enviado: "Enviado",
  processando: "Processando",
  infectado: "Infectado",
  processado: "Processado",
  falha: "Falha",
};

const STATUS_VARIANT: Record<DocumentStatus, BadgeVariant> = {
  enviado: "inactive",
  processando: "warning",
  infectado: "danger",
  processado: "success",
  falha: "danger",
};

function formatBytes(sizeBytes: string): string {
  const bytes = Number(sizeBytes);
  if (!Number.isFinite(bytes)) return "—";
  if (bytes < 1024) return `${bytes} B`;
  return formatFileSize(bytes);
}

export interface DocumentsPanelProps {
  companyId?: string;
  opportunityId?: string;
  /** Anexos do lead: passam à oportunidade na conversão. */
  leadId?: string;
  /** CRM-ENT: muda quando o canal ao vivo avisa que algo chegou do Pre-Sales — recarrega a lista. */
  refreshKey?: number;
}

/**
 * Aba "Documentos" real (Fase 6, doc 10 §3) — upload real (storage filesystem + ClamAV real +
 * extração do texto e preparo para o Copiloto via Temporal, ADR 0010). Polling real (15s, mesmo
 * padrão de `useMyDayTasks`/`useCommunicationsQueue`) enquanto algum documento está
 * `processando`, para refletir o resultado do processamento sem reload.
 */
/**
 * Fase 3 do doc 14 (escopo 6): allowlist espelhada do backend (`multipart-upload.ts`, perfil
 * `documento`). Deliberadamente **sem** `.html`, `.svg` e `.js` — são executáveis no navegador e,
 * servidos a partir do domínio da aplicação, viram XSS ou phishing com URL confiável.
 *
 * ⚠ Manter em sincronia com `PROFILES.documento` do backend. A duplicação é consciente: o backend
 * não pode confiar no cliente, e o cliente não deve gastar rede com um arquivo que será recusado.
 */
const DOCUMENT_EXTENSIONS = [
  ".pdf",
  ".doc",
  ".docx",
  ".xls",
  ".xlsx",
  ".ppt",
  ".pptx",
  ".txt",
  ".csv",
  ".md",
  ".png",
  ".jpg",
  ".jpeg",
  ".webp",
  ".zip",
] as const;

/** Aviso do leitor sobre um arquivo já pronto (leitura parcial, texto reconhecido em imagem). */
function ReadingNote({ document }: { document: { status: string; errorMessage: string | null } }) {
  if (document.status !== "processado" || !document.errorMessage) return null;
  // Leitura duvidosa pede conferência: aparece como alerta, nunca como nota discreta.
  if (document.errorMessage.includes("baixa confiança")) {
    return (
      <span role="alert" className="font-sans type-aux font-semibold text-warning">
        {document.errorMessage}
      </span>
    );
  }
  return <span className="font-sans type-aux text-text-muted">{document.errorMessage}</span>;
}

/** Com o antivírus limpo, o motivo é o do leitor e a pessoa consegue agir. */
function failureMessage(document: { scanVerdict: string | null; errorMessage: string | null }) {
  if (document.scanVerdict === "clean" && document.errorMessage) return document.errorMessage;
  return "Não foi possível preparar o documento. Envie o arquivo de novo; se repetir, fale com o suporte.";
}

export function DocumentsPanel({
  companyId,
  opportunityId,
  leadId,
  refreshKey = 0,
}: DocumentsPanelProps) {
  // Fase 3 (A6): o limite real desta organização, não um número cravado no código.
  const { organization, user } = useShellData();
  const uploadMaxBytes = organization?.uploadMaxBytes ?? 25 * 1024 * 1024;
  const [documents, setDocuments] = useState<DocumentDto[]>([]);
  const [loading, setLoading] = useState(true);
  // CRM-ENT: as propostas ENTREGUES pelo Pre-Sales com arquivo — entradas só de leitura.
  const [propostas, setPropostas] = useState<ProposalListItemDto[]>([]);
  const [generation, setGeneration] = useState(0);
  const [erroDeDownload, setErroDeDownload] = useState<{ id: string; message: string } | null>(
    null,
  );
  /** D-ARQUIVAR (decisão do dono, 09/11/2026) — default esconde arquivado, como o backend já faz. */
  const [showArchived, setShowArchived] = useState(false);
  const archiveAction = useArchiveAction(updateDocument);
  const isOrgAdmin = user?.role === "org_admin";
  // CRM-AUD2: enviar e arquivar documento exige `business.write` (BusinessWriteGuard).
  const podeEscrever = usePodeEscrever();
  const custo = useCustoDeIa(podeEscrever ? "documento" : null);

  useEffect(() => {
    let cancelled = false;
    listDocuments({ companyId, opportunityId, leadId, includeArchived: showArchived }).then(
      (data) => {
        if (!cancelled) {
          setDocuments(data);
          setLoading(false);
        }
      },
    );
    return () => {
      cancelled = true;
    };
  }, [companyId, opportunityId, leadId, generation, showArchived, refreshKey]);

  // O arquivo da proposta não está na tabela de documentos: vem do cartão da proposta, pelo mesmo
  // recorte de acesso da aba Propostas (a lista já é filtrada pelo servidor).
  useEffect(() => {
    if (!opportunityId) return;
    let cancelled = false;
    listProposalsByOpportunity(opportunityId)
      .then((lista) => {
        if (!cancelled) {
          setPropostas(lista.filter((p) => p.origin === "presales" && p.documentFilename));
        }
      })
      .catch(() => {
        if (!cancelled) setPropostas([]);
      });
    return () => {
      cancelled = true;
    };
  }, [opportunityId, refreshKey]);

  useEffect(() => {
    const hasPending = documents.some((d) => d.status === "enviado" || d.status === "processando");
    if (!hasPending) return;
    const interval = setInterval(() => setGeneration((g) => g + 1), POLL_INTERVAL_MS);
    return () => clearInterval(interval);
  }, [documents]);

  return (
    <div className="flex flex-col gap-3">
      {/*
        Fase 3 do doc 14 (escopo 6, decisão D09): era um `<input type="file">` solto — um arquivo por
        vez, sem progresso, sem lista, e **aceitando qualquer tipo de arquivo** (achado explícito do
        §2). Agora é o `FileDropzone`: arrastar-soltar e botão, lote, progresso por arquivo e retry
        individual. A allowlist é a MESMA do backend (`multipart-upload.ts`, perfil `documento`) —
        aqui ela evita gastar rede com um arquivo que seria recusado, lá ela é a barreira de verdade.
      */}
      {podeEscrever ? (
        <AvisoDeCustoDeIa custo={custo}>
          {custo.bloqueado
            ? "O arquivo é guardado sem leitura por IA."
            : "Com a IA ligada, o texto do arquivo é indexado e lido."}
        </AvisoDeCustoDeIa>
      ) : null}
      {podeEscrever ? (
        <FileDropzone
          data-testid="documents-dropzone"
          accept={DOCUMENT_EXTENSIONS}
          maxBytes={uploadMaxBytes}
          label="Arraste documentos aqui ou clique para escolher"
          hint="O arquivo passa por verificação antivírus e extração de texto antes de ficar disponível. Limite de 300 páginas por documento."
          upload={(file, onProgress) =>
            uploadDocumentWithProgress(file, { companyId, opportunityId, leadId }, onProgress)
          }
          onQueueSettled={() => setGeneration((g) => g + 1)}
        />
      ) : null}
      <ArchiveFilterToggle
        checked={showArchived}
        onChange={setShowArchived}
        id="mostrar-arquivados-documentos"
      />
      {loading ? (
        <p className="font-sans type-aux text-text-muted">Carregando…</p>
      ) : documents.length === 0 && propostas.length === 0 ? (
        <p className="font-sans type-aux text-text-muted">Nenhum documento enviado ainda.</p>
      ) : (
        <div className="flex flex-col gap-2">
          {propostas.map((proposta) => (
            <div
              key={`proposta-${proposta.id}`}
              data-testid="document-row-proposta"
              className="flex flex-col gap-1 rounded-lg border border-border bg-surface px-3 py-2"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="min-w-0 text-xs font-semibold text-text [overflow-wrap:anywhere]">
                  {proposta.documentFilename}
                </span>
                <span className="flex items-center gap-2">
                  <Badge variant="inactive">Documento da proposta · somente leitura</Badge>
                  <button
                    type="button"
                    data-testid="baixar-documento-da-proposta"
                    onClick={() =>
                      void handleDownloadProposalDocument(proposta.id).then((message) =>
                        setErroDeDownload(message ? { id: proposta.id, message } : null),
                      )
                    }
                    className="inline-flex items-center gap-1.5 rounded-lg border border-transparent bg-transparent px-2.5 py-1 type-button-sm text-accent hover:bg-mist"
                  >
                    Baixar
                  </button>
                </span>
              </div>
              <span className="font-sans type-aux text-text-muted">
                Proposta v{versaoExibida(proposta)} entregue pelo CMPCP ·{" "}
                {proposta.priceMissing
                  ? "sem preço"
                  : formatarMoeda(Number(proposta.totalValue), proposta.currency)}
                {proposta.documentSizeBytes ? ` · ${formatBytes(proposta.documentSizeBytes)}` : ""}
              </span>
              {erroDeDownload?.id === proposta.id ? (
                <InlineError message={erroDeDownload.message} className="type-aux" />
              ) : null}
            </div>
          ))}
          {documents.map((document) => (
            <div
              key={document.id}
              /**
               * Fase 3 do doc 14: identificador estável para a LISTA de documentos já persistidos,
               * distinta da fila transitória do `FileDropzone`. Existe por um motivo concreto: com o
               * dropzone, o nome do arquivo passa a aparecer na tela assim que ele entra na fila —
               * **antes** de o upload terminar. Qualquer código (ou teste) que usava "nome visível"
               * como "upload concluído" passou a seguir adiante cedo demais; o e2e de documentos
               * fazia isso e abortava o XHR ao fechar a aba. O sinal correto de "documento existe" é
               * uma linha desta lista.
               */
              data-testid="document-row"
              className="flex flex-col gap-1 rounded-lg border border-border bg-surface px-3 py-2"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="flex min-w-0 items-center gap-2 text-xs font-semibold text-text [overflow-wrap:anywhere]">
                  {document.fileName}
                  <ArchivedBadge archivedAt={document.archivedAt} />
                </span>
                <span className="flex items-center gap-2">
                  <Badge variant={STATUS_VARIANT[document.status]}>
                    {STATUS_LABEL[document.status]}
                  </Badge>
                  {/* Só o que o antivírus aprovou; a API confere de novo ao entregar. */}
                  {document.scanVerdict === "clean" && document.status !== "infectado" ? (
                    <button
                      type="button"
                      onClick={() =>
                        void downloadDocument(document.id).then(
                          () => setErroDeDownload(null),
                          (e: unknown) =>
                            setErroDeDownload({
                              id: document.id,
                              message: e instanceof Error ? e.message : "Falha ao baixar.",
                            }),
                        )
                      }
                      className="inline-flex items-center gap-1.5 rounded-lg border border-transparent bg-transparent px-2.5 py-1 type-button-sm text-accent hover:bg-mist"
                    >
                      Baixar
                    </button>
                  ) : null}
                  {/* D-ARQUIVAR (decisão do dono, 09/11/2026) — quem pode editar pode arquivar; desarquivar é só org_admin. */}
                  {document.archivedAt ? (
                    isOrgAdmin ? (
                      <button
                        type="button"
                        onClick={() =>
                          archiveAction.request(document.id, document.fileName, "unarchive")
                        }
                        className="inline-flex items-center gap-1.5 rounded-lg border border-transparent bg-transparent px-2.5 py-1 type-button-sm text-accent hover:bg-mist"
                      >
                        Desarquivar
                      </button>
                    ) : null
                  ) : !podeEscrever ? null : (
                    <button
                      type="button"
                      onClick={() =>
                        archiveAction.request(document.id, document.fileName, "archive")
                      }
                      className="inline-flex items-center gap-1.5 rounded-lg border border-transparent bg-transparent px-2.5 py-1 type-button-sm text-accent hover:bg-mist"
                    >
                      Arquivar
                    </button>
                  )}
                </span>
              </div>
              <span className="font-sans type-aux text-text-muted">
                {formatBytes(document.sizeBytes)}
                {document.detectedMimeType ? ` · ${document.detectedMimeType}` : ""}
                {document.uploadedByUserName ? ` · enviado por ${document.uploadedByUserName}` : ""}
              </span>
              {document.status === "processando" || document.status === "enviado" ? (
                <span className="font-sans type-aux text-text-muted">Processando o documento…</span>
              ) : null}
              {document.status === "processado" ? (
                <span className="font-sans type-aux text-text-muted">
                  Documento pronto para o Copiloto · {document.numPages ?? 0} página(s) lida(s)
                </span>
              ) : null}
              <ReadingNote document={document} />
              {erroDeDownload?.id === document.id ? (
                <InlineError message={erroDeDownload.message} className="type-aux" />
              ) : null}
              {document.status === "infectado" ? (
                <InlineError
                  message="O arquivo foi bloqueado: a verificação de segurança encontrou uma ameaça."
                  className="type-aux"
                />
              ) : null}
              {document.status === "falha" ? (
                <InlineError message={failureMessage(document)} className="type-aux" />
              ) : null}
            </div>
          ))}
        </div>
      )}
      <ArchiveConfirmDialog
        target={archiveAction.target}
        pending={archiveAction.pending}
        error={archiveAction.error}
        conflict={archiveAction.conflict}
        onConfirm={() => void archiveAction.confirm(() => setGeneration((g) => g + 1))}
        onClose={archiveAction.close}
      />
    </div>
  );
}
