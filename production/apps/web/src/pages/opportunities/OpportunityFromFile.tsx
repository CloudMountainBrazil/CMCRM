import { useEffect, useRef, useState } from "react";
import { FileText, UploadCloud, ArrowLeft, ChevronRight } from "lucide-react";
import { listDrafts, startDraft, type OpportunityDraft } from "../../api/opportunity-drafts.js";
import { updateDocument, downloadDocument } from "../../api/documents.js";
import { InlineError } from "../../shared/InlineError.js";
import { ApiError } from "../../api/client.js";
import { AvisoDeCustoDeIa, useCustoDeIa } from "../../shared/AvisoDeCustoDeIa.js";

const labels: Record<string, string> = {
  name: "Nome",
  companyName: "Comprador",
  cnpj: "CNPJ",
  value: "Valor",
  auctionDate: "Pregão",
  deadline: "Entrega da proposta",
  description: "Objeto",
  vertical: "Vertical",
  subvertical: "Subvertical",
  procurementModality: "Modalidade",
  procurementSubtype: "Critério",
};
function ready(row: OpportunityDraft) {
  return row.status === "processado" && (row.state === "revisao" || row.state === "manual");
}
function pending(row: OpportunityDraft) {
  return row.status === "enviado" || row.status === "processando";
}
function status(row: OpportunityDraft) {
  if (ready(row)) return row.state === "manual" ? "Completar cadastro" : "Revisar dados";
  if (pending(row)) return "Em análise";
  if (row.status === "infectado") return "Bloqueado pelo antivírus";
  return "Falha no processamento";
}

export function DraftSummary({ draft }: { draft: OpportunityDraft }) {
  const [failed, setFailed] = useState(false);
  async function download() {
    setFailed(false);
    try {
      await downloadDocument(draft.id);
    } catch {
      setFailed(true);
    }
  }
  const fields = draft.fields;
  const quotes = Object.entries(fields?.evidence ?? {});
  return (
    <section className="min-w-0 rounded-lg border border-border bg-mist p-3 text-text">
      <div className="flex items-center gap-2 text-sm font-semibold">
        <FileText aria-hidden size={17} />
        <span className="min-w-0 break-all">{draft.fileName}</span>
        <button
          type="button"
          className="ml-auto shrink-0 min-h-9 text-xs text-accent"
          onClick={() => void download()}
        >
          Baixar original
        </button>
      </div>
      {failed && (
        <p role="alert" className="text-xs text-danger">
          Não foi possível baixar o arquivo. Confira o acesso e tente de novo.
        </p>
      )}
      <p className="mt-1 type-aux text-text-muted">
        Confira os dados antes de criar a oportunidade. O arquivo será anexado automaticamente.
      </p>
      {draft.note && (
        <p
          className="mt-1 type-aux font-semibold text-warning"
          role={draft.note.includes("baixa confiança") ? "alert" : "status"}
        >
          {draft.note}
        </p>
      )}
      {(fields?.companyName || fields?.cnpj) && (
        <p className="mt-1 type-aux">
          Comprador no arquivo · {[fields.companyName, fields.cnpj].filter(Boolean).join(" · ")}.{" "}
          {draft.matchedCompany
            ? "Empresa localizada pelo CNPJ. Confira o vínculo."
            : "Escolha a empresa no cadastro."}
        </p>
      )}
      {quotes.length > 0 && (
        <details className="mt-2 text-xs">
          <summary className="cursor-pointer font-semibold text-accent">
            Ver trechos usados pela IA ({quotes.length})
          </summary>
          <dl className="mt-2 grid max-h-52 gap-2 overflow-auto break-words">
            {quotes.map(([key, quote]) => (
              <div key={key}>
                <dt className="flex flex-wrap items-baseline gap-x-2 font-semibold">
                  {labels[key] ?? key}
                  {fields?.locations?.[key] && (
                    <span className="font-normal text-text-muted">{fields.locations[key]}</span>
                  )}
                </dt>
                <dd className="text-text-muted">“{quote}”</dd>
              </div>
            ))}
          </dl>
        </details>
      )}
    </section>
  );
}

function progressHint(progress: number | null, selected?: string) {
  if (progress !== null) return "Enviando arquivo. Aguarde o recebimento.";
  if (selected) return "Arquivo recebido. Você pode fechar a janela e retomar a análise aqui.";
  return "A IA sugere dados a partir do texto e usa o saldo de IA da organização. A oportunidade só é criada quando você confirmar.";
}

