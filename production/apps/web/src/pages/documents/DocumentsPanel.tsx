import { useEffect, useRef, useState } from "react";
import { Badge } from "design-system";
import type { BadgeVariant } from "design-system";
import { ApiError } from "../../api/client.js";
import {
  listDocuments,
  uploadDocument,
  type DocumentDto,
  type DocumentStatus,
} from "../../api/documents.js";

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
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export interface DocumentsPanelProps {
  companyId?: string;
  opportunityId?: string;
}

/**
 * Aba "Documentos" real (Fase 6, doc 10 §3) — upload real (storage filesystem + ClamAV real +
 * extração PDF/chunking/embeddings reais via Temporal, ADR 0010). Polling real (15s, mesmo
 * padrão de `useMyDayTasks`/`useCommunicationsQueue`) enquanto algum documento está
 * `processando`, para refletir o resultado do processamento sem reload.
 */
export function DocumentsPanel({ companyId, opportunityId }: DocumentsPanelProps) {
  const [documents, setDocuments] = useState<DocumentDto[]>([]);
  const [loading, setLoading] = useState(true);
  const [uploading, setUploading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [generation, setGeneration] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    let cancelled = false;
    listDocuments({ companyId, opportunityId }).then((data) => {
      if (!cancelled) {
        setDocuments(data);
        setLoading(false);
      }
    });
    return () => {
      cancelled = true;
    };
  }, [companyId, opportunityId, generation]);

  useEffect(() => {
    const hasPending = documents.some((d) => d.status === "enviado" || d.status === "processando");
    if (!hasPending) return;
    const interval = setInterval(() => setGeneration((g) => g + 1), POLL_INTERVAL_MS);
    return () => clearInterval(interval);
  }, [documents]);

  async function handleFileChange() {
    const file = inputRef.current?.files?.[0];
    if (!file) return;
    setUploading(true);
    setError(null);
    try {
      await uploadDocument(file, { companyId, opportunityId });
      setGeneration((g) => g + 1);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Não foi possível enviar o documento.");
    } finally {
      setUploading(false);
      if (inputRef.current) inputRef.current.value = "";
    }
  }

  return (
    <div className="flex flex-col gap-3">
      <div className="flex items-center gap-2">
        <input
          ref={inputRef}
          type="file"
          disabled={uploading}
          onChange={() => void handleFileChange()}
          className="font-sans text-xs text-text"
        />
        {uploading ? <span className="font-sans text-xs text-text-muted">Enviando…</span> : null}
      </div>
      {error ? <p className="font-sans text-[12px] text-danger">{error}</p> : null}
      {loading ? (
        <p className="font-sans text-xs text-text-muted">Carregando…</p>
      ) : documents.length === 0 ? (
        <p className="font-sans text-xs text-text-muted">Nenhum documento enviado ainda.</p>
      ) : (
        <div className="flex flex-col gap-2">
          {documents.map((document) => (
            <div
              key={document.id}
              className="flex flex-col gap-1 rounded-ds border border-border bg-surface px-3 py-2"
            >
              <div className="flex items-center justify-between gap-2">
                <span className="truncate text-xs font-semibold text-text">
                  {document.fileName}
                </span>
                <Badge variant={STATUS_VARIANT[document.status]}>
                  {STATUS_LABEL[document.status]}
                </Badge>
              </div>
              <span className="font-sans text-[11px] text-text-muted">
                {formatBytes(document.sizeBytes)}
                {document.detectedMimeType ? ` · ${document.detectedMimeType}` : ""}
                {document.uploadedByUserName ? ` · enviado por ${document.uploadedByUserName}` : ""}
              </span>
              {document.status === "processado" ? (
                <span className="font-sans text-[11px] text-text-muted">
                  {document.numPages ?? 0} página(s) · {document.numChunks ?? 0} trecho(s) ·{" "}
                  {document.embeddedChunks ?? 0} embedding(s) real(is) persistido(s)
                </span>
              ) : null}
              {document.status === "infectado" || document.status === "falha" ? (
                <span className="font-sans text-[11px] text-danger">
                  {document.errorMessage ?? "Falha no processamento."}
                </span>
              ) : null}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
