import {
  useCallback,
  useId,
  useMemo,
  useRef,
  useState,
  type DragEvent,
  type InputHTMLAttributes,
  type ReactNode,
} from "react";
import { AvisoDeCustoDeIa, useCustoDeIa } from "./AvisoDeCustoDeIa.js";
import { ApiError } from "../api/client.js";
import {
  extractCnpjFromDocument,
  lookupCnpj,
  type CnpjEnrichmentDto,
} from "../api/cnpj-enrichment.js";
import { isIrregularRegistration } from "../api/enrichment.js";
import { formatCnpj, isValidCnpjFormat, onlyDigits } from "./cnpj-format.js";
import { formatDecimalBR } from "./number.js";

/*
 * Fase 3 do refactor de interface (doc VOCABULARIO-DE-CLASSES.md): classes Tailwind inline,
 * sem o pacote `design-system`. `Badge`/`Field`/`Input` ficam locais a este módulo (mesma
 * anatomia já usada em `pages/reports/ui.tsx` e `pages/admin/ui.tsx`); `FileDropzone` é cópia
 * local do componente do pacote — mesma fila, progresso, retry e acessibilidade da cópia já
 * feita em `pages/companies/ImportCompaniesDialog.tsx`, porque este arquivo é o outro
 * consumidor fora do pacote.
 */

type BadgeVariant = "success" | "warning" | "danger";

const badgeToneClasses: Record<BadgeVariant, string> = {
  success: "bg-success-bg text-success",
  warning: "bg-warning-bg text-warning",
  danger: "bg-danger-bg text-danger",
};

const badgeDotClasses: Record<BadgeVariant, string> = {
  success: "bg-success",
  warning: "bg-warning",
  danger: "bg-danger",
};

/** Selo local — mesma anatomia do `Badge` do pacote compartilhado, sem o import. */
function Badge({ variant, children }: { variant: BadgeVariant; children: ReactNode }) {
  return (
    <span
      className={`inline-flex h-[22px] items-center gap-1.5 rounded-full px-2.5 type-badge ${badgeToneClasses[variant]}`}
    >
      <span className={`h-1.5 w-1.5 flex-shrink-0 rounded-full ${badgeDotClasses[variant]}`} />
      {children}
    </span>
  );
}

/** Campo local — mesma anatomia do `Field` do pacote compartilhado, sem o import. */
function Field({
  label,
  htmlFor,
  help,
  error,
  children,
}: {
  label: string;
  htmlFor: string;
  help?: string;
  error?: boolean;
  children: ReactNode;
}) {
  return (
    <div className="flex max-w-80 flex-col gap-1.5">
      <label htmlFor={htmlFor} className="type-eyebrow text-text-soft">
        {label}
      </label>
      {children}
      {help ? (
        <span className={`font-sans type-aux ${error ? "text-danger" : "text-text-muted"}`}>
          {help}
        </span>
      ) : null}
    </div>
  );
}

/** Campo de texto local — mesma anatomia do `Input` do pacote compartilhado, sem o import. */
function Input({
  error,
  className = "",
  ...props
}: InputHTMLAttributes<HTMLInputElement> & { error?: boolean }) {
  return (
    <input
      className={`h-[34px] rounded-lg border bg-surface px-2.5 font-sans text-xs text-text focus:border-accent ${
        error ? "border-danger" : "border-border-strong"
      } ${className}`}
      {...props}
    />
  );
}

/**
 * Contador de id de item da fila — módulo a módulo, não colide com a instância do pacote nem
 * com a de `ImportCompaniesDialog.tsx`. Mesma razão de existir do original: desempatar o
 * MESMO arquivo adicionado duas vezes.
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
 * acessível, fila com progresso real via `XMLHttpRequest`, retry por item, `aria-live`) da
 * cópia já feita em `pages/companies/ImportCompaniesDialog.tsx`.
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

export interface CnpjEnrichmentFieldProps {
  id: string;
  label: string;
  value: string;
  onChange: (cnpj: string) => void;
  /** Disparado só quando uma consulta REAL (digitação ou upload) traz enriquecimento — o formulário chamador decide o que fazer (ex. sugerir razão social). */
  onEnriched?: (enrichment: CnpjEnrichmentDto) => void;
  error?: boolean;
  help?: string;
}

