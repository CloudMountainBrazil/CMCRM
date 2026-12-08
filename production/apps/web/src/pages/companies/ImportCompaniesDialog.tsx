import type { ComponentProps } from "react";
import { ComEscrita } from "../../shared/ComEscrita.js";
import {
  useCallback,
  useId,
  useMemo,
  useRef,
  useState,
  type ButtonHTMLAttributes,
  type DragEvent,
  type ReactNode,
} from "react";
import { Dialog as RadixDialog } from "radix-ui";
import { X } from "lucide-react";
import { temCapacidade, useShellData } from "../../shell/useSession.js";
import { importCompaniesCsvWithProgress, type ImportCompaniesResult } from "../../api/companies.js";
import { formatDecimalBR } from "../../shared/number.js";

/*
 * Fase 3 do refactor de interface: classes Tailwind inline, sem o pacote `design-system` —
 * mesma técnica de `CreateCompanyDialog.tsx`. `Dialog`/`ActionButton` ficam locais a este
 * módulo; `FileDropzone` é cópia local do componente do pacote (fila, progresso, retry e
 * acessibilidade idênticos), porque este arquivo é o único consumidor dentro desta pasta.
 */

interface DialogProps {
  trigger?: ReactNode;
  title: string;
  description?: string;
  children?: ReactNode;
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
}

/** Modal — vocabulário C, a única exceção ao raio de 8px (`rounded-xl shadow-2xl`). */
function Dialog({ trigger, title, description, children, open, onOpenChange }: DialogProps) {
  return (
    <RadixDialog.Root open={open} onOpenChange={onOpenChange}>
      {trigger ? <RadixDialog.Trigger asChild>{trigger}</RadixDialog.Trigger> : null}
      <RadixDialog.Portal>
        <RadixDialog.Overlay className="fixed inset-0 z-40 bg-ink/40" />
        <div className="pointer-events-none fixed inset-0 z-50 flex items-center justify-center p-4">
          <RadixDialog.Content className="pointer-events-auto flex max-h-[calc(100dvh-2rem)] w-full max-w-[380px] flex-col gap-3.5 overflow-y-auto rounded-xl border border-border bg-surface p-5 shadow-2xl outline-none">
            <div className="flex items-start justify-between gap-3">
              <RadixDialog.Title className="font-sans text-xs font-semibold text-text">
                {title}
              </RadixDialog.Title>
              <RadixDialog.Close
                aria-label="Fechar"
                className="flex h-6 w-6 shrink-0 items-center justify-center rounded-lg text-text-soft outline-none hover:bg-mist hover:text-text focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent focus-visible:-outline-offset-2"
              >
                <X aria-hidden="true" className="h-4 w-4" />
              </RadixDialog.Close>
            </div>
            {description ? (
              <RadixDialog.Description className="font-sans type-aux text-text-soft">
                {description}
              </RadixDialog.Description>
            ) : null}
            {children}
          </RadixDialog.Content>
        </div>
      </RadixDialog.Portal>
    </RadixDialog.Root>
  );
}

/** Botão secundário — a única variante que este diálogo usa (gatilho e "Concluir"). */
function ActionButton({
  className,
  type = "button",
  ...props
}: ButtonHTMLAttributes<HTMLButtonElement>) {
  // regra: se o chamador ja pede type-button-sm, a peca nao soma o type-button da base — as
  // duas utilities coexistindo deixavam o botao pequeno preso na familia mono do type-button.
  const isSmall = className?.includes("type-button-sm") ?? false;
  return (
    <button
      type={type}
      className={`inline-flex items-center gap-1.5 rounded-lg border border-border-strong bg-surface px-3 py-1.5 ${isSmall ? "" : "type-button"} text-text transition-colors hover:bg-neutral-100 disabled:cursor-not-allowed disabled:opacity-45 ${className ?? ""}`}
      {...props}
    />
  );
}

/**
 * Contador de id de item da fila — módulo a módulo, não colide com a instância do pacote.
 * Mesma razão de existir do original: desempatar o MESMO arquivo adicionado duas vezes.
 */
let sequenciaDeItens = 0;
function proximoIdDeItem(): string {
  sequenciaDeItens += 1;
  return String(sequenciaDeItens);
}

type FileUploadStatus = "aguardando" | "enviando" | "concluido" | "erro";

interface FileQueueItem {
  /** Estável durante toda a vida do item — a `key` do React e o alvo do retry. */
  id: string;
  file: File;
  status: FileUploadStatus;
  /** 0-100, ou `null` quando o uploader não reporta progresso (barra indeterminada). */
  progress: number | null;
  error: string | null;
}

