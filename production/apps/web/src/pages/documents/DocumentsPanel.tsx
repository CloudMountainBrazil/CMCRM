import { InlineError } from "../../shared/InlineError.js";
import { useEffect, useState } from "react";
import { Badge, FileDropzone } from "design-system";
import { useShellData } from "../../shell/useSession.js";
import type { BadgeVariant } from "design-system";
import {
  listDocuments,
  uploadDocumentWithProgress,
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

export function DocumentsPanel({ companyId, opportunityId }: DocumentsPanelProps) {
  // Fase 3 (A6): o limite real desta organização, não um número cravado no código.
  const { organization } = useShellData();
  const uploadMaxBytes = organization?.uploadMaxBytes ?? 25 * 1024 * 1024;
  const [documents, setDocuments] = useState<DocumentDto[]>([]);
  const [loading, setLoading] = useState(true);
  const [generation, setGeneration] = useState(0);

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

  return (
    <div className="flex flex-col gap-3">
      {/*
        Fase 3 do doc 14 (escopo 6, decisão D09): era um `<input type="file">` solto — um arquivo por
        vez, sem progresso, sem lista, e **aceitando qualquer tipo de arquivo** (achado explícito do
        §2). Agora é o `FileDropzone`: arrastar-soltar e botão, lote, progresso por arquivo e retry
        individual. A allowlist é a MESMA do backend (`multipart-upload.ts`, perfil `documento`) —
        aqui ela evita gastar rede com um arquivo que seria recusado, lá ela é a barreira de verdade.
      */}
      <FileDropzone
        data-testid="documents-dropzone"
        accept={DOCUMENT_EXTENSIONS}
        maxBytes={uploadMaxBytes}
        label="Arraste documentos aqui ou clique para escolher"
        hint="O arquivo passa por verificação antivírus e extração de texto antes de ficar disponível."
        upload={(file, onProgress) =>
          uploadDocumentWithProgress(file, { companyId, opportunityId }, onProgress)
        }
        onQueueSettled={() => setGeneration((g) => g + 1)}
      />
      {loading ? (
        <p className="font-sans text-xs text-text-muted">Carregando…</p>
      ) : documents.length === 0 ? (
        <p className="font-sans text-xs text-text-muted">Nenhum documento enviado ainda.</p>
      ) : (
        <div className="flex flex-col gap-2">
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
                <InlineError
                  message={document.errorMessage ?? "Falha no processamento."}
                  className="text-[11px]"
                />
              ) : null}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