export function OpportunityFromFile({
  onReview,
  onBack,
}: {
  onReview: (draft: OpportunityDraft) => void;
  onBack: () => void;
}) {
  const [progress, setProgress] = useState<number | null>(null);
  const [rows, setRows] = useState<OpportunityDraft[]>([]);
  const [selected, setSelected] = useState<string>();
  const [error, setError] = useState<string | null>(null);
  const [reload, setReload] = useState(0);
  const [archiving, setArchiving] = useState<string>();
  // R2-08/R2-09: a leitura do arquivo é paga; o custo máximo aparece antes e, sem ele, não há envio.
  const custo = useCustoDeIa("documento");
  const inFlight = useRef(false);
  const review = useRef(onReview);
  useEffect(() => {
    review.current = onReview;
  }, [onReview]);
  useEffect(() => {
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    async function load() {
      try {
        const list = await listDrafts();
        if (cancelled) return;
        setRows(list);
        let row = list.find((d) => d.id === selected);
        if (selected && !row) row = (await listDrafts(selected))[0];
        if (cancelled) return;
        if (row && ready(row)) {
          review.current(row);
          return;
        }
        if (selected && (!row || !pending(row))) setSelected(undefined);
        if (list.some(pending) || (row && pending(row)))
          timer = setTimeout(() => void load(), 3500);
      } catch {
        if (!cancelled)
          setError(
            "Não foi possível atualizar as análises. O trabalho recebido pelo servidor continua.",
          );
      }
    }
    void load();
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [reload, selected]);
  async function upload(file: File) {
    if (inFlight.current || custo.bloqueado) return;
    inFlight.current = true;
    setProgress(0);
    setSelected(undefined);
    setError(null);
    try {
      const doc = await startDraft(file, setProgress);
      setSelected(doc.id);
      setReload((n) => n + 1);
    } catch (e) {
      setError(
        e instanceof ApiError
          ? e.message
          : "Envio interrompido. Atualize a lista antes de repetir.",
      );
    } finally {
      setProgress(null);
      inFlight.current = false;
    }
  }
  async function archive(id: string) {
    setArchiving(id);
    try {
      await updateDocument(id, { archived: true });
      setRows((current) => current.filter((d) => d.id !== id));
      setReload((n) => n + 1);
    } catch {
      setError("Não foi possível arquivar o rascunho.");
    } finally {
      setArchiving(undefined);
    }
  }
  return (
    <div className="flex min-w-0 flex-col gap-4 py-2">
      <button
        type="button"
        className="flex w-fit items-center gap-1 text-xs font-semibold text-accent"
        onClick={onBack}
      >
        <ArrowLeft size={14} /> Voltar ao formulário
      </button>
      <AvisoDeCustoDeIa custo={custo}>A leitura do arquivo usa IA.</AvisoDeCustoDeIa>
      <label
        className="flex cursor-pointer flex-col items-center gap-2 rounded-xl border border-dashed border-accent bg-mist px-4 py-6 text-center focus-within:ring-2 focus-within:ring-accent"
        onDragOver={(e) => e.preventDefault()}
        onDrop={(e) => {
          e.preventDefault();
          const files = e.dataTransfer.files;
          if (files.length === 1 && files[0]) void upload(files[0]);
          else setError("Escolha um único arquivo por oportunidade.");
        }}
      >
        <UploadCloud size={28} className="text-accent" aria-hidden />
        <span className="text-sm font-semibold text-text">Escolher ou arrastar um arquivo</span>
        <span className="type-aux text-text-muted">
          PDF digital ou digitalizado, Word, Excel, PNG, JPEG, WebP, TXT, CSV ou Markdown. Limite de
          300 páginas por documento em PDF.
        </span>
        <input
          type="file"
          aria-label="Arquivo da oportunidade"
          className="sr-only"
          accept=".pdf,.docx,.doc,.xlsx,.xls,.png,.jpg,.jpeg,.webp,.txt,.csv,.md"
          disabled={progress !== null || custo.bloqueado}
          onChange={(e) => {
            const file = e.target.files?.[0];
            e.target.value = "";
            if (file) void upload(file);
          }}
        />
        {progress !== null && (
          <progress
            aria-label="Envio do arquivo"
            max={100}
            value={progress}
            className="w-full max-w-64"
          />
        )}
      </label>
      <p className="type-aux text-text-muted" role="status">
        {progressHint(progress, selected)}
      </p>
      {error && (
        <div>
          <InlineError message={error} />
          <button
            type="button"
            className="type-button-sm text-accent"
            onClick={() => {
              setError(null);
              setReload((n) => n + 1);
            }}
          >
            Atualizar lista
          </button>
        </div>
      )}
      {rows.length > 0 && (
        <section className="min-w-0">
          <h3 className="mb-1 text-sm font-semibold">Análises recentes</h3>
          <ul className="divide-y divide-border">
            {rows.map((row) => (
              <li
                key={row.id}
                className="flex flex-wrap items-center justify-between gap-2 py-2 text-xs"
              >
                <div className="min-w-0 flex-1 basis-40">
                  <p className="break-all font-semibold">{row.fileName}</p>
                  <p className="mt-1 text-text-muted">
                    {new Date(row.createdAt).toLocaleString("pt-BR")}
                  </p>
                </div>
                <div className="flex items-center gap-3">
                  {ready(row) ? (
                    <button
                      className="flex min-h-9 items-center gap-1 font-semibold text-accent"
                      type="button"
                      disabled={progress !== null || !!archiving}
                      onClick={() => onReview(row)}
                    >
                      {status(row)} <ChevronRight size={14} />
                    </button>
                  ) : (
                    <span role="status">{status(row)}</span>
                  )}
                  {!pending(row) && (
                    <button
                      type="button"
                      className="min-h-9 text-text-muted hover:underline"
                      disabled={!!archiving}
                      onClick={() => void archive(row.id)}
                    >
                      Arquivar
                    </button>
                  )}
                </div>
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}
