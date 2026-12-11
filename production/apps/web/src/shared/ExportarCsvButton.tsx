import { useState } from "react";
import { FileDown } from "lucide-react";
import { ApiError, apiDownload } from "../api/client.js";
import { useCapacidadeDaSessao } from "./permissao.js";

/**
 * CRM-L14 — "Exportar CSV" das telas de Pessoas e Leads. O arquivo é o que a lista mostra para
 * quem pede (a API aplica o recorte por perfil e deixa titular anonimizado de fora). Só aparece
 * para quem tem `reports.view`, a mesma capacidade que o servidor exige (sem ela a rota é 403).
 */
export function ExportarCsvButton({ path }: { path: string }) {
  const pode = useCapacidadeDaSessao("reports.view");
  const [exportando, setExportando] = useState(false);
  const [erro, setErro] = useState<string | null>(null);
  if (!pode) return null;

  async function exportar() {
    setExportando(true);
    setErro(null);
    try {
      const { blob, fileName } = await apiDownload(path);
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement("a");
      anchor.href = url;
      anchor.download = fileName;
      anchor.click();
      URL.revokeObjectURL(url);
    } catch (err) {
      setErro(err instanceof ApiError ? err.message : "Não foi possível exportar.");
    } finally {
      setExportando(false);
    }
  }

  return (
    <>
      <button
        type="button"
        disabled={exportando}
        onClick={() => void exportar()}
        className="inline-flex items-center gap-1.5 rounded-lg border border-line bg-transparent px-3 py-1.5 type-button-sm text-accent hover:bg-mist disabled:opacity-60"
      >
        <FileDown size={14} aria-hidden="true" />
        {exportando ? "Gerando…" : "Exportar CSV"}
      </button>
      {erro ? (
        <span role="alert" className="type-aux text-danger">
          {erro}
        </span>
      ) : null}
    </>
  );
}

export interface FiltrosDaLista {
  q?: string;
  incluirArquivadas?: boolean;
  campoPersonalizadoId?: string;
  campoPersonalizadoValor?: string;
}

/** Exportar CSV com os MESMOS filtros da lista de Pessoas (`base="people"`) ou de Leads. */
export function ExportarCsvDaLista({
  base,
  filtros,
}: {
  base: "people" | "leads";
  filtros: FiltrosDaLista;
}) {
  const params = new URLSearchParams();
  const q = filtros.q?.trim();
  if (q) params.set("q", q);
  if (filtros.incluirArquivadas) params.set("includeArchived", "true");
  if (filtros.campoPersonalizadoId) params.set("customFieldId", filtros.campoPersonalizadoId);
  if (filtros.campoPersonalizadoValor) {
    params.set("customFieldValue", filtros.campoPersonalizadoValor);
  }
  const search = params.toString();
  return <ExportarCsvButton path={`/${base}/export${search ? "?" + search : ""}`} />;
}