/**
 * A prévia usa a MESMA régua da lista de Empresas (`isIrregularRegistration`, da Fase 4 do
 * doc 14): BAIXADA/INAPTA/SUSPENSA/NULA são perigo, não aviso. Antes desta fase a prévia
 * pintava de amarelo tudo que não fosse "ATIVA" — a mesma empresa aparecia em amarelo no
 * cadastro e em vermelho na lista, dois minutos depois.
 */
function situacaoBadgeVariant(status: string): "success" | "danger" | "warning" {
  if (isIrregularRegistration(status)) return "danger";
  return status.trim().toUpperCase() === "ATIVA" ? "success" : "warning";
}

/**
 * A prévia do que a Receita devolveu, extraída do campo. Fica separada porque é uma lista de
 * ramos opcionais (fantasia, matriz/filial, CNAE, endereço) e, dentro do componente
 * principal, ela sozinha empurrava a complexidade cognitiva acima do limite do lint — e
 * porque ler o campo não deveria exigir ler a prévia inteira antes.
 */
function PreviaDoCnpj({ id, preview }: { id: string; preview: CnpjEnrichmentDto }) {
  return (
    <div
      data-testid={id + "-previa"}
      className="flex flex-col gap-1.5 rounded-md border border-border-subtle bg-surface-muted p-3"
    >
      <div className="flex items-center justify-between gap-2">
        <p className="type-card-title text-text">
          {preview.legalName ?? "Razão social não informada"}
        </p>
        {preview.registrationStatus ? (
          <Badge variant={situacaoBadgeVariant(preview.registrationStatus)}>
            {preview.registrationStatus}
          </Badge>
        ) : null}
      </div>
      {/*
        O fantasia aparece como APELIDO, e rotulado como tal: sem o rótulo, "PETROBRAS -
        EDISE" logo abaixo da razão social parece o nome da empresa — e é o nome do
        edifício-sede.
      */}
      {preview.tradeName ? (
        <p className="type-aux text-text-muted">Apelido: {preview.tradeName}</p>
      ) : null}
      {preview.branchType ? (
        <p className="type-aux text-text-muted">
          {preview.branchType === "matriz"
            ? "Matriz"
            : "Filial — o cadastro da matriz é outro CNPJ"}
        </p>
      ) : null}
      {preview.cnaeDescription ? (
        <p className="type-aux text-text-muted">
          CNAE {preview.cnaeCode}: {preview.cnaeDescription}
        </p>
      ) : null}
      {preview.address ? (
        <p className="type-aux text-text-muted">
          {[
            preview.address.street,
            preview.address.number,
            preview.address.city,
            preview.address.state,
          ]
            .filter(Boolean)
            .join(", ")}
        </p>
      ) : null}
    </div>
  );
}

/**
 * Entrada real de CNPJ com as 2 vias decididas na Fase 14/15 (doc 12 §3): digitar (consulta
 * automática ao sair do campo, se o dígito verificador conferir) OU enviar o cartão CNPJ —
 * PDF lido na hora, imagem por OCR. Usado nos 2 cadastros reais (organização no wizard de
 * Setup, Empresa do CRM) — único componente, nunca duplicado entre os dois formulários.
 *
 * ### O que a Fase 4 do doc 19 mudou aqui
 *
 * 1. **O envio do documento virou `FileDropzone`.** Era um `<input type="file">` escondido
 *    atrás de um botão "Enviar documento": sem arrastar-soltar, sem nome do arquivo, sem
 *    progresso e sem tentar de novo depois de um erro — exatamente a lista de defeitos que
 *    fez o componente existir. O cartão CNPJ é **um** arquivo, então `maxFiles={1}`.
 * 2. **O dígito verificador passou a falar.** A validação local já existia, mas só decidia,
 *    em silêncio, se valia a pena consultar: quem digitasse um CNPJ errado não recebia nada
 *    — nem consulta, nem erro. Agora o campo diz que o dígito não confere assim que os 14
 *    dígitos estão lá, sem gastar uma consulta para descobrir o óbvio.
 * 3. **A prévia diz o que importa antes de cadastrar**: situação cadastral sinalizada
 *    (BAIXADA/INAPTA em vermelho, não em amarelo genérico), nome fantasia como apelido, e
 *    se aquele CNPJ é matriz ou filial.
 *
 * ### Sobre a barra de progresso do envio
 * `FileDropzone` mostra progresso quando o uploader reporta bytes (`XMLHttpRequest`).
 * `extractCnpjFromDocument` usa `fetch` — deliberado, porque este endpoint é público e o
 * cliente dele foge do `client.ts` autenticado — então a barra fica **indeterminada** em vez
 * de mentir um percentual. Para um arquivo de cartão CNPJ (dezenas de KB) a diferença é o
 * pisca de uma barra; para o OCR, o que demora não é o upload, é o job no Temporal.
 */