interface FileDropzoneProps {
  clearCompletedAfterMs?: number;
  upload: (file: File, onProgress: (percent: number) => void) => Promise<unknown>;
  accept?: readonly string[];
  maxBytes?: number;
  maxFiles?: number;
  label?: string;
  hint?: string;
  disabled?: boolean;
  onUploaded?: (file: File, result: unknown) => void;
  onQueueSettled?: (summary: { concluidos: number; comErro: number }) => void;
  "data-testid"?: string;
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${formatDecimalBR(bytes / 1024, 0)} KB`;
  const mb = bytes / 1024 / 1024;
  // Sem decimal quando o número é redondo: "25 MB" e não "25.0 MB".
  return `${Number.isInteger(mb) ? mb : formatDecimalBR(mb, 1)} MB`;
}

function extensionOf(name: string): string {
  const dot = name.lastIndexOf(".");
  return dot === -1 ? "" : name.slice(dot).toLowerCase();
}

/** Tom do rótulo de status — extraído para tirar a ternária aninhada do corpo da fila. */
function statusToneClass(status: FileUploadStatus): string {
  if (status === "erro") return "text-danger";
  if (status === "concluido") return "text-success";
  return "text-text-muted";
}

/** Rótulo de status — mesma razão do `statusToneClass`: ternária aninhada vira função nomeada. */
function statusLabel(item: FileQueueItem): string {
  if (item.status === "aguardando") return "na fila";
  if (item.status === "concluido") return "concluído";
  if (item.status === "erro") return "erro";
  return item.progress === null ? "enviando…" : `${item.progress}%`;
}

/**
 * Uma linha da fila — extraída do `FileDropzone` para manter a complexidade cognitiva do
 * componente principal dentro do limite do lint; mesma anatomia visual do original.
 */
function FileQueueRow({
  item,
  onRetry,
}: {
  item: FileQueueItem;
  onRetry: (item: FileQueueItem) => void;
}) {
  return (
    <li
      data-testid={`file-item-${item.status}`}
      // Borda tracejada: marca a fila como UI transitória, distinta da lista de destino.
      className="flex flex-col gap-1 rounded-lg border border-dashed border-border bg-surface/60 p-2.5"
    >
      <div className="flex items-start justify-between gap-2">
        <div className="flex min-w-0 flex-col">
          <span className="truncate font-sans text-xs font-medium text-text">{item.file.name}</span>
          <span className="font-sans type-aux text-text-muted">
            {formatBytes(item.file.size)}
            {item.file.type ? ` · ${item.file.type}` : ""}
          </span>
        </div>
        <div className="flex shrink-0 items-center gap-2">
          <span className={`font-sans type-aux ${statusToneClass(item.status)}`}>
            {statusLabel(item)}
          </span>
          {item.status === "erro" ? (
            <button
              type="button"
              onClick={() => onRetry(item)}
              className="rounded-lg border border-border px-2 py-0.5 font-sans text-xs text-text hover:border-accent"
            >
              Tentar novamente
            </button>
          ) : null}
        </div>
      </div>

      {item.status === "enviando" ? (
        <div
          role="progressbar"
          aria-valuenow={item.progress ?? undefined}
          aria-valuemin={0}
          aria-valuemax={100}
          aria-label={`Progresso de ${item.file.name}`}
          className="h-1 w-full overflow-hidden rounded-full bg-border"
        >
          <div
            className={`h-full rounded-full bg-accent ${item.progress === null ? "w-1/3 animate-pulse" : ""}`}
            style={item.progress === null ? undefined : { width: `${item.progress}%` }}
          />
        </div>
      ) : null}

      {item.error ? <p className="font-sans type-aux text-danger">{item.error}</p> : null}
    </li>
  );
}

/**
 * Cópia local do `FileDropzone` do pacote compartilhado — mesma anatomia (área de soltar
 * acessível, fila com progresso real via `XMLHttpRequest`, retry por item, `aria-live`).
 * Único chamador fora do pacote é `ImportCompaniesDialog`; os demais (`CnpjEnrichmentField`,
 * `DocumentsPanel`) ainda importam do `design-system` e não fazem parte deste contrato.
 */
function FileDropzone({
  upload,
  accept,
  maxBytes,
  maxFiles = 20,
  label = "Arraste arquivos aqui ou clique para escolher",
  hint,
  disabled = false,
  onUploaded,
  onQueueSettled,
  clearCompletedAfterMs = 1500,
  "data-testid": testId,
}: FileDropzoneProps) {
  const inputId = useId();
  const inputRef = useRef<HTMLInputElement>(null);
  const [items, setItems] = useState<FileQueueItem[]>([]);
  const [isDragging, setIsDragging] = useState(false);
  const [rejections, setRejections] = useState<string[]>([]);

  const acceptAttr = useMemo(() => (accept ? accept.join(",") : undefined), [accept]);

  const removerDaFila = useCallback((id: string) => {
    setItems((current) => current.filter((entry) => entry.id !== id));
  }, []);

  const patch = useCallback((id: string, changes: Partial<FileQueueItem>) => {
    setItems((current) => current.map((item) => (item.id === id ? { ...item, ...changes } : item)));
  }, []);

  /** Validação local — recusa antes de gastar rede, com a razão exata por arquivo. */
  const validate = useCallback(
    (file: File): string | null => {
      if (accept && accept.length > 0 && !accept.includes(extensionOf(file.name))) {
        return `tipo não aceito (aceitos: ${accept.join(", ")})`;
      }
      if (maxBytes && file.size > maxBytes) {
        return `tem ${formatBytes(file.size)} e o limite é ${formatBytes(maxBytes)}`;
      }
      if (file.size === 0) return "arquivo vazio";
      return null;
    },
    [accept, maxBytes],
  );

  const runUpload = useCallback(
    async (item: FileQueueItem) => {
      patch(item.id, { status: "enviando", progress: null, error: null });
      try {
        const result = await upload(item.file, (percent) => {
          patch(item.id, { progress: Math.max(0, Math.min(100, Math.round(percent))) });
        });
        patch(item.id, { status: "concluido", progress: 100, error: null });
        onUploaded?.(item.file, result);
        if (clearCompletedAfterMs > 0) {
          setTimeout(() => removerDaFila(item.id), clearCompletedAfterMs);
        }
      } catch (error) {
        patch(item.id, {
          status: "erro",
          error: error instanceof Error ? error.message : "falha no envio",
        });
      }
    },
    [patch, upload, onUploaded, clearCompletedAfterMs],
  );

  /** Envia em sequência e, no fim, avisa quem estava esperando a fila inteira. */
  const enviarEmSequencia = useCallback(
    async (fila: FileQueueItem[]) => {
      for (const item of fila) {
        await runUpload(item);
      }
      setItems((current) => {
        const settled = current.every(
          (entry) => entry.status === "concluido" || entry.status === "erro",
        );
        if (settled) {
          onQueueSettled?.({
            concluidos: current.filter((entry) => entry.status === "concluido").length,
            comErro: current.filter((entry) => entry.status === "erro").length,
          });
        }
        return current;
      });
    },
    [runUpload, onQueueSettled],
  );

  const enqueue = useCallback(
    (files: FileList | File[]) => {
      const incoming = Array.from(files);
      const accepted: FileQueueItem[] = [];
      const refused: string[] = [];

      for (const file of incoming) {
        if (items.length + accepted.length >= maxFiles) {
          refused.push(`${file.name}: limite de ${maxFiles} arquivos por envio`);
          continue;
        }
        const problem = validate(file);
        if (problem) {
          refused.push(`${file.name}: ${problem}`);
          continue;
        }
        accepted.push({
          id: `${file.name}-${file.size}-${file.lastModified}-${proximoIdDeItem()}`,
          file,
          status: "aguardando",
          progress: null,
          error: null,
        });
      }

      setRejections(refused);
      if (accepted.length === 0) return;
      setItems((current) => [...current, ...accepted]);

      // Sequencial, não paralelo: cinco uploads simultâneos competiriam pela banda do usuário.
      void enviarEmSequencia(accepted);
    },
    [items.length, maxFiles, validate, enviarEmSequencia],
  );

  function onDrop(event: DragEvent<HTMLButtonElement>) {
    event.preventDefault();
    setIsDragging(false);
    if (disabled) return;
    if (event.dataTransfer?.files?.length) enqueue(event.dataTransfer.files);
  }

  const busy = items.some((item) => item.status === "enviando" || item.status === "aguardando");

  return (
    <div className="flex flex-col gap-2" data-testid={testId}>
      {/*
        `<button type="button">` e não uma div clicável: foco na ordem natural, Enter e Espaço
        funcionando sem handler manual, e anunciado como botão por leitor de tela.
      */}
      <button
        type="button"
        disabled={disabled}
        aria-describedby={hint ? `${inputId}-hint` : undefined}
        onClick={() => inputRef.current?.click()}
        onDragOver={(event) => {
          event.preventDefault();
          if (!disabled) setIsDragging(true);
        }}
        onDragLeave={() => setIsDragging(false)}
        onDrop={onDrop}
        className={`flex w-full flex-col items-center justify-center gap-1 rounded-lg border-2 border-dashed px-4 py-6 font-sans type-aux transition-colors ${
          isDragging
            ? "border-accent bg-accent/5 text-text"
            : "border-border-strong bg-surface text-text-soft hover:border-accent/60"
        } disabled:cursor-not-allowed disabled:opacity-60`}
      >
        <span className="font-medium text-text">{label}</span>
        {accept ? <span className="type-aux text-text-muted">{accept.join(", ")}</span> : null}
        {maxBytes ? (
          <span className="type-aux text-text-muted">até {formatBytes(maxBytes)} por arquivo</span>
        ) : null}
      </button>

      <input
        ref={inputRef}
        id={inputId}
        type="file"
        multiple
        accept={acceptAttr}
        disabled={disabled}
        aria-label={label}
        className="sr-only text-xs"
        onChange={(event) => {
          if (event.target.files?.length) enqueue(event.target.files);
          // Zera para permitir reenviar o MESMO arquivo depois de um erro.
          event.target.value = "";
        }}
      />

      {hint ? (
        <p id={`${inputId}-hint`} className="font-sans type-aux text-text-muted">
          {hint}
        </p>
      ) : null}

      {rejections.length > 0 ? (
        <ul className="flex flex-col gap-0.5 rounded-lg border border-danger/40 bg-danger/5 p-2.5">
          {rejections.map((message) => (
            <li key={message} className="font-sans type-aux text-danger">
              {message}
            </li>
          ))}
        </ul>
      ) : null}

      {/* Progresso só visual não existe para leitor de tela — `aria-live` anuncia a transição. */}
      <p aria-live="polite" className="sr-only">
        {busy
          ? `Enviando ${items.filter((item) => item.status === "enviando").length} de ${items.length} arquivos.`
          : items.length > 0
            ? `Envio concluído: ${items.filter((item) => item.status === "concluido").length} com sucesso, ${items.filter((item) => item.status === "erro").length} com erro.`
            : ""}
      </p>

      {items.length > 0 ? (
        <ul className="flex flex-col gap-1.5">
          {items.map((item) => (
            <FileQueueRow key={item.id} item={item} onRetry={(target) => void runUpload(target)} />
          ))}
        </ul>
      ) : null}
    </div>
  );
}

export interface ImportCompaniesDialogProps {
  onImported: () => void;
}

/**
 * Import real de CSV (Fase 2, doc 10 §3) — no protótipo (Gate D) "Importando…" era uma
 * barra de progresso fabricada, sem nenhum arquivo real por trás (`?companiesImporting=1`
 * fixava "640 de 1.100 linhas processadas" sem CSV nenhum). Aqui é upload real
 * (`@fastify/multipart`) contra `POST /companies/import`, que respeita um limite real de
 * linhas por arquivo (`CompaniesService.IMPORT_MAX_ROWS_PER_FILE`) — rejeita com erro real,
 * não com um toast de faz de conta, quando o arquivo excede o limite.
 *
 * U-CRMB-13 (QA F2, 08/11/2026, CMCRM-032): o drop do arquivo ANTES disparava o `POST` real —
 * sem prévia, sem confirmação, e a única checagem de linha era "nome vazio" (CNPJ nunca era
 * validado). Agora o drop chama `dryRun: true` (valida e devolve linha a linha, não grava
 * nada) e só o botão "Confirmar importação" dispara o `POST` que grava de verdade.
 */
function ImportCompaniesDialogInterno({ onImported }: ImportCompaniesDialogProps) {
  // Fase 3 (A6): limite real desta organização, não um número cravado no código.
  const { organization, user } = useShellData();
  const uploadMaxBytes = organization?.uploadMaxBytes ?? 25 * 1024 * 1024;
  // U-CRMA-18 resto (QA F2, 08/11/2026): `POST /companies/import` já exige `business.write`
  // no servidor (`BusinessWriteGuard`) — até aqui o botão ficava ativo para quem não tem a
  // capacidade, que só descobria a recusa depois de montar a prévia do arquivo.
  const podeEscrever = temCapacidade(user, "business.write");
  const [open, setOpen] = useState(false);
  const [pendingFile, setPendingFile] = useState<File | null>(null);
  const [preview, setPreview] = useState<ImportCompaniesResult | null>(null);
  const [confirmedResult, setConfirmedResult] = useState<ImportCompaniesResult | null>(null);
  const [confirming, setConfirming] = useState(false);
  const [confirmError, setConfirmError] = useState<string | null>(null);

  function handleOpenChange(next: boolean) {
    setOpen(next);
    if (!next) {
      setPendingFile(null);
      setPreview(null);
      setConfirmedResult(null);
      setConfirming(false);
      setConfirmError(null);
    }
  }

  async function confirmarImportacao() {
    if (!pendingFile) return;
    setConfirming(true);
    setConfirmError(null);
    try {
      const imported = await importCompaniesCsvWithProgress(pendingFile, () => {}, false);
      setConfirmedResult(imported);
      // Recarrega a lista de empresas da tela — sem isto o import acontece de verdade e a
      // tabela continua mostrando o estado anterior.
      onImported();
    } catch (error) {
      setConfirmError(error instanceof Error ? error.message : "falha ao confirmar o import");
    } finally {
      setConfirming(false);
    }
  }

  return (
    <Dialog
      trigger={
        <ActionButton
          disabled={!podeEscrever}
          title={podeEscrever ? undefined : "Seu perfil de acesso não escreve em dados comerciais"}
        >
          Importar
        </ActionButton>
      }
      title="Importar empresas"
      description="CSV com cabeçalho 'nome' (obrigatório) e, opcionalmente, 'segmento', 'cnpj', 'setor', 'dominio'."
      open={open}
      onOpenChange={handleOpenChange}
    >
      <div className="flex flex-col gap-3">
        {/*
          Fase 3 do doc 14 (escopo 6, D09): era um `<input type="file">` solto, sem progresso — e um
          CSV de milhares de linhas leva tempo suficiente para a ausência de barra parecer travamento.
        */}
        {!confirmedResult ? (
          <FileDropzone
            data-testid="import-companies-dropzone"
            accept={[".csv"]}
            maxBytes={uploadMaxBytes}
            maxFiles={1}
            disabled={preview !== null}
            label="Arraste o CSV aqui ou clique para escolher"
            upload={(file, onProgress) =>
              importCompaniesCsvWithProgress(file, onProgress, true).then((previewResult) => {
                setPendingFile(file);
                setPreview(previewResult);
                return previewResult;
              })
            }
          />
        ) : null}

        {preview && !confirmedResult ? (
          <div className="flex flex-col gap-1.5 rounded-lg border border-border bg-surface px-3 py-2.5">
            <p className="font-sans type-aux text-text">
              Prévia: {preview.imported} empresa(s) serão importada(s). Nada foi gravado ainda.
            </p>
            {preview.skipped.length > 0 ? (
              <p className="font-sans type-aux text-warning">
                {preview.skipped.length} linha(s) serão ignorada(s):{" "}
                {preview.skipped.map((s) => `linha ${s.row} (${s.reason})`).join("; ")}
              </p>
            ) : null}
            {confirmError ? <p className="font-sans type-aux text-danger">{confirmError}</p> : null}
            <div className="flex gap-2">
              <ActionButton
                className="px-2.5 py-1 type-button-sm"
                disabled={confirming}
                onClick={() => {
                  setPendingFile(null);
                  setPreview(null);
                  setConfirmError(null);
                }}
              >
                Cancelar
              </ActionButton>
              <ActionButton
                className="px-2.5 py-1 type-button-sm"
                disabled={confirming}
                onClick={() => void confirmarImportacao()}
              >
                {confirming ? "Confirmando…" : "Confirmar importação"}
              </ActionButton>
            </div>
          </div>
        ) : null}

        {confirmedResult ? (
          <div className="flex flex-col gap-1.5 rounded-lg border border-border bg-surface px-3 py-2.5">
            <p className="font-sans type-aux text-text">
              {confirmedResult.imported} empresa(s) importada(s) de verdade.
            </p>
            {confirmedResult.skipped.length > 0 ? (
              <p className="font-sans type-aux text-warning">
                {confirmedResult.skipped.length} linha(s) ignorada(s):{" "}
                {confirmedResult.skipped.map((s) => `linha ${s.row} (${s.reason})`).join("; ")}
              </p>
            ) : null}
            <ActionButton
              className="px-2.5 py-1 type-button-sm"
              onClick={() => handleOpenChange(false)}
            >
              Concluir
            </ActionButton>
          </div>
        ) : null}
      </div>
    </Dialog>
  );
}

/**
 * CRM-FINAL1 D2: quem só lê (Visualizador) não vê o gatilho de criação em NENHUMA lista — a
 * decisão mora aqui, uma vez, e não em cada tela que monta o diálogo.
 */
export function ImportCompaniesDialog(props: ComponentProps<typeof ImportCompaniesDialogInterno>) {
  return (
    <ComEscrita>
      <ImportCompaniesDialogInterno {...props} />
    </ComEscrita>
  );
}
