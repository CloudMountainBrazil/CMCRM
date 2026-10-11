import { useCallback, useId, useMemo, useRef, useState, type DragEvent } from "react";

/**
 * Contador de id de item da fila.
 *
 * doc 19 Fase 6: era `Math.random().toString(36).slice(2, 8)`. O sufixo existe para desempatar
 * o MESMO arquivo (mesmo nome, tamanho e data) adicionado duas vezes — e para isso um contador
 * é estritamente melhor que aleatoriedade: seis dígitos de base 36 tornam a colisão
 * improvável, um contador a torna impossível. O escopo é o módulo, então dois `FileDropzone`
 * na mesma página também não colidem.
 */
let sequenciaDeItens = 0;
function proximoIdDeItem(): string {
  sequenciaDeItens += 1;
  return String(sequenciaDeItens);
}

/**
 * Fase 3 do plano de produção (doc 14 §2, escopo 6 / decisão D09) — **`FileDropzone`**: o
 * componente de upload que o produto não tinha.
 *
 * Antes desta fase cada ponto de upload era um `<input type="file">` solto: um arquivo por vez,
 * sem progresso, sem lista, sem validação antes de gastar rede, e cada tela com um visual
 * diferente. D09 pede o conjunto — arrastar-soltar **e** botão, lote, progresso por arquivo, lista
 * com metadados.
 *
 * ### Por que o upload é injetado (`upload` prop)
 * O design system não conhece autenticação, `API_BASE_URL` nem o formato de erro da API — e não
 * deve. O chamador passa uma função que sobe UM arquivo e reporta progresso; este componente
 * cuida de fila, estado por arquivo, validação, retry e acessibilidade.
 *
 * ### Por que progresso real exige XHR (nota do §2 da fase)
 * `fetch` **não reporta progresso de upload** — não há evento de bytes enviados na Fetch API
 * (`ReadableStream` como corpo ainda não é suportado de forma utilizável para isso em todos os
 * navegadores). Quem implementa a prop `upload` precisa usar `XMLHttpRequest.upload.onprogress`.
 * Se a implementação não chamar `onProgress`, a barra fica indeterminada em vez de mentir um
 * percentual.
 *
 * ### Uma requisição por arquivo, de propósito
 * O backend aceita lote (`readUploads`), mas a fila aqui envia **um arquivo por requisição**: é o
 * que permite progresso individual, erro individual e **retry individual**. Um POST único com 5
 * arquivos só sabe falhar inteiro — e foi o que o §2 pediu para evitar ("1 falha isolada").
 *
 * ### Acessibilidade
 * A área de soltar é um `<button>` de verdade (não uma `div` com `onClick`): recebe foco na ordem
 * natural, aciona por Enter e Espaço sem `onKeyDown` manual, e é anunciada como botão. O input de
 * arquivo fica escondido mas presente, rotulado. Cada mudança de estado da fila é anunciada por
 * uma região `aria-live`, porque progresso puramente visual não existe para leitor de tela.
 */

export type FileUploadStatus = "aguardando" | "enviando" | "concluido" | "erro";

export interface FileQueueItem {
  /** Estável durante toda a vida do item — a `key` do React e o alvo do retry. */
  id: string;
  file: File;
  status: FileUploadStatus;
  /** 0-100, ou `null` quando o uploader não reporta progresso (barra indeterminada). */
  progress: number | null;
  error: string | null;
}

export interface FileDropzoneProps {
  /**
   * Quanto tempo (ms) manter um item CONCLUÍDO na fila antes de removê-lo. A fila é UI transitória:
   * quando o arquivo já aparece na lista de destino da tela (documentos, gravações), manter o item
   * aqui mostra o mesmo arquivo duas vezes, em dois estados diferentes e lado a lado — foi
   * exatamente o que a validação visual desta fase encontrou. Itens com ERRO nunca são removidos:
   * eles têm o botão de tentar novamente.
   */
  clearCompletedAfterMs?: number;
  /**
   * Sobe UM arquivo. Chame `onProgress` com 0-100 conforme os bytes saem (via
   * `XMLHttpRequest.upload.onprogress` — `fetch` não reporta isso). Rejeitar com `Error` faz o
   * item entrar em estado de erro com a mensagem, e o retry fica disponível.
   */
  upload: (file: File, onProgress: (percent: number) => void) => Promise<unknown>;
  /** Extensões aceitas, ex. `[".pdf", ".png"]`. Vira o `accept` do input e a validação local. */
  accept?: readonly string[];
  /** Limite por arquivo em bytes. Validado ANTES de gastar rede. */
  maxBytes?: number;
  maxFiles?: number;
  /** Rótulo da área. */
  label?: string;
  hint?: string;
  disabled?: boolean;
  /** Chamado quando um arquivo conclui, com o que a API devolveu. */
  onUploaded?: (file: File, result: unknown) => void;
  /** Chamado quando a fila inteira termina (nenhum item `enviando`/`aguardando`). */
  onQueueSettled?: (summary: { concluidos: number; comErro: number }) => void;
  "data-testid"?: string;
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  const mb = bytes / 1024 / 1024;
  // Sem decimal quando o número é redondo: "25 MB" e não "25.0 MB" (o limite configurado é
  // sempre redondo, e o decimal só aparecia por causa do `toFixed(1)` fixo).
  return `${Number.isInteger(mb) ? mb : mb.toFixed(1)} MB`;
}

