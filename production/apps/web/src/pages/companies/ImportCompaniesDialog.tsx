import { useState } from "react";
import { Button, Dialog, FileDropzone } from "design-system";
import { useShellData } from "../../shell/useSession.js";
import { importCompaniesCsvWithProgress, type ImportCompaniesResult } from "../../api/companies.js";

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
  // Fase 3 (A6): limite real desta organização, não um número cravado no código.
  const { organization } = useShellData();
  const uploadMaxBytes = organization?.uploadMaxBytes ?? 25 * 1024 * 1024;
  const [open, setOpen] = useState(false);
  const [result, setResult] = useState<ImportCompaniesResult | null>(null);

  function handleOpenChange(next: boolean) {
    setOpen(next);
    if (!next) {
      setResult(null);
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
        {/*
          Fase 3 do doc 14 (escopo 6, D09): era um `<input type="file">` solto, sem progresso — e um
          CSV de milhares de linhas leva tempo suficiente para a ausência de barra parecer travamento.
        */}
        <FileDropzone
          data-testid="import-companies-dropzone"
          accept={[".csv"]}
          maxBytes={uploadMaxBytes}
          maxFiles={1}
          label="Arraste o CSV aqui ou clique para escolher"
          upload={(file, onProgress) =>
            importCompaniesCsvWithProgress(file, onProgress).then((imported) => {
              setResult(imported);
              // Recarrega a lista de empresas da tela — sem isto o import acontece de verdade e a
              // tabela continua mostrando o estado anterior.
              onImported();
              return imported;
            })
          }
        />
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