export function CnpjEnrichmentField({
  id,
  label,
  value,
  onChange,
  onEnriched,
  error,
  help,
}: CnpjEnrichmentFieldProps) {
  const [loading, setLoading] = useState(false);
  const [lookupError, setLookupError] = useState<string | null>(null);
  const [preview, setPreview] = useState<CnpjEnrichmentDto | null>(null);
  const custo = useCustoDeIa("cnpj-imagem");

  const digitos = onlyDigits(value);
  const digitoNaoConfere = digitos.length === 14 && !isValidCnpjFormat(value);

  async function runLookup(cnpj: string) {
    if (!isValidCnpjFormat(cnpj)) return;
    setLoading(true);
    setLookupError(null);
    try {
      const enrichment = await lookupCnpj(cnpj);
      setPreview(enrichment);
      onEnriched?.(enrichment);
    } catch (err) {
      setPreview(null);
      setLookupError(
        err instanceof ApiError ? err.message : "não foi possível consultar o CNPJ agora",
      );
    } finally {
      setLoading(false);
    }
  }

  /**
   * O `FileDropzone` cuida da fila, do estado por arquivo e do "tentar novamente"; o que
   * cabe aqui é o efeito no formulário — preencher o campo com o CNPJ extraído e publicar o
   * enriquecimento. Um erro é devolvido como `Error` (não engolido) porque é assim que o
   * componente marca o item como falho e oferece a nova tentativa.
   */
  async function enviarCartao(file: File) {
    setLookupError(null);
    try {
      const result = await extractCnpjFromDocument(file);
      onChange(formatCnpj(result.cnpj));
      setPreview(result.enrichment);
      onEnriched?.(result.enrichment);
      return result;
    } catch (err) {
      const message =
        err instanceof ApiError ? err.message : "não foi possível extrair o CNPJ deste arquivo";
      setPreview(null);
      // `cause` preservada: sem ela, o erro que o FileDropzone mostra perde a origem real
      // (a resposta da API) e o rastro morre aqui.
      throw new Error(message, { cause: err });
    }
  }

  const mensagemDeAjuda = digitoNaoConfere
    ? "CNPJ inválido: o dígito verificador não confere."
    : help;

  return (
    <div className="cnpj-campo flex flex-col gap-2">
      <Field label={label} htmlFor={id} error={error || digitoNaoConfere} help={mensagemDeAjuda}>
        <Input
          id={id}
          placeholder="00.000.000/0001-00"
          inputMode="numeric"
          error={error || digitoNaoConfere}
          value={value}
          /**
           * Formata enquanto digita, mas só a partir dos 14 dígitos: mascarar no meio da
           * digitação briga com quem cola um CNPJ já formatado e com quem apaga um caractere.
           */
          onChange={(event) => {
            const bruto = event.target.value;
            onChange(onlyDigits(bruto).length === 14 ? formatCnpj(bruto) : bruto);
          }}
          onBlur={(event) => void runLookup(event.target.value)}
        />
      </Field>

      <FileDropzone
        data-testid={`${id}-cartao-cnpj`}
        label="Arraste o cartão CNPJ aqui ou clique para escolher"
        hint="PDF é lido na hora, sem custo. Foto ou print passam por leitura de imagem com IA. Limite de 300 páginas por documento."
        accept={custo.bloqueado ? [".pdf"] : [".pdf", ".png", ".jpg", ".jpeg", ".webp"]}
        maxFiles={1}
        upload={(file) => enviarCartao(file)}
      />
      <AvisoDeCustoDeIa custo={custo}>Só para foto ou print.</AvisoDeCustoDeIa>

      {loading ? <p className="type-aux text-text-muted">Consultando CNPJ…</p> : null}
      {lookupError ? <p className="type-aux text-danger">{lookupError}</p> : null}

      {preview ? <PreviaDoCnpj id={id} preview={preview} /> : null}
    </div>
  );
}
