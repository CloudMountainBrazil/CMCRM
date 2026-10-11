import { InlineError } from "../../shared/InlineError.js";
import { useState } from "react";
import { Dialog as RadixDialog } from "radix-ui";
import { X } from "lucide-react";
import { ApiError } from "../../api/client.js";
import { convertLead, type ConvertLeadResult, type LeadDto } from "../../api/leads.js";
import { CompanySearchField } from "../opportunities/CompanySearchField.js";

export interface ConvertLeadDialogProps {
  lead: LeadDto;
  onConverted: (result: ConvertLeadResult) => void;
}

/**
 * "Converter em oportunidade" real (Fase 3, doc 10 §3) — formulário mínimo pedido pelo
 * escopo desta fase: empresa (via `CompanySearchField`, o mesmo autocomplete real usado em
 * `CreateOpportunityDialog`), nome da oportunidade e valor opcional. Chama
 * `POST /leads/:id/convert` de verdade. Este NÃO é o `ConvertLeadDialog` do protótipo
 * (aquele fica dentro do módulo `communications`, Roteiro C, só existe na Fase 5, junto
 * com a fila de conversas de onde a conversão real parte lá) — este é um fluxo simples e
 * direto a partir da tela de Leads, suficiente para o escopo desta fase.
 *
 * Fase 3 do refactor de interface (doc VOCABULARIO-DE-CLASSES.md): diálogo via `radix-ui`
 * direto, classes Tailwind inline, sem o pacote compartilhado — mesma técnica de `CreateLeadDialog`
 * nesta mesma pasta.
 */
export function ConvertLeadDialog({ lead, onConverted }: ConvertLeadDialogProps) {
  const [open, setOpen] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [companyId, setCompanyId] = useState<string | null>(null);
  const [companyName, setCompanyName] = useState<string | null>(null);
  const [opportunityName, setOpportunityName] = useState(
    lead.contactName ? `Oportunidade — ${lead.contactName}` : "",
  );
  const [value, setValue] = useState("");

  function handleOpenChange(next: boolean) {
    setOpen(next);
    if (!next) {
      setError(null);
      setCompanyId(null);
      setCompanyName(null);
      setOpportunityName(lead.contactName ? `Oportunidade — ${lead.contactName}` : "");
      setValue("");
    }
  }

  async function handleSubmit() {
    if (!companyId) {
      setError("Selecione uma empresa.");
      return;
    }
    if (!opportunityName.trim()) {
      setError("Informe o nome da oportunidade.");
      return;
    }
    setSubmitting(true);
    setError(null);
    try {
      const parsedValue = value.trim() ? Number(value.replace(",", ".")) : undefined;
      const result = await convertLead(lead.id, {
        companyId,
        opportunityName: opportunityName.trim(),
        value: parsedValue !== undefined && Number.isFinite(parsedValue) ? parsedValue : undefined,
      });
      onConverted(result);
      handleOpenChange(false);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Não foi possível converter este lead.");
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <RadixDialog.Root open={open} onOpenChange={handleOpenChange}>
      <RadixDialog.Trigger asChild>
        <button
          type="button"
          className="inline-flex h-10 items-center gap-1.5 rounded-lg border border-transparent bg-brand-action px-3.5 text-sm font-semibold text-brand-action-contrast shadow-sm hover:bg-brand-action-hover"
        >
          Converter em oportunidade
        </button>
      </RadixDialog.Trigger>
      <RadixDialog.Portal>
        <RadixDialog.Overlay className="fixed inset-0 z-40 bg-ink/40" />
        <div className="pointer-events-none fixed inset-0 z-50 flex items-center justify-center p-4">
          <RadixDialog.Content className="pointer-events-auto flex max-h-[calc(100dvh-2rem)] w-full max-w-[380px] flex-col gap-3.5 overflow-y-auto rounded-xl bg-surface p-5 shadow-2xl outline-none">
            <div className="flex items-start justify-between gap-3">
              <RadixDialog.Title className="font-sans text-sm font-semibold text-text">
                Converter lead em oportunidade
              </RadixDialog.Title>
              <RadixDialog.Close
                aria-label="Fechar"
                className="flex h-6 w-6 shrink-0 items-center justify-center rounded-lg text-text-soft outline-none hover:bg-mist hover:text-text focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent focus-visible:-outline-offset-2"
              >
                <X aria-hidden="true" className="h-4 w-4" />
              </RadixDialog.Close>
            </div>
            <RadixDialog.Description className="font-sans text-xs text-text-soft">
              Cria uma oportunidade real vinculada à empresa escolhida e marca este lead como
              convertido.
            </RadixDialog.Description>
            <div className="flex flex-col gap-3">
              <div className="flex max-w-80 flex-col gap-1.5">
                <label
                  htmlFor="convert-lead-company"
                  className="font-sans text-xs font-medium text-text-soft"
                >
                  Empresa
                </label>
                <CompanySearchField
                  id="convert-lead-company"
                  onSelect={(company) => {
                    setCompanyId(company.id);
                    setCompanyName(company.name);
                  }}
                />
                {companyName ? (
                  <p className="mt-1 font-sans text-[11px] text-text-muted">
                    Selecionada: {companyName}
                  </p>
                ) : null}
              </div>
              <div className="flex max-w-80 flex-col gap-1.5">
                <label
                  htmlFor="convert-lead-opportunity-name"
                  className="font-sans text-xs font-medium text-text-soft"
                >
                  Nome da oportunidade
                </label>
                <input
                  id="convert-lead-opportunity-name"
                  value={opportunityName}
                  onChange={(event) => setOpportunityName(event.target.value)}
                  className="h-[38px] rounded-lg border border-border-strong bg-surface px-2.5 font-sans text-sm text-text focus:border-accent"
                />
              </div>
              <div className="flex max-w-80 flex-col gap-1.5">
                <label
                  htmlFor="convert-lead-value"
                  className="font-sans text-xs font-medium text-text-soft"
                >
                  Valor (opcional)
                </label>
                <input
                  id="convert-lead-value"
                  inputMode="decimal"
                  placeholder="0,00"
                  value={value}
                  onChange={(event) => setValue(event.target.value)}
                  className="h-[38px] rounded-lg border border-border-strong bg-surface px-2.5 font-sans text-sm text-text focus:border-accent"
                />
              </div>
              {error ? <InlineError message={error} /> : null}
              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => handleOpenChange(false)}
                  className="inline-flex h-10 items-center gap-1.5 rounded-lg border border-border bg-surface px-3.5 text-sm font-semibold text-text hover:bg-neutral-100"
                >
                  Cancelar
                </button>
                <button
                  type="button"
                  disabled={submitting}
                  onClick={() => void handleSubmit()}
                  className="inline-flex h-10 items-center gap-1.5 rounded-lg border border-transparent bg-brand-action px-3.5 text-sm font-semibold text-brand-action-contrast shadow-sm hover:bg-brand-action-hover disabled:cursor-not-allowed disabled:opacity-45"
                >
                  {submitting ? "Convertendo…" : "Converter"}
                </button>
              </div>
            </div>
          </RadixDialog.Content>
        </div>
      </RadixDialog.Portal>
    </RadixDialog.Root>
  );
}
