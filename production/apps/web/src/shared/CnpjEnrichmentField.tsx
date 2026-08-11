import { useRef, useState } from "react";
import { Badge, Button, Field, Input } from "design-system";
import { ApiError } from "../api/client.js";
import {
  extractCnpjFromDocument,
  lookupCnpj,
  type CnpjEnrichmentDto,
} from "../api/cnpj-enrichment.js";
import { isValidCnpjFormat } from "./cnpj-format.js";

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
 * Entrada real de CNPJ com as 2 vias decididas na Fase 14/15 (doc 12 §3): digitar (consulta
 * automática ao sair do campo, se o dígito verificador conferir) OU enviar um documento
 * (cartão CNPJ/comprovante — extração real via `POST /cnpj-enrichment/extract`). Usado nos
 * 2 cadastros reais (organização no wizard de Setup, Empresa do CRM) — único componente,
 * nunca duplicado entre os dois formulários.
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
  const fileInputRef = useRef<HTMLInputElement>(null);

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

  async function handleFileChange(event: React.ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    setLoading(true);
    setLookupError(null);
    try {
      const result = await extractCnpjFromDocument(file);
      onChange(result.cnpj);
      setPreview(result.enrichment);
      onEnriched?.(result.enrichment);
    } catch (err) {
      setPreview(null);
      setLookupError(
        err instanceof ApiError ? err.message : "não foi possível extrair o CNPJ deste arquivo",
      );
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="flex flex-col gap-2">
      <Field label={label} htmlFor={id} error={error} help={help}>
        <div className="flex gap-2">
          <Input
            id={id}
            placeholder="00.000.000/0001-00"
            error={error}
            value={value}
            onChange={(event) => onChange(event.target.value)}
            onBlur={(event) => void runLookup(event.target.value)}
          />
          <Button
            type="button"
            variant="secondary"
            onClick={() => fileInputRef.current?.click()}
            disabled={loading}
          >
            Enviar documento
          </Button>
        </div>
      </Field>
      <input
        ref={fileInputRef}
        type="file"
        accept="application/pdf,image/jpeg,image/png,image/webp"
        className="hidden"
        onChange={(event) => void handleFileChange(event)}
      />

      {loading ? <p className="font-sans text-[12px] text-text-muted">Consultando CNPJ…</p> : null}
      {lookupError ? <p className="font-sans text-[12px] text-danger">{lookupError}</p> : null}

      {preview ? (
        <div className="flex flex-col gap-1.5 rounded-md border border-border-subtle bg-surface-muted p-3">
          <div className="flex items-center justify-between gap-2">
            <p className="font-sans text-[13px] font-semibold text-text">
              {preview.legalName ?? "Razão social não informada"}
            </p>
            {preview.registrationStatus ? (
              <Badge
                variant={
                  preview.registrationStatus.toUpperCase() === "ATIVA" ? "success" : "warning"
                }
              >
                {preview.registrationStatus}
              </Badge>
            ) : null}
          </div>
          {preview.cnaeDescription ? (
            <p className="font-sans text-[12px] text-text-muted">
              CNAE {preview.cnaeCode}: {preview.cnaeDescription}
            </p>
          ) : null}
          {preview.address ? (
            <p className="font-sans text-[12px] text-text-muted">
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
      ) : null}
    </div>
  );
}
