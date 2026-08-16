import { InlineError } from "../../shared/InlineError.js";
import { useState } from "react";
import { Button, Dialog, Field, Input } from "design-system";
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
    <Dialog
      trigger={
        <Button type="button" variant="primary">
          Converter em oportunidade
        </Button>
      }
      title="Converter lead em oportunidade"
      description="Cria uma oportunidade real vinculada à empresa escolhida e marca este lead como convertido."
      open={open}
      onOpenChange={handleOpenChange}
    >
      <div className="flex flex-col gap-3">
        <Field label="Empresa" htmlFor="convert-lead-company">
          <CompanySearchField
            id="convert-lead-company"
            onSelect={(company) => {
              setCompanyId(company.id);
              setCompanyName(company.name);
            }}
          />
          {companyName ? (
            <p className="mt-1 font-sans text-[11px] text-text-muted">Selecionada: {companyName}</p>
          ) : null}
        </Field>
        <Field label="Nome da oportunidade" htmlFor="convert-lead-opportunity-name">
          <Input
            id="convert-lead-opportunity-name"
            value={opportunityName}
            onChange={(event) => setOpportunityName(event.target.value)}
          />
        </Field>
        <Field label="Valor (opcional)" htmlFor="convert-lead-value">
          <Input
            id="convert-lead-value"
            inputMode="decimal"
            placeholder="0,00"
            value={value}
            onChange={(event) => setValue(event.target.value)}
          />
        </Field>
        {error ? <InlineError message={error} /> : null}
        <div className="flex justify-end gap-2">
          <Button variant="secondary" onClick={() => handleOpenChange(false)}>
            Cancelar
          </Button>
          <Button variant="primary" disabled={submitting} onClick={() => void handleSubmit()}>
            {submitting ? "Convertendo…" : "Converter"}
          </Button>
        </div>
      </div>
    </Dialog>
  );
}