function extensionOf(name: string): string {
  const dot = name.lastIndexOf(".");
  return dot === -1 ? "" : name.slice(dot).toLowerCase();
}

export function FileDropzone({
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
        // Ver `clearCompletedAfterMs`: o item sai da fila para não duplicar o arquivo que já
        // apareceu na lista de destino. Tempo suficiente para a pessoa ver o "concluído".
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

  /**
   * Envia em sequência e, no fim, avisa quem estava esperando a fila inteira.
   *
   * doc 19 Fase 6: era uma IIFE assíncrona escrita dentro de `enqueue`, com o
   * `setItems(current => ...)` dentro dela — quatro níveis de função aninhada. Como função
   * nomeada, o `enqueue` volta a ser legível de cima a baixo: valida, enfileira, envia.
   */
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

      /**
       * Envia em sequência, não em paralelo. Cinco uploads simultâneos de 25MB competem pela
       * banda do usuário e fazem todas as barras andarem devagar ao mesmo tempo — a fila
       * sequencial termina o primeiro arquivo mais rápido e dá feedback de progresso real.
       */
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
        className={`flex w-full flex-col items-center justify-center gap-1 rounded-ds border-2 border-dashed px-4 py-6 font-sans text-xs transition-colors ${
          isDragging
            ? "border-primary bg-primary/5 text-text"
            : "border-border-strong bg-surface text-text-soft hover:border-primary/60"
        } disabled:cursor-not-allowed disabled:opacity-60`}
      >
        <span className="font-medium text-text">{label}</span>
        {accept ? <span className="text-[11px] text-text-muted">{accept.join(", ")}</span> : null}
        {maxBytes ? (
          <span className="text-[11px] text-text-muted">
            até {formatBytes(maxBytes)} por arquivo
          </span>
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
        className="sr-only"
        onChange={(event) => {
          if (event.target.files?.length) enqueue(event.target.files);
          // Zera para permitir reenviar o MESMO arquivo depois de um erro — sem isto o
          // `change` não dispara na segunda seleção idêntica.
          event.target.value = "";
        }}
      />

      {hint ? (
        <p id={`${inputId}-hint`} className="font-sans text-[11px] text-text-muted">
          {hint}
        </p>
      ) : null}

      {rejections.length > 0 ? (
        <ul className="flex flex-col gap-0.5 rounded-ds border border-danger/40 bg-danger/5 p-2.5">
          {rejections.map((message) => (
            <li key={message} className="font-sans text-[11px] text-danger">
              {message}
            </li>
          ))}
        </ul>
      ) : null}

      {/*
        Progresso só visual não existe para leitor de tela. `aria-live="polite"` anuncia cada
        transição de estado sem interromper o que a pessoa está fazendo.
      */}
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
            <li
              key={item.id}
              data-testid={`file-item-${item.status}`}
              /*
                Borda TRACEJADA, o mesmo sinal da área de soltar: marca a fila como UI transitória e
                a distingue da lista de destino da tela (que usa cards de borda sólida). Sem isso,
                durante o intervalo em que os dois convivem, o mesmo arquivo aparece em dois cards
                de peso visual idêntico e lê-se como duplicação — achado da validação visual desta
                fase.
              */
              className="flex flex-col gap-1 rounded-ds border border-dashed border-border bg-surface/60 p-2.5"
            >
              <div className="flex items-start justify-between gap-2">
                <div className="flex min-w-0 flex-col">
                  <span className="truncate font-sans text-xs font-medium text-text">
                    {item.file.name}
                  </span>
                  {/* Metadados pedidos por D09: tamanho e tipo do que foi enviado. */}
                  <span className="font-sans text-[11px] text-text-muted">
                    {formatBytes(item.file.size)}
                    {item.file.type ? ` · ${item.file.type}` : ""}
                  </span>
                </div>
                <div className="flex shrink-0 items-center gap-2">
                  <span
                    className={`font-sans text-[11px] ${
                      item.status === "erro"
                        ? "text-danger"
                        : item.status === "concluido"
                          ? "text-success"
                          : "text-text-muted"
                    }`}
                  >
                    {item.status === "aguardando"
                      ? "na fila"
                      : item.status === "enviando"
                        ? item.progress === null
                          ? "enviando…"
                          : `${item.progress}%`
                        : item.status === "concluido"
                          ? "concluído"
                          : "erro"}
                  </span>
                  {item.status === "erro" ? (
                    <button
                      type="button"
                      onClick={() => void runUpload(item)}
                      className="rounded-ds border border-border px-2 py-0.5 font-sans text-[11px] text-text hover:border-primary"
                    >
                      Tentar novamente
                    </button>
                  ) : null}
                </div>
              </div>

              {/*
                Barra só enquanto ENVIA. Num item concluído ela não informa nada (o rótulo
                "concluído" já diz) e, ocupando a largura toda, lia-se como uma borda grossa
                colada no rodapé do card — ruído repetido a cada arquivo.
              */}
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
                    className={`h-full rounded-full bg-primary ${
                      item.progress === null ? "w-1/3 animate-pulse" : ""
                    }`}
                    style={item.progress === null ? undefined : { width: `${item.progress}%` }}
                  />
                </div>
              ) : null}

              {item.error ? (
                <p className="font-sans text-[11px] text-danger">{item.error}</p>
              ) : null}
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}
