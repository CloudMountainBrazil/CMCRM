import { useRef, useState } from "react";
import { Button, Dialog } from "design-system";
import { ApiError } from "../../api/client.js";
import { importCompaniesCsv, type ImportCompaniesResult } from "../../api/companies.js";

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
 */
export function ImportCompaniesDialog({ onImported }: ImportCompaniesDialogProps) {
  const [open, setOpen] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<ImportCompaniesResult | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  function handleOpenChange(next: boolean) {
    setOpen(next);
    if (!next) {
      setError(null);
      setResult(null);
      if (inputRef.current) inputRef.current.value = "";
    }
  }

  async function handleFileChange() {
    const file = inputRef.current?.files?.[0];
    if (!file) return;
    setSubmitting(true);
    setError(null);
    setResult(null);
    try {
      const outcome = await importCompaniesCsv(file);
      setResult(outcome);
      onImported();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Não foi possível importar o arquivo.");
    } finally {
      setSubmitting(false);
      if (inputRef.current) inputRef.current.value = "";
    }
  }

  return (
    <Dialog
      trigger={
        <Button type="button" variant="secondary">
          Importar
        </Button>
      }
      title="Importar empresas"
      description="CSV com cabeçalho 'nome' (obrigatório) e, opcionalmente, 'segmento', 'cnpj', 'setor', 'dominio'."
      open={open}
      onOpenChange={handleOpenChange}
    >
      <div className="flex flex-col gap-3">
        <input
          ref={inputRef}
          type="file"
          accept=".csv,text/csv"
          disabled={submitting}
          onChange={() => void handleFileChange()}
          className="font-sans text-xs text-text"
        />
        {submitting ? (
          <p className="font-sans text-xs text-text-muted">Enviando e processando…</p>
        ) : null}
        {error ? <p className="font-sans text-[12px] text-danger">{error}</p> : null}
        {result ? (
          <div className="flex flex-col gap-1.5 rounded-ds border border-border bg-surface px-3 py-2.5">
            <p className="font-sans text-xs text-text">
              {result.imported} empresa(s) importada(s) de verdade.
            </p>
            {result.skipped.length > 0 ? (
              <p className="font-sans text-[11px] text-warning">
                {result.skipped.length} linha(s) ignorada(s):{" "}
                {result.skipped.map((s) => `linha ${s.row} (${s.reason})`).join("; ")}
              </p>
            ) : null}
            <Button
              type="button"
              variant="secondary"
              className="h-7 px-2.5 text-xs"
              onClick={() => handleOpenChange(false)}
            >
              Concluir
            </Button>
          </div>
        ) : null}
      </div>
    </Dialog>
  );
}
